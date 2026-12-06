import { describe, expect, it } from "vite-plus/test";
import {
  CriptonNetworkError,
  CriptonPaymentError,
  CriptonRefusalError,
} from "../../../src/domain/errors.js";
import * as core from "../../../src/index.js";

// Local copies of the contract types (core part), kept identical.
interface AssetSpend {
  asset: string;
  amount: string;
  maxAmount: string | undefined;
  counted: boolean;
  /** A network fee: also counted when the outcome is `failed`. */
  networkFee?: true;
}
type SubmissionStatus = "confirmed" | "failed" | "expired" | "rejected" | "pending";
interface SubmissionSteps<B, S, R extends { status: SubmissionStatus }> {
  before: readonly AssetSpend[];
  build(): Promise<{ built: B; spends: readonly AssetSpend[] }>;
  exclusive?<T>(task: () => Promise<T>): Promise<T>;
  sign(built: B): Promise<S>;
  deliver(signed: S): Promise<R>;
  pendingOf(signed: S): R;
}

type Ledger = InstanceType<typeof core.SendLedger>;
interface Outcome {
  status: SubmissionStatus;
  id: string;
}
interface Calls {
  build: number;
  sign: number;
  deliver: number;
}
interface StepOptions {
  before: readonly AssetSpend[];
  /** Spends the build step reports; defaults to `before`. */
  spends?: readonly AssetSpend[];
  status?: SubmissionStatus;
  buildError?: unknown;
  signError?: unknown;
  deliverError?: unknown;
  /** Awaited inside the build step before it returns. */
  arrive?: () => Promise<void>;
  /** Passed through as the steps' `exclusive`; absent: no exclusion. */
  exclusive?: <T>(task: () => Promise<T>) => Promise<T>;
  calls?: Calls;
}

const SIGNED_ID = "4F1E4B4D8B9C0E7A2D3C6B5A49382716F5E4D3C2B1A09F8E7D6C5B4A39281706";
const MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const USD = "USD.rvYAfWj5gh67oV6fW32ZzP3Aw4Eubs59B";
const RLUSD = "524C555344000000000000000000000000000000.rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De";

class NotReadyRefusal extends CriptonRefusalError {
  readonly code = "payment-not-ready";
}

function spend(asset: string, amount: string, maxAmount: string | undefined): AssetSpend {
  return { asset, amount, maxAmount, counted: true };
}

/** A network fee spend of `amount` XRP, capped at `maxAmount`. */
function networkFee(amount: string, maxAmount: string): AssetSpend {
  return { asset: "XRP", amount, maxAmount, counted: true, networkFee: true };
}

function newCalls(): Calls {
  return { build: 0, sign: 0, deliver: 0 };
}

/** In-test steps that count each call; `sign` returns `SIGNED_ID`, `deliver` the given status. */
function steps(options: StepOptions): SubmissionSteps<string, string, Outcome> {
  const calls = options.calls ?? newCalls();
  return {
    ...(options.exclusive === undefined ? {} : { exclusive: options.exclusive }),
    before: options.before,
    async build() {
      calls.build += 1;
      if (options.buildError !== undefined) throw options.buildError;
      await options.arrive?.();
      return { built: "built", spends: options.spends ?? options.before };
    },
    async sign() {
      calls.sign += 1;
      if (options.signError !== undefined) throw options.signError;
      return SIGNED_ID;
    },
    async deliver(signed) {
      calls.deliver += 1;
      if (options.deliverError !== undefined) throw options.deliverError;
      return { status: options.status ?? "confirmed", id: signed };
    },
    pendingOf(signed) {
      return { status: "pending", id: signed };
    },
  };
}

/** Resolves every arrival together once `count` callers have arrived. */
function barrier(count: number): () => Promise<void> {
  let arrived = 0;
  let open: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  return () => {
    arrived += 1;
    if (arrived === count) open();
    return gate;
  };
}

function requireApi(): void {
  expect(typeof core.SendLedger, "SendLedger is exported by the core").toBe("function");
  expect(typeof core.guardedSubmission, "guardedSubmission is exported by the core").toBe(
    "function",
  );
}

function run(ledger: Ledger, options: StepOptions): Promise<Outcome> {
  return core.guardedSubmission(ledger, steps(options));
}

/** What the submission raised (undefined when it returned). */
async function raisedBy(ledger: Ledger, options: StepOptions): Promise<unknown> {
  return run(ledger, options).then(
    () => undefined,
    (error: unknown) => error,
  );
}

function expectPaymentError(error: unknown, code: string, reason?: string): void {
  expect(error).toBeInstanceOf(CriptonPaymentError);
  expect(error).toMatchObject(reason === undefined ? { code } : { code, reason });
}

function counted(ledger: Ledger, asset: string): string {
  return ledger.spent()[asset] ?? "0";
}

