import type { AssetSpend, SendLedger } from "../domain/send-ledger.js";

export type SubmissionStatus = "confirmed" | "failed" | "expired" | "rejected" | "pending";

export interface SubmissionSteps<B, S, R extends { status: SubmissionStatus }> {
  /** Spends known from the intent (D2 steps 5-6). */
  before: readonly AssetSpend[];
  /** Readiness and build (D2 step 7); returns every spend to reserve (D2 steps 8-9). */
  build(): Promise<{ built: B; spends: readonly AssetSpend[] }>;
  /** Runs steps 11-14 exclusively (XRPL account line); absent: no exclusion. */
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

function runExclusive<B, S, R extends { status: SubmissionStatus }, T>(
  steps: SubmissionSteps<B, S, R>,
  task: () => Promise<T>,
): Promise<T> {
  return steps.exclusive === undefined ? task() : steps.exclusive(task);
}

function settle(ledger: SendLedger, id: string, status: SubmissionStatus): void {
  if (COUNTED.has(status)) ledger.commit(id);
  else ledger.release(id);
}

/**
 * Signs and delivers a reserved submission. A throw before signing completes releases the
 * reservation and is re-raised; once signed nothing raises: any throw becomes `pendingOf(signed)`.
 */
async function signAndDeliver<B, S, R extends { status: SubmissionStatus }>(
  ledger: SendLedger,
  id: string,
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
      ledger.release(id);
      throw error;
    }
    return steps.pendingOf(state.signed.value);
  }
}

/**
 * Runs one submission in the order of design D2: checks the spends known from the intent, builds,
 * reserves every spend, signs at most once, delivers, then counts or releases the reservation.
 */
export async function guardedSubmission<B, S, R extends { status: SubmissionStatus }>(
  ledger: SendLedger,
  steps: SubmissionSteps<B, S, R>,
): Promise<R> {
  ledger.check(steps.before);
  const { built, spends } = await steps.build();
  const id = ledger.reserve(spends);
  const outcome = await signAndDeliver(ledger, id, steps, built);
  settle(ledger, id, outcome.status);
  return outcome;
}
