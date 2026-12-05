import {
  assertDecimal,
  CriptonKitError,
  CriptonNetworkError,
  CriptonPaymentError,
  CriptonValidationError,
  guardedSubmission,
  type AssetSpend,
  type Clock,
  type SendLedger,
  type Sleeper,
} from "@criptonlabs/agent-apis-core";
import type { TransferReadinessResponse } from "../domain/api-types.js";
import {
  planTransfer,
  type TransferIntent,
  type TransferPlan,
  validateIntent,
} from "../domain/prepared-transfer.js";
import {
  deliveredOf,
  errorCode,
  submissionOutcome,
  type InFlightTransfer,
  type NodeVerdict,
  type SignedFacts,
  type SolanaSubmission,
  type TransferSubmitLimits,
} from "../domain/submission.js";
import type {
  InFlightTransfersPort,
  SolanaDataPort,
  SolanaLedgerPort,
  SolanaStatus,
  SolanaTxBalances,
} from "./ports.js";

/** Interval between two status lookups, in milliseconds (design D10, Open Question 7). */
const POLL_INTERVAL_MS = 1000;
/**
 * Time from the start of the submission call (D10, OQ7, 8.1 F3): a transfer not signed by then is
 * refused, and an undecided signed transfer is returned `pending`.
 */
const CONFIRMATION_DEADLINE_MS = 45_000;

export interface TransferSubmitDeps {
  data: SolanaDataPort;
  wallet: { address: string } | undefined;
  /** One RPC per submission; every request of it is aborted at `deadlineMs` (the kit clock's time; 10.2 W2). */
  ledgerPort(deadlineMs: number): SolanaLedgerPort;
  ledger: SendLedger;
  /** The process's submissions in flight (8.1 F2). */
  inFlight: InFlightTransfersPort;
  sleeper: Sleeper;
  clock: Clock;
}

/** The plan to sign and the readiness it was built on (D2 step 7). */
interface BuiltTransfer {
  plan: TransferPlan;
  readiness: TransferReadinessResponse;
}

/** A signed transfer and the RPC it is sent and confirmed on (design D7, D8). */
interface SignedTransfer extends SignedFacts {
  port: SolanaLedgerPort;
  wire: string;
  /** Its registration among the submissions in flight, cleared at its outcome (8.1 F2). */
  transfer: InFlightTransfer;
}

type UnfinalizedStatus = "expired" | "pending" | "rejected";

/**
 * The fee of an outcome no block holds ("Data essence", 8.1 F4): `rejected` and `expired` cost
 * nothing; `pending` is unknown (null).
 */
const UNFINALIZED_FEE_LAMPORTS: Readonly<Record<UnfinalizedStatus, string | null>> = {
  expired: "0",
  pending: null,
  rejected: "0",
};

function verdict(status: UnfinalizedStatus, code: string | null): NodeVerdict {
  return {
    status,
    code,
    slot: null,
    delivered: null,
    feeLamports: UNFINALIZED_FEE_LAMPORTS[status],
  };
}

const PENDING = verdict("pending", null);
const EXPIRED = verdict("expired", null);

/** D2 steps 1 and 2: a configured wallet, and the intent's source is its address; returns that address. */
function ownAccount(wallet: TransferSubmitDeps["wallet"], intent: TransferIntent): string {
  if (wallet === undefined) {
    throw new CriptonValidationError("wallet", "A submission needs a configured wallet");
  }
  if (intent.source !== wallet.address) {
    throw new CriptonValidationError("source", "source must be the wallet's address");
  }
  return wallet.address;
}

/** D2 step 7: one transfer readiness request, then the plan (match, then `ready`) as preparation does. */
async function buildTransfer(data: SolanaDataPort, intent: TransferIntent): Promise<BuiltTransfer> {
  const { source, destination, mint, amount } = intent;
  const readiness = (await data.transferReadiness({ source, destination, mint, amount })).data;
  return { plan: planTransfer(intent, readiness), readiness };
}

/** The answer of an RPC request made after signing, or null when it fails: uncertain, never retried. */
async function answerOrNull<T>(request: () => Promise<T>): Promise<T | null> {
  try {
    return await request();
  } catch {
    return null;
  }
}

/** D10 (8.1 F3): once the submission's deadline has passed, it is refused with nothing signed. */
function assertBeforeDeadline(clock: Clock, deadlineMs: number): void {
  if (clock.nowMs() < deadlineMs) return;
  throw new CriptonNetworkError(
    "timeout",
    "The submission deadline passed before signing; nothing was signed",
  );
}

