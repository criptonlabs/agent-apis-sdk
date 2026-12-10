import { CriptonPaymentError } from "./errors.js";
import { add, cmp, sub } from "./money.js";

/**
 * The session account a ledger reserves in after its per-call check: reserving checks the
 * spent and reserved amounts against the limit and updates them in one synchronous step.
 * It carries no errors: `reserve` returns a reservation id, or `undefined` when refused.
 */
export interface SessionAccount {
  reserve(amount: string): string | undefined;
  commit(id: string): void;
  release(id: string): void;
}

/**
 * The per-call cap, plus either the ledger's own session budget or an account shared with other
 * ledgers that holds the joint one; never both, so neither is silently left unenforced.
 */
export type SpendLimits = { maxPerCall: string } & (
  | { sessionBudget?: string; shared?: never }
  | { sessionBudget?: never; shared: SessionAccount }
);

/** Spent and reserved amounts within an optional limit; refused, nothing is reserved. */
export class BudgetAccount implements SessionAccount {
  /** The shared-budget protocol version this account speaks when a shared budget carries it. */
  readonly version = 1;
  private spentTotal = "0";
  private reservedTotal = "0";
  private readonly reservations = new Map<string, string>();
  private counter = 0;

  constructor(private readonly limit?: string) {}

  reserve(amount: string): string | undefined {
    const { limit } = this;
    if (
      limit !== undefined &&
      cmp(add(add(this.spentTotal, this.reservedTotal), amount), limit) > 0
    ) {
      return undefined;
    }
    this.counter += 1;
    const id = `reservation-${this.counter}`;
    this.reservations.set(id, amount);
    this.reservedTotal = add(this.reservedTotal, amount);
    return id;
  }

  commit(id: string): void {
    const amount = this.take(id);
    if (amount === undefined) return;
    this.spentTotal = add(this.spentTotal, amount);
  }

  release(id: string): void {
    this.take(id);
  }

  spent(): string {
    return this.spentTotal;
  }

  private take(id: string): string | undefined {
    const amount = this.reservations.get(id);
    if (amount === undefined) return undefined;
    this.reservations.delete(id);
    this.reservedTotal = sub(this.reservedTotal, amount);
    return amount;
  }
}

/**
 * One client's spend: the per-call cap is checked first, then the amount is reserved in the
 * session account (its own, or one shared with other clients). `spent` is this client's own.
 */
export class SpendLedger {
  private spentTotal = "0";
  private readonly reservations = new Map<string, string>();
  private readonly account: SessionAccount;

  constructor(readonly limits: SpendLimits) {
    this.account = limits.shared ?? new BudgetAccount(limits.sessionBudget);
  }

  reserve(amount: string): string {
    if (cmp(amount, this.limits.maxPerCall) > 0) {
      throw new CriptonPaymentError("payment-over-cap", []);
    }
    const id = this.account.reserve(amount);
    if (id === undefined) throw new CriptonPaymentError("payment-budget-exhausted", []);
    this.reservations.set(id, amount);
    return id;
  }

  commit(id: string): void {
    const amount = this.take(id);
    if (amount === undefined) return;
    this.account.commit(id);
    this.spentTotal = add(this.spentTotal, amount);
  }

  release(id: string): void {
    if (this.take(id) !== undefined) this.account.release(id);
  }

  get spent(): string {
    return this.spentTotal;
  }

  private take(id: string): string | undefined {
    const amount = this.reservations.get(id);
    if (amount !== undefined) this.reservations.delete(id);
    return amount;
  }
}
