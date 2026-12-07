import { readFileSync } from "node:fs";
import { inspect } from "node:util";
import { describe, expect, it } from "vite-plus/test";
import { z } from "zod";
import type {
  ApiCall,
  ApiCallCost,
  KitConfig,
  PaymentReceipt,
} from "../../../src/application/ports.js";
import {
  CriptonNetworkError,
  CriptonPaymentError,
  CriptonProblemError,
  CriptonResponseError,
  CriptonSigningError,
  CriptonValidationError,
} from "../../../src/domain/errors.js";
import { ApiClient } from "../../../src/infrastructure/http/api-client.js";
import {
  SOLANA_DEVNET,
  SOLANA_MAINNET,
  creditToken,
  expectTokenAbsent,
  loadFixture,
  settlementHeader,
  siwxChallenge,
  siwxInfo,
  topupCreated,
  withHeaders,
} from "../../support/credit-fixtures.js";
import { FakeClock } from "../../support/fake-clock.js";
import { FakePayer } from "../../support/fake-payer.js";
import { FakeSiwxSigner, fakeSiwxProof } from "../../support/fake-siwx-signer.js";
import { FakeTransport, type ScriptedResponse } from "../../support/fake-transport.js";
import {
  PAYER,
  RLUSD_HEX,
  TX_HASH,
  challenge,
  feeBody,
  paid,
  problem,
  xrplOption,
} from "../../support/x402-fixtures.js";

const xrpl = { network: "xrpl", productToken: "agent-apis-xrpl/0.1.0" };
const solana = { network: "solana", productToken: "agent-apis-solana/0.1.0" };
const ORIGIN = "https://api.criptonlabs.com";
const FREE_FEE = "/v1/xrpl/fee";
const PRO_FEE = "/v1/pro/xrpl/fee";
const feeSchema = z.object({ fee: z.object({ standard: z.string() }) });
const FEE_DATA = { fee: { standard: feeBody.fee.standard } };

/** Invented amounts: one offer, a cap above it and a cap below it. */
const AMOUNT = "0.002";
const CAP = "0.01";
const LOW_CAP = "0.001";
const RECEIPT: PaymentReceipt = {
  transaction: TX_HASH,
  network: "xrpl:0",
  asset: RLUSD_HEX,
  amount: AMOUNT,
  payer: PAYER,
};
const BALANCE = { EUR: "7.25", USD: "0" };
const BALANCE_HEADER = { "x-credits-remaining": "EUR=7.25;USD=0" };
const MALFORMED_HEADER = { "x-credits-remaining": "EUR=abc" };

const NONE: ApiCallCost = { kind: "none" };
const UNKNOWN: ApiCallCost = { kind: "unknown" };
const CREDITS: ApiCallCost = { kind: "credits", remaining: BALANCE };
const PAYMENT: ApiCallCost = { kind: "payment", receipt: RECEIPT };

const reported = (path: string, ok: boolean, cost: ApiCallCost): ApiCall => ({ path, ok, cost });

const offer = () => challenge(xrplOption(AMOUNT));
const noAnswer = () => new TypeError("fetch failed");

const scripted = (...responses: ScriptedResponse[]) => {
  const fake = new FakeTransport();
  for (const response of responses) fake.respond(response);
  return fake;
};

/** A client with the given observer; every client of this file is created here. */
function observedBy(
  onApiCall: (call: ApiCall) => unknown,
  fake: FakeTransport,
  config: KitConfig,
  descriptor = xrpl,
): ApiClient {
  return new ApiClient(descriptor, { ...config, transport: fake.transport, onApiCall });
}

/** A client whose observer records the calls it receives. */
function observed(fake: FakeTransport, config: KitConfig, descriptor = xrpl) {
  const calls: ApiCall[] = [];
  const client = observedBy((call) => calls.push(call), fake, config, descriptor);
  return { fake, calls, client };
}

const paying = (wallet = new FakePayer(), maxPerCall = CAP): KitConfig => ({
  tier: "pro",
  wallet,
  payment: { maxPerCall },
});

