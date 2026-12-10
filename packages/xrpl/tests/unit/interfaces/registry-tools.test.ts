import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { z } from "zod";
import { FakeTransport } from "../../../../core/tests/support/fake-transport.js";
import { createCriptonXrplTools } from "../../../src/interfaces/ai-sdk/tools.js";
import { createXrplTools } from "../../../src/interfaces/tools/registry.js";
import { createXrplAgentKit } from "../../../src/index.js";
import { createXrplMcpServer } from "../../../src/interfaces/mcp/server.js";
import accountLines from "../../fixtures/responses/account-lines.json" with { type: "json" };
import accountSummary from "../../fixtures/responses/account-summary.json" with { type: "json" };
import accountTx from "../../fixtures/responses/account-transactions.json" with { type: "json" };
import amm from "../../fixtures/responses/amm.json" with { type: "json" };
import fee from "../../fixtures/responses/fee.json" with { type: "json" };
import healthHistory from "../../fixtures/responses/health-history.json" with { type: "json" };
import ledger from "../../fixtures/responses/ledger-latest.json" with { type: "json" };
import networkHealth from "../../fixtures/responses/network-health.json" with { type: "json" };
import orderbook from "../../fixtures/responses/orderbook.json" with { type: "json" };
import paths from "../../fixtures/responses/paths.json" with { type: "json" };
import slippage from "../../fixtures/responses/slippage.json" with { type: "json" };
import token from "../../fixtures/responses/token.json" with { type: "json" };
import { DESTINATION, SOURCE, readiness } from "../../support/interface-kit.js";

const USD = `USD.${DESTINATION}`;
const GATEHUB = "rhub8VRN55s94qWKDv6jmDy1pUykJzF3wq";
const DOMAIN = "DBABFD44A80DB623522628550B270FA5E2A845341E137530728E2E3699181A4E";
const CREDENTIAL = "006E72B33796BEC170F5732535B6D44E688631B83A0E2E2BBD26E82118EA8290";
const READY = readiness({ verdict: "ready", reasons: [], warnings: [], checks_failed: [] });

const BODIES: Record<string, object> = {
  "/v1/xrpl/fee": fee,
  "/v1/xrpl/network/health": networkHealth,
  "/v1/xrpl/health/history": healthHistory,
  "/v1/xrpl/ledger/latest": ledger,
  "/v1/xrpl/orderbook": orderbook,
  "/v1/xrpl/slippage": slippage,
  [`/v1/xrpl/amm/XRP/${USD}`]: amm,
  [`/v1/xrpl/account/${SOURCE}/summary`]: accountSummary,
  [`/v1/xrpl/account/${SOURCE}/lines`]: accountLines,
  [`/v1/xrpl/account/${SOURCE}/transactions`]: accountTx,
  [`/v1/xrpl/token/${USD}`]: token,
  "/v1/xrpl/payment-readiness": READY,
  "/v1/xrpl/paths": paths,
};

function setup() {
  const fake = new FakeTransport().respondWith((request) => {
    const body = BODIES[new URL(request.url).pathname];
    return body === undefined ? { status: 404, body: {} } : { body };
  });
  const tools = createCriptonXrplTools(createXrplAgentKit({ transport: fake.transport }));
  const call = async (name: string, input: unknown) => {
    const tool = tools[name];
    if (tool === undefined) throw new Error(`no tool ${name}`);
    return tool.execute(input);
  };
  const last = () => {
    const request = fake.requests.at(-1);
    if (request === undefined) throw new Error("no request sent");
    const url = new URL(request.url);
    return {
      method: request.method,
      path: url.pathname,
      query: Object.fromEntries(url.searchParams),
    };
  };
  return { fake, call, last };
}

const closers: Array<() => Promise<void>> = [];

afterEach(async () => {
  while (closers.length > 0) await closers.pop()?.();
});

async function connectMcp(fake: FakeTransport): Promise<Client> {
  const server = await createXrplMcpServer(createXrplAgentKit({ transport: fake.transport }));
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test-client", version: "0.0.0" });
  await server.connect(serverSide);
  await client.connect(clientSide);
  closers.push(
    () => client.close(),
    () => server.close(),
  );
  return client;
}

function healthFake(): FakeTransport {
  return new FakeTransport().respondWith(() => ({ body: healthHistory }));
}

