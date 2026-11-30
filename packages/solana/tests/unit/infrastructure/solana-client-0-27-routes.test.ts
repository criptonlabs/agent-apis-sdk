import { ApiClient, CriptonValidationError } from "@criptonlabs/agent-apis-core";
import { describe, expect, it } from "vite-plus/test";
import { SOLANA_DESCRIPTOR } from "../../../src/infrastructure/descriptor.js";
import { createSolanaDataClient } from "../../../src/infrastructure/http/solana-client.js";
import { FakeTransport } from "../../../../core/tests/support/fake-transport.js";
import addressKindFixture from "../../fixtures/responses/address-kind.json" with { type: "json" };
import stablecoinFixture from "../../fixtures/responses/stablecoin.json" with { type: "json" };
import paymentVerifyFixture from "../../fixtures/responses/payment-verify.json" with { type: "json" };
import feeReadinessFixture from "../../fixtures/responses/fee-readiness.json" with { type: "json" };
import tokenHygieneFixture from "../../fixtures/responses/token-hygiene.json" with { type: "json" };
import preflightFixture from "../../fixtures/responses/x402-preflight.json" with { type: "json" };

const TOKEN_ACCOUNT = "Ffeie177PRngys3SwNH44AYdT9yExm63GAmTXHdmL1k1";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const SIGNATURE =
  "B7yABUkY4RudiDfoax94mfqVv2YuNJ4AVsg7LjdFT9Qm8bScsw3PoB2LxpuUqzCkiniKQJ9AKXfSfWaw1kWYFaF";
const RECIPIENT = "GEJySUi6LjHwQWKD2BDg3TiGKwhKmBU7JJTjZfk1RD54";
const REFERENCE = "A1TMhSGzQxMr1TboBKtgixKz1sS6REASMxPo1qsyTSJd";
const VERIFY_SOURCE = "6LY1JzAFVZsP2a2xKrtU6znQMQ5h4i7tocWdgrkZzkzF";
const WALLET = "83astBRguLMdt2h5U1Tpdq5tjFoJ6noeGwaY3mDLVcri";
const PAY_TO = "29d2S7vB453rNYFdR5Ycwt7y9haRT5fwVwL9zTmBhfV2";
const PAYER = "6vk7icY2FzdMTzMGE4aNRSzovanAmS7xsv9uHwj4YuzY";
const BASE = "https://api.criptonlabs.com";

// The operations of the API 0.27 routes are called through a loose view of the client, so that
// this file compiles and fails on the assertion that an operation exists while it does not yet.
type Operation = (...args: any[]) => Promise<{ data: any }>;
interface Operations {
  addressKind: Operation;
  stablecoin: Operation;
  paymentVerify: Operation;
  feeReadiness: Operation;
  tokenHygiene: Operation;
  x402Preflight: Operation;
}

function setup(body: object, tier?: "free" | "pro") {
  const fake = new FakeTransport().respond({ body });
  const api = new ApiClient(SOLANA_DESCRIPTOR, {
    transport: fake.transport,
    ...(tier ? { tier } : {}),
  });
  return { fake, client: createSolanaDataClient(api) as unknown as Operations };
}

function sent(fake: FakeTransport): URL {
  expect(fake.requests).toHaveLength(1);
  expect(fake.requests[0]?.method).toBe("GET");
  return new URL(fake.requests[0]?.url as string);
}

function query(url: URL): Record<string, string> {
  return Object.fromEntries(url.searchParams);
}

// A scenario on an operation that does not exist yet fails here, on an assertion, not on a TypeError.
function expectOperation(client: Operations, name: keyof Operations): void {
  expect(typeof (client as Partial<Operations>)[name], `${name} is an operation`).toBe("function");
}

async function invalidInputField(run: () => Promise<unknown>): Promise<CriptonValidationError> {
  const error = await run().then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
  expect(error).toBeInstanceOf(CriptonValidationError);
  expect(error).toMatchObject({ code: "invalid-input" });
  return error as CriptonValidationError;
}

