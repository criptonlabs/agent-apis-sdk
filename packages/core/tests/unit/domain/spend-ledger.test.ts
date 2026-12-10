import { describe, expect, it } from "vite-plus/test";
import { CriptonPaymentError } from "../../../src/domain/errors.js";
import { SpendLedger } from "../../../src/domain/spend-ledger.js";
import { createSharedSessionBudget, type SharedSessionBudget } from "../../../src/index.js";

/** The registered symbol behind which a shared budget carries its joint account. */
const SHARED_BUDGET = Symbol.for("@criptonlabs/agent-apis-core/shared-session-budget");

/** The joint account a ledger calls, as design.md "Contracts" (internal) describes it. */
interface SharedAccount {
  reserve(amount: string): string;
  commit(id: string): void;
  release(id: string): void;
}

function accountOf(budget: SharedSessionBudget): SharedAccount {
  const account = (budget as unknown as Partial<Record<symbol, SharedAccount>>)[SHARED_BUDGET];
  if (account === undefined) throw new Error("shared budget without a joint account");
  return account;
}

function sharedLedger(maxPerCall: string, budget: SharedSessionBudget): SpendLedger {
  return new SpendLedger({ maxPerCall, shared: accountOf(budget) });
}

function codeOf(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (e) {
    if (e instanceof CriptonPaymentError) return e.code;
    throw e;
  }
  return undefined;
}

describe("SpendLedger", () => {
  it("Price above the per-call cap", () => {
    const ledger = new SpendLedger({ maxPerCall: "0.01" });
    expect(codeOf(() => ledger.reserve("0.012"))).toBe("payment-over-cap");
  });

  it("Session budget exhausted", () => {
    const ledger = new SpendLedger({ maxPerCall: "0.012", sessionBudget: "0.03" });
    ledger.commit(ledger.reserve("0.012"));
    ledger.commit(ledger.reserve("0.012"));
    expect(ledger.spent).toBe("0.024");
    expect(codeOf(() => ledger.reserve("0.012"))).toBe("payment-budget-exhausted");
  });

  it("Concurrent calls cannot overspend the budget", () => {
    const ledger = new SpendLedger({ maxPerCall: "0.012", sessionBudget: "0.02" });
    const first = ledger.reserve("0.012");
    expect(typeof first).toBe("string");
    expect(codeOf(() => ledger.reserve("0.012"))).toBe("payment-budget-exhausted");
  });

  it("Price exactly at the cap", () => {
    const ledger = new SpendLedger({ maxPerCall: "0.012" });
    expect(typeof ledger.reserve("0.012")).toBe("string");
  });

  it("spent starts at 0", () => {
    expect(new SpendLedger({ maxPerCall: "1" }).spent).toBe("0");
  });

  it("commit moves the reserved amount to spent", () => {
    const ledger = new SpendLedger({ maxPerCall: "1" });
    ledger.commit(ledger.reserve("0.012"));
    expect(ledger.spent).toBe("0.012");
  });

  it("release frees the reservation so a new reserve passes", () => {
    const ledger = new SpendLedger({ maxPerCall: "0.012", sessionBudget: "0.012" });
    const id = ledger.reserve("0.012");
    expect(codeOf(() => ledger.reserve("0.012"))).toBe("payment-budget-exhausted");
    ledger.release(id);
    expect(ledger.spent).toBe("0");
    expect(typeof ledger.reserve("0.012")).toBe("string");
  });

  it("Per-call cap stays per client", () => {
    const budget = createSharedSessionBudget("1.00");
    const first = sharedLedger("0.009", budget);
    const second = sharedLedger("0.07", budget);
    expect(codeOf(() => first.reserve("0.012"))).toBe("payment-over-cap");
    second.commit(second.reserve("0.012"));
    expect(second.spent).toBe("0.012");
    expect(budget.spent()).toBe("0.012");
    // The refusal took nothing from the joint budget: the exact remainder still fits.
    const third = sharedLedger("1.00", budget);
    expect(typeof third.reserve("0.988")).toBe("string");
  });

  it("Joint spend in nominal units", () => {
    const budget = createSharedSessionBudget("1.00");
    const xrplLedger = sharedLedger("0.07", budget);
    const solanaLedger = sharedLedger("0.07", budget);
    xrplLedger.commit(xrplLedger.reserve("0.012"));
    solanaLedger.commit(solanaLedger.reserve("0.024"));
    expect(budget.spent()).toBe("0.036");
    expect(xrplLedger.spent).toBe("0.012");
    expect(solanaLedger.spent).toBe("0.024");
  });
});