/** A reservation of the whole budget of `asset` succeeds only if nothing else holds any of it. */
function expectBudgetFree(ledger: Ledger, asset: string, budget: string): void {
  expect(() => ledger.reserve([spend(asset, budget, budget)])).not.toThrow();
}

describe("guarded submission: per-payment maximum", () => {
  it("Amount above the per-payment maximum", async () => {
    requireApi();
    const calls = newCalls();
    const error = await raisedBy(new core.SendLedger(), {
      before: [spend("XRP", "10", "5")],
      calls,
    });
    expectPaymentError(error, "payment-over-cap");
    expect(calls.build, "the build step was not called").toBe(0);
    expect(calls.sign, "nothing was signed").toBe(0);
  });

  it("Asset without a maximum", async () => {
    requireApi();
    const max: Readonly<Record<string, string>> = { SOL: "0.5" };
    const calls = newCalls();
    const error = await raisedBy(new core.SendLedger(), {
      before: [spend(MINT, "1", max[MINT])],
      calls,
    });
    expectPaymentError(error, "payment-over-cap", "asset_not_listed");
    expect(calls.build, "the build step was not called").toBe(0);
    expect(calls.sign, "nothing was signed").toBe(0);
  });

  it("Amount equal to the maximum", async () => {
    requireApi();
    const calls = newCalls();
    await run(new core.SendLedger(), { before: [spend("SOL", "0.5", "0.5")], calls });
    expect(calls.sign, "the transaction is signed once").toBe(1);
  });

  it("Spend known only after the build above its maximum", async () => {
    requireApi();
    // Budget added only to observe reservations; the spend fits it, so the outcome is the cap's.
    const ledger = new core.SendLedger({ [USD]: "1.40794" });
    const calls = newCalls();
    const error = await raisedBy(ledger, {
      before: [],
      spends: [spend(USD, "1.40794", "1.4")],
      calls,
    });
    expectPaymentError(error, "payment-over-cap");
    expect(calls.sign, "nothing was signed").toBe(0);
    expectBudgetFree(ledger, USD, "1.40794");
  });
});

describe("guarded submission: session send budget", () => {
  it("Budget spent refuses before the build", async () => {
    requireApi();
    const ledger = new core.SendLedger({ XRP: "30" });
    ledger.commit(ledger.reserve([spend("XRP", "25", "25")]));
    const calls = newCalls();
    const error = await raisedBy(ledger, { before: [spend("XRP", "10", "25")], calls });
    expectPaymentError(error, "payment-budget-exhausted");
    expect(calls.build, "the build step was not called").toBe(0);
    expect(calls.sign, "nothing was signed").toBe(0);
  });

  it("Budget refuses a spend known after the build", async () => {
    requireApi();
    const ledger = new core.SendLedger({ [USD]: "1" });
    const calls = newCalls();
    const error = await raisedBy(ledger, {
      before: [],
      spends: [spend(USD, "1.40794", "2")],
      calls,
    });
    expectPaymentError(error, "payment-budget-exhausted");
    expect(calls.sign, "nothing was signed").toBe(0);
  });

  it("Concurrent submissions cannot overspend the budget", async () => {
    requireApi();
    const ledger = new core.SendLedger({ SOL: "0.5" });
    const calls = newCalls();
    // Both build steps resolve together, after both submissions passed their pre-build checks.
    const arrive = barrier(2);
    const options = { before: [spend("SOL", "0.3", "0.5")], arrive, calls };
    const results = await Promise.allSettled([run(ledger, options), run(ledger, options)]);
    expect(calls.build, "both build steps succeeded").toBe(2);
    expect(calls.sign, "exactly one transaction is signed").toBe(1);
    const refused = results.filter((r) => r.status === "rejected");
    expect(refused).toHaveLength(1);
    expectPaymentError((refused[0] as PromiseRejectedResult).reason, "payment-budget-exhausted");
  });

  it("Asset missing from the budget", async () => {
    requireApi();
    const error = await raisedBy(new core.SendLedger({ XRP: "30" }), {
      before: [spend(RLUSD, "1", "10")],
    });
    expectPaymentError(error, "payment-over-cap", "asset_not_listed");
  });
});