/**
 * D2 step 11: the latest blockhash; a failure is a network error, or the deadline refusal once the
 * deadline has passed (D10: a request in flight then was aborted); kit errors pass unchanged.
 */
async function lifetimeOf(
  port: SolanaLedgerPort,
  clock: Clock,
  deadlineMs: number,
): Promise<{ blockhash: string; lastValidBlockHeight: number }> {
  try {
    return await port.latestBlockhash();
  } catch (error) {
    if (error instanceof CriptonKitError) throw error;
    assertBeforeDeadline(clock, deadlineMs);
    throw new CriptonNetworkError(
      "network-error",
      "The Solana RPC could not be read before signing; nothing was signed",
    );
  }
}

const IN_FLIGHT_MESSAGE =
  "An identical transfer is already in flight; nothing was signed. Retry after its outcome.";

/** `payment-busy` with an agent-readable message (the error takes no message argument). */
function inFlightError(): CriptonPaymentError {
  return Object.assign(new CriptonPaymentError("payment-busy", []), {
    message: IN_FLIGHT_MESSAGE,
  });
}

/** D2 step 11 (8.1 F2): registers the submission, refused while an identical one is in flight. */
function claimInFlight(inFlight: InFlightTransfersPort, transfer: InFlightTransfer): void {
  if (!inFlight.claim(transfer)) throw inFlightError();
}

/**
 * D2 steps 11 and 12 on the submission's RPC (design D7): the latest blockhash and the in-flight
 * registration, then, within the deadline, one signature of the plan's instructions with the wallet
 * as fee payer. A failure before the signature clears the registration with nothing signed.
 */
async function signTransfer(
  deps: TransferSubmitDeps,
  wallet: string,
  intent: TransferIntent,
  built: BuiltTransfer,
  deadlineMs: number,
): Promise<SignedTransfer> {
  const port = deps.ledgerPort(deadlineMs);
  const lifetime = await lifetimeOf(port, deps.clock, deadlineMs);
  const transfer: InFlightTransfer = { wallet, blockhash: lifetime.blockhash, intent };
  claimInFlight(deps.inFlight, transfer);
  try {
    assertBeforeDeadline(deps.clock, deadlineMs);
    const { wire, signature } = await port.sign(built.plan, lifetime);
    return {
      port,
      wire,
      transfer,
      intent,
      readiness: built.readiness,
      signature,
      blockhash: lifetime.blockhash,
      lastValidBlockHeight: lifetime.lastValidBlockHeight,
    };
  } catch (error) {
    deps.inFlight.clear(transfer);
    throw error;
  }
}

/**
 * The finalized transaction (design D8), read every poll interval until the deadline; null when it
 * cannot be read.
 */
async function finalizedTransaction(
  deps: TransferSubmitDeps,
  signed: SignedTransfer,
  deadlineMs: number,
): Promise<SolanaTxBalances | null> {
  for (;;) {
    const tx = await answerOrNull(() => signed.port.transaction(signed.signature));
    if (tx !== null) return tx;
    if (deps.clock.nowMs() >= deadlineMs) return null;
    await deps.sleeper.sleep(POLL_INTERVAL_MS);
  }
}

/**
 * Finalized without an error (design D8): `confirmed`, with what was delivered, the slot and the fee
 * from the transaction; `delivered` null when it was not read.
 */
function confirmedVerdict(
  signed: SignedTransfer,
  tx: SolanaTxBalances | null,
  slot: number,
): NodeVerdict {
  if (tx === null) {
    return { status: "confirmed", code: null, slot, delivered: null, feeLamports: null };
  }
  const { destination, mint } = signed.intent;
  const delivered = deliveredOf(tx, destination, mint, signed.readiness.decimals);
  return { status: "confirmed", code: null, slot: tx.slot, delivered, feeLamports: tx.fee };
}

/**
 * Finalized with an error (design D8): `failed` with the JSON text of the error, the slot and the
 * fee from the transaction (`feeSol` null when it was not read); nothing delivered.
 */
function failedVerdict(err: unknown, tx: SolanaTxBalances | null, slot: number): NodeVerdict {
  return {
    status: "failed",
    code: errorCode(err),
    slot: tx?.slot ?? slot,
    delivered: null,
    feeLamports: tx?.fee ?? null,
  };
}

