import { describe, expect, it } from "vite-plus/test";
import { z } from "zod";
import {
  CriptonNetworkError,
  CriptonPaymentError,
  CriptonProblemError,
  CriptonResponseError,
} from "../../../src/domain/errors.js";
import { ApiClient } from "../../../src/infrastructure/http/api-client.js";
import { createSharedSessionBudget, type SharedSessionBudget } from "../../../src/index.js";
import type { PaymentOption } from "../../../src/domain/payment-option.js";
import { FakePayer } from "../../support/fake-payer.js";
import { FakeTransport, type ScriptedResponse } from "../../support/fake-transport.js";
import {
  FEE_URL,
  PAY_TO,
  PAYER,
  RLUSD_HEX,
  TX_HASH,
  challenge,
  feeBody,
  paid,
  problem,
  xrplOption,
} from "../../support/x402-fixtures.js";

const descriptor = { network: "xrpl", productToken: "agent-apis-xrpl/0.1.0" };
const schema = z.object({
  fee: z.object({ standard: z.string() }),
  meta: z.object({ stale: z.boolean() }),
});

function setup(
  fake: FakeTransport,
  payer: FakePayer,
  limits: { maxPerCall: string; sessionBudget?: string },
) {
  return new ApiClient(descriptor, {
    tier: "pro",
    transport: fake.transport,
    wallet: payer,
    payment: limits,
  });
}
const call = (client: ApiClient) => client.request({ route: "fee", schema });
const signatureRequests = (fake: FakeTransport) =>
  fake.requests.filter((r) => "payment-signature" in r.headers);
/** One macrotask turn: every continuation that can run without the pending paid retry has run. */
const nextTurn = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Two paid calls started at once; the first paid retry stays pending until the test releases it. */
async function twoCallsWithPendingRetry(payer: FakePayer) {
  const fake = new FakeTransport()
    .respond(challenge(xrplOption()))
    .respond(challenge(xrplOption()));
  const firstRetry = fake.defer();
  fake.respond(paid());
  const client = setup(fake, payer, { maxPerCall: "0.05" });
  const calls = Promise.allSettled([call(client), call(client)]);
  await firstRetry.reached;
  await nextTurn();
  return { fake, client, firstRetry, calls };
}