describe("guarded submission: what counts toward the send budget", () => {
  it("Confirmed submission counts", async () => {
    requireApi();
    const ledger = new core.SendLedger({ XRP: "30" });
    await run(ledger, { before: [spend("XRP", "10", "25")], status: "confirmed" });
    expect(counted(ledger, "XRP")).toBe("10");
  });

  it("Pending submission counts", async () => {
    requireApi();
    const ledger = new core.SendLedger({ SOL: "0.5" });
    await run(ledger, { before: [spend("SOL", "0.3", "0.5")], status: "pending" });
    expect(counted(ledger, "SOL")).toBe("0.3");
  });

  it("Expired submission is released", async () => {
    requireApi();
    const ledger = new core.SendLedger({ XRP: "30" });
    await run(ledger, { before: [spend("XRP", "10", "25")], status: "expired" });
    expect(counted(ledger, "XRP")).toBe("0");
    expectBudgetFree(ledger, "XRP", "30");
  });

  it("Failed signing is released", async () => {
    requireApi();
    const ledger = new core.SendLedger({ XRP: "30" });
    const signError = new Error("signing failed");
    const error = await raisedBy(ledger, { before: [spend("XRP", "10", "25")], signError });
    expect(error, "it raises the signing error").toBe(signError);
    expect(counted(ledger, "XRP")).toBe("0");
    expectBudgetFree(ledger, "XRP", "30");
  });

  it("Refusal of the exclusive step is released", async () => {
    requireApi();
    const ledger = new core.SendLedger({ XRP: "30" });
    const busy = new CriptonPaymentError("payment-busy", []);
    const calls = newCalls();
    const error = await raisedBy(ledger, {
      before: [spend("XRP", "10", "25")],
      exclusive: () => Promise.reject(busy),
      calls,
    });
    expect(error, "it raises the exclusive step's refusal").toBe(busy);
    expect(calls.sign, "the signing step was not called").toBe(0);
    expect(counted(ledger, "XRP")).toBe("0");
    expectBudgetFree(ledger, "XRP", "30");
  });

  it("Network fee of a failed submission counts", async () => {
    requireApi();
    const ledger = new core.SendLedger({ XRP: "30" });
    const payment = spend("XRP", "10", "25");
    await run(ledger, {
      before: [payment],
      spends: [payment, networkFee("0.000012", "2")],
      status: "failed",
    });
    expect(counted(ledger, "XRP")).toBe("0.000012");
  });

  it("Network fee of an expired submission is released", async () => {
    requireApi();
    const ledger = new core.SendLedger({ XRP: "30" });
    const payment = spend("XRP", "10", "25");
    await run(ledger, {
      before: [payment],
      spends: [payment, networkFee("0.000012", "2")],
      status: "expired",
    });
    expect(counted(ledger, "XRP")).toBe("0");
    expectBudgetFree(ledger, "XRP", "30");
  });

  it("Network fee of a rejected submission is released", async () => {
    requireApi();
    const ledger = new core.SendLedger({ XRP: "30" });
    const payment = spend("XRP", "10", "25");
    await run(ledger, {
      before: [payment],
      spends: [payment, networkFee("0.000012", "2")],
      status: "rejected",
    });
    expect(counted(ledger, "XRP")).toBe("0");
    expectBudgetFree(ledger, "XRP", "30");
  });

  it("Network fee released when signing fails", async () => {
    requireApi();
    const ledger = new core.SendLedger({ XRP: "30" });
    const payment = spend("XRP", "10", "25");
    const signError = new Error("signing failed");
    const error = await raisedBy(ledger, {
      before: [payment],
      spends: [payment, networkFee("0.000012", "2")],
      signError,
    });
    expect(error, "it raises the signing error").toBe(signError);
    expect(counted(ledger, "XRP")).toBe("0");
    expectBudgetFree(ledger, "XRP", "30");
  });
});

describe("guarded submission: signs at most once", () => {
  it("One signature per submission", async () => {
    requireApi();
    const calls = newCalls();
    await run(new core.SendLedger(), {
      before: [spend("SOL", "0.3", "0.5")],
      status: "pending",
      calls,
    });
    expect(calls.sign, "the signing step was called exactly once").toBe(1);
  });

  it("Error after signing becomes pending", async () => {
    requireApi();
    const calls = newCalls();
    const outcome = await run(new core.SendLedger(), {
      before: [spend("SOL", "0.3", "0.5")],
      deliverError: new CriptonNetworkError("network-error", "connection reset"),
      calls,
    });
    expect(outcome).toEqual({ status: "pending", id: SIGNED_ID });
    expect(calls.sign, "the signing step was called exactly once").toBe(1);
  });

  it("Refusal in the build signs nothing", async () => {
    requireApi();
    // Budget added only to observe reservations; the spend fits it, so the build still runs.
    const ledger = new core.SendLedger({ XRP: "10" });
    const refusal = new NotReadyRefusal("payment not ready");
    const calls = newCalls();
    const error = await raisedBy(ledger, {
      before: [spend("XRP", "10", "25")],
      buildError: refusal,
      calls,
    });
    expect(error, "it raises the build refusal").toBe(refusal);
    expect(calls.sign, "the signing step was not called").toBe(0);
    expectBudgetFree(ledger, "XRP", "10");
  });
});
