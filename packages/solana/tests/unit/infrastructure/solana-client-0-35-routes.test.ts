import {
  ApiClient,
  CriptonProblemError,
  CriptonValidationError,
} from "@criptonlabs/agent-apis-core";
import { describe, expect, it } from "vite-plus/test";
import { SOLANA_DESCRIPTOR } from "../../../src/infrastructure/descriptor.js";
import { createSolanaDataClient } from "../../../src/infrastructure/http/solana-client.js";
import { FakeTransport } from "../../../../core/tests/support/fake-transport.js";
import expiryFixture from "../../fixtures/responses/transaction-expiry.json" with { type: "json" };
import feeRegimeFixture from "../../fixtures/responses/metrics-fee-regime.json" with { type: "json" };
import supplyFixture from "../../fixtures/responses/metrics-stablecoin-supply.json" with { type: "json" };

const SIGNATURE =
  "B7yABUkY4RudiDfoax94mfqVv2YuNJ4AVsg7LjdFT9Qm8bScsw3PoB2LxpuUqzCkiniKQJ9AKXfSfWaw1kWYFaF";
const BLOCKHASH = "8BLYkYHZUjAgxoFbvV8QVSR6uFbgfhvLBSAHb9GJu8kV";
// 32 bytes once decoded: the length of a blockhash, not of a signature.
const SHORT_SIGNATURE = "GEJySUi6LjHwQWKD2BDg3TiGKwhKmBU7JJTjZfk1RD54";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const EURC = "HzwqbKZw8HxMN6bF2yFZNrht3c2iXXzpKcFu7uBEDKtr";
const USDT = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";
const BASE = "https://api.criptonlabs.com";

// The operations of the API 0.35 routes are called through a loose view of the client, so that
// this file compiles and fails on the assertion that an operation exists while it does not yet.
type Operation = (...args: any[]) => Promise<{ data: any }>;
interface Operations {
  transactionExpiry: Operation;
  metricsFeeRegime: Operation;
  metricsStablecoinSupply: Operation;
}

function setup(body: object, tier?: "free" | "pro") {
  const fake = new FakeTransport().respond({ body });
  const api = new ApiClient(SOLANA_DESCRIPTOR, {
    transport: fake.transport,
    ...(tier ? { tier } : {}),
  });
  return { fake, client: createSolanaDataClient(api) as unknown as Operations };
}

