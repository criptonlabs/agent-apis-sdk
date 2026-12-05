import { add, type KitResponse, type PaymentReceipt } from "@criptonlabs/agent-apis-core";
import { describe, expect, it } from "vite-plus/test";
import { Wallet } from "xrpl";
import { RLUSD_ISSUER, createXrplAgentKit, type XrplDataPort } from "../../src/index.js";
import {
  decimalOf,
  guardedBaseUrl,
  payerSeed,
  recordingTransport,
  type SentRequest,
} from "./e2e-env.js";

// Public mainnet accounts: the API reads XRPL data from mainnet while payments run on testnet.
// The prepare is unsigned and never submitted. Bitstamp requires a destination tag.
const PREPARE_SOURCE = "rhub8VRN55s94qWKDv6jmDy1pUykJzF3wq"; // GateHub
const PREPARE_DESTINATION = "rvYAfWj5gh67oV6fW32ZzP3Aw4Eubs59B"; // Bitstamp
const PREPARE_DESTINATION_TAG = 12345;

// Design D10 and D12 of `kit-endpoint-audit`: the inputs recorded from production for the 13 routes of
// API 0.27 (`tests/fixtures/PROVENANCE.md`), mainnet values the API reads while payments run on testnet.
// The cases assert that each answer parses (the kit validates it with the route schema), the
// receipts and the `PAYMENT-SIGNATURE` size, never a verdict: the live state moves.
const RLUSD_MAINNET = "524C555344000000000000000000000000000000.rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De";
const GATEHUB = "rhub8VRN55s94qWKDv6jmDy1pUykJzF3wq";
const BITSTAMP = "rvYAfWj5gh67oV6fW32ZzP3Aw4Eubs59B";
const OFFERS_ACCOUNT = "rGAs3npYy1VwLPE92kvKvA2QYLR6FSA9n6";
// A `PAYMENT-SIGNATURE` whose encoded size exceeds 8192 bytes is refused by the API.
const PAYMENT_SIGNATURE_LIMIT = 8192;

interface RouteCase {
  route: string;
  call: (data: XrplDataPort) => Promise<KitResponse<{ meta: unknown }>>;
}

const API_027_ROUTES: RouteCase[] = [
  { route: "address/{address}/kind", call: (data) => data.addressKind(GATEHUB) },
  { route: "stablecoin/{asset}", call: (data) => data.stablecoin(RLUSD_MAINNET) },
  {
    route: "mpt/{mpt_issuance_id}",
    call: (data) => data.mpt("05FA6AB8561E39FA605779B829BB5974E82B40AF173D6AF3"),
  },
  {
    route: "payment/verify",
    call: (data) =>
      data.paymentVerify({
        hash: "002C12C53476173ABC1001505C40A24CCC90F642480C924C1B748E339FA1B069",
        destination: "rfaecmugiPaAkFpBT9Bmq8f3n42oXe6m1C",
        asset: "XRP",
        amount: "0.00001",
      }),
  },
  {
    route: "x402/preflight",
    call: (data) =>
      data.x402Preflight({ asset: "XRP", amount: "10000000", payTo: GATEHUB, payer: BITSTAMP }),
  },
  {
    route: "domain/{domain_id}/eligibility",
    call: (data) =>
      data.domainEligibility("DBABFD44A80DB623522628550B270FA5E2A845341E137530728E2E3699181A4E", {
        account: "rcKV6taNcBAi8GxudZnMdFUPcH3Ls5TAv",
      }),
  },
  {
    route: "account/{address}/offers",
    call: (data) => data.accountOffers(OFFERS_ACCOUNT, { limit: 20 }),
  },
  {
    route: "account/{address}/commitments",
    call: (data) => data.accountCommitments(OFFERS_ACCOUNT),
  },
  {
    route: "metrics/pressure",
    call: (data) => data.metricsPressure({ base: "XRP", quote: RLUSD_MAINNET }),
  },
  { route: "metrics/peg", call: (data) => data.metricsPeg({ asset: RLUSD_MAINNET }) },
  { route: "metrics/fx-basis", call: (data) => data.metricsFxBasis() },
  {
    route: "metrics/arbitrage",
    call: (data) =>
      data.metricsArbitrage({ base: "XRP", quote: RLUSD_MAINNET, includeTriangles: true }),
  },
  {
    route: "metrics/liquidity-stress",
    call: (data) => data.metricsLiquidityStress({ asset: RLUSD_MAINNET }),
  },
];