const spending = (token = creditToken()): KitConfig => ({ tier: "pro", credits: { token } });

const feeCall = (client: ApiClient, idempotencyKey?: string) =>
  client.request({
    route: "fee",
    schema: feeSchema,
    ...(idempotencyKey !== undefined ? { idempotencyKey } : {}),
  });

const caught = (promise: Promise<unknown>) => promise.catch((error: unknown) => error);

/** One macrotask turn: Node has reported every rejection left unhandled by then. */
const nextTurn = () => new Promise((resolve) => setTimeout(resolve, 0));

/** For each request, whether it carried the header. */
const carried = (fake: FakeTransport, header: string) =>
  fake.requests.map((request) => header in request.headers);

const pathsOf = (fake: FakeTransport) =>
  fake.requests.map((request) => new URL(request.url).pathname);

/** Every request carried the credit token; never prints it. */
function expectTokenSent(fake: FakeTransport, token: string, count: number): void {
  const sent = fake.requests.map((request) => request.headers.authorization === `Bearer ${token}`);
  expect(sent, "requests that carry the configured token").toEqual(
    Array.from({ length: count }, () => true),
  );
}

/** The unhandled rejections raised while `run` runs and in the macrotask turn after it. */
async function unhandledDuring(run: () => Promise<void>): Promise<unknown[]> {
  const rejections: unknown[] = [];
  const listener = (reason: unknown) => void rejections.push(reason);
  process.on("unhandledRejection", listener);
  try {
    await run();
    await nextTurn();
  } finally {
    process.off("unhandledRejection", listener);
  }
  return rejections;
}

/** The observers that fail: one throws, one rejects and one never settles. */
const misbehaviours: readonly (() => unknown)[] = [
  () => {
    throw new Error("the observer threw");
  },
  () => Promise.reject(new Error("the observer rejected")),
  () => new Promise(() => undefined),
];

/** A fee request whose observer counts its calls and then misbehaves. */
async function ranWith(misbehave: () => unknown, fake: FakeTransport, config: KitConfig) {
  let count = 0;
  const observer = () => {
    count += 1;
    return misbehave();
  };
  const client = observedBy(observer, fake, config);
  const result = await caught(feeCall(client));
  return { count, result, requests: fake.requests.length, spent: client.spent() };
}

/** The API's 200 example of the credit summary. */
const summaryBody = () =>
  JSON.parse(
    readFileSync(new URL("../../fixtures/credit-summary.json", import.meta.url), "utf8"),
  ) as object;

