import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";
import type { KitConfig } from "../../../src/application/ports.js";
import {
  CriptonPaymentError,
  CriptonProblemError,
  CriptonResponseError,
} from "../../../src/domain/errors.js";
import { ApiClient } from "../../../src/infrastructure/http/api-client.js";
import {
  SOLANA_DEVNET,
  creditToken,
  siwxChallenge,
  siwxInfo,
  withBodyMembers,
  withoutSiwx,
  type ResponseFixture,
  type SiwxInfo,
} from "../../support/credit-fixtures.js";
import { FakePayer } from "../../support/fake-payer.js";
import { FakeSiwxSigner, fakeSiwxProof } from "../../support/fake-siwx-signer.js";
import { FakeTransport, type ScriptedResponse } from "../../support/fake-transport.js";

const solana = { network: "solana", productToken: "agent-apis-solana/0.1.0" };
const BASE_URL = "https://api.criptonlabs.com";
const SUMMARY_URL = `${BASE_URL}/v1/pro/credits/summary`;
const ROTATION_URL = `${BASE_URL}/v1/pro/credits/token`;
const FIVE_MINUTES_MS = 5 * 60_000;

/** The API's 200 example of the credit summary (`tests/fixtures/credit-summary.json`, PROVENANCE.md). */
function summaryBody(): Record<string, unknown> {
  return JSON.parse(
    readFileSync(new URL("../../fixtures/credit-summary.json", import.meta.url), "utf8"),
  ) as Record<string, unknown>;
}

const summaryAnswer = (body: object = summaryBody()): ScriptedResponse => ({
  status: 200,
  headers: { "content-type": "application/json", "cache-control": "no-store" },
  body,
});

/** The recorded credits-only challenge (`accepts` `[]`, the prepaid offer) rebound to the summary, listing devnet. */
const summaryChallenge = (info: Partial<SiwxInfo> = {}) =>
  siwxChallenge("challenge-fee-credits-only", {
    url: SUMMARY_URL,
    chainIds: [SOLANA_DEVNET],
    info,
  });

/** A problem answer of the summary route. */
function summaryProblem(
  status: number,
  slug: string,
  headers: Record<string, string> = {},
): ScriptedResponse {
  return {
    status,
    headers: { "content-type": "application/problem+json", ...headers },
    body: {
      type: `${BASE_URL}/errors/${slug}.md`,
      title: slug,
      status,
      detail: slug,
      instance: "/v1/pro/credits/summary",
    },
  };
}

const isoSeconds = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");

/** A fresh challenge's nonce and timestamps, issued at `issuedAtMs` for five minutes. */
function freshInfo(issuedAtMs: number): Pick<SiwxInfo, "nonce" | "issuedAt" | "expirationTime"> {
  const seconds = Math.floor(issuedAtMs / 1000);
  const tail = createHash("sha256").update(`fresh-challenge-${seconds}`).digest("hex").slice(0, 24);
  return {
    nonce: `${seconds.toString(16)}${tail}`,
    issuedAt: isoSeconds(issuedAtMs),
    expirationTime: isoSeconds(issuedAtMs + FIVE_MINUTES_MS),
  };
}

interface SummaryKit {
  fake: FakeTransport;
  signer: FakeSiwxSigner;
  wallet: FakePayer;
  client: ApiClient;
}

function summaryKit(
  responses: readonly ScriptedResponse[],
  configure: (signer: FakeSiwxSigner, wallet: FakePayer) => KitConfig,
): SummaryKit {
  const fake = new FakeTransport();
  for (const response of responses) fake.respond(response);
  const signer = new FakeSiwxSigner();
  const wallet = new FakePayer();
  const client = new ApiClient(solana, {
    transport: fake.transport,
    ...configure(signer, wallet),
  });
  return { fake, signer, wallet, client };
}

/** A kit with tier `pro` and a credit token. */
function tokenKit(token: string, ...responses: ScriptedResponse[]): SummaryKit {
  return summaryKit(responses, () => ({ tier: "pro", credits: { token } }));
}