describe("Solana data client, API 0.27 routes", () => {
  it("Solana address kind", async () => {
    const { fake, client } = setup(addressKindFixture);
    expectOperation(client, "addressKind");
    await client.addressKind(TOKEN_ACCOUNT);
    const url = sent(fake);
    expect(url.origin + url.pathname).toBe(`${BASE}/v1/solana/address/${TOKEN_ACCOUNT}/kind`);
    expect(url.search).toBe("");
  });

  it("Solana stablecoin check", async () => {
    const { fake, client } = setup(stablecoinFixture);
    expectOperation(client, "stablecoin");
    await client.stablecoin(USDC);
    const url = sent(fake);
    expect(url.origin + url.pathname).toBe(`${BASE}/v1/solana/stablecoin/${USDC}`);
  });

  it("Solana payment verify with every parameter", async () => {
    const { fake, client } = setup(paymentVerifyFixture);
    expectOperation(client, "paymentVerify");
    await client.paymentVerify({
      signature: SIGNATURE,
      recipient: RECIPIENT,
      mint: "SOL",
      amount: "0.02",
      reference: REFERENCE,
      source: VERIFY_SOURCE,
    });
    const url = sent(fake);
    expect(url.origin + url.pathname).toBe(`${BASE}/v1/solana/payment/verify`);
    expect(query(url)).toEqual({
      signature: SIGNATURE,
      recipient: RECIPIENT,
      mint: "SOL",
      amount: "0.02",
      reference: REFERENCE,
      source: VERIFY_SOURCE,
    });
  });

  it("Fee readiness for several transactions", async () => {
    const { fake, client } = setup(feeReadinessFixture);
    expectOperation(client, "feeReadiness");
    await client.feeReadiness(WALLET, { transactionCount: 10, signatures: 2 });
    const url = sent(fake);
    expect(url.origin + url.pathname).toBe(`${BASE}/v1/solana/account/${WALLET}/fee-readiness`);
    expect(query(url)).toEqual({ transaction_count: "10", signatures: "2" });
  });

  it("Fee readiness with the API defaults", async () => {
    const { fake, client } = setup(feeReadinessFixture);
    expectOperation(client, "feeReadiness");
    await client.feeReadiness(WALLET);
    const url = sent(fake);
    expect(url.origin + url.pathname).toBe(`${BASE}/v1/solana/account/${WALLET}/fee-readiness`);
    expect(url.search).toBe("");
  });

  it("Token hygiene", async () => {
    const { fake, client } = setup(tokenHygieneFixture);
    expectOperation(client, "tokenHygiene");
    await client.tokenHygiene(WALLET);
    const url = sent(fake);
    expect(url.origin + url.pathname).toBe(`${BASE}/v1/solana/account/${WALLET}/token-hygiene`);
    expect(url.search).toBe("");
  });

  it("Solana x402 preflight of a USDC requirement", async () => {
    const { fake, client } = setup(preflightFixture);
    expectOperation(client, "x402Preflight");
    await client.x402Preflight({ asset: USDC, amount: "1000000", payTo: PAY_TO, payer: PAYER });
    const url = sent(fake);
    expect(url.origin + url.pathname).toBe(`${BASE}/v1/solana/x402/preflight`);
    expect(query(url)).toEqual({ asset: USDC, amount: "1000000", pay_to: PAY_TO, payer: PAYER });
  });

  it("New Solana route on the paid tier", async () => {
    const { fake, client } = setup(tokenHygieneFixture, "pro");
    expectOperation(client, "tokenHygiene");
    await client.tokenHygiene(WALLET);
    const url = sent(fake);
    expect(url.origin + url.pathname).toBe(`${BASE}/v1/pro/solana/account/${WALLET}/token-hygiene`);
  });

  it("Solana payment verify verdict passed through", async () => {
    const body = {
      ...paymentVerifyFixture,
      verdict: "not_final",
      failure_code: null,
      delivered: null,
      excess: null,
      slot: null,
      settled_at: null,
    };
    const { client } = setup(body);
    expectOperation(client, "paymentVerify");
    const result = await client.paymentVerify({
      signature: SIGNATURE,
      recipient: RECIPIENT,
      mint: "SOL",
      amount: "0.02",
    });
    expect(result.data).toEqual(body);
    expect(result.data.verdict).toBe("not_final");
    expect(result.data.failure_code).toBeNull();
    expect(result.data.delivered).toBeNull();
    expect(result.data.excess).toBeNull();
    expect(result.data.slot).toBeNull();
    expect(result.data.settled_at).toBeNull();
  });

  it("Solana preflight blocker passed through", async () => {
    const body = {
      ...preflightFixture,
      verdict: "block",
      blockers: ["pay_to_ata_missing"],
      warnings: [],
      readiness: { ...preflightFixture.readiness, verdict: "ready" },
    };
    const { client } = setup(body);
    expectOperation(client, "x402Preflight");
    const result = await client.x402Preflight({
      asset: USDC,
      amount: "1000000",
      payTo: PAY_TO,
      payer: PAYER,
    });
    expect(result.data).toEqual(body);
    expect(result.data.verdict).toBe("block");
    expect(result.data.blockers).toEqual(["pay_to_ata_missing"]);
    expect(result.data.warnings).toEqual([]);
    expect(result.data.readiness.verdict).toBe("ready");
  });

  it("Token hygiene verdict passed through", async () => {
    const body = {
      ...tokenHygieneFixture,
      verdict: "risk",
      reasons: ["active_token_delegates"],
      delegated_accounts: 1,
    };
    const { client } = setup(body);
    expectOperation(client, "tokenHygiene");
    const result = await client.tokenHygiene(WALLET);
    expect(result.data).toEqual(body);
    expect(result.data.verdict).toBe("risk");
    expect(result.data.reasons).toEqual(["active_token_delegates"]);
    expect(result.data.delegated_accounts).toBe(1);
  });

  it("Invalid token hygiene address rejected locally", async () => {
    const { fake, client } = setup(tokenHygieneFixture);
    expectOperation(client, "tokenHygiene");
    const error = await invalidInputField(() => client.tokenHygiene("not-an-address"));
    expect(error.field).toBe("address");
    expect(fake.requests).toHaveLength(0);
  });

  it("SOL verify amount with too many decimals rejected locally", async () => {
    const { fake, client } = setup(paymentVerifyFixture);
    expectOperation(client, "paymentVerify");
    const error = await invalidInputField(() =>
      client.paymentVerify({
        signature: SIGNATURE,
        recipient: RECIPIENT,
        mint: "SOL",
        amount: "0.0000000001",
      }),
    );
    expect(error.field).toBe("amount");
    expect(fake.requests).toHaveLength(0);
  });

  it("Invalid reference rejected locally", async () => {
    const { fake, client } = setup(paymentVerifyFixture);
    expectOperation(client, "paymentVerify");
    const error = await invalidInputField(() =>
      client.paymentVerify({
        signature: SIGNATURE,
        recipient: RECIPIENT,
        mint: "SOL",
        amount: "0.02",
        reference: "not-a-key",
      }),
    );
    expect(error.field).toBe("reference");
    expect(fake.requests).toHaveLength(0);
  });

  it("Signature that does not decode to 64 bytes rejected locally", async () => {
    const { fake, client } = setup(paymentVerifyFixture);
    expectOperation(client, "paymentVerify");
    const error = await invalidInputField(() =>
      client.paymentVerify({
        signature: "GEJySUi6LjHwQWKD2BDg3TiGKwhKmBU7JJTjZfk1RD54",
        recipient: RECIPIENT,
        mint: "SOL",
        amount: "0.02",
      }),
    );
    expect(error.field).toBe("signature");
    expect(fake.requests).toHaveLength(0);
  });

  it("SOL as the preflight asset rejected locally", async () => {
    const { fake, client } = setup(preflightFixture);
    expectOperation(client, "x402Preflight");
    const error = await invalidInputField(() =>
      client.x402Preflight({ asset: "SOL", amount: "1000000", payTo: PAY_TO, payer: PAYER }),
    );
    expect(error.field).toBe("asset");
    expect(fake.requests).toHaveLength(0);
  });

  it("Preflight amount above the u64 maximum rejected locally", async () => {
    const { fake, client } = setup(preflightFixture);
    expectOperation(client, "x402Preflight");
    const error = await invalidInputField(() =>
      client.x402Preflight({
        asset: USDC,
        amount: "18446744073709551616",
        payTo: PAY_TO,
        payer: PAYER,
      }),
    );
    expect(error.field).toBe("amount");
    expect(fake.requests).toHaveLength(0);
  });

  it("Preflight amount in display units rejected locally", async () => {
    const { fake, client } = setup(preflightFixture);
    expectOperation(client, "x402Preflight");
    const error = await invalidInputField(() =>
      client.x402Preflight({ asset: USDC, amount: "1.5", payTo: PAY_TO, payer: PAYER }),
    );
    expect(error.field).toBe("amount");
    expect(fake.requests).toHaveLength(0);
  });

  it("Transaction count out of range rejected locally", async () => {
    const { fake, client } = setup(feeReadinessFixture);
    expectOperation(client, "feeReadiness");
    const error = await invalidInputField(() =>
      client.feeReadiness(WALLET, { transactionCount: 1001 }),
    );
    expect(error.field).toBe("transactionCount");
    expect(fake.requests).toHaveLength(0);
  });

  it("Signatures per transaction out of range rejected locally", async () => {
    const { fake, client } = setup(feeReadinessFixture);
    expectOperation(client, "feeReadiness");
    const error = await invalidInputField(() => client.feeReadiness(WALLET, { signatures: 11 }));
    expect(error.field).toBe("signatures");
    expect(fake.requests).toHaveLength(0);
  });
});
