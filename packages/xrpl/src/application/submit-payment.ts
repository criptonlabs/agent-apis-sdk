import {
  assertDecimal,
  CriptonKitError,
  CriptonNetworkError,
  CriptonValidationError,
  divPow10,
  guardedSubmission,
  type AssetSpend,
  type Clock,
  type SendLedger,
  type Sleeper,
} from "@criptonlabs/agent-apis-core";
import {
  assertMaxFeeDrops,
  assertPaymentAssets,
  effectiveMaxFeeDrops,
  type PaymentIntent,
  type PreparedPayment,
  type TxAmount,
} from "../domain/prepared-payment.js";
import type { XrplNetworkName } from "../domain/rlusd-option.js";
import {
  assertXrpDecimals,
  decimalOf,
  deliveredOf,
  sendAssetKey,
  submissionOutcome,
  type NodeVerdict,
  type PaymentSubmitLimits,
  type SignedFacts,
  type XrplSubmission,
} from "../domain/submission.js";
import { assertClassicAddress, assertDestinationTag } from "../domain/validation.js";
import { preparePayment } from "./prepare-payment.js";
import type { XrplDataPort, XrplLedgerPort, XrplLookup } from "./ports.js";

/**
 * Ledgers after the latest validated one within which the signed payment may enter.
 */
const LEDGER_WINDOW = 4;
/** Interval between two transaction lookups, in milliseconds. */
const POLL_INTERVAL_MS = 1000;
/**
 * Time from the start of the submission call: a payment not signed by then is
 * refused, and an undecided signed payment is returned `pending`.
 */
const CONFIRMATION_DEADLINE_MS = 45_000;

export interface PaymentSubmitDeps {
  data: XrplDataPort;
  wallet: { address: string; network: XrplNetworkName } | undefined;
  /**
   * One node connection per submission; every request of it is abandoned at `deadlineMs` (the kit
   * clock's time).
   */
  openLedger(deadlineMs: number): XrplLedgerPort;
  ledger: SendLedger;
  exclusive<T>(task: () => Promise<T>): Promise<T>;
  sleeper: Sleeper;
  clock: Clock;
  /** The operator's fee cap in drops. */
  maxFeeDrops: string;
  /** The send destinations; undefined: any destination. */
  destinations: ReadonlySet<string> | undefined;
  /** Whether the send budget lists `XRP`, so the network fee counts toward it. */
  feeCounted: boolean;
}

/** A signed payment and the node connection it is submitted and confirmed on. */
interface SignedPayment extends SignedFacts {
  port: XrplLedgerPort;
  blob: string;
  /** The validated ledger read before signing: the first ledger the lookups search. */
  minLedger: number;
}

type UnvalidatedStatus = "expired" | "pending" | "rejected";

/**
 * The fee of an outcome no validated ledger holds: `rejected` and
 * `expired` cost nothing; `pending` is unknown (null: the built fee stands as its upper bound).
 */
const UNVALIDATED_FEE_DROPS: Readonly<Record<UnvalidatedStatus, string | null>> = {
  expired: "0",
  pending: null,
  rejected: "0",
};

function verdict(status: UnvalidatedStatus, code: string | null): NodeVerdict {
  return {
    status,
    code,
    ledgerIndex: null,
    delivered: null,
    feeDrops: UNVALIDATED_FEE_DROPS[status],
  };
}

const PENDING = verdict("pending", null);
const EXPIRED = verdict("expired", null);

function isCrossCurrency(intent: PaymentIntent): boolean {
  return intent.sourceAsset !== undefined && intent.sourceAsset !== intent.asset;
}

/** A configured wallet, and the intent's source is its address. */
function assertOwnAccount(wallet: PaymentSubmitDeps["wallet"], intent: PaymentIntent): void {
  if (wallet === undefined) {
    throw new CriptonValidationError("wallet", "A submission needs a configured wallet");
  }
  if (intent.source !== wallet.address) {
    throw new CriptonValidationError("source", "source must be the wallet's address");
  }
}

/**
 * With send destinations, only a listed classic address receives; checked right after
 * the own-account check, before any request, reservation or signature. A destination tag never
 * takes part.
 */
function assertListedDestination(
  destinations: ReadonlySet<string> | undefined,
  intent: PaymentIntent,
): void {
  if (destinations === undefined || destinations.has(intent.destination)) return;
  throw new CriptonValidationError("destination", "destination is not in the send destinations");
}

/** Checks `maxAmount`, and `maxSendMax` for a cross-currency intent, as decimal strings. */
function assertLimits(limits: PaymentSubmitLimits, crossCurrency: boolean): void {
  assertDecimal("maxAmount", limits.maxAmount);
  if (crossCurrency) assertDecimal("maxSendMax", limits.maxSendMax);
}