// Design D10 and D13 of `kit-sync-035`: the inputs of the 4 routes of API 0.35, the ones of the
// recorded fixtures (`tests/fixtures/PROVENANCE.md`), mainnet values the API reads while payments run
// on testnet. The metrics answer `warming_up` on a fresh stack, so the cases assert parsing, receipts
// and the `PAYMENT-SIGNATURE` size, never a value.
const USDC_MAINNET = "5553444300000000000000000000000000000000.rGm7WCVp9gb4jZHWTEtGUr4dd74z2XuWhE";

const API_035_ROUTES: RouteCase[] = [
  { route: "metrics/network", call: (data) => data.metricsNetwork({ window: "1h" }) },
  {
    route: "metrics/network-history",
    call: (data) => data.metricsNetworkHistory({ window: "30d" }),
  },
  {
    route: "metrics/amm-flow",
    call: (data) => data.metricsAmmFlow({ a: "XRP", b: RLUSD_MAINNET, window: "1h" }),
  },
  {
    route: "metrics/book-trend",
    call: (data) => data.metricsBookTrend({ base: "XRP", quote: USDC_MAINNET, window: "7d" }),
  },
];

describe("XRPL x402 testnet end to end (opt-in)", () => {
  it("reads the free fee route without credentials or payment", async () => {
    const baseUrl = guardedBaseUrl();

    const kit = createXrplAgentKit({ baseUrl });
    const response = await kit.data.fee();

    expect(response.data.meta).toBeDefined();
    expect(response.receipt).toBeNull();
  }, 60_000);

  // Free tier (design D11): readiness and fee are read from the free routes; nothing is signed, paid or submitted.
  it("Prepared payment against API 0.27", async () => {
    const baseUrl = guardedBaseUrl();
    const source = PREPARE_SOURCE;
    const destination = PREPARE_DESTINATION;

    const kit = createXrplAgentKit({ baseUrl });
    const prepared = await kit.preparePayment({
      source,
      destination,
      destinationTag: PREPARE_DESTINATION_TAG,
      asset: "XRP",
      amount: "1",
    });

    expect(prepared.readiness.verdict).toBe("ready");
    expect(prepared.transaction).toMatchObject({
      TransactionType: "Payment",
      Account: source,
      Destination: destination,
      Amount: "1000000",
      DestinationTag: PREPARE_DESTINATION_TAG,
    });
    expect(prepared.transaction.SendMax).toBeUndefined();
    expect(prepared.transaction.Paths).toBeUndefined();
    expect(prepared.path).toBeNull();
    expect(prepared.fee.tier).toBe("standard");
    expect(prepared.transaction.Fee).toMatch(/^[1-9][0-9]*$/);
    expect(prepared.transaction.Fee).toBe(prepared.fee.drops);
  }, 60_000);

  // Since the API change `per-call-tiers-and-catalog`, every `/v1/pro/*` route is paid per call or
  // with credits; payment-readiness is paid per call here.
  it("pays a pro payment-readiness call on xrpl:1 and records the spend", async () => {
    const baseUrl = guardedBaseUrl();
    const seed = payerSeed();

    const kit = createXrplAgentKit({
      baseUrl,
      tier: "pro",
      wallet: { seed, network: "testnet" },
      payment: { maxPerCall: "0.05", sessionBudget: "0.2" },
    });
    const response = await kit.data.paymentReadiness({
      source: Wallet.fromSeed(seed).classicAddress,
      destination: RLUSD_ISSUER.testnet,
    });

    expect(response.receipt).not.toBeNull();
    expect(response.receipt?.network).toBe("xrpl:1");
    expect(Number(kit.spent())).toBeGreaterThan(0);
    // Live ledger: autofill, signing and the API settlement (up to 8 s) exceed the 5 s default.
  }, 60_000);

  // Design D5 of `kit-xrpl-concurrent-payments`: one wallet, two paid calls started together. The
  // kit signs one XRPL payment at a time per account, so the second payment waits for the first
  // paid retry and both calls answer; amounts come from the receipts, never from this file.
  it("Two paid calls at once from one wallet", async () => {
    const baseUrl = guardedBaseUrl();
    const seed = payerSeed();
    const source = Wallet.fromSeed(seed).classicAddress;

    const kit = createXrplAgentKit({
      baseUrl,
      tier: "pro",
      wallet: { seed, network: "testnet" },
      payment: { maxPerCall: "0.05", sessionBudget: "0.2" },
    });
    const [first, second] = await Promise.all([
      kit.data.paymentReadiness({ source, destination: RLUSD_ISSUER.testnet }),
      kit.data.paymentReadiness({ source, destination: RLUSD_ISSUER.testnet }),
    ]);

    expect(first.data.meta).toBeDefined();
    expect(second.data.meta).toBeDefined();
    const receipts = [first.receipt, second.receipt].filter(
      (receipt): receipt is PaymentReceipt => receipt !== null,
    );
    expect(receipts).toHaveLength(2);
    expect(receipts.map((receipt) => receipt.network)).toEqual(["xrpl:1", "xrpl:1"]);
    const [firstReceipt, secondReceipt] = receipts;
    expect(firstReceipt?.transaction).toBeTruthy();
    expect(secondReceipt?.transaction).toBeTruthy();
    expect(firstReceipt?.transaction).not.toBe(secondReceipt?.transaction);
    expect(kit.spent()).toBe(
      add(
        decimalOf(firstReceipt?.amount, "the first receipt amount"),
        decimalOf(secondReceipt?.amount, "the second receipt amount"),
      ),
    );
    // Two settlements run one after the other (about 8.5 s each), each with autofill, signing and
    // the paid retry, whose floor is 30 s (api-client.ts): 120 s covers two of those floors plus
    // signing, as the top-up test does for one.
  }, 120_000);

  describe("API 0.27 routes on the free tier", () => {
    it.each(API_027_ROUTES)("$route", expectFreeAnswer, 60_000);
  });

  // One kit per route, with the budget of the paid cases above: the 13 calls run one after the other.
  // Live ledger: autofill, signing and the API settlement, as the paid payment-readiness case.
  describe("API 0.27 routes paid per call", () => {
    it.each(API_027_ROUTES)("$route", expectPaidAnswer, 60_000);
  });

  describe("API 0.35 routes on the free tier", () => {
    it.each(API_035_ROUTES)("$route", expectFreeAnswer, 60_000);
  });

  // One kit per route, with the budget of the paid cases above: the 4 calls run one after the other.
  describe("API 0.35 routes paid per call", () => {
    it.each(API_035_ROUTES)("$route", expectPaidAnswer, 60_000);
  });
});

