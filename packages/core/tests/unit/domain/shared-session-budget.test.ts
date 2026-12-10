import { describe, expect, it, vi } from "vite-plus/test";
import { z } from "zod";
import { CriptonPaymentError, CriptonValidationError } from "../../../src/domain/errors.js";
import { add, cmp, sub } from "../../../src/domain/money.js";
import {
  ApiClient,
  createSharedSessionBudget,
  type SharedSessionBudget,
} from "../../../src/index.js";
import { FakePayer } from "../../support/fake-payer.js";
import { FakeTransport } from "../../support/fake-transport.js";
import { challenge, paid, xrplOption } from "../../support/x402-fixtures.js";

const descriptor = { network: "xrpl", productToken: "agent-apis-xrpl/0.1.0" };
const schema = z.object({ fee: z.object({ standard: z.string() }) });

/** The registered symbol behind which a shared budget carries its joint account. */
const SHARED_BUDGET = Symbol.for("@criptonlabs/agent-apis-core/shared-session-budget");

/**
 * A joint account written by hand, as another copy of the core would make it (design.md
 * "Contracts"): `reserve` returns `undefined` when the joint limit would be passed, never throws.
 */
class HandMadeAccount {
  private spentTotal = "0";
  private reservedTotal = "0";
  private readonly reservations = new Map<string, string>();
  private counter = 0;

  constructor(
    readonly version: number,
    private readonly limit: string,
  ) {}

  reserve(amount: string): string | undefined {
    if (cmp(add(add(this.spentTotal, this.reservedTotal), amount), this.limit) > 0) {
      return undefined;
    }
    this.counter += 1;
    const id = `hand-made-${this.counter}`;
    this.reservations.set(id, amount);
    this.reservedTotal = add(this.reservedTotal, amount);
    return id;
  }

  commit(id: string): void {
    const amount = this.take(id);
    if (amount !== undefined) this.spentTotal = add(this.spentTotal, amount);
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

/** A shared budget built without `createSharedSessionBudget`, under the registered symbol. */
function handMadeBudget(limit: string, version: number): SharedSessionBudget {
  const account = new HandMadeAccount(version, limit);
  const budget = { limit, spent: () => account.spent(), [SHARED_BUDGET]: account };
  return budget;
}

const signatureRequests = (fake: FakeTransport) =>
  fake.requests.filter((r) => "payment-signature" in r.headers);

function sharedClient(fake: FakeTransport, budget: SharedSessionBudget): ApiClient {
  return new ApiClient(descriptor, {
    tier: "pro",
    transport: fake.transport,
    wallet: new FakePayer(),
    payment: { maxPerCall: "0.07", sessionBudget: budget },
  });
}

/**
 * Pays `0.012` from a statically imported client sharing `budget`, then asks for a second
 * `0.012`, which the budget refuses: the refusal must be this module's error, never signed.
 */
async function expectRefusedSecondPayment(budget: SharedSessionBudget): Promise<void> {
  const fake = new FakeTransport().respondWith((request) =>
    "payment-signature" in request.headers ? paid() : challenge(xrplOption("0.012")),
  );
  const client = sharedClient(fake, budget);
  await client.request({ route: "fee", schema });
  expect(budget.spent(), "the first payment is counted in the budget").toBe("0.012");
  expect(client.spent()).toBe("0.012");

  const refusal = await client.request({ route: "fee", schema }).catch((e: unknown) => e);

  expect(refusal, "this module's error class").toBeInstanceOf(CriptonPaymentError);
  expect(refusal).toMatchObject({ code: "payment-budget-exhausted" });
  expect(signatureRequests(fake), "no PAYMENT-SIGNATURE for the refusal").toHaveLength(1);
  expect(budget.spent()).toBe("0.012");
}

function errorOf(fn: () => unknown): unknown {
  try {
    fn();
  } catch (e) {
    return e;
  }
  return undefined;
}

describe("shared session budget", () => {
  it("Shared budget limit that is not a decimal", () => {
    const error = errorOf(() => createSharedSessionBudget("1e-2"));
    expect(error).toBeInstanceOf(CriptonValidationError);
    expect(error).toMatchObject({ code: "invalid-input", field: "sessionBudget" });
  });

  it("Session budget object that is not shared budget", () => {
    const fake = new FakeTransport();
    const notShared = { limit: "1.00" } as unknown as SharedSessionBudget;
    const error = errorOf(() => sharedClient(fake, notShared));
    expect(error).toBeInstanceOf(CriptonValidationError);
    expect(error).toMatchObject({ code: "invalid-input", field: "payment.sessionBudget" });
    expect(fake.requests).toHaveLength(0);
  });

  it("Budget made by another core copy", async () => {
    await expectRefusedSecondPayment(handMadeBudget("0.019", 1));

    vi.resetModules();
    const copy = await import("../../../src/index.js");
    expect(copy.ApiClient, "a real second copy of the core").not.toBe(ApiClient);
    await expectRefusedSecondPayment(copy.createSharedSessionBudget("0.019"));
  });

  it("Shared budget with a limit that is not a decimal", () => {
    const fake = new FakeTransport();
    const error = errorOf(() => sharedClient(fake, handMadeBudget("1e-2", 1)));
    expect(error).toBeInstanceOf(CriptonValidationError);
    expect(error).toMatchObject({ code: "invalid-input", field: "payment.sessionBudget" });
    expect(fake.requests).toHaveLength(0);
  });

  it("Shared budget account of another protocol version", () => {
    const fake = new FakeTransport();
    const error = errorOf(() => sharedClient(fake, handMadeBudget("1.00", 2)));
    expect(error).toBeInstanceOf(CriptonValidationError);
    expect(error).toMatchObject({ code: "invalid-input", field: "payment.sessionBudget" });
    expect(fake.requests).toHaveLength(0);
  });
});
