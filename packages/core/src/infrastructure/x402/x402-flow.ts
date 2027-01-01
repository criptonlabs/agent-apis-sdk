import { decodePaymentRequiredHeader, decodePaymentResponseHeader } from "@x402/core/http";
import type { KitResponse, PaymentReceipt, X402Payer } from "../../application/ports.js";
import {
  CriptonPaymentError,
  type CriptonProblemError,
  CriptonResponseError,
  type PrepaidSignals,
} from "../../domain/errors.js";
import { isDecimal } from "../../domain/money.js";
import type { PaymentOption, PaymentOptionSummary } from "../../domain/payment-option.js";
import { parseProblem, readJson, retryAfter, signalsOf } from "../http/problem.js";
import { readPrepaidOffer } from "./prepaid-offer.js";

export interface PaidRetry {
  (extraHeaders: Record<string, string>): Promise<Response>;
}

/**
 * The limits a payment is reserved against before signing: the session's `SpendLedger` for data
 * calls, one purchase's view of the `TopupLedger` for top-ups.
 */
export interface PaymentLedger {
  reserve(amount: string): string;
  commit(reservation: string): void;
  release(reservation: string): void;
}

/** Whether the answer to a signed request proves the payment did not settle. */
export type RefusalCheck = (paid: Response) => Promise<boolean>;

/** Follows what one signed payment costs; it must not throw. */
export interface PaymentTracker {
  /** The signed request is about to be sent. */
  sent(): void;
  /** Its answer is a definitive refusal. */
  refused(): void;
  /** Its answer is a 2xx; the receipt read from it, before its body: null without a settlement. */
  paid(receipt: PaymentReceipt | null): void;
}

const NO_TRACKER: PaymentTracker = {
  sent: () => undefined,
  refused: () => undefined,
  paid: () => undefined,
};

/**
 * Who signs, which limits apply and which answers release a signed amount; one signing path for
 * data calls and top-ups. Without `isRefusal`, the per-call rule applies.
 */
export interface PaymentContext {
  payer: X402Payer | undefined;
  ledger: PaymentLedger | undefined;
  isRefusal?: RefusalCheck;
  /** Absent: a tracker that does nothing. */
  tracker?: PaymentTracker;
  /** Pay only a challenge whose body says that the daily free quota is spent. */
  onlyAfterFreeQuota?: boolean;
}

/**
 * The definitive refusals of a signed payment, by problem code and status: the
 * payment did not settle, so its amount is released. Any other answer, or none, counts it.
 */
const DEFINITIVE_REFUSALS: ReadonlyMap<string, number> = new Map([
  ["payment-already-used", 402],
  ["payment-required", 402],
  ["payer-blocked", 403],
  ["payer-limit-reached", 429],
]);

type PaymentRequired = ReturnType<typeof decodePaymentRequiredHeader>;

interface Chosen {
  option: PaymentOption;
  /** Decimal amount in asset units: the payer's conversion, or the offered amount as is. */
  amount: string;
  payer: X402Payer;
  ledger: PaymentLedger;
  signals: PrepaidSignals;
  tracker: PaymentTracker;
}

function summaries(accepts: readonly PaymentOption[]): PaymentOptionSummary[] {
  return accepts.map(({ network, asset, amount, payTo }) => ({ network, asset, amount, payTo }));
}

function decodeRequired(header: string): PaymentRequired {
  try {
    return decodePaymentRequiredHeader(header);
  } catch {
    throw new CriptonResponseError("Invalid PAYMENT-REQUIRED header");
  }
}

/** The option's amount in decimal asset units; without a payer conversion the offer already is decimal. */
function decimalAmountOf(payer: X402Payer, option: PaymentOption): string {
  return payer.decimalAmount?.(option) ?? option.amount;
}

/** A problem whose code and status both match a definitive refusal. */
export function isRefusalProblem(problem: CriptonProblemError): boolean {
  return DEFINITIVE_REFUSALS.get(problem.code) === problem.status;
}