/** The intent grammar, with the domain validators preparation uses. */
function assertIntent(intent: PaymentIntent, crossCurrency: boolean): void {
  if (crossCurrency && intent.sendMaxTolerancePct === undefined) {
    throw new CriptonValidationError(
      "sendMaxTolerancePct",
      "sendMaxTolerancePct is required for a cross-currency payment",
    );
  }
  assertPaymentAssets(intent);
  assertMaxFeeDrops(intent);
  assertClassicAddress("destination", intent.destination);
  if (intent.destinationTag !== undefined) {
    assertDestinationTag("destinationTag", intent.destinationTag);
  }
  assertDecimal("amount", intent.amount);
  assertXrpDecimals(intent);
}

/**
 * The source asset of a cross-currency payment at amount zero, so that a send
 * budget that does not list it refuses before any request; the built `SendMax` is then capped and counted.
 */
function sourceListing(intent: PaymentIntent, limits: PaymentSubmitLimits): AssetSpend {
  return {
    asset: sendAssetKey("sourceAsset", intent.sourceAsset as string),
    amount: "0",
    maxAmount: limits.maxSendMax,
    counted: true,
  };
}

/** The built `SendMax` in the source asset, capped and counted. */
function sendMaxSpend(
  intent: PaymentIntent,
  limits: PaymentSubmitLimits,
  prepared: PreparedPayment,
): AssetSpend {
  const sendMax = prepared.transaction.SendMax as TxAmount;
  return {
    asset: sendAssetKey("sourceAsset", intent.sourceAsset as string),
    amount: decimalOf(sendMax),
    maxAmount: limits.maxSendMax,
    counted: true,
  };
}

/**
 * The built fee in XRP as a network fee spend, capped by the effective fee cap and
 * counted only when the send budget lists `XRP` (so a budget without `XRP` caps the fee only).
 */
function feeSpend(
  deps: PaymentSubmitDeps,
  intent: PaymentIntent,
  prepared: PreparedPayment,
): AssetSpend {
  return {
    asset: "XRP",
    amount: divPow10(prepared.transaction.Fee, 6),
    maxAmount: divPow10(effectiveMaxFeeDrops(intent, deps.maxFeeDrops), 6),
    counted: deps.feeCounted,
    networkFee: true,
  };
}

/** The answer of a node request made after signing, or null when it fails: uncertain, never retried. */
async function answerOrNull<T>(request: () => Promise<T>): Promise<T | null> {
  try {
    return await request();
  } catch {
    return null;
  }
}

/** Once the submission's deadline has passed, it is refused with nothing signed. */
function assertBeforeDeadline(clock: Clock, deadlineMs: number): void {
  if (clock.nowMs() < deadlineMs) return;
  throw new CriptonNetworkError(
    "timeout",
    "The submission deadline passed before signing; nothing was signed",
  );
}

/**
 * The account state; a failure is a network error, or the deadline refusal once the
 * deadline has passed (a request in flight then was abandoned); kit errors pass unchanged.
 */
async function nodeState(
  port: XrplLedgerPort,
  account: string,
  clock: Clock,
  deadlineMs: number,
): Promise<{ sequence: number; validatedLedger: number }> {
  try {
    return await port.accountState(account);
  } catch (error) {
    if (error instanceof CriptonKitError) throw error;
    assertBeforeDeadline(clock, deadlineMs);
    throw new CriptonNetworkError(
      "network-error",
      "The XRPL node could not be read before signing; nothing was signed",
    );
  }
}

/**
 * On the submission's node connection: the account `Sequence`
 * and the validated ledger, then, within the deadline, one signature of the prepared payment plus
 * those two fields. Any failure closes the connection with nothing signed.
 */
async function signPayment(
  deps: PaymentSubmitDeps,
  intent: PaymentIntent,
  prepared: PreparedPayment,
  deadlineMs: number,
): Promise<SignedPayment> {
  const port = deps.openLedger(deadlineMs);
  try {
    const state = await nodeState(port, prepared.transaction.Account, deps.clock, deadlineMs);
    const lastLedgerSequence = state.validatedLedger + LEDGER_WINDOW;
    assertBeforeDeadline(deps.clock, deadlineMs);
    const { blob, hash } = port.sign({
      ...prepared.transaction,
      Sequence: state.sequence,
      LastLedgerSequence: lastLedgerSequence,
    });
    return {
      port,
      intent,
      prepared,
      blob,
      hash,
      lastLedgerSequence,
      minLedger: state.validatedLedger,
    };
  } catch (error) {
    await answerOrNull(() => port.close());
    throw error;
  }
}