describe("x402 flow", () => {
  it("Paid tier without payment configuration", async () => {
    const fake = new FakeTransport().respond(challenge(xrplOption()));
    const client = new ApiClient(descriptor, { tier: "pro", transport: fake.transport });
    const error = await call(client).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CriptonPaymentError);
    expect(error).toMatchObject({ code: "payment-disabled" });
    expect((error as CriptonPaymentError).options).toEqual([
      { network: "xrpl:0", asset: RLUSD_HEX, amount: "0.012", payTo: PAY_TO },
    ]);
    expect(fake.requests).toHaveLength(1);
    expect(signatureRequests(fake)).toHaveLength(0);
  });

  it("Paid route served free while payments are off", async () => {
    const fake = new FakeTransport().respond({ body: feeBody });
    const payer = new FakePayer();
    const client = setup(fake, payer, { maxPerCall: "0.05" });
    const result = await call(client);
    expect(result.data.fee.standard).toBe("10");
    expect(result.receipt).toBeNull();
    expect(payer.signed).toHaveLength(0);
    expect(client.spent()).toBe("0");
  });

  it("No acceptable option", async () => {
    const fake = new FakeTransport().respond(challenge(xrplOption()));
    const payer = new FakePayer({ selectOption: () => null });
    const client = setup(fake, payer, { maxPerCall: "0.05" });
    const error = await call(client).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CriptonPaymentError);
    expect(error).toMatchObject({ code: "no-supported-payment-option" });
    expect(payer.signed).toHaveLength(0);
  });

  it("Price above the per-call cap", async () => {
    const fake = new FakeTransport().respond(challenge(xrplOption("0.012")));
    const payer = new FakePayer();
    const client = setup(fake, payer, { maxPerCall: "0.01" });
    const error = await call(client).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CriptonPaymentError);
    expect(error).toMatchObject({ code: "payment-over-cap" });
    expect(payer.signed).toHaveLength(0);
    expect(signatureRequests(fake)).toHaveLength(0);
  });

  it("Session budget exhausted", async () => {
    const fake = new FakeTransport()
      .respond(challenge(xrplOption()))
      .respond(paid())
      .respond(challenge(xrplOption()))
      .respond(paid())
      .respond(challenge(xrplOption()));
    const payer = new FakePayer();
    const client = setup(fake, payer, { maxPerCall: "0.05", sessionBudget: "0.03" });
    await call(client);
    await call(client);
    expect(client.spent()).toBe("0.024");
    const error = await call(client).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CriptonPaymentError);
    expect(error).toMatchObject({ code: "payment-budget-exhausted" });
    expect(payer.signed).toHaveLength(2);
  });

  it("Concurrent calls cannot overspend the budget", async () => {
    const fake = new FakeTransport().respondWith((request) =>
      "payment-signature" in request.headers ? paid() : challenge(xrplOption()),
    );
    const payer = new FakePayer({ delayMs: 20 });
    const client = setup(fake, payer, { maxPerCall: "0.05", sessionBudget: "0.02" });
    const results = await Promise.allSettled([call(client), call(client)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(rejected).toHaveLength(1);
    expect(rejected[0]?.reason).toBeInstanceOf(CriptonPaymentError);
    expect(rejected[0]?.reason).toMatchObject({ code: "payment-budget-exhausted" });
    expect(payer.signed).toHaveLength(1);
  });

  it("Price exactly at the cap", async () => {
    const fake = new FakeTransport().respond(challenge(xrplOption("0.012"))).respond(paid());
    const payer = new FakePayer();
    const client = setup(fake, payer, { maxPerCall: "0.012" });
    await call(client);
    expect(payer.signed).toHaveLength(1);
    expect(client.spent()).toBe("0.012");
  });

  it("Successful paid call", async () => {
    const fake = new FakeTransport().respond(challenge(xrplOption())).respond(paid());
    const payer = new FakePayer();
    const client = setup(fake, payer, { maxPerCall: "0.05" });
    const result = await call(client);
    expect(result.data.fee.standard).toBe("10");
    expect(result.receipt).toEqual({
      transaction: TX_HASH,
      network: "xrpl:0",
      asset: RLUSD_HEX,
      amount: "0.012",
      payer: PAYER,
    });
    expect(client.spent()).toBe("0.012");
    expect(fake.requests).toHaveLength(2);
    expect(fake.requests[0]?.headers["payment-signature"]).toBeUndefined();
    expect(fake.requests[1]?.url).toBe(FEE_URL);
    expect(fake.requests[1]?.headers["payment-signature"]).toBe("fake-signature");
  });

  it("Settled payment with an invalid response body", async () => {
    const fake = new FakeTransport()
      .respond(challenge(xrplOption("0.012")))
      .respond({ ...paid(), body: { unexpected: true } });
    const client = setup(fake, new FakePayer(), { maxPerCall: "0.05" });
    const error = await call(client).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CriptonResponseError);
    expect(error).toMatchObject({ code: "invalid-response" });
    expect(client.spent()).toBe("0.012");
  });

  it("Settlement failed", async () => {
    const fake = new FakeTransport()
      .respond(challenge(xrplOption("0.012")))
      .respond(problem("payment-settlement-failed", 402));
    const client = setup(fake, new FakePayer(), { maxPerCall: "0.05" });
    const error = await call(client).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CriptonProblemError);
    expect(error).toMatchObject({ code: "payment-settlement-failed", status: 402 });
    expect(fake.requests).toHaveLength(2);
    expect(client.spent()).toBe("0.012");
  });

  it("Payer limit reached", async () => {
    const fake = new FakeTransport()
      .respond(challenge(xrplOption()))
      .respond(problem("payer-limit-reached", 429, { "Retry-After": "3600" }));
    const client = setup(fake, new FakePayer(), { maxPerCall: "0.05" });
    const error = await call(client).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CriptonProblemError);
    expect(error).toMatchObject({ code: "payer-limit-reached", retryAfterSeconds: 3600 });
  });

  it("Payer blocked", async () => {
    const fake = new FakeTransport()
      .respond(challenge(xrplOption()))
      .respond(problem("payer-blocked", 403));
    const client = setup(fake, new FakePayer(), { maxPerCall: "0.05" });
    const error = await call(client).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CriptonProblemError);
    expect(error).toMatchObject({ code: "payer-blocked", status: 403 });
  });

  it("Second payment waits for the first paid retry", async () => {
    const payer = new FakePayer({ exclusive: true });
    const { firstRetry, calls } = await twoCallsWithPendingRetry(payer);
    payer.log.push("release");
    firstRetry.release(paid());
    const [first, second] = await calls;
    expect(payer.log).toEqual(["sign", "release", "sign"]);
    expect(first.status === "fulfilled" && first.value.data.fee.standard).toBe("10");
    expect(second.status === "fulfilled" && second.value.data.fee.standard).toBe("10");
  });

  it("A failed payment releases the next one", async () => {
    const payer = new FakePayer({ exclusive: true });
    const { firstRetry, calls } = await twoCallsWithPendingRetry(payer);
    payer.log.push("release");
    firstRetry.release(problem("payment-settlement-failed", 402));
    const [first, second] = await calls;
    expect(first.status).toBe("rejected");
    const error = first.status === "rejected" ? first.reason : undefined;
    expect(error).toBeInstanceOf(CriptonProblemError);
    expect(error).toMatchObject({ code: "payment-settlement-failed", status: 402 });
    expect(payer.log).toEqual(["sign", "release", "sign"]);
    expect(second.status === "fulfilled" && second.value.data.fee.standard).toBe("10");
  });

  it("A signing error releases the next one", async () => {
    // A kit error passes through the client unchanged, so the call raises this very error.
    const signingError = new CriptonNetworkError("network-error", "XRPL server unreachable");
    const payer = new FakePayer({ exclusive: true, signingErrors: [signingError] });
    const fake = new FakeTransport()
      .respond(challenge(xrplOption()))
      .respond(challenge(xrplOption()))
      .respond(paid());
    const client = setup(fake, payer, { maxPerCall: "0.05" });
    const [first, second] = await Promise.allSettled([call(client), call(client)]);
    expect(first.status === "rejected" && first.reason).toBe(signingError);
    expect(payer.log).toEqual(["sign", "sign"]);
    expect(payer.signed).toHaveLength(1);
    expect(second.status === "fulfilled" && second.value.data.fee.standard).toBe("10");
  });

  it("A paid retry without an answer releases the next one", async () => {
    const payer = new FakePayer({ exclusive: true });
    const fake = new FakeTransport()
      .respond(challenge(xrplOption()))
      .respond(challenge(xrplOption()))
      .reject(new TypeError("fetch failed"))
      .respond(paid());
    const client = setup(fake, payer, { maxPerCall: "0.05" });
    const [first, second] = await Promise.allSettled([call(client), call(client)]);
    expect(first.status).toBe("rejected");
    const error = first.status === "rejected" ? first.reason : undefined;
    expect(error).toBeInstanceOf(CriptonPaymentError);
    expect(error).toMatchObject({ code: "payment-outcome-unknown" });
    expect(payer.signed).toHaveLength(2);
    expect(second.status === "fulfilled" && second.value.data.fee.standard).toBe("10");
  });

  it("A refused payment signs nothing", async () => {
    const payer = new FakePayer({ refuseStart: true });
    const fake = new FakeTransport().respond(challenge(xrplOption())).respond(paid());
    const client = setup(fake, payer, { maxPerCall: "0.05" });
    const error = await call(client).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CriptonPaymentError);
    expect(error).toMatchObject({ code: "payment-busy" });
    expect(payer.log).toEqual([]);
    expect(payer.signed).toHaveLength(0);
    expect(fake.requests).toHaveLength(1);
    expect(client.spent()).toBe("0");
  });

  it("Payers without exclusive payments are not serialized", async () => {
    const payer = new FakePayer();
    expect(payer.exclusive).toBeUndefined();
    const { firstRetry, calls } = await twoCallsWithPendingRetry(payer);
    payer.log.push("release");
    firstRetry.release(paid());
    const [first, second] = await calls;
    expect(payer.log).toEqual(["sign", "sign", "release"]);
    expect(first.status).toBe("fulfilled");
    expect(second.status).toBe("fulfilled");
  });

  it("Secret absent from errors", async () => {
    const secret = crypto.randomUUID();
    const errors: unknown[] = [];
    const scenarios: Array<{
      script: (fake: FakeTransport) => void;
      payer: FakePayer;
      limits: { maxPerCall: string };
    }> = [
      {
        script: (f) => void f.respond(challenge(xrplOption())),
        payer: new FakePayer({ secret, selectOption: () => null }),
        limits: { maxPerCall: "0.05" },
      },
      {
        script: (f) => void f.respond(challenge(xrplOption())),
        payer: new FakePayer({ secret }),
        limits: { maxPerCall: "0.01" },
      },
      {
        script: (f) =>
          void f
            .respond(challenge(xrplOption()))
            .respond(problem("payment-settlement-failed", 402)),
        payer: new FakePayer({ secret }),
        limits: { maxPerCall: "0.05" },
      },
      {
        script: (f) =>
          void f.respond(challenge(xrplOption())).respond(problem("payer-blocked", 403)),
        payer: new FakePayer({ secret }),
        limits: { maxPerCall: "0.05" },
      },
    ];
    for (const scenario of scenarios) {
      const fake = new FakeTransport();
      scenario.script(fake);
      errors.push(
        await call(setup(fake, scenario.payer, scenario.limits)).catch((e: unknown) => e),
      );
    }
    expect(errors).toHaveLength(4);
    expect(errors[0]).toBeInstanceOf(CriptonPaymentError);
    expect(errors[1]).toBeInstanceOf(CriptonPaymentError);
    expect(errors[2]).toBeInstanceOf(CriptonProblemError);
    expect(errors[3]).toBeInstanceOf(CriptonProblemError);
    for (const error of errors) {
      expect(error).toBeInstanceOf(Error);
      expect(JSON.stringify(error)).not.toContain(secret);
      expect((error as Error).message).not.toContain(secret);
    }
  });
});

