import {
  ApiClient,
  CriptonResponseError,
  CriptonValidationError,
} from "@criptonlabs/agent-apis-core";
import { describe, expect, it } from "vite-plus/test";
import { createXrplDataClient } from "../../../src/infrastructure/http/xrpl-client.js";
import { FakeTransport } from "../../../../core/tests/support/fake-transport.js";
import addressKindFixture from "../../fixtures/responses/address-kind.json" with { type: "json" };
import stablecoinFixture from "../../fixtures/responses/stablecoin.json" with { type: "json" };
import mptFixture from "../../fixtures/responses/mpt.json" with { type: "json" };
import paymentVerifyFixture from "../../fixtures/responses/payment-verify.json" with { type: "json" };
import preflightFixture from "../../fixtures/responses/x402-preflight.json" with { type: "json" };
import eligibilityFixture from "../../fixtures/responses/domain-eligibility.json" with { type: "json" };
import offersFixture from "../../fixtures/responses/account-offers.json" with { type: "json" };
import commitmentsFixture from "../../fixtures/responses/account-commitments.json" with { type: "json" };
import pressureFixture from "../../fixtures/responses/metrics-pressure.json" with { type: "json" };
import pegFixture from "../../fixtures/responses/metrics-peg.json" with { type: "json" };
import fxBasisFixture from "../../fixtures/responses/metrics-fx-basis.json" with { type: "json" };
import arbitrageFixture from "../../fixtures/responses/metrics-arbitrage.json" with { type: "json" };
import liquidityStressFixture from "../../fixtures/responses/metrics-liquidity-stress.json" with { type: "json" };

const GATEHUB = "rhub8VRN55s94qWKDv6jmDy1pUykJzF3wq";
const BITSTAMP = "rvYAfWj5gh67oV6fW32ZzP3Aw4Eubs59B";
const RLUSD_CODE = "524C555344000000000000000000000000000000";
const RLUSD_ISSUER = "rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De";
const RLUSD = `${RLUSD_CODE}.${RLUSD_ISSUER}`;
const USDC = "5553444300000000000000000000000000000000.rGm7WCVp9gb4jZHWTEtGUr4dd74z2XuWhE";
const MPT_ISSUANCE_ID = "05FA6AB8561E39FA605779B829BB5974E82B40AF173D6AF3";
const TX_HASH = "002C12C53476173ABC1001505C40A24CCC90F642480C924C1B748E339FA1B069";
const DOMAIN_ID = "DBABFD44A80DB623522628550B270FA5E2A845341E137530728E2E3699181A4E";
const DOMAIN_ACCOUNT = "rcKV6taNcBAi8GxudZnMdFUPcH3Ls5TAv";
const OFFERS_ACCOUNT = "rGAs3npYy1VwLPE92kvKvA2QYLR6FSA9n6";
const VERIFY_DESTINATION = "rfaecmugiPaAkFpBT9Bmq8f3n42oXe6m1C";
const VERIFY_SOURCE = "rEPak6n2CEsQmowqsTMnkooskcLaGW9MzE";
const BASE = "https://api.criptonlabs.com";
// Baseline figures of API 0.35.0, built over the recorded 0.27 fixtures (design D10).
const SPREAD_FIGURE = {
  figure: "spread_bps",
  points: 672,
  gaps: 0,
  median: "5.5",
  mean: "5.61",
  stddev: "0.8",
  live: "6.61",
  zscore: "1.25",
  robust_zscore: "0.94",
  truncated_points: null,
};
const DEPTH_FIGURE = {
  figure: "depth_bid_100",
  points: 650,
  gaps: 22,
  median: "59210.5",
  mean: "58934.18",
  stddev: "4210.77",
  live: "59572.13",
  zscore: "0.15",
  robust_zscore: null,
  truncated_points: 12,
};

// The operations of the API 0.27 routes are called through a loose view of the client, so that
// this file compiles and fails on the assertion that an operation exists while it does not yet.
type Operation = (...args: any[]) => Promise<{ data: any }>;
interface Operations {
  addressKind: Operation;
  stablecoin: Operation;
  mpt: Operation;
  paymentVerify: Operation;
  x402Preflight: Operation;
  domainEligibility: Operation;
  accountOffers: Operation;
  accountCommitments: Operation;
  metricsPressure: Operation;
  metricsPeg: Operation;
  metricsFxBasis: Operation;
  metricsArbitrage: Operation;
  metricsLiquidityStress: Operation;
}