describe("API call observer", () => {
  it("Data request is reported", async () => {
    const { fake, calls, client } = observed(scripted({ body: feeBody }), { tier: "free" });
    const result = await client.request({
      route: "fee",
      query: { probe: "query-value" },
      schema: feeSchema,
    });
    const atResult = [...calls];
    expect(result.data).toEqual(FEE_DATA);
    expect(fake.requests.map(({ url }) => url)).toEqual([`${ORIGIN}${FREE_FEE}?probe=query-value`]);
    expect(atResult).toEqual([reported(FREE_FEE, true, NONE)]);
  });

  it("Paid retry is one call", async () => {
    const { fake, calls, client } = observed(scripted(offer(), paid()), paying());
    const result = await feeCall(client);
    expect(result.receipt).toEqual(RECEIPT);
    expect(carried(fake, "payment-signature")).toEqual([false, true]);
    expect(calls).toEqual([reported(PRO_FEE, true, PAYMENT)]);
  });

  it("Failed request is reported", async () => {
    const { calls, client } = observed(scripted(problem("rate-limited", 429)), { tier: "free" });
    const error = await caught(feeCall(client));
    const atError = [...calls];
    expect(error).toBeInstanceOf(CriptonProblemError);
    expect(error).toMatchObject({ code: "rate-limited" });
    expect(atError).toEqual([reported(FREE_FEE, false, NONE)]);
  });

  it("Only data requests are reported", async () => {
    const settlement = { transaction: TX_HASH, network: "xrpl:0", payer: PAYER };
    const rotation = { url: `${ORIGIN}/v1/pro/credits/token`, chainIds: [SOLANA_DEVNET] };
    const rotatedToken = creditToken();
    const fake = scripted(
      loadFixture("requirements-fee-credits"),
      loadFixture("price-index"),
      { body: summaryBody() },
      offer(),
      topupCreated(creditToken(), settlementHeader(settlement)),
      siwxChallenge("rotation-challenge", rotation),
      loadFixture("rotation-201", { "<credit-token>": rotatedToken }),
    );
    const credits = { token: creditToken(), siwxSigner: new FakeSiwxSigner() };
    const { calls, client } = observed(fake, { ...paying(), credits });
    await client.priceOf(PRO_FEE);
    await client.priceIndex();
    await client.creditSummary();
    const bought = await client.topup({ bundle: "usd-starter", maxAmount: CAP });
    const rotated = await client.rotateToken();
    expect(bought.receipt).toEqual(RECEIPT);
    expect(rotated.token === rotatedToken, "the rotation returned the new token").toBe(true);
    expect(pathsOf(fake)).toEqual([
      "/v1/pro/requirements",
      "/v1/pro/requirements",
      "/v1/pro/credits/summary",
      "/v1/pro/credits/usd-starter",
      "/v1/pro/credits/usd-starter",
      "/v1/pro/credits/token",
      "/v1/pro/credits/token",
    ]);
    expect(calls).toHaveLength(0);
  });

  it("Request refused before it is sent", async () => {
    const { fake, calls, client } = observed(scripted({ body: feeBody }), spending());
    const error = await caught(feeCall(client, "bad key!"));
    expect(error).toBeInstanceOf(CriptonValidationError);
    expect(error).toMatchObject({ code: "invalid-input", field: "idempotencyKey" });
    expect(fake.requests).toHaveLength(0);
    expect(calls).toHaveLength(0);
  });

  it("No secret reaches the observer", async () => {
    const token = creditToken();
    const secret = crypto.randomUUID();
    const fake = scripted(offer(), problem("upstream-unavailable", 503));
    const received: unknown[][] = [];
    const client = observedBy((...args) => received.push(args), fake, {
      ...paying(new FakePayer({ secret })),
      ...spending(token),
    });
    const error = await caught(feeCall(client, "order-42"));
    expect(received).toHaveLength(1);
    expect(error).toMatchObject({ code: "upstream-unavailable" });

    const [first, second] = fake.requests.map(({ headers }) => headers);
    expect(first?.authorization === `Bearer ${token}`, "the token was sent").toBe(true);
    expect(first?.["idempotency-key"]).toBe("order-42");
    expect(
      second?.["payment-signature"] === `fake-signature ${secret}`,
      "a signature was sent",
    ).toBe(true);

    const args = received[0] ?? [];
    expect(args).toHaveLength(1);
    expect(new Set(Reflect.ownKeys(args[0] as object))).toEqual(new Set(["path", "ok", "cost"]));
    const seen = inspect(args, { depth: null, showHidden: true, breakLength: Infinity });
    const headerValues = fake.requests.flatMap(({ headers }) => Object.values(headers));
    for (const value of [token, secret, ...headerValues]) expectTokenAbsent([seen], value);
  });
});

