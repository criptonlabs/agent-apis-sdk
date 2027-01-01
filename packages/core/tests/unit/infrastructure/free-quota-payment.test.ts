import { describe, expect, it } from "vite-plus/test";
import { z } from "zod";
import { CriptonPaymentError, CriptonProblemError } from "../../../src/domain/errors.js";
import { ApiClient } from "../../../src/infrastructure/http/api-client.js";
import { FakePayer } from "../../support/fake-payer.js";
import { FakeTransport, type ScriptedResponse } from "../../support/fake-transport.js";
import {
  FREE_URL,
  apiFree,
  expectedFree,
  expectedOffer,
  spentQuota,
} from "../../support/free-quota-fixtures.js";
import {
  PAY_TO,
  RLUSD_HEX,
  challenge,
  feeBody,
  paid,
  problem,
  xrplOption,
} from "../../support/x402-fixtures.js";

const descriptor = { network: "xrpl", productToken: "agent-apis-xrpl/0.1.0" };
const schema = z.object({ fee: z.object({ standard: z.string() }) });
const offered = [{ network: "xrpl:0", asset: RLUSD_HEX, amount: "0.012", payTo: PAY_TO }];

const call = (client: ApiClient) => client.request({ route: "fee", schema });
const failure = (client: ApiClient) => call(client).catch((e: unknown) => e);
const urls = (fake: FakeTransport) => fake.requests.map((r) => r.url);

/** A free-tier client that may pay after the free quota. */
function payingClient(
  fake: FakeTransport,
  payer: FakePayer,
  limits: { maxPerCall?: string; sessionBudget?: string } = {},
) {
  return new ApiClient(descriptor, {
    tier: "free",
    transport: fake.transport,
    wallet: payer,
    payment: { maxPerCall: "0.05", afterFreeQuota: true, ...limits },
  });
}

/** One request to the free address, nothing signed, nothing spent. */
function expectNothingPaid(fake: FakeTransport, payer: FakePayer, client: ApiClient) {
  expect(urls(fake)).toStrictEqual([FREE_URL]);
  expect(payer.signed).toHaveLength(0);
  expect(client.spent()).toBe("0");
}

const BUSY_MESSAGE = "Another payment from this wallet is still settling; nothing was signed.";
const feeOverCap = () => new CriptonPaymentError("fee-over-cap", []);
const busy = () =>
  Object.assign(new CriptonPaymentError("payment-busy", []), { message: BUSY_MESSAGE });

/** A payer whose exclusive section refuses to start. */
function busyPayer(): FakePayer {
  return Object.defineProperty(new FakePayer(), "exclusive", {
    value: () => Promise.reject(busy()),
  });
}

/** The answer with a `Retry-After` of 400 digits. */
function absurdWait(answer: ScriptedResponse): ScriptedResponse {
  return { ...answer, headers: { ...answer.headers, "Retry-After": "9".repeat(400) } };
}