/** A Solana kit with a wallet (its payer and SIWX signer) and no credit token. */
function walletKit(...responses: ScriptedResponse[]): SummaryKit {
  return summaryKit(responses, (siwxSigner, wallet) => ({ wallet, credits: { siwxSigner } }));
}

/** The credit summary read, after asserting that `ApiClient.creditSummary` is a function. */
function summaryOf(client: ApiClient): () => Promise<unknown> {
  const method: unknown = Reflect.get(client, "creditSummary");
  expect(typeof method, "ApiClient.creditSummary is a function").toBe("function");
  return () => (method as () => Promise<unknown>).call(client);
}

async function outcome(run: () => Promise<unknown>): Promise<unknown> {
  try {
    return await run();
  } catch (error) {
    return error;
  }
}

/** Compares without printing the token in a failure message. */
function expectBearer(fake: FakeTransport, index: number, token: string): void {
  const authorization = fake.requests[index]?.headers.authorization;
  expect(
    authorization === `Bearer ${token}`,
    `request ${index} carries Authorization: Bearer <configured token>`,
  ).toBe(true);
}

/**
 * Exactly one `GET <summary URL>` was sent, with no query string, the Bearer token and neither
 * `PAYMENT-SIGNATURE` nor `Idempotency-Key`.
 */
function expectTokenSummaryRequest(fake: FakeTransport, token: string): void {
  expect(fake.requests).toHaveLength(1);
  const [request] = fake.requests;
  expect(request).toMatchObject({ method: "GET", url: SUMMARY_URL });
  expect(new URL(String(request?.url)).search).toBe("");
  expectBearer(fake, 0, token);
  expect(request?.headers).not.toHaveProperty("payment-signature");
  expect(request?.headers).not.toHaveProperty("idempotency-key");
}

/** The scripted summary body with the first lot's members replaced. */
function withFirstLot(members: Record<string, unknown>): Record<string, unknown> {
  const body = summaryBody();
  const [first, ...rest] = body.lots as Record<string, unknown>[];
  return { ...body, lots: [{ ...first, ...members }, ...rest] };
}

describe("credit summary read", () => {
  it("Credit summary with the credit token", async () => {
    const token = creditToken();
    const { fake, client } = tokenKit(token, summaryAnswer());
    const result = await outcome(summaryOf(client));
    expectTokenSummaryRequest(fake, token);
    expect(result).toHaveProperty("data.pockets", [
      { denomination: "EUR", remaining: "0", oldest_lot_expires_at: null },
      {
        denomination: "USD",
        remaining: "0.985",
        oldest_lot_expires_at: "2027-11-26T09:41:07.000Z",
      },
    ]);
    expect(result).toHaveProperty("data.lots", [
      {
        denomination: "USD",
        credited: "1",
        remaining: "0.985",
        lot_state: "active",
        expires_at: "2027-11-26T09:41:07.000Z",
        settlement_ref: "9C41E7A05B3D28F61E0A7C95D4B82F3E6A10C7D95B2E48F3A61D07C9E5B24F83",
      },
    ]);
    expect(result).toHaveProperty(
      "data.usage",
      expect.arrayContaining([
        {
          day: "2026-11-27",
          resource: "/v1/pro/xrpl/fee",
          denomination: "USD",
          units: "0.0018",
          calls: 3,
        },
      ]),
    );
  });

  it("Unknown lot state passes through", async () => {
    const { client } = tokenKit(
      creditToken(),
      summaryAnswer(withFirstLot({ lot_state: "future_state" })),
    );
    const result = await outcome(summaryOf(client));
    expect(result).toMatchObject({ data: { lots: [{ lot_state: "future_state" }] } });
  });

  it("Malformed credit summary rejected", async () => {
    const { pockets: _pockets, ...withoutPockets } = summaryBody();
    const { client } = tokenKit(creditToken(), summaryAnswer(withoutPockets));
    const error = await outcome(summaryOf(client));
    expect(error).toBeInstanceOf(CriptonResponseError);
    expect(error).toMatchObject({ code: "invalid-response" });
  });
});