async function expectFreeAnswer({ call }: RouteCase): Promise<void> {
  const kit = createXrplAgentKit({ baseUrl: guardedBaseUrl() });
  const response = await call(kit.data);

  expect(response.data.meta).toBeDefined();
  expect(response.receipt).toBeNull();
}

async function expectPaidAnswer({ route, call }: RouteCase): Promise<void> {
  const sent: SentRequest[] = [];
  const kit = createXrplAgentKit({
    baseUrl: guardedBaseUrl(),
    tier: "pro",
    wallet: { seed: payerSeed(), network: "testnet" },
    payment: { maxPerCall: "0.05", sessionBudget: "0.2" },
    transport: recordingTransport(sent),
  });
  const response = await call(kit.data);

  expect(response.data.meta).toBeDefined();
  expect(response.receipt).not.toBeNull();
  expect(response.receipt?.network).toBe("xrpl:1");
  const sizes = sent.flatMap((request) =>
    request.paymentSignatureBytes === null ? [] : [request.paymentSignatureBytes],
  );
  expect(sizes.length).toBeGreaterThan(0);
  for (const size of sizes) expect(size).toBeLessThanOrEqual(PAYMENT_SIGNATURE_LIMIT);
  console.info(`payment-signature-bytes ${route} ${Math.max(...sizes)}`);
}