describe("Payment errors carry the free quota", () => {
  it("Spent quota on a kit that does not pay", async () => {
    const fake = new FakeTransport().respond(spentQuota());
    const client = new ApiClient(descriptor, { transport: fake.transport });
    const error = await failure(client);
    expect(error).toBeInstanceOf(CriptonPaymentError);
    expect(error).toMatchObject({
      code: "payment-disabled",
      options: offered,
      prepaidOffer: expectedOffer,
      retryAfterSeconds: 3600,
      free: expectedFree,
    });
    const json = (error as CriptonPaymentError).toJSON();
    expect(json.retryAfterSeconds).toBe(3600);
    expect(json.details?.free).toStrictEqual(expectedFree);
    expect(urls(fake)).toStrictEqual([FREE_URL]);
  });

  it.each([
    ["free as a string", "spent"],
    ["free as an array", [apiFree]],
    ["free null", null],
    ["requests 0", { ...apiFree, requests: 0 }],
    ["requests -1", { ...apiFree, requests: -1 }],
    ["requests 1.5", { ...apiFree, requests: 1.5 }],
    ["requests as a string", { ...apiFree, requests: "100" }],
    ["missing per", { requests: 100, resets_at: apiFree.resets_at }],
    ["per not a string", { ...apiFree, per: 1 }],
    ["missing resets_at", { requests: 100, per: "day" }],
    ["resets_at not a string", { ...apiFree, resets_at: 1 }],
  ])("Malformed free quota ignored (%s)", async (_label, free) => {
    const fake = new FakeTransport().respond(spentQuota({ free }));
    const client = new ApiClient(descriptor, { transport: fake.transport });
    const error = await failure(client);
    expect(error).toBeInstanceOf(CriptonPaymentError);
    expect(error).toMatchObject({
      code: "payment-disabled",
      options: offered,
      prepaidOffer: expectedOffer,
      retryAfterSeconds: 3600,
    });
    expect(error).not.toHaveProperty("free");
    const json = (error as CriptonPaymentError).toJSON();
    expect(json.retryAfterSeconds).toBe(3600);
    expect(json.details).not.toHaveProperty("free");
  });

  it("Spent quota in a problem without a challenge header", async () => {
    const base = problem("payment-required", 402, { "Retry-After": "3600" });
    const fake = new FakeTransport().respond({
      ...base,
      body: { ...(base.body as object), free: apiFree },
    });
    const client = new ApiClient(descriptor, { transport: fake.transport });
    const error = await failure(client);
    expect(error).toBeInstanceOf(CriptonProblemError);
    expect(error).toMatchObject({
      code: "payment-required",
      retryAfterSeconds: 3600,
      free: expectedFree,
    });
    const json = (error as CriptonProblemError).toJSON();
    expect(json.retryAfterSeconds).toBe(3600);
    expect(json.details?.free).toStrictEqual(expectedFree);
  });

  it.each([
    [
      "signer, fee-over-cap",
      "fee-over-cap",
      "fee-over-cap",
      () => new FakePayer({ signingErrors: [feeOverCap()] }),
    ],
    ["exclusive section, payment-busy", "payment-busy", BUSY_MESSAGE, busyPayer],
    [
      "signer, frozen error",
      "fee-over-cap",
      "fee-over-cap",
      () => new FakePayer({ signingErrors: [Object.freeze(feeOverCap())] }),
    ],
  ])("Payer refuses to sign after the free quota (%s)", async (_label, code, message, make) => {
    const fake = new FakeTransport().respond(spentQuota());
    const payer = make();
    const client = payingClient(fake, payer);
    const error = await failure(client);
    expect(error).toBeInstanceOf(CriptonPaymentError);
    expect(error).toMatchObject({ code, free: expectedFree, retryAfterSeconds: 3600 });
    expect((error as CriptonPaymentError).message).toBe(message);
    expectNothingPaid(fake, payer, client);
    expect(fake.requests[0]?.headers).not.toHaveProperty("payment-signature");
  });

  it("Payer refusal without the free quota is unchanged", async () => {
    const original = feeOverCap();
    const fake = new FakeTransport().respond(challenge(xrplOption()));
    const client = new ApiClient(descriptor, {
      tier: "pro",
      transport: fake.transport,
      wallet: new FakePayer({ signingErrors: [original] }),
      payment: { maxPerCall: "0.05" },
    });
    expect(await failure(client)).toBe(original);
    expect(original).not.toHaveProperty("free");
    expect(client.spent()).toBe("0");
  });

  it.each([
    ["402", absurdWait(spentQuota())],
    ["429", absurdWait(problem("rate-limited", 429))],
  ])("Absurd wait ignored (%s)", async (_status, answer) => {
    const fake = new FakeTransport().respond(answer);
    const client = new ApiClient(descriptor, { transport: fake.transport });
    const error = (await failure(client)) as CriptonPaymentError | CriptonProblemError;
    expect(error.toJSON()).not.toHaveProperty("retryAfterSeconds");
    expect(error.retryAfterSeconds).toBeUndefined();
  });
});