/** A 402 challenge offering every option of `accepts`, in that order. */
function challengeOf(accepts: readonly PaymentOption[]): ScriptedResponse {
  const required = {
    x402Version: 2,
    resource: {
      url: FEE_URL,
      description: "Current XRPL fee tiers.",
      mimeType: "application/json",
    },
    accepts,
  };
  const header = Buffer.from(JSON.stringify(required)).toString("base64");
  return { ...problem("payment-required", 402, { "PAYMENT-REQUIRED": header }) };
}

describe("x402 flow: a signed per-call payment counts unless refused", () => {
  it("Paid retry answered with a server error counts", async () => {
    const fake = new FakeTransport()
      .respond(challenge(xrplOption("0.012")))
      .respond({ status: 502, headers: { "content-type": "text/html" }, body: "<html>502</html>" });
    const client = setup(fake, new FakePayer(), { maxPerCall: "0.05", sessionBudget: "0.05" });
    await expect(call(client)).rejects.toMatchObject({ code: "unexpected-status", status: 502 });
    expect(client.spent()).toBe("0.012");
    expect(fake.requests).toHaveLength(2);
  });

  it("Paid retry answered without a receipt counts", async () => {
    const fake = new FakeTransport()
      .respond(challenge(xrplOption("0.012")))
      .respond({ status: 200, body: feeBody });
    const client = setup(fake, new FakePayer(), { maxPerCall: "0.05" });
    const result = await call(client);
    expect(result.data.fee.standard).toBe("10");
    expect(result.receipt).toBeNull();
    expect(client.spent()).toBe("0.012");
  });

  it("Definitive refusal after signing releases the spend", async () => {
    const fake = new FakeTransport()
      .respond(challenge(xrplOption("0.012")))
      .respond(problem("payment-already-used", 402));
    const client = setup(fake, new FakePayer(), { maxPerCall: "0.05" });
    const error = await call(client).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CriptonProblemError);
    expect(error).toMatchObject({ code: "payment-already-used", status: 402 });
    expect(client.spent()).toBe("0");
  });
});