describe("XRPL health history tool", () => {
  it("Health history tool with a window", async () => {
    const fake = healthFake();
    const client = await connectMcp(fake);
    const result = await client.callTool({
      name: "xrpl_health_history",
      arguments: { window: "24h" },
    });
    expect(result.isError).not.toBe(true);
    const content = result.content as Array<{ type: string; text: string }>;
    expect(JSON.parse(content[0]?.text ?? "")).toEqual(healthHistory);
    const request = fake.requests.at(-1);
    const url = new URL(request?.url ?? "http://missing.invalid");
    expect(url.pathname).toBe("/v1/xrpl/health/history");
    expect(Object.fromEntries(url.searchParams)).toEqual({ window: "24h" });
  });

  it("Health history tool without a window", async () => {
    const { call, last } = setup();
    expect(await call("xrpl_health_history", {})).toEqual(healthHistory);
    expect(last()).toEqual({ method: "GET", path: "/v1/xrpl/health/history", query: {} });
  });

  it("Health history window that is not offered", async () => {
    const fake = healthFake();
    const client = await connectMcp(fake);
    const result = await client.callTool({
      name: "xrpl_health_history",
      arguments: { window: "30d" },
    });
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toContain("window");
    expect(fake.requests).toHaveLength(0);
  });
});

describe("XRPL tools send the right request and return the API data", () => {
  it("xrpl_fee reads the fee route", async () => {
    const { call, last } = setup();
    expect(await call("xrpl_fee", {})).toEqual(fee);
    expect(last()).toEqual({ method: "GET", path: "/v1/xrpl/fee", query: {} });
  });

  it("xrpl_network_health reads the network health route", async () => {
    const { call, last } = setup();
    expect(await call("xrpl_network_health", {})).toEqual(networkHealth);
    expect(last().path).toBe("/v1/xrpl/network/health");
  });

  it("xrpl_latest_ledger reads the latest ledger route", async () => {
    const { call, last } = setup();
    expect(await call("xrpl_latest_ledger", {})).toEqual(ledger);
    expect(last().path).toBe("/v1/xrpl/ledger/latest");
  });

  it("xrpl_orderbook sends base, quote and depth and omits an absent depth", async () => {
    const { call, last } = setup();
    expect(await call("xrpl_orderbook", { base: "XRP", quote: USD, depth: 50 })).toEqual(orderbook);
    expect(last()).toMatchObject({
      path: "/v1/xrpl/orderbook",
      query: { base: "XRP", quote: USD, depth: "50" },
    });
    await call("xrpl_orderbook", { base: "XRP", quote: USD });
    expect(last().query).toEqual({ base: "XRP", quote: USD });
  });

  it("xrpl_slippage sends base, quote and amount", async () => {
    const { call, last } = setup();
    expect(await call("xrpl_slippage", { base: "XRP", quote: USD, amount: "1000" })).toEqual(
      slippage,
    );
    expect(last()).toMatchObject({
      path: "/v1/xrpl/slippage",
      query: { base: "XRP", quote: USD, amount: "1000" },
    });
  });

  it("xrpl_amm puts both assets in the path", async () => {
    const { call, last } = setup();
    expect(await call("xrpl_amm", { a: "XRP", b: USD })).toEqual(amm);
    expect(decodeURIComponent(last().path)).toBe(`/v1/xrpl/amm/XRP/${USD}`);
  });

  it("xrpl_account_summary puts the address in the path", async () => {
    const { call, last } = setup();
    expect(await call("xrpl_account_summary", { address: SOURCE })).toEqual(accountSummary);
    expect(last().path).toBe(`/v1/xrpl/account/${SOURCE}/summary`);
  });

  it("xrpl_account_lines sends the address in the path and limit, peer and marker as query", async () => {
    const { call, last } = setup();
    const result = await call("xrpl_account_lines", {
      address: SOURCE,
      limit: 10,
      peer: DESTINATION,
      marker: "m1",
    });
    expect(result).toEqual(accountLines);
    expect(last()).toMatchObject({
      path: `/v1/xrpl/account/${SOURCE}/lines`,
      query: { limit: "10", peer: DESTINATION, marker: "m1" },
    });
    await call("xrpl_account_lines", { address: SOURCE });
    expect(last().query).toEqual({});
  });

  it("xrpl_account_transactions sends limit and marker as query", async () => {
    const { call, last } = setup();
    expect(
      await call("xrpl_account_transactions", { address: SOURCE, limit: 3, marker: "m2" }),
    ).toEqual(accountTx);
    expect(last()).toMatchObject({
      path: `/v1/xrpl/account/${SOURCE}/transactions`,
      query: { limit: "3", marker: "m2" },
    });
  });

  it("xrpl_token puts the asset in the path", async () => {
    const { call, last } = setup();
    expect(await call("xrpl_token", { asset: USD })).toEqual(token);
    expect(decodeURIComponent(last().path)).toBe(`/v1/xrpl/token/${USD}`);
  });

  it("xrpl_payment_readiness maps source and destination and the optional fields", async () => {
    const { call, last } = setup();
    const result = await call("xrpl_payment_readiness", {
      source: SOURCE,
      destination: DESTINATION,
      asset: "XRP",
      amount: "10",
      destinationTag: 7,
    });
    expect(result).toEqual(READY);
    expect(last().path).toBe("/v1/xrpl/payment-readiness");
    expect(Object.keys(last().query).sort()).toHaveLength(5);
    expect(Object.values(last().query)).toEqual(
      expect.arrayContaining([SOURCE, DESTINATION, "XRP", "10", "7"]),
    );
    await call("xrpl_payment_readiness", { source: SOURCE, destination: DESTINATION });
    expect(Object.keys(last().query)).toHaveLength(2);
  });

  it("xrpl_paths sends the payment parameters", async () => {
    const { call, last } = setup();
    expect(
      await call("xrpl_paths", {
        source: SOURCE,
        destination: DESTINATION,
        asset: USD,
        amount: "5",
      }),
    ).toEqual(paths);
    expect(last().path).toBe("/v1/xrpl/paths");
    expect(Object.values(last().query)).toEqual(
      expect.arrayContaining([SOURCE, DESTINATION, USD, "5"]),
    );
  });

  it("xrpl_prepare_payment returns the use-case result (unsigned transaction, no receipt wrapper)", async () => {
    const { call, last } = setup();
    const result = (await call("xrpl_prepare_payment", {
      source: SOURCE,
      destination: DESTINATION,
      asset: "XRP",
      amount: "10",
    })) as { transaction: { TransactionType: string; Account: string; Destination: string } };
    expect(result.transaction).toMatchObject({
      TransactionType: "Payment",
      Account: SOURCE,
      Destination: DESTINATION,
    });
    expect(result).not.toHaveProperty("receipt");
    expect(last().method).toBe("GET");
  });

  it("xrpl_dex_quote returns the quote and refuses above the slippage limit", async () => {
    const { call } = setup();
    const quote = (await call("xrpl_dex_quote", {
      base: "XRP",
      quote: USD,
      amount: "1000",
    })) as { filled: string; bestVenue: string };
    expect(quote).toMatchObject({ filled: "1000", bestVenue: "clob" });
    await expect(
      call("xrpl_dex_quote", { base: "XRP", quote: USD, amount: "1000", maxSlippagePct: "0.0001" }),
    ).rejects.toMatchObject({ name: "CriptonToolError", json: { code: "slippage-over-limit" } });
  });

  it("rejects an input that does not match the tool schema before any request", async () => {
    const { call, fake } = setup();
    // The AI SDK validates the input against the schema before `execute`; a direct call that skips
    // that check gets the uniform tool error, never the raw validation text.
    await expect(call("xrpl_account_summary", {})).rejects.toMatchObject({
      name: "CriptonToolError",
      json: { code: "internal-error" },
    });
    expect(fake.requests).toHaveLength(0);
  });
});