describe("Paying after the free quota", () => {
  it("Spent quota paid with the option on", async () => {
    const fake = new FakeTransport().respond(spentQuota()).respond(paid());
    const payer = new FakePayer();
    const client = payingClient(fake, payer);
    const result = await call(client);
    expect(result.data.fee.standard).toBe("10");
    expect(result.receipt).toMatchObject({ amount: "0.012", asset: RLUSD_HEX });
    expect(client.spent()).toBe("0.012");
    expect(urls(fake)).toStrictEqual([FREE_URL, FREE_URL]);
    expect(fake.requests[0]?.headers).not.toHaveProperty("payment-signature");
    expect(fake.requests[1]?.headers["payment-signature"]).toBe("fake-signature");
    expect(payer.signed).toHaveLength(1);
  });

  it("Free call with the option on", async () => {
    const fake = new FakeTransport().respond({ body: feeBody });
    const payer = new FakePayer();
    const client = payingClient(fake, payer);
    const result = await call(client);
    expect(result.data.fee.standard).toBe("10");
    expect(result.receipt).toBeNull();
    expectNothingPaid(fake, payer, client);
  });

  it("Challenge without the free quota", async () => {
    // Absent, then malformed.
    for (const answer of [spentQuota({}), spentQuota({ free: { ...apiFree, requests: 0 } })]) {
      const fake = new FakeTransport().respond(answer);
      const payer = new FakePayer();
      const client = payingClient(fake, payer);
      const error = await failure(client);
      expect(error).toBeInstanceOf(CriptonPaymentError);
      expect(error).toMatchObject({ code: "payment-disabled" });
      expectNothingPaid(fake, payer, client);
    }
  });

  it("Price above the cap after the free quota", async () => {
    const fake = new FakeTransport().respond(spentQuota());
    const payer = new FakePayer();
    const client = payingClient(fake, payer, { maxPerCall: "0.01" });
    const error = await failure(client);
    expect(error).toBeInstanceOf(CriptonPaymentError);
    expect(error).toMatchObject({
      code: "payment-over-cap",
      free: expectedFree,
      retryAfterSeconds: 3600,
    });
    expectNothingPaid(fake, payer, client);
  });

  it("Old answer with the option on", async () => {
    const base = problem("rate-limited", 429, { "Retry-After": "3600" });
    const fake = new FakeTransport().respond({
      ...base,
      body: {
        ...(base.body as object),
        retry_after_seconds: 3600,
        extensions: {
          "com.criptonlabs/prepaid-credits": {
            info: { bundle_version: "v1", bundles: [] },
            schema: { type: "object" },
          },
        },
      },
    });
    const payer = new FakePayer();
    const client = payingClient(fake, payer);
    const error = await failure(client);
    expect(error).toBeInstanceOf(CriptonProblemError);
    expect(error).toMatchObject({ code: "rate-limited", retryAfterSeconds: 3600 });
    expectNothingPaid(fake, payer, client);
  });

  it.each(["false", "true", 1, undefined, false])(
    "Option that is not exactly true (%j)",
    async (value) => {
      const fake = new FakeTransport().respond(spentQuota());
      const payer = new FakePayer();
      const client = new ApiClient(descriptor, {
        tier: "free",
        transport: fake.transport,
        wallet: payer,
        payment: { maxPerCall: "0.05", afterFreeQuota: value as unknown as boolean },
      });
      const error = await failure(client);
      expect(error).toBeInstanceOf(CriptonPaymentError);
      expect(error).toMatchObject({ code: "payment-disabled" });
      expectNothingPaid(fake, payer, client);
    },
  );

  it("Option on with tier pro changes nothing", async () => {
    const fake = new FakeTransport().respond(spentQuota({})).respond(paid());
    const payer = new FakePayer();
    const client = new ApiClient(descriptor, {
      tier: "pro",
      transport: fake.transport,
      wallet: payer,
      payment: { maxPerCall: "0.05", afterFreeQuota: true },
    });
    await call(client);
    expect(urls(fake)).toStrictEqual([
      "https://api.criptonlabs.com/v1/pro/xrpl/fee",
      "https://api.criptonlabs.com/v1/pro/xrpl/fee",
    ]);
    expect(payer.signed).toHaveLength(1);
    expect(client.spent()).toBe("0.012");
  });

  it("Session budget after the free quota", async () => {
    const fake = new FakeTransport().respond(spentQuota());
    const payer = new FakePayer();
    const client = payingClient(fake, payer, { sessionBudget: "0.01" });
    const error = await failure(client);
    expect(error).toBeInstanceOf(CriptonPaymentError);
    expect(error).toMatchObject({
      code: "payment-budget-exhausted",
      free: expectedFree,
      retryAfterSeconds: 3600,
    });
    expectNothingPaid(fake, payer, client);
  });

  it("Refused payment is not paid again", async () => {
    const fake = new FakeTransport()
      .respond(spentQuota())
      .respond(problem("payment-required", 402));
    const payer = new FakePayer();
    const client = payingClient(fake, payer);
    const error = await failure(client);
    expect(error).toBeInstanceOf(CriptonProblemError);
    expect(error).toMatchObject({ code: "payment-required", status: 402 });
    expect(urls(fake)).toStrictEqual([FREE_URL, FREE_URL]);
    expect(payer.signed).toHaveLength(1);
    expect(client.spent()).toBe("0");
  });
});