describe("x402 flow: offered amounts are checked before the policy", () => {
  it("Negative offered amount never signed", async () => {
    const fake = new FakeTransport().respond(challenge(xrplOption("-1"))).respond(paid());
    const payer = new FakePayer({ selectOption: (accepts) => accepts[0] ?? null });
    const client = setup(fake, payer, { maxPerCall: "0.05" });
    const error = await call(client).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CriptonPaymentError);
    expect(error).toMatchObject({ code: "no-supported-payment-option" });
    expect(payer.signed).toHaveLength(0);
    expect(fake.requests).toHaveLength(1);
    expect(client.spent()).toBe("0");
  });

  it("Malformed entry skipped for a valid one", async () => {
    const fake = new FakeTransport()
      .respond(challengeOf([xrplOption("1e-3"), xrplOption("0.012")]))
      .respond(paid());
    const payer = new FakePayer({ selectOption: (accepts) => accepts[0] ?? null });
    const client = setup(fake, payer, { maxPerCall: "0.05" });
    await call(client);
    expect(payer.signed.map((option) => option.amount)).toEqual(["0.012"]);
    expect(client.spent()).toBe("0.012");
  });

  it("Payer decimal amount that is not a decimal", async () => {
    const fake = new FakeTransport().respond(challenge(xrplOption("0.012"))).respond(paid());
    const payer = new FakePayer({ decimalAmount: () => "abc" });
    const client = setup(fake, payer, { maxPerCall: "0.05" });
    const error = await call(client).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CriptonPaymentError);
    expect(error).toMatchObject({ code: "no-supported-payment-option" });
    expect(payer.signed).toHaveLength(0);
  });

  it.each([
    ["not set", undefined],
    ["free", "free"],
  ] as const)("Free tier never pays a data request (tier %s)", async (_label, tier) => {
    const fake = new FakeTransport().respond(challenge(xrplOption("0.012"))).respond(paid());
    const payer = new FakePayer();
    const client = new ApiClient(descriptor, {
      ...(tier === undefined ? {} : { tier }),
      transport: fake.transport,
      wallet: payer,
      payment: { maxPerCall: "0.05", sessionBudget: "0.5" },
    });
    const error = await call(client).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CriptonPaymentError);
    expect(error).toMatchObject({ code: "payment-disabled" });
    expect((error as CriptonPaymentError).options).toEqual([
      { network: "xrpl:0", asset: RLUSD_HEX, amount: "0.012", payTo: PAY_TO },
    ]);
    expect(payer.signed).toHaveLength(0);
    expect(fake.requests).toHaveLength(1);
    expect(new URL(fake.requests[0]?.url ?? "http://none/").pathname).toBe("/v1/xrpl/fee");
    expect(client.spent()).toBe("0");
  });
});