/** An answer that proves the signed payment did not settle; a 2xx never does. */
export async function isDefinitiveRefusal(paid: Response): Promise<boolean> {
  if (paid.ok) return false;
  return isRefusalProblem(await parseProblem(paid.clone()));
}

/**
 * The policy's pick among the entries whose amount is a positive decimal, with its decimal amount.
 * The errors still list every offered entry; nothing is reserved or signed.
 */
function pickOption(
  payer: X402Payer,
  accepts: readonly PaymentOption[],
  signals: PrepaidSignals,
): { option: PaymentOption; amount: string } {
  const option = payer.selectOption(accepts.filter((entry) => isDecimal(entry.amount)));
  const amount = option === null ? undefined : decimalAmountOf(payer, option);
  if (option === null || !isDecimal(amount)) {
    throw new CriptonPaymentError("no-supported-payment-option", summaries(accepts), signals);
  }
  return { option, amount };
}

/**
 * The challenge's prepaid offer, the problem's `error` member as `reason`, its `free` member and
 * the `Retry-After` seconds: they reach every payment error raised for this challenge.
 */
async function challengeSignals(
  response: Response,
  required: PaymentRequired,
): Promise<PrepaidSignals> {
  const prepaidOffer = readPrepaidOffer(required.extensions);
  const retryAfterSeconds = retryAfter(response);
  const { reason, free } = signalsOf(await readJson(response));
  return {
    ...(prepaidOffer !== undefined ? { prepaidOffer } : {}),
    ...(reason !== undefined ? { reason } : {}),
    ...(free !== undefined ? { free } : {}),
    ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
  };
}

/** Whether the context refuses this challenge: it pays only a spent free quota, and this is none. */
function awaitsFreeQuota(context: PaymentContext, { free }: PrepaidSignals): boolean {
  return context.onlyAfterFreeQuota === true && free === undefined;
}

/** Picks the option to pay, or raises the payment error that explains why nothing is paid. */
async function chooseOption(
  response: Response,
  required: PaymentRequired,
  context: PaymentContext,
): Promise<Chosen> {
  const { payer, ledger, tracker = NO_TRACKER } = context;
  const accepts = required.accepts as unknown as PaymentOption[];
  const signals = await challengeSignals(response, required);
  // A credits-only route offers no per-call option, only prepaid credits (API prepaid-credits D0b).
  if (accepts.length === 0 && signals.prepaidOffer !== undefined) {
    throw new CriptonPaymentError("credits-required", [], signals);
  }
  // Paying needs both the wallet (payer) and limits (ledger): per-call opt-in or the top-up's own.
  if (payer === undefined || ledger === undefined || awaitsFreeQuota(context, signals)) {
    throw new CriptonPaymentError("payment-disabled", summaries(accepts), signals);
  }
  return { ...pickOption(payer, accepts, signals), payer, ledger, signals, tracker };
}

/**
 * Reserves the amount; a limit refusal also carries the challenge's `reason`, `free` and wait, so
 * the caller can still choose to wait. The prepaid offer stays out, as before.
 */
function reserve(chosen: Chosen): string {
  try {
    return chosen.ledger.reserve(chosen.amount);
  } catch (error) {
    if (!(error instanceof CriptonPaymentError)) throw error;
    const { prepaidOffer: _offer, ...signals } = chosen.signals;
    throw new CriptonPaymentError(error.code, error.options, signals);
  }
}

/** Sends the signed retry; without an answer the payment may have settled, so it counts as spent. */
async function sendSigned(
  retry: PaidRetry,
  headers: Record<string, string>,
  chosen: Chosen,
  reservation: string,
): Promise<Response> {
  chosen.tracker.sent();
  try {
    return await retry(headers);
  } catch {
    // Never retried: a second request would sign a second payment.
    chosen.ledger.commit(reservation);
    throw new CriptonPaymentError(
      "payment-outcome-unknown",
      summaries([chosen.option]),
      chosen.signals,
    );
  }
}

