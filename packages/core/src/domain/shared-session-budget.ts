import { assertDecimal } from "./decimal.js";
import { isDecimal } from "./money.js";
import { BudgetAccount, type SessionAccount } from "./spend-ledger.js";

/**
 * The registered symbol behind which a shared budget carries its joint account. Registered
 * (`Symbol.for`), so a budget made by one copy of the core works with a client of another copy.
 */
export const SHARED_SESSION_BUDGET = Symbol.for(
  "@criptonlabs/agent-apis-core/shared-session-budget",
);

/** The only shared-budget protocol version this core speaks. */
const PROTOCOL_VERSION = 1;

/** A session budget that clients share when it is their `payment.sessionBudget`. */
export interface SharedSessionBudget {
  /** The joint limit, a decimal string as given. */
  readonly limit: string;
  /** What every client sharing it has committed, in decimal asset units. */
  spent(): string;
}

/**
 * The joint account behind the registered symbol, protocol version 1: `reserve` returns a
 * reservation id, or `undefined` when the joint limit would be passed; it never throws, so a
 * refusal becomes an error of the client's own core copy.
 */
export interface SharedAccount extends SessionAccount {
  readonly version: typeof PROTOCOL_VERSION;
  spent(): string;
}

/** A shared budget as the core reads it: the public shape plus the joint account. */
type BrandedBudget = SharedSessionBudget & { readonly [SHARED_SESSION_BUDGET]: SharedAccount };

/**
 * A joint session budget: every client sharing it checks its own `maxPerCall`, then the joint
 * spend and reservations against `limit`, in decimal asset units (1 RLUSD = 1 USDC = 1 EURC).
 */
export function createSharedSessionBudget(limit: string): SharedSessionBudget {
  const checked = assertDecimal("sessionBudget", limit);
  const account = new BudgetAccount(checked);
  const budget: BrandedBudget = {
    limit: checked,
    spent: () => account.spent(),
    [SHARED_SESSION_BUDGET]: account,
  };
  return Object.freeze(budget);
}

function isAccount(value: unknown): value is SharedAccount {
  if (typeof value !== "object" || value === null) return false;
  const { version, reserve, commit, release, spent } = value as Partial<
    Record<keyof SharedAccount, unknown>
  >;
  const methods = [reserve, commit, release, spent];
  return version === PROTOCOL_VERSION && methods.every((m) => typeof m === "function");
}

/**
 * The joint account of a shared budget of protocol version 1 whose `limit` is a positive decimal
 * string, recognized by the registered symbol, never by class; `undefined` for any other value.
 */
export function sharedAccountOf(value: unknown): SharedAccount | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const { limit } = value as Partial<SharedSessionBudget>;
  const account: unknown = (value as Partial<Record<symbol, unknown>>)[SHARED_SESSION_BUDGET];
  return isDecimal(limit) && isAccount(account) ? account : undefined;
}