/** A client of its own transport and payer whose session budget is `budget`. */
function sharedClient(fake: FakeTransport, payer: FakePayer, budget: SharedSessionBudget) {
  return new ApiClient(descriptor, {
    tier: "pro",
    transport: fake.transport,
    wallet: payer,
    payment: { maxPerCall: "0.07", sessionBudget: budget },
  });
}

/** Answers every unsigned request with a challenge for `0.012` and every signed one as paid. */
const paying = () =>
  new FakeTransport().respondWith((request) =>
    "payment-signature" in request.headers ? paid() : challenge(xrplOption("0.012")),
  );

describe("x402 flow: a shared session budget across clients", () => {
  it("Two clients share one budget", async () => {
    const budget = createSharedSessionBudget("0.019");
    const [firstFake, secondFake] = [paying(), paying()];
    const [firstPayer, secondPayer] = [new FakePayer(), new FakePayer()];
    const first = sharedClient(firstFake, firstPayer, budget);
    const second = sharedClient(secondFake, secondPayer, budget);
    await call(first);
    expect(first.spent()).toBe("0.012");
    const error = await call(second).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CriptonPaymentError);
    expect(error).toMatchObject({ code: "payment-budget-exhausted" });
    expect(signatureRequests(secondFake)).toHaveLength(0);
    expect(secondPayer.signed).toHaveLength(0);
    expect(second.spent()).toBe("0");
    expect(budget.spent()).toBe("0.012");
  });

  it("Concurrent payments across clients cannot overspend", async () => {
    const budget = createSharedSessionBudget("0.019");
    const fakes = [paying(), paying()];
    const payers = [new FakePayer({ delayMs: 20 }), new FakePayer({ delayMs: 20 })];
    const clients = fakes.map((fake, i) =>
      sharedClient(fake, payers[i] ?? new FakePayer(), budget),
    );
    const results = await Promise.allSettled(clients.map(call));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(rejected).toHaveLength(1);
    expect(rejected[0]?.reason).toBeInstanceOf(CriptonPaymentError);
    expect(rejected[0]?.reason).toMatchObject({ code: "payment-budget-exhausted" });
    expect(payers.flatMap((payer) => payer.signed)).toHaveLength(1);
    expect(fakes.flatMap(signatureRequests)).toHaveLength(1);
    expect(budget.spent()).toBe("0.012");
  });

  it("Released payment frees the shared budget", async () => {
    const budget = createSharedSessionBudget("0.019");
    const firstFake = new FakeTransport()
      .respond(challenge(xrplOption("0.012")))
      .respond(problem("payment-already-used", 402));
    const first = sharedClient(firstFake, new FakePayer(), budget);
    const refusal = await call(first).catch((e: unknown) => e);
    expect(refusal).toMatchObject({ code: "payment-already-used", status: 402 });
    const secondPayer = new FakePayer();
    const second = sharedClient(paying(), secondPayer, budget);
    const result = await call(second);
    expect(result.data.fee.standard).toBe("10");
    expect(secondPayer.signed).toHaveLength(1);
    expect(second.spent()).toBe("0.012");
    expect(first.spent()).toBe("0");
    expect(budget.spent()).toBe("0.012");
  });
});
