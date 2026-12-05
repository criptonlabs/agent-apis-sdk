import {
  ApiClient,
  CriptonProblemError,
  CriptonValidationError,
} from "@criptonlabs/agent-apis-core";
import { describe, expect, it } from "vite-plus/test";
import { createXrplDataClient } from "../../../src/infrastructure/http/xrpl-client.js";
import { FakeTransport } from "../../../../core/tests/support/fake-transport.js";
import networkFixture from "../../fixtures/responses/metrics-network.json" with { type: "json" };
import networkHistoryFixture from "../../fixtures/responses/metrics-network-history.json" with { type: "json" };
import ammFlowFixture from "../../fixtures/responses/metrics-amm-flow.json" with { type: "json" };
import bookTrendFixture from "../../fixtures/responses/metrics-book-trend.json" with { type: "json" };

const RLUSD = "524C555344000000000000000000000000000000.rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De";
const USDC = "5553444300000000000000000000000000000000.rGm7WCVp9gb4jZHWTEtGUr4dd74z2XuWhE";
const MPT_ISSUANCE_ID = "05FA6AB8561E39FA605779B829BB5974E82B40AF173D6AF3";
const BASE = "https://api.criptonlabs.com";

// The operations of the API 0.35 routes are called through a loose view of the client, so that
// this file compiles and fails on the assertion that an operation exists while it does not yet.
type Operation = (...args: any[]) => Promise<{ data: any }>;
interface Operations {
  metricsNetwork: Operation;
  metricsNetworkHistory: Operation;
  metricsAmmFlow: Operation;
  metricsBookTrend: Operation;
}

function setup(body: object, tier?: "free" | "pro") {
  const fake = new FakeTransport().respondWith(() => ({ body }));
  const api = new ApiClient(
    { network: "xrpl", productToken: "agent-apis-xrpl/0.0.0" },
    { transport: fake.transport, ...(tier ? { tier } : {}) },
  );
  return { fake, client: createXrplDataClient(api) as unknown as Operations };
}

