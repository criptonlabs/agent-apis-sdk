import type { AssetSpend, SendLedger } from "../domain/send-ledger.js";

export type SubmissionStatus = "confirmed" | "failed" | "expired" | "rejected" | "pending";

export interface SubmissionSteps<B, S, R extends { status: SubmissionStatus }> {
  /** Spends known from the intent. */
  before: readonly AssetSpend[];
  /** Readiness and build; returns every spend to reserve. */
  build(): Promise<{ built: B; spends: readonly AssetSpend[] }>;
  /** Runs the node state read, signing, submission and confirmation exclusively (XRPL account line); absent: no exclusion. */
  exclusive?<T>(task: () => Promise<T>): Promise<T>;
  /** Reads the node state it needs and signs; called at most once. */
  sign(built: B): Promise<S>;
  /** Sends and confirms; may throw. */
  deliver(signed: S): Promise<R>;
  /** The outcome when `deliver` throws: `pending` with the signed id. */
  pendingOf(signed: S): R;
}

/** Outcomes whose spend counts toward the budget; every other outcome releases it. */
const COUNTED: ReadonlySet<SubmissionStatus> = new Set<SubmissionStatus>(["confirmed", "pending"]);
/** Outcomes whose network fee counts: a validated failure burns its fee too. */
const FEE_COUNTED: ReadonlySet<SubmissionStatus> = new Set<SubmissionStatus>([
  "confirmed",
  "pending",
  "failed",
]);

/** The two reservations of one submission: its other spends and its network fee spends. */
interface Reservation {
  spends: string;
  fees: string;
}

function runExclusive<B, S, R extends { status: SubmissionStatus }, T>(
  steps: SubmissionSteps<B, S, R>,
  task: () => Promise<T>,
): Promise<T> {
  return steps.exclusive === undefined ? task() : steps.exclusive(task);
}

/**
 * Checks every spend together, then reserves the network fee spends apart from the others in the
 * same synchronous step, so no concurrent submission interleaves between the two.
 */
function reserveAll(ledger: SendLedger, spends: readonly AssetSpend[]): Reservation {
  ledger.check(spends);
  return {
    spends: ledger.reserve(spends.filter((spend) => spend.networkFee !== true)),
    fees: ledger.reserve(spends.filter((spend) => spend.networkFee === true)),
  };
}

function releaseAll(ledger: SendLedger, reservation: Reservation): void {
  ledger.release(reservation.spends);
  ledger.release(reservation.fees);
}

function settleOne(ledger: SendLedger, id: string, counts: boolean): void {
  if (counts) ledger.commit(id);
  else ledger.release(id);
}

function settle(ledger: SendLedger, reservation: Reservation, status: SubmissionStatus): void {
  settleOne(ledger, reservation.spends, COUNTED.has(status));
  settleOne(ledger, reservation.fees, FEE_COUNTED.has(status));
}

/**
 * Signs and delivers a reserved submission. A throw before signing completes releases the
 * reservation and is re-raised; once signed nothing raises: any throw becomes `pendingOf(signed)`.
 */
async function signAndDeliver<B, S, R extends { status: SubmissionStatus }>(
  ledger: SendLedger,
  reservation: Reservation,
  steps: SubmissionSteps<B, S, R>,
  built: B,
): Promise<R> {
  const state: { signed?: { value: S } } = {};
  try {
    return await runExclusive(steps, async () => {
      const signed = await steps.sign(built);
      state.signed = { value: signed };
      return steps.deliver(signed);
    });
  } catch (error) {
    if (state.signed === undefined) {
      releaseAll(ledger, reservation);
      throw error;
    }
    return steps.pendingOf(state.signed.value);
  }
}

/**
 * Runs one submission in this order: checks the spends known from the intent, builds,
 * reserves every spend, signs at most once, delivers, then counts or releases the reservation; a
 * network fee spend also counts when the outcome is `failed`.
 */
export async function guardedSubmission<B, S, R extends { status: SubmissionStatus }>(
  ledger: SendLedger,
  steps: SubmissionSteps<B, S, R>,
): Promise<R> {
  ledger.check(steps.before);
  const { built, spends } = await steps.build();
  const reservation = reserveAll(ledger, spends);
  const outcome = await signAndDeliver(ledger, reservation, steps, built);
  settle(ledger, reservation, outcome.status);
  return outcome;
}