/** A validated lookup: `tesSUCCESS` confirmed with its delivered amount, else failed. */
function validatedVerdict(lookup: Extract<XrplLookup, { kind: "validated" }>): NodeVerdict {
  const confirmed = lookup.result === "tesSUCCESS";
  return {
    status: confirmed ? "confirmed" : "failed",
    code: lookup.result,
    ledgerIndex: lookup.ledgerIndex,
    delivered: confirmed ? deliveredOf(lookup.deliveredAmount) : null,
    feeDrops: lookup.fee,
  };
}

/**
 * Not found: once the validated ledger is past `LastLedgerSequence`, `expired` when the
 * node searched the whole window and `pending` when it did not; null to look again.
 */
async function notFoundVerdict(
  signed: SignedPayment,
  searchedAll: boolean,
): Promise<NodeVerdict | null> {
  const validated = await answerOrNull(() => signed.port.validatedLedger());
  if (validated === null || validated <= signed.lastLedgerSequence) return null;
  return searchedAll ? EXPIRED : PENDING;
}

/** One transaction lookup: the node's verdict, or null to look again. */
async function lookupVerdict(signed: SignedPayment): Promise<NodeVerdict | null> {
  const lookup = await answerOrNull(() =>
    signed.port.lookup(signed.hash, signed.minLedger, signed.lastLedgerSequence),
  );
  if (lookup === null || lookup.kind === "not-validated") return null;
  if (lookup.kind === "validated") return validatedVerdict(lookup);
  return notFoundVerdict(signed, lookup.searchedAll);
}

/** A lookup every poll interval until a verdict, or `pending` at the deadline. */
async function confirmation(
  deps: PaymentSubmitDeps,
  signed: SignedPayment,
  deadlineMs: number,
): Promise<NodeVerdict> {
  while (deps.clock.nowMs() < deadlineMs) {
    await deps.sleeper.sleep(POLL_INTERVAL_MS);
    const found = await lookupVerdict(signed);
    if (found !== null) return found;
  }
  return PENDING;
}

/**
 * One submit. A `tem` preliminary result is final (`rejected`); any other
 * result, or a submit that throws, is decided by the lookups only, until the submission's deadline.
 */
async function nodeVerdict(
  deps: PaymentSubmitDeps,
  signed: SignedPayment,
  deadlineMs: number,
): Promise<NodeVerdict> {
  const preliminary = await answerOrNull(() => signed.port.submit(signed.blob));
  const engineResult = preliminary?.engineResult;
  if (engineResult?.startsWith("tem") === true) return verdict("rejected", engineResult);
  return confirmation(deps, signed, deadlineMs);
}

/** Submits, then polls to a verdict; then the connection closes. */
async function deliverPayment(
  deps: PaymentSubmitDeps,
  signed: SignedPayment,
  deadlineMs: number,
): Promise<XrplSubmission> {
  try {
    return submissionOutcome(signed, await nodeVerdict(deps, signed, deadlineMs));
  } finally {
    await answerOrNull(() => signed.port.close());
  }
}

/**
 * Submits a payment from an intent in this order through the core's guarded
 * submission: the API requests first, then, on the account's payment line, the node state, one
 * signature, one submit and the confirmation, all within the deadline counted from this call.
 */
export async function submitPayment(
  deps: PaymentSubmitDeps,
  intent: PaymentIntent,
  limits: PaymentSubmitLimits,
): Promise<XrplSubmission> {
  const deadlineMs = deps.clock.nowMs() + CONFIRMATION_DEADLINE_MS;
  assertOwnAccount(deps.wallet, intent);
  assertListedDestination(deps.destinations, intent);
  const crossCurrency = isCrossCurrency(intent);
  assertLimits(limits, crossCurrency);
  assertIntent(intent, crossCurrency);
  const delivered: AssetSpend = {
    asset: sendAssetKey("asset", intent.asset),
    amount: intent.amount,
    maxAmount: limits.maxAmount,
    counted: !crossCurrency,
  };
  return guardedSubmission<PreparedPayment, SignedPayment, XrplSubmission>(deps.ledger, {
    before: crossCurrency ? [delivered, sourceListing(intent, limits)] : [delivered],
    build: async () => {
      const prepared = await preparePayment(deps.data, intent, deps.maxFeeDrops);
      const spends = crossCurrency
        ? [delivered, sendMaxSpend(intent, limits, prepared)]
        : [delivered];
      return { built: prepared, spends: [...spends, feeSpend(deps, intent, prepared)] };
    },
    exclusive: (task) => deps.exclusive(task),
    sign: (prepared) => signPayment(deps, intent, prepared, deadlineMs),
    deliver: (signed) => deliverPayment(deps, signed, deadlineMs),
    pendingOf: (signed) => submissionOutcome(signed, PENDING),
  });
}