function setupProblem(status: number, slug: string, extra: object) {
  const fake = new FakeTransport().respond({
    status,
    headers: { "content-type": "application/problem+json" },
    body: {
      type: `https://api.criptonlabs.com/errors/${slug}.md`,
      title: status === 404 ? "Not Found" : "Bad Request",
      status,
      instance: "/v1/xrpl/metrics/amm-flow",
      ...extra,
    },
  });
  const api = new ApiClient(
    { network: "xrpl", productToken: "agent-apis-xrpl/0.0.0" },
    { transport: fake.transport },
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
  expect(typeof Reflect.get(client, name), `${name} is an operation`).toBe("function");
}

async function thrownBy(run: () => Promise<unknown>): Promise<unknown> {
  return run().then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
}

async function invalidInputField(run: () => Promise<unknown>): Promise<CriptonValidationError> {
  const error = await thrownBy(run);
  expect(error).toBeInstanceOf(CriptonValidationError);
  expect(error).toMatchObject({ code: "invalid-input" });
  return error as CriptonValidationError;
}

describe("XRPL data client, API 0.35 routes", () => {
  it("Network metric over a window", async () => {
    const { fake, client } = setup(networkFixture);
    expectOperation(client, "metricsNetwork");
    await client.metricsNetwork({ window: "1h" });
    const url = sent(fake);
    expect(url.origin + url.pathname).toBe(`${BASE}/v1/xrpl/metrics/network`);
    expect(query(url)).toEqual({ window: "1h" });
  });

  it("Network metric with the API default", async () => {
    const { fake, client } = setup(networkFixture);
    expectOperation(client, "metricsNetwork");
    await client.metricsNetwork();
    const url = sent(fake);
    expect(url.origin + url.pathname).toBe(`${BASE}/v1/xrpl/metrics/network`);
    expect(url.search).toBe("");
  });

  it("Network history of a year", async () => {
    const { fake, client } = setup(networkHistoryFixture);
    expectOperation(client, "metricsNetworkHistory");
    await client.metricsNetworkHistory({ window: "1y" });
    const url = sent(fake);
    expect(url.origin + url.pathname).toBe(`${BASE}/v1/xrpl/metrics/network-history`);
    expect(query(url)).toEqual({ window: "1y" });
  });

  it("AMM flow of a pool", async () => {
    const { fake, client } = setup(ammFlowFixture);
    expectOperation(client, "metricsAmmFlow");
    await client.metricsAmmFlow({ a: "XRP", b: RLUSD, window: "24h" });
    const url = sent(fake);
    expect(url.origin + url.pathname).toBe(`${BASE}/v1/xrpl/metrics/amm-flow`);
    expect(query(url)).toEqual({ a: "XRP", b: RLUSD, window: "24h" });
  });

  it("Book trend with several figures", async () => {
    const { fake, client } = setup(bookTrendFixture);
    expectOperation(client, "metricsBookTrend");
    await client.metricsBookTrend({
      base: "XRP",
      quote: USDC,
      window: "30d",
      figures: ["depth_bid_10", "spread_bps"],
    });
    const url = sent(fake);
    expect(url.origin + url.pathname).toBe(`${BASE}/v1/xrpl/metrics/book-trend`);
    expect(query(url)).toEqual({
      base: "XRP",
      quote: USDC,
      window: "30d",
      figures: "depth_bid_10,spread_bps",
    });
    // The order given is kept whatever the order of the names: neither alphabetical nor the API's list.
    await client.metricsBookTrend({
      base: "XRP",
      quote: USDC,
      figures: ["depth_ask_100", "spread_bps", "depth_bid_10"],
    });
    expect(fake.requests).toHaveLength(2);
    const second = new URL(fake.requests[1]?.url as string);
    expect(query(second).figures).toBe("depth_ask_100,spread_bps,depth_bid_10");
  });

  it("Book trend with the API defaults", async () => {
    const { fake, client } = setup(bookTrendFixture);
    expectOperation(client, "metricsBookTrend");
    await client.metricsBookTrend({ base: "XRP", quote: USDC });
    const url = sent(fake);
    expect(url.origin + url.pathname).toBe(`${BASE}/v1/xrpl/metrics/book-trend`);
    expect(url.searchParams.has("window")).toBe(false);
    expect(url.searchParams.has("figures")).toBe(false);
    expect(query(url)).toEqual({ base: "XRP", quote: USDC });
  });

  it("New metric on the paid tier", async () => {
    const { fake, client } = setup(ammFlowFixture, "pro");
    expectOperation(client, "metricsAmmFlow");
    await client.metricsAmmFlow({ a: "XRP", b: RLUSD });
    const url = sent(fake);
    expect(url.origin + url.pathname).toBe(`${BASE}/v1/pro/xrpl/metrics/amm-flow`);
  });

  it("Network metric warming up passed through", async () => {
    const body = {
      ...networkFixture,
      fee_regime: null,
      baseline: null,
      reasons: ["warming_up"],
      fee: { ...networkFixture.fee, escalated: false },
    };
    const { client } = setup(body);
    expectOperation(client, "metricsNetwork");
    const result = await client.metricsNetwork();
    expect(result.data).toEqual(body);
    expect(result.data.fee_regime).toBeNull();
    expect(result.data.baseline).toBeNull();
    expect(result.data.reasons).toEqual(["warming_up"]);
    expect(result.data.fee.escalated).toBe(false);
  });

  it("Network history rows passed through", async () => {
    const dayColumns = [
      "date",
      "burned_xrp",
      "points",
      "escalated_slot_ratio",
      "escalation_points",
      "reasons",
    ];
    const row = ["2026-11-08", "1346.183265", 96, "0.010416666666666667", 96, []];
    const body = { ...networkHistoryFixture, day_columns: dayColumns, days: [row] };
    const { client } = setup(body);
    expectOperation(client, "metricsNetworkHistory");
    const result = await client.metricsNetworkHistory({ window: "30d" });
    expect(result.data).toEqual(body);
    expect(result.data.day_columns).toEqual(dayColumns);
    expect(result.data.days).toEqual([row]);
    expect(result.data.days[0]).toEqual(row);
  });

  it("AMM flow without a pool at the window start", async () => {
    const body = {
      ...ammFlowFixture,
      reserves: { ...ammFlowFixture.reserves, a: { ...ammFlowFixture.reserves.a, start: null } },
      flows: null,
      start_trading_fee_pct: null,
      reasons: ["no_pool_at_window_start"],
    };
    const { client } = setup(body);
    expectOperation(client, "metricsAmmFlow");
    const result = await client.metricsAmmFlow({ a: "XRP", b: RLUSD });
    expect(result.data).toEqual(body);
    expect(result.data.reserves.a.start).toBeNull();
    expect(result.data.flows).toBeNull();
    expect(result.data.start_trading_fee_pct).toBeNull();
    expect(result.data.reasons).toEqual(["no_pool_at_window_start"]);
  });

  it("Book trend of an untracked pair", async () => {
    const bucketColumns = [
      "bucket_start",
      "spread_bps.mean",
      "spread_bps.min",
      "spread_bps.max",
      "spread_bps.points",
    ];
    const body = {
      ...bookTrendFixture,
      bucket_columns: bucketColumns,
      buckets: null,
      hourly_profile: null,
      reasons: ["not_tracked"],
    };
    const { client } = setup(body);
    expectOperation(client, "metricsBookTrend");
    const result = await client.metricsBookTrend({ base: "XRP", quote: USDC });
    expect(result.data).toEqual(body);
    expect(result.data.bucket_columns).toEqual(bucketColumns);
    expect(result.data.buckets).toBeNull();
    expect(result.data.hourly_profile).toBeNull();
    expect(result.data.reasons).toEqual(["not_tracked"]);
  });

  it("Pool not found", async () => {
    const { client } = setupProblem(404, "not-found", {
      detail: "The ledger has no such object; see `upstream_code`.",
      upstream_code: "actNotFound",
    });
    expectOperation(client, "metricsAmmFlow");
    const error = await thrownBy(() => client.metricsAmmFlow({ a: "XRP", b: USDC }));
    expect(error).toBeInstanceOf(CriptonProblemError);
    expect(error).toMatchObject({ code: "not-found", status: 404 });
  });

  it("Network window outside the set rejected locally", async () => {
    const { fake, client } = setup(networkFixture);
    expectOperation(client, "metricsNetwork");
    const error = await invalidInputField(() => client.metricsNetwork({ window: "2h" }));
    expect(error.field).toBe("window");
    expect(fake.requests).toHaveLength(0);
  });

  it("Network history window of a week rejected locally", async () => {
    const { fake, client } = setup(networkHistoryFixture);
    expectOperation(client, "metricsNetworkHistory");
    const error = await invalidInputField(() => client.metricsNetworkHistory({ window: "7d" }));
    expect(error.field).toBe("window");
    expect(fake.requests).toHaveLength(0);
  });

  it("Unknown book trend figure rejected locally", async () => {
    const { fake, client } = setup(bookTrendFixture);
    expectOperation(client, "metricsBookTrend");
    const error = await invalidInputField(() =>
      client.metricsBookTrend({ base: "XRP", quote: USDC, figures: ["depth_bid_20"] }),
    );
    expect(error.field).toBe("figures");
    expect(fake.requests).toHaveLength(0);
  });

  it("Repeated book trend figure rejected locally", async () => {
    const { fake, client } = setup(bookTrendFixture);
    expectOperation(client, "metricsBookTrend");
    const error = await invalidInputField(() =>
      client.metricsBookTrend({ base: "XRP", quote: USDC, figures: ["spread_bps", "spread_bps"] }),
    );
    expect(error.field).toBe("figures");
    expect(fake.requests).toHaveLength(0);
  });

  it("Empty book trend figure list rejected locally", async () => {
    const { fake, client } = setup(bookTrendFixture);
    expectOperation(client, "metricsBookTrend");
    const error = await invalidInputField(() =>
      client.metricsBookTrend({ base: "XRP", quote: USDC, figures: [] }),
    );
    expect(error.field).toBe("figures");
    expect(fake.requests).toHaveLength(0);
  });

  it("MPT id as an AMM flow asset rejected locally", async () => {
    const { fake, client } = setup(ammFlowFixture);
    expectOperation(client, "metricsAmmFlow");
    const error = await invalidInputField(() =>
      client.metricsAmmFlow({ a: MPT_ISSUANCE_ID, b: "XRP" }),
    );
    expect(error.field).toBe("a");
    expect(fake.requests).toHaveLength(0);
  });

  it("Text code longer than three characters rejected as a book trend quote", async () => {
    const { fake, client } = setup(bookTrendFixture);
    expectOperation(client, "metricsBookTrend");
    const error = await invalidInputField(() =>
      client.metricsBookTrend({
        base: "XRP",
        quote: "RLUSD.rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De",
      }),
    );
    expect(error.field).toBe("quote");
    expect(fake.requests).toHaveLength(0);
  });

  it("Same pool asset twice left to the API", async () => {
    const { fake, client } = setupProblem(400, "invalid-parameters", {
      detail: "One or more parameters are invalid.",
      errors: [{ field: "b", message: "b must be different from a" }],
    });
    expectOperation(client, "metricsAmmFlow");
    const error = await thrownBy(() => client.metricsAmmFlow({ a: "XRP", b: "XRP" }));
    const url = sent(fake);
    expect(url.origin + url.pathname).toBe(`${BASE}/v1/xrpl/metrics/amm-flow`);
    expect(query(url)).toEqual({ a: "XRP", b: "XRP" });
    expect(error).toBeInstanceOf(CriptonProblemError);
    expect(error).toMatchObject({ code: "invalid-parameters", status: 400 });
  });
});
