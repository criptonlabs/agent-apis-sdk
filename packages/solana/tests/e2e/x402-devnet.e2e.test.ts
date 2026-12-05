import type { KitResponse } from "@criptonlabs/agent-apis-core";
import { describe, expect, it } from "vite-plus/test";
import {
  createSolanaAgentKit,
  SOLANA_CAIP2,
  type SolanaDataPort,
  type SolanaPayAsset,
} from "../../src/index.js";
import {
  guardedBaseUrl,
  payerKey,
  recordingTransport,
  requireEnv,
  type SentRequest,
} from "./e2e-env.js";

// A well-known mainnet account: the API reads Solana data from mainnet while payments run on devnet.
const DESTINATION = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const SYSTEM_PROGRAM = "11111111111111111111111111111111";
// Public mainnet wallet of the recorded fixture: the API reads its mainnet balance, so readiness can
// answer `ready`; the prepare is unsigned and never submitted.
const PREPARE_SOURCE = "2wKupLR9q6wXYppw8Gr2NvWxKBUqm4PPJKkQfoxHDBg4";

// Design D10 and D12 of `kit-endpoint-audit`: the inputs of the 6 routes of API 0.27
// (`tests/fixtures/PROVENANCE.md`; the preflight is the spec's "Solana x402 preflight of a USDC
// requirement"), mainnet values the API reads while payments run on devnet. The cases assert that
// each answer parses (the kit validates it with the route schema), the receipts and the
// `PAYMENT-SIGNATURE` size, never a verdict: the live state moves.
const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const HYGIENE_ACCOUNT = "83astBRguLMdt2h5U1Tpdq5tjFoJ6noeGwaY3mDLVcri";
// A `PAYMENT-SIGNATURE` whose encoded size exceeds 8192 bytes is refused by the API.
const PAYMENT_SIGNATURE_LIMIT = 8192;

interface RouteCase {
  route: string;
  call: (data: SolanaDataPort) => Promise<KitResponse<{ meta: unknown }>>;
}

const API_027_ROUTES: RouteCase[] = [
  {
    route: "address/{address}/kind",
    call: (data) => data.addressKind("Ffeie177PRngys3SwNH44AYdT9yExm63GAmTXHdmL1k1"),
  },
  { route: "stablecoin/{mint}", call: (data) => data.stablecoin(USDC_MINT) },
  {
    route: "payment/verify",
    call: (data) =>
      data.paymentVerify({
        signature:
          "B7yABUkY4RudiDfoax94mfqVv2YuNJ4AVsg7LjdFT9Qm8bScsw3PoB2LxpuUqzCkiniKQJ9AKXfSfWaw1kWYFaF",
        recipient: "GEJySUi6LjHwQWKD2BDg3TiGKwhKmBU7JJTjZfk1RD54",
        mint: "SOL",
        amount: "0.02",
      }),
  },
  {
    route: "account/{address}/fee-readiness",
    call: (data) => data.feeReadiness(HYGIENE_ACCOUNT, { transactionCount: 10, signatures: 2 }),
  },
  {
    route: "account/{address}/token-hygiene",
    call: (data) => data.tokenHygiene(HYGIENE_ACCOUNT),
  },
  {
    route: "x402/preflight",
    call: (data) =>
      data.x402Preflight({
        asset: USDC_MINT,
        amount: "1000000",
        payTo: "29d2S7vB453rNYFdR5Ycwt7y9haRT5fwVwL9zTmBhfV2",
        payer: "6vk7icY2FzdMTzMGE4aNRSzovanAmS7xsv9uHwj4YuzY",
      }),
  },
];

// Design D10 and D13 of `kit-sync-035`: the inputs of the 3 routes of API 0.35, the ones of the
// recorded fixtures (`tests/fixtures/PROVENANCE.md`). The expiry pair is the OpenAPI example: the
// payments of this run expose no blockhash, and the API reads Solana data from mainnet, where it
// answers a verdict for that pair. The metrics answer `warming_up` on a fresh stack, so the cases
// assert parsing, receipts and the `PAYMENT-SIGNATURE` size, never a value.
const API_035_ROUTES: RouteCase[] = [
  {
    route: "transaction/expiry",
    call: (data) =>
      data.transactionExpiry({
        signature:
          "B7yABUkY4RudiDfoax94mfqVv2YuNJ4AVsg7LjdFT9Qm8bScsw3PoB2LxpuUqzCkiniKQJ9AKXfSfWaw1kWYFaF",
        blockhash: "8BLYkYHZUjAgxoFbvV8QVSR6uFbgfhvLBSAHb9GJu8kV",
      }),
  },
  { route: "metrics/fee-regime", call: (data) => data.metricsFeeRegime() },
  {
    route: "metrics/stablecoin-supply",
    call: (data) => data.metricsStablecoinSupply({ mint: USDC_MINT, window: "24h" }),
  },
];

