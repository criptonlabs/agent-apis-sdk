import type { PaymentOption } from "@criptonlabs/agent-apis-core";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vite-plus/test";
import {
  creditToken,
  decodePaymentRequired,
  encodePaymentRequired,
  loadFixture,
  settlementHeader,
  topupCreated,
  type ResponseFixture,
} from "../../../../core/tests/support/credit-fixtures.js";
import {
  FakeTransport,
  type ScriptedResponse,
} from "../../../../core/tests/support/fake-transport.js";
import { problem } from "../../../../core/tests/support/x402-fixtures.js";
import { PAY_ASSET_MINTS, SOLANA_CAIP2, createSolanaAgentKit } from "../../../src/index.js";
import solReadinessFixture from "../../fixtures/responses/transfer-readiness-sol.json" with { type: "json" };
import { startFakeSolanaRpc, type FakeSolanaRpc } from "../../support/fake-solana-rpc.js";
import { DESTINATION, stopSubmitKits, submitKit } from "../../support/interface-kit.js";
import { throwawayAddress, throwawayKey } from "../../support/keys.js";

const READINESS_PATH = "/v1/pro/solana/transfer-readiness";
const SOLANA_SIGNATURE = "5".repeat(88);
const VERIFY_OR_PREFLIGHT = /\/(payment\/verify|x402\/preflight|transaction\/expiry)$/;

function devnetOption(asset: "USDC" | "EURC", amount: string): PaymentOption {
  return {
    scheme: "exact",
    network: SOLANA_CAIP2.devnet,
    asset: PAY_ASSET_MINTS[asset].devnet,
    amount,
    payTo: throwawayAddress(),
    maxTimeoutSeconds: 60,
    extra: { feePayer: throwawayAddress() },
  };
}

/** The 402 of the paid transfer readiness route with one requirement. */
function readinessChallenge(option: PaymentOption): ScriptedResponse {
  const required = {
    x402Version: 2,
    resource: { url: `https://api.criptonlabs.com${READINESS_PATH}` },
    accepts: [option],
  };
  const header = Buffer.from(JSON.stringify(required)).toString("base64");
  return problem("payment-required", 402, { "PAYMENT-REQUIRED": header });
}

/** The recorded top-up challenge of `usd-starter`, rebound to `eur-1` with the given offers. */
function eurOneChallenge(accepts: PaymentOption[]): ResponseFixture {
  const recorded = loadFixture("topup-challenge-usd-starter");
  const required = decodePaymentRequired(recorded.headers["payment-required"] ?? "");
  const path = "/v1/pro/credits/eur-1";
  const rebound = { ...required, resource: { url: `https://api.criptonlabs.com${path}` }, accepts };
  return {
    ...recorded,
    headers: { ...recorded.headers, "payment-required": encodePaymentRequired(rebound) },
    body: { ...recorded.body, ...rebound, instance: path },
  };
}

function verifyOrPreflightRequests(fake: FakeTransport): string[] {
  return fake.requests
    .map((request) => new URL(request.url).pathname)
    .filter((path) => VERIFY_OR_PREFLIGHT.test(path));
}

let rpc: FakeSolanaRpc;

beforeAll(async () => {
  rpc = await startFakeSolanaRpc();
});

afterAll(async () => {
  await rpc.stop();
});

afterEach(stopSubmitKits);

describe("Solana payment verification and preflight only on request", () => {
  it("Paid Solana call sends no verification", async () => {
    const key = throwawayKey();
    const settlement = settlementHeader({
      transaction: SOLANA_SIGNATURE,
      network: SOLANA_CAIP2.devnet,
      payer: key.address,
    });
    const fake = new FakeTransport()
      .respond(readinessChallenge(devnetOption("USDC", "14520")))
      .respond({
        status: 200,
        headers: { "PAYMENT-RESPONSE": settlement },
        body: solReadinessFixture,
      });
    const kit = createSolanaAgentKit({
      transport: fake.transport,
      tier: "pro",
      wallet: { key: key.base58, network: "devnet", rpcUrl: rpc.url },
      payment: { maxPerCall: "0.05" },
    });

    await kit.data.transferReadiness({
      source: solReadinessFixture.source,
      destination: solReadinessFixture.destination,
      mint: "SOL",
      amount: solReadinessFixture.amount,
    });

    const paths = fake.requests.map((request) => new URL(request.url).pathname);
    expect(paths, "the original request and its paid retry only").toEqual([
      READINESS_PATH,
      READINESS_PATH,
    ]);
    expect(fake.requests[1]?.headers["payment-signature"], "the retry is the paid one").toBeTypeOf(
      "string",
    );
    expect(verifyOrPreflightRequests(fake)).toEqual([]);
  });

  it("Solana top-up sends no verification", async () => {
    const key = throwawayKey();
    const token = creditToken();
    const created = topupCreated(
      token,
      settlementHeader({
        transaction: SOLANA_SIGNATURE,
        network: SOLANA_CAIP2.devnet,
        payer: key.address,
      }),
      { wallet: `${SOLANA_CAIP2.devnet}:${key.address}`, denomination: "EUR", balance: "1" },
    );
    const fake = new FakeTransport()
      .respond(eurOneChallenge([devnetOption("EURC", "1210000")]))
      .respond(created);
    const kit = createSolanaAgentKit({
      transport: fake.transport,
      wallet: { key: key.base58, network: "devnet", asset: "EURC", rpcUrl: rpc.url },
    });

    const result = await kit.credits.topup({ bundle: "eur-1", maxAmount: "1.21" });

    expect(result.token === token, "the bundle was bought").toBe(true);
    expect(verifyOrPreflightRequests(fake)).toEqual([]);
  });

  it("Pending Solana submission sends no expiry check", async () => {
    // SOL=0.5 per transfer and SOL=2 per process, readiness `ready`, an RPC that fails after the send.
    const { kit, fake, rpc, address } = await submitKit({ outcome: "pending" });

    const outcome = await kit.submitTransfer(
      { source: address, destination: DESTINATION, mint: "SOL", amount: "0.01" },
      { maxAmount: "0.5" },
    );

    expect(outcome.status, "the transfer was sent and its outcome is pending").toBe("pending");
    expect(rpc.methods, "the transfer reached the RPC").toContain("sendTransaction");
    expect(fake.requests.length, "the readiness request was sent").toBeGreaterThan(0);
    expect(verifyOrPreflightRequests(fake)).toEqual([]);
  });
});