describe("XRPL tool input schemas", () => {
  it("account tools advertise the limit ranges", () => {
    const tools = createXrplTools(createXrplAgentKit({ transport: new FakeTransport().transport }));
    const limitOf = (name: string) => {
      const tool = tools.find((t) => t.name === name);
      if (tool === undefined) throw new Error(`no tool ${name}`);
      const json = z.toJSONSchema(tool.inputSchema) as {
        properties: Record<string, { minimum?: number; maximum?: number }>;
      };
      return json.properties["limit"];
    };
    expect(limitOf("xrpl_account_lines")).toMatchObject({ minimum: 10, maximum: 400 });
    expect(limitOf("xrpl_account_transactions")).toMatchObject({ minimum: 1, maximum: 50 });
  });
});

describe("XRPL tool inputs for the 0.27 query parameters", () => {
  it("Slippage tool sells", async () => {
    const { call, last } = setup();
    const result = await call("xrpl_slippage", {
      base: "XRP",
      quote: USD,
      amount: "100",
      side: "sell",
    });
    expect(last().path).toBe("/v1/xrpl/slippage");
    expect(last().query.side, "the request carries side=sell").toBe("sell");
    expect(result).toEqual(slippage);
  });

  it("Orderbook tool with a domain", async () => {
    const { call, last } = setup();
    await call("xrpl_orderbook", { base: "XRP", quote: USD, domain: DOMAIN });
    expect(last().path).toBe("/v1/xrpl/orderbook");
    expect(last().query.domain, "the request carries the domain").toBe(DOMAIN);
  });

  it("Readiness tool with credentials", async () => {
    const { call, last } = setup();
    await call("xrpl_payment_readiness", {
      source: GATEHUB,
      destination: DESTINATION,
      credentials: [CREDENTIAL],
    });
    expect(last().path).toBe("/v1/xrpl/payment-readiness");
    expect(last().query.credentials, "the request carries the credential id").toBe(CREDENTIAL);
  });
});