function setupProblem(status: number, slug: string, extra: object) {
  const fake = new FakeTransport().respond({
    status,
    headers: { "content-type": "application/problem+json" },
    body: {
      type: `https://api.criptonlabs.com/errors/${slug}.md`,
      title: "Bad Request",
      status,
      instance: "/v1/solana/metrics/stablecoin-supply",
      ...extra,
    },
  });
  const api = new ApiClient(SOLANA_DESCRIPTOR, { transport: fake.transport });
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

// The supply window of a net change, ending at the live read (`meta.as_of`).
const WINDOW_RANGE = {
  from_time: "2026-10-13T12:00:00.000Z",
  to_time: supplyFixture.meta.as_of,
  seconds: 86403,
};

describe("Solana data client, API 0.35 routes", () => {
  it("Transaction expiry with the last valid block height", async () => {
    const { fake, client } = setup(expiryFixture);
    expectOperation(client, "transactionExpiry");
    await client.transactionExpiry({
      signature: SIGNATURE,
      blockhash: BLOCKHASH,
      lastValidBlockHeight: 444222848,
    });
    const url = sent(fake);
    expect(url.origin + url.pathname).toBe(`${BASE}/v1/solana/transaction/expiry`);
    expect(query(url)).toEqual({
      signature: SIGNATURE,
      blockhash: BLOCKHASH,
      last_valid_block_height: "444222848",
    });
  });

  it("Transaction expiry without the height", async () => {
    const { fake, client } = setup(expiryFixture);
    expectOperation(client, "transactionExpiry");
    await client.transactionExpiry({ signature: SIGNATURE, blockhash: BLOCKHASH });
    const url = sent(fake);
    expect(url.origin + url.pathname).toBe(`${BASE}/v1/solana/transaction/expiry`);
    expect(url.searchParams.has("last_valid_block_height")).toBe(false);
    expect(query(url)).toEqual({ signature: SIGNATURE, blockhash: BLOCKHASH });
  });

  it("Fee regime", async () => {
    const { fake, client } = setup(feeRegimeFixture);
    expectOperation(client, "metricsFeeRegime");
    await client.metricsFeeRegime();
    const url = sent(fake);
    expect(url.origin + url.pathname).toBe(`${BASE}/v1/solana/metrics/fee-regime`);
    expect(url.search).toBe("");
  });

  it("Stablecoin supply over a week", async () => {
    const { fake, client } = setup(supplyFixture);
    expectOperation(client, "metricsStablecoinSupply");
    await client.metricsStablecoinSupply({ mint: EURC, window: "7d" });
    const url = sent(fake);
    expect(url.origin + url.pathname).toBe(`${BASE}/v1/solana/metrics/stablecoin-supply`);
    expect(query(url)).toEqual({ mint: EURC, window: "7d" });
  });

  it("Stablecoin supply with the API default", async () => {
    const { fake, client } = setup(supplyFixture);
    expectOperation(client, "metricsStablecoinSupply");
    await client.metricsStablecoinSupply({ mint: USDC });
    const url = sent(fake);
    expect(url.origin + url.pathname).toBe(`${BASE}/v1/solana/metrics/stablecoin-supply`);
    expect(url.searchParams.has("window")).toBe(false);
    expect(query(url)).toEqual({ mint: USDC });
  });

  it("New Solana metric on the paid tier", async () => {
    const { fake, client } = setup(feeRegimeFixture, "pro");
    expectOperation(client, "metricsFeeRegime");
    await client.metricsFeeRegime();
    const url = sent(fake);
    expect(url.origin + url.pathname).toBe(`${BASE}/v1/pro/solana/metrics/fee-regime`);
  });

  it("Expiry verdict passed through", async () => {
    const body = {
      ...expiryFixture,
      verdict: "re_sign",
      blockhash_valid: false,
      last_valid_block_height: null,
    };
    const { client } = setup(body);
    expectOperation(client, "transactionExpiry");
    const result = await client.transactionExpiry({ signature: SIGNATURE, blockhash: BLOCKHASH });
    expect(result.data).toEqual(body);
    expect(result.data.verdict).toBe("re_sign");
    expect(result.data.blockhash_valid).toBe(false);
    expect(result.data.last_valid_block_height).toBeNull();
  });

  it("Fee regime warming up passed through", async () => {
    const body = {
      ...feeRegimeFixture,
      nonvote_tps_zscore: null,
      slot_rate_zscore: null,
      load_regime: null,
      slot_rate_regime: null,
      fee_regime: null,
      coverage: [
        { figure: "nonvote_tps", points: 0, gaps: 672 },
        { figure: "slot_rate", points: 0, gaps: 672 },
      ],
      reasons: ["warming_up"],
    };
    const { client } = setup(body);
    expectOperation(client, "metricsFeeRegime");
    const result = await client.metricsFeeRegime();
    expect(result.data).toEqual(body);
    expect(result.data.nonvote_tps_zscore).toBeNull();
    expect(result.data.slot_rate_zscore).toBeNull();
    expect(result.data.load_regime).toBeNull();
    expect(result.data.slot_rate_regime).toBeNull();
    expect(result.data.fee_regime).toBeNull();
    expect(result.data.coverage).toEqual(body.coverage);
    expect(result.data.reasons).toEqual(["warming_up"]);
  });

  it("Net burn passed through", async () => {
    const netChange = { value: "-1250000", value_atomic: "-1250000000000" };
    const body = {
      ...supplyFixture,
      net_change: netChange,
      window_range: WINDOW_RANGE,
      reasons: [] as string[],
    };
    const { client } = setup(body);
    expectOperation(client, "metricsStablecoinSupply");
    const result = await client.metricsStablecoinSupply({ mint: USDC });
    expect(result.data).toEqual(body);
    expect(result.data.net_change).toEqual(netChange);
    expect(result.data.reasons).toEqual([]);
  });

  it("Scaled supply passed through", async () => {
    const netChange = { value: null, value_atomic: "4000000000" };
    const body = {
      ...supplyFixture,
      net_change: netChange,
      window_range: WINDOW_RANGE,
      reasons: ["ui_amount_scaled"],
    };
    const { client } = setup(body);
    expectOperation(client, "metricsStablecoinSupply");
    const result = await client.metricsStablecoinSupply({ mint: USDC });
    expect(result.data).toEqual(body);
    expect(result.data.net_change).toEqual(netChange);
    expect(result.data.net_change.value).toBeNull();
    expect(result.data.reasons).toEqual(["ui_amount_scaled"]);
  });

  it("Blockhash that does not decode to 32 bytes rejected locally", async () => {
    const { fake, client } = setup(expiryFixture);
    expectOperation(client, "transactionExpiry");
    const error = await invalidInputField(() =>
      client.transactionExpiry({ signature: SIGNATURE, blockhash: SIGNATURE }),
    );
    expect(error.field).toBe("blockhash");
    expect(fake.requests).toHaveLength(0);
  });

  it("Expiry signature of the wrong length rejected locally", async () => {
    const { fake, client } = setup(expiryFixture);
    expectOperation(client, "transactionExpiry");
    const error = await invalidInputField(() =>
      client.transactionExpiry({ signature: SHORT_SIGNATURE, blockhash: BLOCKHASH }),
    );
    expect(error.field).toBe("signature");
    expect(fake.requests).toHaveLength(0);
  });

  it("Last valid block height above the safe integer bound rejected locally", async () => {
    const { fake, client } = setup(expiryFixture);
    expectOperation(client, "transactionExpiry");
    const error = await invalidInputField(() =>
      client.transactionExpiry({
        signature: SIGNATURE,
        blockhash: BLOCKHASH,
        lastValidBlockHeight: 9007199254740992,
      }),
    );
    expect(error.field).toBe("lastValidBlockHeight");
    expect(fake.requests).toHaveLength(0);
  });

  it("Negative last valid block height rejected locally", async () => {
    const { fake, client } = setup(expiryFixture);
    expectOperation(client, "transactionExpiry");
    const error = await invalidInputField(() =>
      client.transactionExpiry({
        signature: SIGNATURE,
        blockhash: BLOCKHASH,
        lastValidBlockHeight: -1,
      }),
    );
    expect(error.field).toBe("lastValidBlockHeight");
    expect(fake.requests).toHaveLength(0);
  });

  it("SOL as the supply mint rejected locally", async () => {
    const { fake, client } = setup(supplyFixture);
    expectOperation(client, "metricsStablecoinSupply");
    const error = await invalidInputField(() => client.metricsStablecoinSupply({ mint: "SOL" }));
    expect(error.field).toBe("mint");
    expect(fake.requests).toHaveLength(0);
  });

  it("Supply window outside the set rejected locally", async () => {
    const { fake, client } = setup(supplyFixture);
    expectOperation(client, "metricsStablecoinSupply");
    const error = await invalidInputField(() =>
      client.metricsStablecoinSupply({ mint: USDC, window: "2d" }),
    );
    expect(error.field).toBe("window");
    expect(fake.requests).toHaveLength(0);
  });

  it("Mint outside the registry left to the API", async () => {
    const { fake, client } = setupProblem(400, "invalid-parameters", {
      detail: "One or more parameters are invalid.",
      errors: [{ field: "mint", message: "mint must be a registry stablecoin" }],
    });
    expectOperation(client, "metricsStablecoinSupply");
    const error = await thrownBy(() => client.metricsStablecoinSupply({ mint: USDT }));
    const url = sent(fake);
    expect(url.origin + url.pathname).toBe(`${BASE}/v1/solana/metrics/stablecoin-supply`);
    expect(query(url)).toEqual({ mint: USDT });
    expect(error).toBeInstanceOf(CriptonProblemError);
    expect(error).toMatchObject({ code: "invalid-parameters", status: 400 });
  });
});