/**
 * Signs and sends the paid retry inside the payer's exclusive section when it has one, directly
 * otherwise; the section ends when the paid retry returns or throws, or when signing throws.
 */
function signAndSend(
  required: PaymentRequired,
  chosen: Chosen,
  retry: PaidRetry,
  reservation: string,
): Promise<Response> {
  const task = async (): Promise<Response> => {
    const headers = await chosen.payer.createPaymentHeaders(required, chosen.option);
    return sendSigned(retry, headers, chosen, reservation);
  };
  return chosen.payer.exclusive ? chosen.payer.exclusive(task) : task();
}

/** The receipt of a successful settlement; asset comes from the paid option, amount is the decimal paid. */
function readReceipt(paid: Response, chosen: Chosen): PaymentReceipt | null {
  const settleHeader = paid.headers.get("payment-response");
  if (settleHeader === null) return null;
  try {
    const settle = decodePaymentResponseHeader(settleHeader);
    if (!settle.success) return null;
    return {
      transaction: settle.transaction,
      network: settle.network,
      asset: chosen.option.asset,
      amount: chosen.amount,
      ...(settle.payer !== undefined ? { payer: settle.payer } : {}),
    };
  } catch {
    return null;
  }
}

/** Whether the free quota or the wait is known. */
function hasWait({ free, retryAfterSeconds }: PrepaidSignals): boolean {
  return free !== undefined || retryAfterSeconds !== undefined;
}

/**
 * A payer's refusal with the challenge's free quota and wait, keeping its code and message: a new
 * error, since the payer's own may be frozen. Any other error is returned as is.
 */
function withWait(error: unknown, signals: PrepaidSignals): unknown {
  if (!(error instanceof CriptonPaymentError) || !hasWait(signals)) return error;
  const { reason, prepaidOffer } = error;
  const { free, retryAfterSeconds } = signals;
  const refusal = new CriptonPaymentError(error.code, error.options, {
    ...(reason !== undefined ? { reason } : {}),
    ...(prepaidOffer !== undefined ? { prepaidOffer } : {}),
    ...(free !== undefined ? { free } : {}),
    ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
  });
  return Object.assign(refusal, { message: error.message });
}

/**
 * Signs and sends the paid retry; a throw before an answer (signing, the exclusive section, or no
 * answer, which `sendSigned` already counted) releases what is still reserved.
 */
async function paidAnswer(
  required: PaymentRequired,
  chosen: Chosen,
  retry: PaidRetry,
  reservation: string,
): Promise<Response> {
  try {
    return await signAndSend(required, chosen, retry, reservation);
  } catch (error) {
    chosen.ledger.release(reservation);
    throw withWait(error, chosen.signals);
  }
}

/**
 * Runs the x402 v2 flow after a 402: one paid retry. Once it answers, the amount
 * counts unless the answer is a definitive refusal, before the body is read or parsed.
 */
export async function handlePaymentRequired<T>(
  response: Response,
  context: PaymentContext,
  retry: PaidRetry,
  parse: (response: Response) => Promise<T>,
): Promise<KitResponse<T>> {
  const header = response.headers.get("payment-required");
  if (header === null) throw await parseProblem(response);
  const required = decodeRequired(header);
  const chosen = await chooseOption(response, required, context);
  const reservation = reserve(chosen);
  const paid = await paidAnswer(required, chosen, retry, reservation);
  const refused = await (context.isRefusal ?? isDefinitiveRefusal)(paid);
  if (refused) {
    chosen.ledger.release(reservation);
    chosen.tracker.refused();
  } else chosen.ledger.commit(reservation);
  if (!paid.ok) throw await parseProblem(paid);
  const receipt = readReceipt(paid, chosen);
  chosen.tracker.paid(receipt);
  return { data: await parse(paid), receipt, credits: null, replayed: false };
}