describe("Solana x402 devnet end to end (opt-in)", () => {
  it("reads the free latest slot without credentials or payment", async () => {
    const baseUrl = guardedBaseUrl();

    const kit = createSolanaAgentKit({ baseUrl });
    const response = await kit.data.latestSlot();

    expect(response.data.meta).toBeDefined();
    expect(response.receipt).toBeNull();
  }, 60_000);

  // Free tier (design D11): readiness is read from the free route; nothing is signed, paid or sent.
  it("Prepared transfer against API 0.27", async () => {
    const baseUrl = guardedBaseUrl();
    const source = PREPARE_SOURCE;

    const kit = createSolanaAgentKit({ baseUrl });
    const prepared = await kit.prepareTransfer({
      source,
      destination: DESTINATION,
      mint: "SOL",
      amount: "0.001",
    });

    expect(prepared.readiness.verdict).toBe("ready");
    expect(prepared.readiness.amount_atomic).toBe("1000000");
    expect(prepared.transaction.feePayer).toBe(source);
    expect(prepared.transaction.recentBlockhash).toBeNull();
    expect(prepared.transaction.instructions).toHaveLength(1);
    const [transfer] = prepared.transaction.instructions;
    expect(transfer?.programAddress).toBe(SYSTEM_PROGRAM);
    expect(transfer?.accounts).toEqual([
      { address: source, signer: true, writable: true },
      { address: DESTINATION, signer: false, writable: true },
    ]);
    // System Program Transfer: u32 LE discriminator 2, then the lamports as u64 LE.
    const data = Buffer.from(transfer?.data ?? "", "base64");
    expect(data.readUInt32LE(0)).toBe(2);
    expect(data.readBigUInt64LE(4)).toBe(1_000_000n);
  }, 60_000);

  // Since the API change `per-call-tiers-and-catalog`, every `/v1/pro/*` route is paid per call or
  // with credits; `transfer-readiness` is paid per call here.
  it("pays a pro transfer-readiness call on devnet and records the spend", async () => {
    const baseUrl = guardedBaseUrl();
    const key = payerKey();
    const source = requireEnv("CRIPTON_E2E_SOLANA_SOURCE");
    const asset = (process.env["CRIPTON_SOLANA_PAY_ASSET"] ?? "USDC") as SolanaPayAsset;

    const kit = createSolanaAgentKit({
      baseUrl,
      tier: "pro",
      wallet: { key, network: "devnet", asset },
      payment: { maxPerCall: "0.05", sessionBudget: "0.2" },
    });
    const response = await kit.data.transferReadiness({
      source,
      destination: DESTINATION,
      mint: "SOL",
      amount: "0.001",
    });

    expect(response.receipt).not.toBeNull();
    expect(response.receipt?.network).toBe(SOLANA_CAIP2.devnet);
    expect(Number(kit.spent())).toBeGreaterThan(0);
    expect(Number(kit.spent())).toBeLessThanOrEqual(0.05);
  }, 90_000);

  describe("API 0.27 routes on the free tier", () => {
    it.each(API_027_ROUTES)("$route", expectFreeAnswer, 60_000);
  });

  // One kit per route, with the budget of the paid case above: the 6 calls run one after the other.
  describe("API 0.27 routes paid per call", () => {
    it.each(API_027_ROUTES)("$route", expectPaidAnswer, 90_000);
  });

  describe("API 0.35 routes on the free tier", () => {
    it.each(API_035_ROUTES)("$route", expectFreeAnswer, 60_000);
  });

  // One kit per route, with the budget of the paid case above: the 3 calls run one after the other.
  describe("API 0.35 routes paid per call", () => {
    it.each(API_035_ROUTES)("$route", expectPaidAnswer, 90_000);
  });
});

async function expectFreeAnswer({ call }: RouteCase): Promise<void> {
  const kit = createSolanaAgentKit({ baseUrl: guardedBaseUrl() });
  const response = await call(kit.data);

  expect(response.data.meta).toBeDefined();
  expect(response.receipt).toBeNull();
}

async function expectPaidAnswer({ route, call }: RouteCase): Promise<void> {
  const asset = (process.env["CRIPTON_SOLANA_PAY_ASSET"] ?? "USDC") as SolanaPayAsset;
  const sent: SentRequest[] = [];
  const kit = createSolanaAgentKit({
    baseUrl: guardedBaseUrl(),
    tier: "pro",
    wallet: { key: payerKey(), network: "devnet", asset },
    payment: { maxPerCall: "0.05", sessionBudget: "0.2" },
    transport: recordingTransport(sent),
  });
  const response = await call(kit.data);

  expect(response.data.meta).toBeDefined();
  expect(response.receipt).not.toBeNull();
  expect(response.receipt?.network).toBe(SOLANA_CAIP2.devnet);
  const sizes = sent.flatMap((request) =>
    request.paymentSignatureBytes === null ? [] : [request.paymentSignatureBytes],
  );
  expect(sizes.length).toBeGreaterThan(0);
  for (const size of sizes) expect(size).toBeLessThanOrEqual(PAYMENT_SIGNATURE_LIMIT);
  console.info(`payment-signature-bytes ${route} ${Math.max(...sizes)}`);
}