describe("Observed cost of a payment", () => {
  it("Free tier costs nothing", async () => {
    const wallet = new FakePayer();
    const fake = new FakeTransport()
      .reject(new DOMException("The operation timed out", "TimeoutError"))
      .respond(offer());
    const { calls, client } = observed(fake, {
      tier: "free",
      wallet,
      payment: { maxPerCall: CAP, sessionBudget: CAP },
    });
    const timeout = await caught(feeCall(client));
    const refusal = await caught(feeCall(client));
    expect(timeout).toBeInstanceOf(CriptonNetworkError);
    expect(timeout).toMatchObject({ code: "timeout" });
    expect(refusal).toMatchObject({ code: "payment-disabled" });
    expect(wallet.signed).toHaveLength(0);
    expect(calls).toEqual([reported(FREE_FEE, false, NONE), reported(FREE_FEE, false, NONE)]);
  });

  it("Payment refused by the caps", async () => {
    const wallet = new FakePayer();
    const { calls, client } = observed(scripted(offer()), paying(wallet, LOW_CAP));
    const error = await caught(feeCall(client));
    expect(error).toBeInstanceOf(CriptonPaymentError);
    expect(error).toMatchObject({ code: "payment-over-cap" });
    expect(wallet.signed).toHaveLength(0);
    expect(calls).toEqual([reported(PRO_FEE, false, NONE)]);
  });

  it("Payer fails to sign", async () => {
    const signingError = new CriptonSigningError(PAYER, "The signer refused to sign");
    const refuser = new FakePayer({ signingErrors: [signingError] });
    const refused = observed(scripted(offer()), paying(refuser));
    const busy = observed(scripted(offer()), paying(new FakePayer({ refuseStart: true })));
    const refusedError = await caught(feeCall(refused.client));
    const busyError = await caught(feeCall(busy.client));
    expect(refusedError).toBe(signingError);
    expect(busyError).toBeInstanceOf(CriptonPaymentError);
    expect(busyError).toMatchObject({ code: "payment-busy" });
    expect(refused.fake.requests).toHaveLength(1);
    expect(busy.fake.requests).toHaveLength(1);
    expect(refused.calls).toEqual([reported(PRO_FEE, false, NONE)]);
    expect(busy.calls).toEqual([reported(PRO_FEE, false, NONE)]);
  });

  it("Settled payment without usable data", async () => {
    const unusable = { ...paid(), body: { unexpected: true } };
    const { calls, client } = observed(scripted(offer(), unusable), paying());
    const error = await caught(feeCall(client));
    expect(error).toBeInstanceOf(CriptonResponseError);
    expect(calls).toEqual([reported(PRO_FEE, false, PAYMENT)]);
  });

  it("Definitive refusal of a signed payment", async () => {
    const fake = scripted(offer(), problem("payment-already-used", 402));
    const { calls, client } = observed(fake, paying());
    const error = await caught(feeCall(client));
    expect(error).toMatchObject({ code: "payment-already-used", status: 402 });
    expect(carried(fake, "payment-signature")).toEqual([false, true]);
    expect(calls).toEqual([reported(PRO_FEE, false, NONE)]);
  });

  it("Signed payment without a certain outcome", async () => {
    const fake = new FakeTransport()
      .respond(offer())
      .reject(noAnswer())
      .respond(offer())
      .respond(problem("upstream-unavailable", 503))
      .respond(offer())
      .respond({ body: feeBody });
    const { calls, client } = observed(fake, paying());
    const unanswered = await caught(feeCall(client));
    const failed = await caught(feeCall(client));
    const unsettled = await feeCall(client);
    expect(unanswered).toMatchObject({ code: "payment-outcome-unknown" });
    expect(failed).toMatchObject({ code: "upstream-unavailable", status: 503 });
    expect(unsettled).toMatchObject({ data: FEE_DATA, receipt: null });
    expect(carried(fake, "payment-signature")).toEqual([false, true, false, true, false, true]);
    expect(calls).toEqual([
      reported(PRO_FEE, false, UNKNOWN),
      reported(PRO_FEE, false, UNKNOWN),
      reported(PRO_FEE, true, UNKNOWN),
    ]);
  });
});