describe("credit summary refusals", () => {
  it("Wallet without lots", async () => {
    const refusal: ResponseFixture = withBodyMembers(withoutSiwx(summaryChallenge()), {
      error: "credits_insufficient",
    });
    const kit = summaryKit([refusal, summaryAnswer()], (siwxSigner, wallet) => ({
      tier: "pro",
      wallet,
      credits: { token: creditToken(), siwxSigner },
    }));
    const { fake, signer, client } = kit;
    const error = await outcome(summaryOf(client));
    expect(error).toBeInstanceOf(CriptonPaymentError);
    expect(error).toMatchObject({
      code: "credits-required",
      reason: "credits_insufficient",
      prepaidOffer: {
        bundleVersion: "2026-10-26",
        topupUrl: "https://api.criptonlabs.com/v1/pro/credits/{id}",
      },
    });
    expect(fake.requests).toHaveLength(1);
    expect(signer.calls).toHaveLength(0);
    expect(kit.wallet.signed).toHaveLength(0);
  });

  it("Daily read quota spent", async () => {
    const limited = summaryProblem(429, "rate-limited", { "Retry-After": "41000" });
    const { fake, client } = tokenKit(creditToken(), limited, summaryAnswer());
    const error = await outcome(summaryOf(client));
    expect(error).toBeInstanceOf(CriptonProblemError);
    expect(error).toMatchObject({ code: "rate-limited", status: 429, retryAfterSeconds: 41000 });
    expect(fake.requests).toHaveLength(1);
  });

  it("Summary while payments are off", async () => {
    const { client } = tokenKit(creditToken(), summaryProblem(404, "unknown-route"));
    const error = await outcome(summaryOf(client));
    expect(error).toBeInstanceOf(CriptonProblemError);
    expect(error).toMatchObject({ code: "unknown-route", status: 404 });
  });
});

describe("last known balance from a credit summary", () => {
  it("Balance from a credit summary", async () => {
    const { client } = tokenKit(creditToken(), summaryAnswer());
    expect(client.lastKnownBalance()).toBeNull();
    await outcome(summaryOf(client));
    expect(client.lastKnownBalance()).toEqual({ EUR: "0", USD: "0.985" });
  });
});

describe("credit summary with a SIWX proof", () => {
  it("Summary challenge for another resource", async () => {
    const { fake, signer, client } = walletKit(
      summaryChallenge({ uri: ROTATION_URL }),
      summaryAnswer(),
    );
    const error = await outcome(summaryOf(client));
    expect(fake.requests, "the unsigned summary request was sent").toHaveLength(1);
    expect(error).toBeInstanceOf(CriptonPaymentError);
    expect(error).toMatchObject({ code: "siwx-challenge-mismatch" });
    expect(signer.calls).toHaveLength(0);
  });

  it("Summary proof refused", async () => {
    const challenge = summaryChallenge();
    const fresh = freshInfo(Date.parse(siwxInfo(challenge).issuedAt) + 30_000);
    const refused = withBodyMembers(summaryChallenge(fresh), { error: "siwx_invalid" });
    const { fake, client } = walletKit(challenge, refused, summaryAnswer());
    const error = await outcome(summaryOf(client));
    expect(fake.requests[1]?.headers["sign-in-with-x"], "the summary retry was signed").toBe(
      fakeSiwxProof(siwxInfo(challenge).nonce),
    );
    expect(error).toBeInstanceOf(CriptonProblemError);
    expect(error).toMatchObject({ code: "payment-required", reason: "siwx_invalid" });
    expect(fake.requests).toHaveLength(2);
  });

  it("Summary with a token signs nothing", async () => {
    const token = creditToken();
    const body = summaryBody();
    const kit = summaryKit([summaryAnswer(body)], (siwxSigner, wallet) => ({
      tier: "pro",
      wallet,
      credits: { token, siwxSigner },
    }));
    const result = await outcome(summaryOf(kit.client));
    expect(result).toMatchObject({ data: body });
    expect(kit.fake.requests).toHaveLength(1);
    expectBearer(kit.fake, 0, token);
    expect(kit.signer.calls).toHaveLength(0);
  });
});