/** Finalized (design D8): the transaction read once the status is final, then `confirmed` or `failed`. */
async function finalizedVerdict(
  deps: TransferSubmitDeps,
  signed: SignedTransfer,
  status: Extract<SolanaStatus, { kind: "finalized" }>,
  deadlineMs: number,
): Promise<NodeVerdict> {
  const tx = await finalizedTransaction(deps, signed, deadlineMs);
  if (status.err !== null) return failedVerdict(status.err, tx, status.slot);
  return confirmedVerdict(signed, tx, status.slot);
}

/** No status (design D8): `expired` once the finalized block height is past the window; null to look again. */
async function unseenVerdict(signed: SignedTransfer): Promise<NodeVerdict | null> {
  const height = await answerOrNull(() => signed.port.finalizedBlockHeight());
  if (height === null || height <= signed.lastValidBlockHeight) return null;
  return EXPIRED;
}

/** One status lookup: the node's verdict, or null to look again. */
async function statusVerdict(
  deps: TransferSubmitDeps,
  signed: SignedTransfer,
  deadlineMs: number,
): Promise<NodeVerdict | null> {
  const status: SolanaStatus | null = await answerOrNull(() =>
    signed.port.status(signed.signature),
  );
  if (status === null || status.kind === "in-flight") return null;
  if (status.kind === "unknown") return unseenVerdict(signed);
  return finalizedVerdict(deps, signed, status, deadlineMs);
}

/** D2 step 14: a status lookup every poll interval until a verdict, or `pending` at the deadline. */
async function confirmation(
  deps: TransferSubmitDeps,
  signed: SignedTransfer,
  deadlineMs: number,
): Promise<NodeVerdict> {
  while (deps.clock.nowMs() < deadlineMs) {
    await deps.sleeper.sleep(POLL_INTERVAL_MS);
    const found = await statusVerdict(deps, signed, deadlineMs);
    if (found !== null) return found;
  }
  return PENDING;
}

/**
 * D2 steps 13 and 14 (design D8): one send. A failed preflight simulation is final (`rejected`);
 * any other answer, or a send that fails, is decided by the lookups only, until the deadline.
 */
async function sendAndConfirm(
  deps: TransferSubmitDeps,
  signed: SignedTransfer,
  deadlineMs: number,
): Promise<SolanaSubmission> {
  const sent = await answerOrNull(() => signed.port.send(signed.wire));
  if (sent?.kind === "rejected") return submissionOutcome(signed, verdict("rejected", sent.code));
  return submissionOutcome(signed, await confirmation(deps, signed, deadlineMs));
}

/** D2 steps 13 and 14, then the submission leaves the in-flight registry (8.1 F2). */
async function deliverTransfer(
  deps: TransferSubmitDeps,
  signed: SignedTransfer,
  deadlineMs: number,
): Promise<SolanaSubmission> {
  try {
    return await sendAndConfirm(deps, signed, deadlineMs);
  } finally {
    deps.inFlight.clear(signed.transfer);
  }
}

/**
 * Submits a transfer from an intent in the order of design D2 through the core's guarded
 * submission: the wallet, the maximum, the intent, the cap and budget, the transfer readiness and
 * the plan, the reservation, then the latest blockhash, one signature, one send and the
 * confirmation, all within the deadline counted from this call.
 */
export async function submitTransfer(
  deps: TransferSubmitDeps,
  intent: TransferIntent,
  limits: TransferSubmitLimits,
): Promise<SolanaSubmission> {
  const deadlineMs = deps.clock.nowMs() + CONFIRMATION_DEADLINE_MS;
  const wallet = ownAccount(deps.wallet, intent);
  assertDecimal("maxAmount", limits.maxAmount);
  validateIntent(intent);
  const spend: AssetSpend = {
    asset: intent.mint,
    amount: intent.amount,
    maxAmount: limits.maxAmount,
    counted: true,
  };
  return guardedSubmission<BuiltTransfer, SignedTransfer, SolanaSubmission>(deps.ledger, {
    before: [spend],
    build: async () => ({ built: await buildTransfer(deps.data, intent), spends: [spend] }),
    sign: (built) => signTransfer(deps, wallet, intent, built, deadlineMs),
    deliver: (signed) => deliverTransfer(deps, signed, deadlineMs),
    pendingOf: (signed) => submissionOutcome(signed, PENDING),
  });
}