describe("Observed cost of a credit request", () => {
  it("Balance of a credit request", async () => {
    const token = creditToken();
    const fake = scripted({ headers: BALANCE_HEADER, body: feeBody });
    const { calls, client } = observed(fake, spending(token));
    const result = await feeCall(client);
    expect(result.credits).toEqual(BALANCE);
    expectTokenSent(fake, token, 1);
    expect(calls).toEqual([reported(PRO_FEE, true, CREDITS)]);
  });

  it("Charged credit request without usable data", async () => {
    const token = creditToken();
    const fake = scripted(
      { headers: BALANCE_HEADER, body: "{" },
      { headers: BALANCE_HEADER, body: { unexpected: true } },
    );
    const { calls, client } = observed(fake, spending(token));
    const notJson = await caught(feeCall(client));
    const notTheSchema = await caught(feeCall(client));
    expect(notJson).toBeInstanceOf(CriptonResponseError);
    expect(notTheSchema).toBeInstanceOf(CriptonResponseError);
    expectTokenSent(fake, token, 2);
    expect(calls).toEqual([reported(PRO_FEE, false, CREDITS), reported(PRO_FEE, false, CREDITS)]);
  });

  it("Charged client error", async () => {
    const token = creditToken();
    const fake = scripted(problem("not-found", 404, BALANCE_HEADER));
    const { calls, client } = observed(fake, spending(token));
    const error = await caught(feeCall(client));
    expect(error).toMatchObject({ code: "not-found", status: 404 });
    expectTokenSent(fake, token, 1);
    expect(calls).toEqual([reported(PRO_FEE, false, CREDITS)]);
  });

  it("Refused credit request", async () => {
    const token = creditToken();
    const fake = scripted(offer());
    const { calls, client } = observed(fake, spending(token));
    const error = await caught(feeCall(client));
    expect(error).toMatchObject({ code: "payment-disabled" });
    expectTokenSent(fake, token, 1);
    expect(calls).toEqual([reported(PRO_FEE, false, NONE)]);
  });

  it("Credit request without a certain cost", async () => {
    const token = creditToken();
    const fake = new FakeTransport()
      .reject(noAnswer())
      .respond(problem("upstream-unavailable", 503, BALANCE_HEADER))
      .respond({ body: feeBody })
      .respond({ headers: MALFORMED_HEADER, body: feeBody })
      .respond(problem("not-found", 404, MALFORMED_HEADER));
    const { calls, client } = observed(fake, spending(token));
    const unanswered = await caught(feeCall(client));
    const failed = await caught(feeCall(client));
    const withoutBalance = await feeCall(client);
    const malformedBalance = await feeCall(client);
    const malformedRefusal = await caught(feeCall(client));
    expect(unanswered).toMatchObject({ code: "network-error" });
    expect(failed).toMatchObject({ code: "upstream-unavailable", status: 503 });
    expect(withoutBalance).toMatchObject({ data: FEE_DATA, credits: null });
    expect(malformedBalance).toMatchObject({ data: FEE_DATA, credits: null });
    expect(malformedRefusal).toMatchObject({ code: "not-found", status: 404 });
    expectTokenSent(fake, token, 5);
    expect(calls).toEqual([
      reported(PRO_FEE, false, UNKNOWN),
      reported(PRO_FEE, false, UNKNOWN),
      reported(PRO_FEE, true, UNKNOWN),
      reported(PRO_FEE, true, UNKNOWN),
      reported(PRO_FEE, false, UNKNOWN),
    ]);
  });

  it("Refused payment after an uncertain credit request", async () => {
    const token = creditToken();
    const required = offer();
    const fake = scripted(
      { ...required, headers: { ...required.headers, ...MALFORMED_HEADER } },
      problem("payment-already-used", 402),
    );
    const { calls, client } = observed(fake, { ...paying(), ...spending(token) });
    const error = await caught(feeCall(client));
    expect(error).toMatchObject({ code: "payment-already-used", status: 402 });
    expect(carried(fake, "authorization")).toEqual([true, false]);
    expect(carried(fake, "payment-signature")).toEqual([false, true]);
    expect(calls).toEqual([reported(PRO_FEE, false, UNKNOWN)]);
  });

  it("Cost of a SIWX request", async () => {
    const path = (route: string) => `/v1/pro/solana/${route}`;
    const challengeFor = (route: string, chainId: string) =>
      siwxChallenge("challenge-fee-credits-only", {
        url: `${ORIGIN}${path(route)}`,
        chainIds: [chainId],
      });
    // A balance on an answer to a request without a proof is no evidence: the cost stays `none`.
    const otherChain = withHeaders(challengeFor("health", SOLANA_MAINNET), BALANCE_HEADER);
    const answered = challengeFor("slot/latest", SOLANA_DEVNET);
    const unanswered = challengeFor("epoch", SOLANA_DEVNET);
    const fake = scripted(otherChain, answered, { headers: BALANCE_HEADER, body: { slot: 1 } })
      .respond(unanswered)
      .reject(noAnswer());
    const credits = { siwxSigner: new FakeSiwxSigner(), siwxSpend: true };
    const config: KitConfig = { tier: "pro", clock: new FakeClock(), credits };
    const { calls, client } = observed(fake, config, solana);
    const call = (route: string) => caught(client.request({ route, schema: z.object({}) }));
    expect(await call("health")).toMatchObject({ code: "credits-required" });
    expect(await call("slot/latest")).toMatchObject({ credits: BALANCE });
    expect(await call("epoch")).toMatchObject({ code: "network-error" });
    expect(fake.requests.map(({ headers }) => headers["sign-in-with-x"])).toEqual([
      undefined,
      undefined,
      fakeSiwxProof(siwxInfo(answered).nonce),
      undefined,
      fakeSiwxProof(siwxInfo(unanswered).nonce),
    ]);
    expect(calls).toEqual([
      reported(path("health"), false, NONE),
      reported(path("slot/latest"), true, CREDITS),
      reported(path("epoch"), false, UNKNOWN),
    ]);
  });
});