function setup(body: object, tier?: "free" | "pro") {
  const fake = new FakeTransport().respond({ body });
  const api = new ApiClient(
    { network: "xrpl", productToken: "agent-apis-xrpl/0.0.0" },
    { transport: fake.transport, ...(tier ? { tier } : {}) },
  );
  return { fake, client: createXrplDataClient(api) as unknown as Operations };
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

describe("XRPL data client, API 0.27 routes", () => {
  it("Address kind", async () => {
    const { fake, client } = setup(addressKindFixture);
    expectOperation(client, "addressKind");
    await client.addressKind(GATEHUB);
    const url = sent(fake);
    expect(url.origin + url.pathname).toBe(`${BASE}/v1/xrpl/address/${GATEHUB}/kind`);
    expect(url.search).toBe("");
  });

  it("Stablecoin check", async () => {
    const { fake, client } = setup(stablecoinFixture);
    expectOperation(client, "stablecoin");
    await client.stablecoin(RLUSD);
    const url = sent(fake);
    expect(url.origin + url.pathname).toBe(`${BASE}/v1/xrpl/stablecoin/${RLUSD}`);
    expect(url.search).toBe("");
  });

  it("MPT issuance", async () => {
    const { fake, client } = setup(mptFixture);
    expectOperation(client, "mpt");
    await client.mpt(MPT_ISSUANCE_ID);
    const url = sent(fake);
    expect(url.origin + url.pathname).toBe(`${BASE}/v1/xrpl/mpt/${MPT_ISSUANCE_ID}`);
    expect(url.search).toBe("");
  });

  it("Payment verify with every parameter", async () => {
    const { fake, client } = setup(paymentVerifyFixture);
    expectOperation(client, "paymentVerify");
    await client.paymentVerify({
      hash: TX_HASH,
      destination: VERIFY_DESTINATION,
      asset: "XRP",
      amount: "0.00001",
      destinationTag: 12345,
      source: VERIFY_SOURCE,
      lastLedgerSequence: 108267504,
    });
    const url = sent(fake);
    expect(url.origin + url.pathname).toBe(`${BASE}/v1/xrpl/payment/verify`);
    expect(query(url)).toEqual({
      hash: TX_HASH,
      destination: VERIFY_DESTINATION,
      asset: "XRP",
      amount: "0.00001",
      destination_tag: "12345",
      source: VERIFY_SOURCE,
      last_ledger_sequence: "108267504",
    });
  });

  it("Payment verify without optional parameters", async () => {
    const { fake, client } = setup(paymentVerifyFixture);
    expectOperation(client, "paymentVerify");
    await client.paymentVerify({
      hash: TX_HASH,
      destination: VERIFY_DESTINATION,
      asset: "XRP",
      amount: "0.00001",
    });
    const url = sent(fake);
    expect(url.pathname).toBe("/v1/xrpl/payment/verify");
    expect(query(url)).toEqual({
      hash: TX_HASH,
      destination: VERIFY_DESTINATION,
      asset: "XRP",
      amount: "0.00001",
    });
  });

  it("x402 preflight of an RLUSD requirement", async () => {
    const { fake, client } = setup(preflightFixture);
    expectOperation(client, "x402Preflight");
    await client.x402Preflight({
      asset: RLUSD_CODE,
      issuer: RLUSD_ISSUER,
      amount: "1",
      payTo: BITSTAMP,
      payer: GATEHUB,
      destinationTag: 12345,
    });
    const url = sent(fake);
    expect(url.origin + url.pathname).toBe(`${BASE}/v1/xrpl/x402/preflight`);
    expect(query(url)).toEqual({
      asset: RLUSD_CODE,
      issuer: RLUSD_ISSUER,
      amount: "1",
      pay_to: BITSTAMP,
      payer: GATEHUB,
      destination_tag: "12345",
    });
  });

  it("Domain eligibility", async () => {
    const { fake, client } = setup(eligibilityFixture);
    expectOperation(client, "domainEligibility");
    await client.domainEligibility(DOMAIN_ID, { account: DOMAIN_ACCOUNT });
    const url = sent(fake);
    expect(url.origin + url.pathname).toBe(`${BASE}/v1/xrpl/domain/${DOMAIN_ID}/eligibility`);
    expect(query(url)).toEqual({ account: DOMAIN_ACCOUNT });
  });

  it("Account offers page", async () => {
    const { fake, client } = setup(offersFixture);
    expectOperation(client, "accountOffers");
    const marker = offersFixture.marker as string;
    await client.accountOffers(OFFERS_ACCOUNT, { limit: 20, marker });
    const url = sent(fake);
    expect(url.origin + url.pathname).toBe(`${BASE}/v1/xrpl/account/${OFFERS_ACCOUNT}/offers`);
    expect(query(url)).toEqual({ limit: "20", marker });
  });

  it("Account commitments", async () => {
    const { fake, client } = setup(commitmentsFixture);
    expectOperation(client, "accountCommitments");
    await client.accountCommitments(OFFERS_ACCOUNT);
    const url = sent(fake);
    expect(url.origin + url.pathname).toBe(`${BASE}/v1/xrpl/account/${OFFERS_ACCOUNT}/commitments`);
    expect(url.search).toBe("");
  });

  it("Pressure of a pair", async () => {
    const { fake, client } = setup(pressureFixture);
    expectOperation(client, "metricsPressure");
    await client.metricsPressure({ base: "XRP", quote: RLUSD });
    const url = sent(fake);
    expect(url.origin + url.pathname).toBe(`${BASE}/v1/xrpl/metrics/pressure`);
    expect(query(url)).toEqual({ base: "XRP", quote: RLUSD });
  });

  it("Peg against the default", async () => {
    const { fake, client } = setup(pegFixture);
    expectOperation(client, "metricsPeg");
    await client.metricsPeg({ asset: RLUSD });
    const url = sent(fake);
    expect(url.origin + url.pathname).toBe(`${BASE}/v1/xrpl/metrics/peg`);
    expect(query(url)).toEqual({ asset: RLUSD });
  });

  it("Peg against another stablecoin", async () => {
    const { fake, client } = setup(pegFixture);
    expectOperation(client, "metricsPeg");
    await client.metricsPeg({ asset: RLUSD, against: USDC });
    const url = sent(fake);
    expect(url.origin + url.pathname).toBe(`${BASE}/v1/xrpl/metrics/peg`);
    expect(query(url)).toEqual({ asset: RLUSD, against: USDC });
  });

  it("Liquidity stress", async () => {
    const { fake, client } = setup(liquidityStressFixture);
    expectOperation(client, "metricsLiquidityStress");
    await client.metricsLiquidityStress({ asset: RLUSD });
    const url = sent(fake);
    expect(url.origin + url.pathname).toBe(`${BASE}/v1/xrpl/metrics/liquidity-stress`);
    expect(query(url)).toEqual({ asset: RLUSD });
  });

  it("Arbitrage with triangles", async () => {
    const { fake, client } = setup(arbitrageFixture);
    expectOperation(client, "metricsArbitrage");
    await client.metricsArbitrage({ base: "XRP", quote: RLUSD, includeTriangles: true });
    const url = sent(fake);
    expect(url.origin + url.pathname).toBe(`${BASE}/v1/xrpl/metrics/arbitrage`);
    expect(query(url)).toEqual({ base: "XRP", quote: RLUSD, include_triangles: "true" });
  });

  it("Arbitrage without the triangles flag", async () => {
    const { fake, client } = setup(arbitrageFixture);
    expectOperation(client, "metricsArbitrage");
    await client.metricsArbitrage({ base: "XRP", quote: RLUSD });
    const url = sent(fake);
    expect(url.pathname).toBe("/v1/xrpl/metrics/arbitrage");
    expect(url.searchParams.has("include_triangles")).toBe(false);
    expect(query(url)).toEqual({ base: "XRP", quote: RLUSD });
  });

  it("FX basis", async () => {
    const { fake, client } = setup(fxBasisFixture);
    expectOperation(client, "metricsFxBasis");
    await client.metricsFxBasis();
    const url = sent(fake);
    expect(url.origin + url.pathname).toBe(`${BASE}/v1/xrpl/metrics/fx-basis`);
    expect(url.search).toBe("");
  });

  it("New route on the paid tier", async () => {
    const { fake, client } = setup(pegFixture, "pro");
    expectOperation(client, "metricsPeg");
    await client.metricsPeg({ asset: RLUSD });
    const url = sent(fake);
    expect(url.origin + url.pathname).toBe(`${BASE}/v1/pro/xrpl/metrics/peg`);
  });

  it("Payment verify verdict passed through", async () => {
    const body = {
      ...paymentVerifyFixture,
      verdict: "not_found_recent",
      failure_code: null,
      delivered: null,
      excess: null,
      ledger_index: null,
      settled_at: null,
      meta: { ...paymentVerifyFixture.meta, ledger_index: null },
    };
    const { client } = setup(body);
    expectOperation(client, "paymentVerify");
    const result = await client.paymentVerify({
      hash: TX_HASH,
      destination: VERIFY_DESTINATION,
      asset: "XRP",
      amount: "0.00001",
    });
    expect(result.data).toEqual(body);
    expect(result.data.verdict).toBe("not_found_recent");
    expect(result.data.failure_code).toBeNull();
    expect(result.data.delivered).toBeNull();
    expect(result.data.excess).toBeNull();
    expect(result.data.ledger_index).toBeNull();
    expect(result.data.settled_at).toBeNull();
    expect(result.data.meta.ledger_index).toBeNull();
  });

  it("Preflight warning passed through", async () => {
    const body = {
      ...preflightFixture,
      verdict: "warn",
      blockers: [],
      warnings: ["payer_readiness_unknown"],
      readiness: {
        ...preflightFixture.readiness,
        verdict: "unknown",
        checks_failed: ["network_health"],
      },
    };
    const { client } = setup(body);
    expectOperation(client, "x402Preflight");
    const result = await client.x402Preflight({
      asset: "XRP",
      amount: "10000000",
      payTo: GATEHUB,
      payer: BITSTAMP,
    });
    expect(result.data).toEqual(body);
    expect(result.data.verdict).toBe("warn");
    expect(result.data.blockers).toEqual([]);
    expect(result.data.warnings).toEqual(["payer_readiness_unknown"]);
    expect(result.data.readiness.verdict).toBe("unknown");
    expect(result.data.readiness.checks_failed).toEqual(["network_health"]);
  });

  it("Unknown address passed through", async () => {
    const body = {
      ...addressKindFixture,
      kind: "not_found",
      flags: null,
      regular_key: null,
      signer_list_set: null,
      blackholed: null,
      payment_hints: [],
    };
    const { client } = setup(body);
    expectOperation(client, "addressKind");
    const result = await client.addressKind(GATEHUB);
    expect(result.data).toEqual(body);
    expect(result.data.kind).toBe("not_found");
    expect(result.data.flags).toBeNull();
    expect(result.data.regular_key).toBeNull();
    expect(result.data.signer_list_set).toBeNull();
    expect(result.data.blackholed).toBeNull();
    expect(result.data.payment_hints).toEqual([]);
  });

  it("Metric without a score passed through", async () => {
    const body = {
      ...pressureFixture,
      mid: null,
      spread_bps: null,
      bands: null,
      score: null,
      band: null,
      reasons: ["one_sided_book"],
    };
    const { client } = setup(body);
    expectOperation(client, "metricsPressure");
    const result = await client.metricsPressure({ base: "XRP", quote: RLUSD });
    expect(result.data).toEqual(body);
    expect(result.data.mid).toBeNull();
    expect(result.data.spread_bps).toBeNull();
    expect(result.data.bands).toBeNull();
    expect(result.data.score).toBeNull();
    expect(result.data.band).toBeNull();
    expect(result.data.reasons).toEqual(["one_sided_book"]);
  });

  it("Unknown metric reason passes through", async () => {
    const body = { ...pegFixture, status: "unknown", reasons: ["future_reason"] };
    const { client } = setup(body);
    expectOperation(client, "metricsPeg");
    const result = await client.metricsPeg({ asset: RLUSD });
    expect(result.data).toEqual(body);
    expect(result.data.status).toBe("unknown");
    expect(result.data.reasons).toEqual(["future_reason"]);
  });

  it("Baseline figure members passed through", async () => {
    const body = {
      ...pressureFixture,
      baseline: { window: "7d", figures: [SPREAD_FIGURE, DEPTH_FIGURE] },
    };
    const { client } = setup(body);
    expectOperation(client, "metricsPressure");
    const result = await client.metricsPressure({ base: "XRP", quote: RLUSD });
    expect(result.data).toEqual(body);
    const [spread, depth] = result.data.baseline.figures;
    expect(spread).toEqual(SPREAD_FIGURE);
    expect(spread.zscore).toBe("1.25");
    expect(spread.robust_zscore).toBe("0.94");
    expect(spread.truncated_points).toBeNull();
    expect(depth).toEqual(DEPTH_FIGURE);
    expect(depth.robust_zscore).toBeNull();
    expect(depth.truncated_points).toBe(12);
  });

  it("Former baseline figure rejected", async () => {
    // The 0.27.0 shape: neither member. A figure with only one of the two is not the 0.35.0 shape
    // either: both members are required.
    const former = {
      figure: "spread_bps",
      points: 672,
      gaps: 0,
      median: "5.5",
      mean: "5.61",
      stddev: "0.8",
      live: "6.61",
      zscore: "1.25",
    };
    const figures = [
      former,
      { ...former, truncated_points: null },
      { ...former, robust_zscore: "0.94" },
    ];
    for (const figure of figures) {
      const { client } = setup({ ...pegFixture, baseline: { window: "7d", figures: [figure] } });
      expectOperation(client, "metricsPeg");
      const error = await client.metricsPeg({ asset: RLUSD }).catch((e: unknown) => e);
      expect(error, `figure members ${Object.keys(figure).join(",")}`).toBeInstanceOf(
        CriptonResponseError,
      );
      expect(error).toMatchObject({ code: "invalid-response" });
    }
  });

  it("Peg time in band passed through", async () => {
    const timeInBand = {
      window: "7d",
      points: 672,
      gaps: 0,
      on_peg_ratio: "0.982142857142857143",
      drifting_ratio: "0.017857142857142857",
      off_peg_ratio: "0",
    };
    const body = { ...pegFixture, time_in_band: timeInBand };
    const { client } = setup(body);
    expectOperation(client, "metricsPeg");
    const result = await client.metricsPeg({ asset: RLUSD });
    expect(result.data).toEqual(body);
    expect(result.data.time_in_band).toEqual(timeInBand);
  });

  it("Peg without time in band", async () => {
    const body = { ...pegFixture, baseline: null, reasons: ["not_tracked"] };
    const { client } = setup(body);
    expectOperation(client, "metricsPeg");
    const result = await client.metricsPeg({ asset: RLUSD });
    expect(result.data).toEqual(body);
    expect(result.data).not.toHaveProperty("time_in_band");
    expect(result.data.baseline).toBeNull();
    expect(result.data.reasons).toEqual(["not_tracked"]);
  });

  it("MPT id on the stablecoin check rejected", async () => {
    const { fake, client } = setup(stablecoinFixture);
    expectOperation(client, "stablecoin");
    const error = await invalidInputField(() => client.stablecoin(MPT_ISSUANCE_ID));
    expect(error.field).toBe("asset");
    expect(fake.requests).toHaveLength(0);
  });

  it("Invalid payer address rejected locally", async () => {
    const { fake, client } = setup(preflightFixture);
    expectOperation(client, "x402Preflight");
    const error = await invalidInputField(() =>
      client.x402Preflight({
        asset: "XRP",
        amount: "10000000",
        payTo: GATEHUB,
        payer: "not-an-address",
      }),
    );
    expect(error.field).toBe("payer");
    expect(fake.requests).toHaveLength(0);
  });

  it("Short transaction hash rejected locally", async () => {
    const { fake, client } = setup(paymentVerifyFixture);
    expectOperation(client, "paymentVerify");
    const error = await invalidInputField(() =>
      client.paymentVerify({
        hash: "002C12C5",
        destination: VERIFY_DESTINATION,
        asset: "XRP",
        amount: "0.00001",
      }),
    );
    expect(error.field).toBe("hash");
    expect(fake.requests).toHaveLength(0);
  });

  it("MPT issuance id of the wrong length rejected locally", async () => {
    const { fake, client } = setup(mptFixture);
    expectOperation(client, "mpt");
    const error = await invalidInputField(() =>
      client.mpt("05FA6AB8561E39FA605779B829BB5974E82B40AF"),
    );
    expect(error.field).toBe("mptIssuanceId");
    expect(fake.requests).toHaveLength(0);
  });

  it("Invalid domain id rejected locally on eligibility", async () => {
    const { fake, client } = setup(eligibilityFixture);
    expectOperation(client, "domainEligibility");
    const error = await invalidInputField(() =>
      client.domainEligibility("DBABFD44", { account: DOMAIN_ACCOUNT }),
    );
    expect(error.field).toBe("domainId");
    expect(fake.requests).toHaveLength(0);
  });

  it("Offers limit out of range", async () => {
    const { fake, client } = setup(offersFixture);
    expectOperation(client, "accountOffers");
    const error = await invalidInputField(() =>
      client.accountOffers(OFFERS_ACCOUNT, { limit: 51 }),
    );
    expect(error.field).toBe("limit");
    expect(fake.requests).toHaveLength(0);
  });

  it("Last ledger sequence out of range", async () => {
    const { fake, client } = setup(paymentVerifyFixture);
    expectOperation(client, "paymentVerify");
    const error = await invalidInputField(() =>
      client.paymentVerify({
        hash: TX_HASH,
        destination: VERIFY_DESTINATION,
        asset: "XRP",
        amount: "0.00001",
        lastLedgerSequence: 0,
      }),
    );
    expect(error.field).toBe("lastLedgerSequence");
    expect(fake.requests).toHaveLength(0);
  });

  it("Preflight asset with an issuer rejected locally", async () => {
    const { fake, client } = setup(preflightFixture);
    expectOperation(client, "x402Preflight");
    const error = await invalidInputField(() =>
      client.x402Preflight({
        asset: "USD.rvYAfWj5gh67oV6fW32ZzP3Aw4Eubs59B",
        amount: "1",
        payTo: GATEHUB,
        payer: BITSTAMP,
      }),
    );
    expect(error.field).toBe("asset");
    expect(fake.requests).toHaveLength(0);
  });

  it("Hex form of XRP rejected as a preflight asset", async () => {
    const { fake, client } = setup(preflightFixture);
    expectOperation(client, "x402Preflight");
    const error = await invalidInputField(() =>
      client.x402Preflight({
        asset: "0000000000000000000000005852500000000000",
        amount: "1",
        payTo: GATEHUB,
        payer: BITSTAMP,
      }),
    );
    expect(error.field).toBe("asset");
    expect(fake.requests).toHaveLength(0);
  });

  it("Triangles flag that is not a boolean rejected locally", async () => {
    const { fake, client } = setup(arbitrageFixture);
    expectOperation(client, "metricsArbitrage");
    const error = await invalidInputField(() =>
      client.metricsArbitrage({ base: "XRP", quote: RLUSD, includeTriangles: "yes" }),
    );
    expect(error.field).toBe("includeTriangles");
    expect(fake.requests).toHaveLength(0);
  });

  it("MPT id on payment verify", async () => {
    const { fake, client } = setup(paymentVerifyFixture);
    expectOperation(client, "paymentVerify");
    const refusal = await client
      .paymentVerify({
        hash: TX_HASH,
        destination: VERIFY_DESTINATION,
        asset: MPT_ISSUANCE_ID,
        amount: "150",
      })
      .then(
        () => undefined,
        (thrown: unknown) => thrown,
      );
    expect(refusal, "the MPT issuance id is accepted as the verify asset").toBeUndefined();
    const url = sent(fake);
    expect(url.origin + url.pathname).toBe(`${BASE}/v1/xrpl/payment/verify`);
    expect(query(url)).toMatchObject({ asset: MPT_ISSUANCE_ID, amount: "150" });
  });
});
