import { CriptonPaymentError, CriptonValidationError } from "@criptonlabs/agent-apis-core";
import { parseSIWxHeader } from "@x402/extensions/sign-in-with-x";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";
import {
  SOLANA_DEVNET,
  creditToken,
  siwxChallenge,
  withBodyMembers,
} from "../../../../core/tests/support/credit-fixtures.js";
import { FakeClock } from "../../../../core/tests/support/fake-clock.js";
import {
  FakeTransport,
  type ScriptedResponse,
} from "../../../../core/tests/support/fake-transport.js";
import { createSolanaAgentKit } from "../../../src/index.js";
import { throwawayKey } from "../../support/keys.js";

const SUMMARY_URL = "https://api.criptonlabs.com/v1/pro/credits/summary";

/** The API's 200 example of the credit summary (core `tests/fixtures/credit-summary.json`). */
function summaryBody(): Record<string, unknown> {
  return JSON.parse(
    readFileSync(
      new URL("../../../../core/tests/fixtures/credit-summary.json", import.meta.url),
      "utf8",
    ),
  ) as Record<string, unknown>;
}

const summaryAnswer = (body: object = summaryBody()): ScriptedResponse => ({
  status: 200,
  headers: { "content-type": "application/json", "cache-control": "no-store" },
  body,
});

/** The recorded credits-only challenge (`accepts` `[]`, the prepaid offer) rebound to the summary, listing devnet. */
const summaryChallenge = () =>
  siwxChallenge("challenge-fee-credits-only", { url: SUMMARY_URL, chainIds: [SOLANA_DEVNET] });

/** The credit summary read, after asserting that `credits.summary` is a function. */
function summaryOf(credits: object): () => Promise<unknown> {
  const method: unknown = Reflect.get(credits, "summary");
  expect(typeof method, "credits.summary is a function").toBe("function");
  return () => (method as () => Promise<unknown>).call(credits);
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

describe("Solana credit summary", () => {
  it("Credit summary read with a SIWX proof", async () => {
    const key = throwawayKey();
    const body = summaryBody();
    const fake = new FakeTransport().respond(summaryChallenge()).respond(summaryAnswer(body));
    const kit = createSolanaAgentKit({
      transport: fake.transport,
      clock: new FakeClock(),
      wallet: { key: key.base58, network: "devnet" },
    });
    const result = await outcome(summaryOf(kit.credits));
    expect(result).toMatchObject({ data: body });
    expect(fake.requests).toHaveLength(2);
    const header = fake.requests[1]?.headers["sign-in-with-x"] ?? "";
    expect(header, "the signed retry carries SIGN-IN-WITH-X").not.toBe("");
    expect(parseSIWxHeader(header)).toMatchObject({
      address: key.address,
      chainId: SOLANA_DEVNET,
      domain: "api.criptonlabs.com",
      uri: SUMMARY_URL,
    });
    expect(fake.requests[1]?.headers["payment-signature"]).toBeUndefined();
  });

  it("Solana summary without a token or a wallet", async () => {
    const fake = new FakeTransport();
    const kit = createSolanaAgentKit({ transport: fake.transport });
    const error = await outcome(summaryOf(kit.credits));
    expect(error).toBeInstanceOf(CriptonValidationError);
    expect(error).toMatchObject({ code: "invalid-input", field: "credentials" });
    expect(fake.requests).toHaveLength(0);
  });

  it("Refused credit token on the summary", async () => {
    const token = creditToken();
    const refused = withBodyMembers(summaryChallenge(), { error: "credits_invalid" });
    const fake = new FakeTransport().respond(refused).respond(summaryAnswer());
    const kit = createSolanaAgentKit({
      tier: "pro",
      transport: fake.transport,
      clock: new FakeClock(),
      wallet: { key: throwawayKey().base58, network: "devnet" },
      credits: { token },
    });
    const error = await outcome(summaryOf(kit.credits));
    expect(error).toBeInstanceOf(CriptonPaymentError);
    expect(error).toMatchObject({ code: "credits-required", reason: "credits_invalid" });
    expect(fake.requests).toHaveLength(1);
    expectBearer(fake, 0, token);
    expect(
      fake.requests.every((request) => request.headers["sign-in-with-x"] === undefined),
      "no request carries a SIWX proof (the SIWX signer was not called)",
    ).toBe(true);
  });
});