describe("Observer isolation", () => {
  it("Failing observer keeps a paid answer", async () => {
    const runs: Awaited<ReturnType<typeof ranWith>>[] = [];
    const rejections = await unhandledDuring(async () => {
      for (const misbehave of misbehaviours) {
        runs.push(await ranWith(misbehave, scripted(offer(), paid()), paying()));
      }
    });
    expect(runs.map(({ count }) => count)).toEqual([1, 1, 1]);
    for (const { result, requests, spent } of runs) {
      expect(result).toMatchObject({ data: FEE_DATA, receipt: RECEIPT });
      expect(requests).toBe(2);
      expect(spent).toBe(AMOUNT);
    }
    expect(rejections).toEqual([]);
  });

  it("Failing observer keeps the request's own error", async () => {
    const runs: Awaited<ReturnType<typeof ranWith>>[] = [];
    const rejections = await unhandledDuring(async () => {
      for (const misbehave of misbehaviours) {
        runs.push(await ranWith(misbehave, scripted(problem("rate-limited", 429)), {}));
      }
    });
    expect(runs.map(({ count }) => count)).toEqual([1, 1, 1]);
    for (const { result, requests } of runs) {
      expect(result).toBeInstanceOf(CriptonProblemError);
      expect(result).toMatchObject({ code: "rate-limited", status: 429 });
      expect(requests).toBe(1);
    }
    expect(rejections).toEqual([]);
  });

  it("Observer cannot change the answer", async () => {
    const calls: ApiCall[] = [];
    const receipts: object[] = [];
    const copies: object[] = [];
    const observer = (call: ApiCall) => {
      calls.push(call);
      if (call.cost.kind !== "payment") return;
      receipts.push(call.cost.receipt);
      copies.push({ ...call.cost.receipt });
      // `Reflect.set` does not throw on a frozen object, so the observer itself never fails.
      Reflect.set(call.cost.receipt, "amount", "999");
      Reflect.set(call.cost.receipt, "transaction", "changed");
    };
    const result = await feeCall(observedBy(observer, scripted(offer(), paid()), paying()));
    expect(calls).toHaveLength(1);
    expect(copies).toEqual([RECEIPT]);
    expect(receipts[0]).not.toBe(result.receipt);
    expect(result.receipt).toEqual(RECEIPT);
  });
});
