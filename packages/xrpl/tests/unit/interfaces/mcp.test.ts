import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { DisconnectedError, TimeoutError, Wallet } from "xrpl";
import { CriptonValidationError } from "@criptonlabs/agent-apis-core";
import {
  creditToken,
  expectTokenAbsent,
  loadFixture,
  withHeaders,
} from "../../../../core/tests/support/credit-fixtures.js";
import { FakeTransport } from "../../../../core/tests/support/fake-transport.js";
import { createXrplMcpServer, startXrplMcpServer } from "../../../src/interfaces/mcp/server.js";
import { createXrplAgentKit, type XrplAgentKit } from "../../../src/index.js";
import { readXrplEnv } from "../../../src/infrastructure/config/xrpl-env.js";
import creditSummary from "../../../../core/tests/fixtures/credit-summary.json" with { type: "json" };
import metricsAmmFlow from "../../fixtures/responses/metrics-amm-flow.json" with { type: "json" };
import metricsArbitrage from "../../fixtures/responses/metrics-arbitrage.json" with { type: "json" };
import metricsBookTrend from "../../fixtures/responses/metrics-book-trend.json" with { type: "json" };
import metricsNetwork from "../../fixtures/responses/metrics-network.json" with { type: "json" };
import paymentVerify from "../../fixtures/responses/payment-verify.json" with { type: "json" };
import slippage from "../../fixtures/responses/slippage.json" with { type: "json" };
import x402Preflight from "../../fixtures/responses/x402-preflight.json" with { type: "json" };
import { recordingSigner } from "../../support/fake-external-xrpl-signer.js";
import { createFakeXrplClientFactory } from "../../support/fake-xrpl-client-factory.js";
import {
  DESTINATION,
  SOURCE,
  TOOL_NAMES,
  kitOver,
  readiness,
  readinessFake,
  signSpy,
  submitKit,
  submittedHash,
} from "../../support/interface-kit.js";

/**
 * `startXrplMcpServer()` connects a stdio transport once its kit is built: the core's
 * `startMcpServer` resolves here instead, so the environment scenarios never take over the test
 * process's stdio. `createMcpServer`, which every other scenario uses, stays the real one.
 */
vi.mock("@criptonlabs/agent-apis-core/mcp", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@criptonlabs/agent-apis-core/mcp")>()),
  startMcpServer: async () => {},
}));

const closers: Array<() => Promise<void>> = [];

const VERIFY_HASH = "002C12C53476173ABC1001505C40A24CCC90F642480C924C1B748E339FA1B069";
const VERIFY_DESTINATION = "rfaecmugiPaAkFpBT9Bmq8f3n42oXe6m1C";
const PAY_TO = "rhub8VRN55s94qWKDv6jmDy1pUykJzF3wq";
const PAYER = "rvYAfWj5gh67oV6fW32ZzP3Aw4Eubs59B";
const OFFERS_ADDRESS = "rGAs3npYy1VwLPE92kvKvA2QYLR6FSA9n6";
const RLUSD = "524C555344000000000000000000000000000000.rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De";
const USDC = "5553444300000000000000000000000000000000.rGm7WCVp9gb4jZHWTEtGUr4dd74z2XuWhE";

/** Answers each 0.27 route by path with the recorded body (or a per-scenario override). */
function routeFake(bodies: Record<string, object>): FakeTransport {
  return new FakeTransport().respondWith((request) => {
    const body = bodies[new URL(request.url).pathname];
    return body === undefined ? { status: 404, body: {} } : { body };
  });
}

/** Lists the tools and asserts `name` is among them before the scenario calls it. */
async function expectListed(client: Client, name: string) {
  const { tools } = await client.listTools();
  expect(
    tools.map((t) => t.name),
    `${name} is listed`,
  ).toContain(name);
  return tools;
}

/** The text of an MCP result as JSON. */
function resultJson(result: { content?: unknown }): unknown {
  const content = result.content as Array<{ type: string; text: string }>;
  return JSON.parse(content[0]?.text ?? "");
}

function lastQuery(fake: FakeTransport): Record<string, string> {
  const request = fake.requests.at(-1);
  if (request === undefined) throw new Error("no request sent");
  return Object.fromEntries(new URL(request.url).searchParams);
}

async function connect(kit: XrplAgentKit): Promise<Client> {
  const server = await createXrplMcpServer(kit);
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

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  while (closers.length > 0) await closers.pop()?.();
});

/** The MCP call of `xrpl_submit_payment` from `source` to the shared destination. */
function submitCall(client: Client, source: string, asset: string, amount: string) {
  return client.callTool({
    name: "xrpl_submit_payment",
    arguments: { source, destination: DESTINATION, asset, amount },
  });
}

/** The names of the input properties of the listed tool `name`. */
function inputNames(tools: Awaited<ReturnType<Client["listTools"]>>["tools"], name: string) {
  const tool = tools.find((t) => t.name === name);
  return Object.keys(tool?.inputSchema.properties ?? {}).sort();
}

describe("XRPL MCP server", () => {
  it("XRPL server instructions", async () => {
    const client = await connect(submitKit({ send: null }).kit);
    expect(client.getInstructions()).toBe(
      "Criptonlabs Agent APIs kit for the XRP Ledger. Tools return data from the hosted API: prices, fees, liquidity, slippage, verdicts and scores are estimates that may be inaccurate or stale (check meta.stale). Nothing returned is financial, investment, legal or tax advice, or a recommendation to buy, sell or hold any asset. Signing tools are designed to act only within the limits the operator configured; the user is responsible for every action taken. The kit is provided as is, without warranty (Apache-2.0). The hosted API's Terms of Use: https://api.criptonlabs.com/terms.",
    );
  });

  it("MCP tool list", async () => {
    const client = await connect(submitKit({ send: null }).kit);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(TOOL_NAMES);
    for (const tool of tools) {
      expect((tool.description ?? "").length).toBeGreaterThan(0);
      expect(tool.inputSchema).toBeDefined();
      expect(tool.inputSchema.type).toBe("object");
    }
  });

  it("MCP tool list with send limits", async () => {
    const client = await connect(submitKit().kit);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([...TOOL_NAMES, "xrpl_submit_payment"].sort());
    for (const tool of tools) {
      expect((tool.description ?? "").length).toBeGreaterThan(0);
      expect(tool.inputSchema.type).toBe("object");
    }
    expect(
      inputNames(tools, "xrpl_submit_payment"),
      "the submit tool takes the preparation inputs",
    ).toEqual(inputNames(tools, "xrpl_prepare_payment"));
  });

  it("Send limits without a wallet", async () => {
    const env = { CRIPTON_XRPL_SEND_MAX: "XRP=25", CRIPTON_XRPL_SEND_BUDGET: "XRP=100" };
    const kit = createXrplAgentKit({
      ...readXrplEnv(env),
      transport: new FakeTransport().transport,
    });
    const client = await connect(kit);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(TOOL_NAMES);
  });

  it("Purchase caps set for the XRPL kit", async () => {
    const env = { CRIPTON_TOPUP_MAX: "1.21", CRIPTON_TOPUP_BUDGET: "5" };
    const kit = createXrplAgentKit({
      ...readXrplEnv(env),
      transport: new FakeTransport().transport,
    });
    const client = await connect(kit);
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name).sort();
    expect(names).toEqual(TOOL_NAMES);
    expect(names.filter((name) => /topup|purchase|buy/i.test(name))).toEqual([]);
  });

  it("Credit status after a debit", async () => {
    const token = creditToken();
    const fake = new FakeTransport().respond(
      withHeaders(loadFixture("credit-paid-fee"), {
        "x-credits-remaining": "EUR=0;USD=0.8194",
      }),
    );
    const kit = createXrplAgentKit({ transport: fake.transport, tier: "pro", credits: { token } });
    await kit.data.fee();
    expect(fake.requests).toHaveLength(1);

    const client = await connect(kit);
    const result = await client.callTool({ name: "xrpl_credits_status", arguments: {} });

    expect(result.isError).not.toBe(true);
    const content = result.content as Array<{ type: string; text: string }>;
    const text = content[0]?.text ?? "";
    expect(JSON.parse(text)).toEqual({
      hasToken: true,
      balance: { EUR: "0", USD: "0.8194" },
      topupSpent: "0",
    });
    expectTokenAbsent([result, text], token);
    expect(fake.requests, "the status call sends no HTTP request").toHaveLength(1);
  });

  it("Prepare tool annotations", async () => {
    const client = await connect(kitOver(readinessFake(readiness())));
    const { tools } = await client.listTools();
    const prepare = tools.find((t) => t.name === "xrpl_prepare_payment");
    const readOnly = { readOnlyHint: true, destructiveHint: false };
    expect(prepare?.annotations).toMatchObject(readOnly);
    for (const tool of tools) {
      expect(tool.annotations).toMatchObject({ ...readOnly, openWorldHint: true });
    }
  });

  it("Submit tool annotations", async () => {
    const client = await connect(submitKit().kit);
    const tools = await expectListed(client, "xrpl_submit_payment");
    const submit = tools.find((t) => t.name === "xrpl_submit_payment");
    expect(submit?.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: true,
    });
  });

  it("Readiness failure through MCP", async () => {
    const ready = readiness({ verdict: "not_ready", reasons: ["source_line_missing"] });
    const client = await connect(kitOver(readinessFake(ready)));
    const result = await client.callTool({
      name: "xrpl_prepare_payment",
      arguments: { source: SOURCE, destination: DESTINATION, asset: "XRP", amount: "10" },
    });
    expect(result.isError).toBe(true);
    const content = result.content as Array<{ type: string; text: string }>;
    const json = JSON.parse(content[0]?.text ?? "") as {
      code: string;
      details?: { reasons?: string[] };
    };
    expect(json.code).toBe("payment-not-ready");
    expect(json.details?.reasons).toEqual(["source_line_missing"]);
  });

  it("Invalid side through MCP", async () => {
    const fake = new FakeTransport().respond({ body: slippage });
    const client = await connect(kitOver(fake));

    // The SDK reports an input validation failure as an error result or as a rejected call.
    const outcome = await client
      .callTool({
        name: "xrpl_slippage",
        arguments: { base: "XRP", quote: `USD.${DESTINATION}`, amount: "100", side: "short" },
      })
      .then(
        (result) => ({ failed: result.isError === true, text: JSON.stringify(result.content) }),
        (error: unknown) => ({ failed: true, text: String(error) }),
      );

    expect(outcome.failed, "the call fails").toBe(true);
    expect(outcome.text, "the failure names side").toContain("side");
    expect(
      outcome.text,
      "the input schema refuses it: the kit's own invalid-input problem would mean the handler ran",
    ).not.toContain("invalid-input");
    expect(fake.requests, "the handler does not run, so no request is sent").toHaveLength(0);
  });

  it("Payment verify tool", async () => {
    const verified = { ...paymentVerify, verdict: "paid" };
    const fake = routeFake({ "/v1/xrpl/payment/verify": verified });
    const client = await connect(kitOver(fake));
    await expectListed(client, "xrpl_payment_verify");

    const result = await client.callTool({
      name: "xrpl_payment_verify",
      arguments: {
        hash: VERIFY_HASH,
        destination: VERIFY_DESTINATION,
        asset: "XRP",
        amount: "0.00001",
      },
    });

    expect(result.isError).not.toBe(true);
    expect(lastQuery(fake), "the request carries the four query parameters").toEqual({
      hash: VERIFY_HASH,
      destination: VERIFY_DESTINATION,
      asset: "XRP",
      amount: "0.00001",
    });
    expect(resultJson(result)).toMatchObject({ verdict: "paid" });
    expect(resultJson(result)).toEqual(verified);
  });

  it("Preflight block is a result, not an error", async () => {
    const blocked = {
      ...x402Preflight,
      verdict: "block",
      blockers: ["payer_destination_tag_required"],
    };
    const fake = routeFake({ "/v1/xrpl/x402/preflight": blocked });
    const client = await connect(kitOver(fake));
    await expectListed(client, "xrpl_x402_preflight");

    const result = await client.callTool({
      name: "xrpl_x402_preflight",
      arguments: { asset: "XRP", amount: "10000000", payTo: PAY_TO, payer: PAYER },
    });

    expect(result.isError, "a block verdict is not an error").not.toBe(true);
    expect(resultJson(result)).toMatchObject({
      verdict: "block",
      blockers: ["payer_destination_tag_required"],
    });
  });

  it("Preflight currency input described", async () => {
    const client = await connect(kitOver(readinessFake(readiness())));
    const tools = await expectListed(client, "xrpl_x402_preflight");
    const properties = (tools.find((t) => t.name === "xrpl_x402_preflight")?.inputSchema
      .properties ?? {}) as Record<string, { description?: string }>;

    const currency = properties["asset"]?.description ?? "";
    expect(currency, "the asset description names XRP").toContain("XRP");
    expect(currency, "the asset description states the case-sensitive form").toMatch(
      /case-sensitive/i,
    );
    expect(currency, "the asset description states the 3-character form").toMatch(/3-character/i);
    expect(currency, "the asset description states the 40-hex form").toMatch(/40-hex/i);
    expect(currency, "the asset description names the issuer input").toContain("issuer");
    expect(properties["amount"]?.description ?? "", "the amount is in drops for XRP").toMatch(
      /drops/i,
    );
  });

  it("Arbitrage tool with triangles", async () => {
    const fake = routeFake({ "/v1/xrpl/metrics/arbitrage": metricsArbitrage });
    const client = await connect(kitOver(fake));
    await expectListed(client, "xrpl_metrics_arbitrage");

    const result = await client.callTool({
      name: "xrpl_metrics_arbitrage",
      arguments: { base: "XRP", quote: RLUSD, includeTriangles: true },
    });

    expect(result.isError).not.toBe(true);
    expect(lastQuery(fake).include_triangles, "the request carries include_triangles=true").toBe(
      "true",
    );
  });

  it("Offers limit out of range through MCP", async () => {
    const fake = routeFake({});
    const client = await connect(kitOver(fake));
    await expectListed(client, "xrpl_account_offers");

    // The SDK reports an input validation failure as an error result or as a rejected call.
    const outcome = await client
      .callTool({
        name: "xrpl_account_offers",
        arguments: { address: OFFERS_ADDRESS, limit: 51 },
      })
      .then(
        (result) => ({ failed: result.isError === true, text: JSON.stringify(result.content) }),
        (error: unknown) => ({ failed: true, text: String(error) }),
      );

    expect(outcome.failed, "the call fails").toBe(true);
    expect(outcome.text, "the failure names limit").toContain("limit");
    expect(
      outcome.text,
      "the input schema refuses it: the kit's own invalid-input problem would mean the handler ran",
    ).not.toContain("invalid-input");
    expect(fake.requests, "the handler does not run, so no request is sent").toHaveLength(0);
  });

  it("Condition of a definitive not_found", async () => {
    const client = await connect(kitOver(routeFake({})));
    const tools = await expectListed(client, "xrpl_payment_verify");
    const verify = tools.find((t) => t.name === "xrpl_payment_verify");
    expect(verify?.inputSchema.properties?.["lastLedgerSequence"]).toMatchObject({
      description:
        "The LastLedgerSequence signed in that transaction, 1 to 4294967295; not_found is definitive only with that value.",
    });
  });

  it("Invalid hash through MCP", async () => {
    const fake = routeFake({ "/v1/xrpl/payment/verify": paymentVerify });
    const client = await connect(kitOver(fake));
    await expectListed(client, "xrpl_payment_verify");

    const result = await client.callTool({
      name: "xrpl_payment_verify",
      arguments: {
        hash: "002C12C5",
        destination: VERIFY_DESTINATION,
        asset: "XRP",
        amount: "0.00001",
      },
    });

    expect(result.isError).toBe(true);
    expect(resultJson(result)).toMatchObject({
      code: "invalid-input",
      details: { field: "hash" },
    });
    expect(fake.requests, "no HTTP request is sent").toHaveLength(0);
  });
});

describe("XRPL MCP submit tool", () => {
  it("Submit tool confirmed", async () => {
    const { kit, node, address } = submitKit();
    const client = await connect(kit);
    await expectListed(client, "xrpl_submit_payment");

    const result = await submitCall(client, address, "XRP", "10");

    expect(result.isError, "a confirmed payment is not an error").not.toBe(true);
    expect(resultJson(result)).toMatchObject({
      status: "confirmed",
      hash: submittedHash(node),
      delivered: { asset: "XRP", amount: "10" },
    });
  });

  it("Pending outcome is a result", async () => {
    const { kit, node, address } = submitKit({
      node: {
        submit: { kind: "throws", error: new DisconnectedError("websocket was closed") },
        tx: [{ kind: "throws", error: new TimeoutError("Timeout for request") }],
      },
    });
    const client = await connect(kit);
    await expectListed(client, "xrpl_submit_payment");

    const result = await submitCall(client, address, "XRP", "10");

    expect(result.isError, "a pending outcome is not an error").not.toBe(true);
    expect(resultJson(result)).toMatchObject({ status: "pending", hash: submittedHash(node) });
  });

  it("Asset not listed through MCP", async () => {
    const { kit, fake, address } = submitKit();
    const sign = signSpy();
    const client = await connect(kit);
    await expectListed(client, "xrpl_submit_payment");

    const result = await submitCall(client, address, RLUSD, "1");

    expect(result.isError).toBe(true);
    expect(resultJson(result)).toMatchObject({
      code: "payment-over-cap",
      details: { reason: "asset_not_listed" },
    });
    expect(fake.requests, "no HTTP request is sent").toHaveLength(0);
    expect(sign, "nothing is signed").not.toHaveBeenCalled();
  });

  it("Maximum of an asset given in another form", async () => {
    const { kit, address } = submitKit({ send: { max: `${RLUSD}=10`, budget: `${RLUSD}=50` } });
    const client = await connect(kit);
    await expectListed(client, "xrpl_submit_payment");
    const lowerCase = `${RLUSD.slice(0, 40).toLowerCase()}${RLUSD.slice(40)}`;

    const result = await submitCall(client, address, lowerCase, "12");

    expect(result.isError).toBe(true);
    const json = resultJson(result) as { code: string; details?: { reason?: string } };
    expect(json.code).toBe("payment-over-cap");
    expect(json.details?.reason, "the maximum is found, not an unlisted asset").not.toBe(
      "asset_not_listed",
    );
  });
});

describe("XRPL MCP tools of the API 0.35 routes", () => {
  it("Book trend tool with figures", async () => {
    const fake = routeFake({ "/v1/xrpl/metrics/book-trend": metricsBookTrend });
    const client = await connect(kitOver(fake));
    await expectListed(client, "xrpl_metrics_book_trend");

    const result = await client.callTool({
      name: "xrpl_metrics_book_trend",
      arguments: {
        base: "XRP",
        quote: USDC,
        window: "7d",
        figures: ["spread_bps", "depth_bid_10"],
      },
    });

    expect(result.isError).not.toBe(true);
    expect(fake.requests).toHaveLength(1);
    expect(
      lastQuery(fake),
      "the request carries the inputs, figures comma-joined in order",
    ).toEqual({ base: "XRP", quote: USDC, window: "7d", figures: "spread_bps,depth_bid_10" });
    expect(resultJson(result), "the result is the book trend JSON").toEqual(metricsBookTrend);
  });

  it("Severe drain is a result, not an error", async () => {
    const severe = { ...metricsAmmFlow, drain: { ...metricsAmmFlow.drain, band: "severe" } };
    const fake = routeFake({ "/v1/xrpl/metrics/amm-flow": severe });
    const client = await connect(kitOver(fake));
    await expectListed(client, "xrpl_metrics_amm_flow");

    const result = await client.callTool({
      name: "xrpl_metrics_amm_flow",
      arguments: { a: "XRP", b: RLUSD },
    });

    expect(result.isError, "a severe drain is not an error").not.toBe(true);
    expect(lastQuery(fake), "the request carries a and b").toEqual({ a: "XRP", b: RLUSD });
    expect(resultJson(result)).toMatchObject({ drain: { band: "severe" } });
  });

  it("Unknown figure through MCP", async () => {
    const fake = routeFake({ "/v1/xrpl/metrics/book-trend": metricsBookTrend });
    const client = await connect(kitOver(fake));
    await expectListed(client, "xrpl_metrics_book_trend");

    // The SDK reports an input validation failure as an error result or as a rejected call.
    const outcome = await client
      .callTool({
        name: "xrpl_metrics_book_trend",
        arguments: { base: "XRP", quote: USDC, figures: ["depth_bid_20"] },
      })
      .then(
        (result) => ({ failed: result.isError === true, text: JSON.stringify(result.content) }),
        (error: unknown) => ({ failed: true, text: String(error) }),
      );

    expect(outcome.failed, "the call fails").toBe(true);
    expect(outcome.text, "the failure names figures").toContain("figures");
    expect(
      outcome.text,
      "the input schema refuses it: the kit's own invalid-input problem would mean the handler ran",
    ).not.toContain("invalid-input");
    expect(fake.requests, "the handler does not run, so no request is sent").toHaveLength(0);
  });

  it("Network metric tool points to the fee tool", async () => {
    const client = await connect(
      kitOver(routeFake({ "/v1/xrpl/metrics/network": metricsNetwork })),
    );
    const tools = await expectListed(client, "xrpl_metrics_network");
    const description = tools.find((t) => t.name === "xrpl_metrics_network")?.description ?? "";

    expect(description, "the description names xrpl_fee").toContain("xrpl_fee");
    expect(description, "the description says the tool does not give the fee").toMatch(
      /\b(?:not|no|never)\b[^.]*\bfee\b/i,
    );
  });
});

describe("XRPL MCP credit summary tool", () => {
  /** A pro-tier kit with a credit token over a summary route that answers `response`. */
  function summaryKit(
    token: string,
    response: { status: number; headers?: Record<string, string>; body: object },
  ) {
    const fake = new FakeTransport().respond(response);
    const kit = createXrplAgentKit({ transport: fake.transport, tier: "pro", credits: { token } });
    return { fake, kit };
  }

  it("Credit summary tool with a token", async () => {
    const token = creditToken();
    const { fake, kit } = summaryKit(token, { status: 200, body: creditSummary });
    const client = await connect(kit);
    await expectListed(client, "xrpl_credits_summary");

    const result = await client.callTool({ name: "xrpl_credits_summary", arguments: {} });

    expect(result.isError).not.toBe(true);
    const json = resultJson(result);
    for (const member of ["pockets", "lots", "usage", "usage_truncated", "usage_complete_from"]) {
      expect(json, `the result carries ${member}`).toHaveProperty(member);
    }
    expect(json).toHaveProperty(
      "pockets",
      expect.arrayContaining([
        expect.objectContaining({ denomination: "USD", remaining: "0.985" }),
      ]),
    );
    expectTokenAbsent([result, JSON.stringify(json)], token);
    expect(fake.requests).toHaveLength(1);
    const headers = fake.requests[0]?.headers ?? {};
    // Compared as a boolean, so a failure never prints the token.
    expect(
      headers.authorization === `Bearer ${token}`,
      "the request carried Authorization: Bearer",
    ).toBe(true);
    expect(headers, "the request carried no PAYMENT-SIGNATURE").not.toHaveProperty(
      "payment-signature",
    );
  });

  it("Credit summary tool without a token", async () => {
    const fake = new FakeTransport();
    const client = await connect(createXrplAgentKit({ transport: fake.transport }));
    await expectListed(client, "xrpl_credits_summary");

    const result = await client.callTool({ name: "xrpl_credits_summary", arguments: {} });

    expect(result.isError).toBe(true);
    expect(resultJson(result)).toMatchObject({
      code: "invalid-input",
      details: { field: "credentials" },
    });
    expect(fake.requests, "no HTTP request is sent").toHaveLength(0);
  });

  it("Daily read quota spent through MCP", async () => {
    const { kit } = summaryKit(creditToken(), {
      status: 429,
      headers: { "content-type": "application/problem+json", "Retry-After": "41000" },
      body: {
        type: "https://api.criptonlabs.com/errors/rate-limited.md",
        title: "Too Many Requests",
        status: 429,
        detail: "Daily credit summary reads of this wallet are spent.",
        instance: "/v1/pro/credits/summary",
      },
    });
    const client = await connect(kit);
    await expectListed(client, "xrpl_credits_summary");

    const result = await client.callTool({ name: "xrpl_credits_summary", arguments: {} });

    expect(result.isError).toBe(true);
    expect(resultJson(result)).toMatchObject({ code: "rate-limited", retryAfterSeconds: 41000 });
  });
});

describe("XRPL MCP server for an external signer kit", () => {
  it("No submission tool for an external signer wallet", async () => {
    const kit = createXrplAgentKit({
      tier: "pro",
      transport: new FakeTransport().transport,
      wallet: {
        signer: recordingSigner().signer,
        network: "testnet",
        clientFactory: createFakeXrplClientFactory().factory,
      },
    });
    const client = await connect(kit);

    const { tools } = await client.listTools();

    const names = tools.map((t) => t.name);
    expect(names, "xrpl_submit_payment is not listed").not.toContain("xrpl_submit_payment");
    expect(names.sort()).toEqual(TOOL_NAMES);
  });
});

describe("agent-interfaces: long-running entries from the environment need a session budget", () => {
  /** Tier `pro` and the payer seed; `perCall` adds `CRIPTON_MAX_PER_CALL=0.05`; no session budget. */
  function stubEnvironment(perCall: boolean): void {
    vi.stubEnv("CRIPTON_TIER", "pro");
    vi.stubEnv("CRIPTON_XRPL_PAYER_SEED", Wallet.generate().seed as string);
    vi.stubEnv("CRIPTON_MAX_PER_CALL", perCall ? "0.05" : undefined);
    vi.stubEnv("CRIPTON_SESSION_BUDGET", undefined);
  }

  it("MCP from the environment without a session budget", async () => {
    stubEnvironment(true);
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error("no network in tests"));

    const started = startXrplMcpServer();

    await expect(started, "starting the server").rejects.toBeInstanceOf(CriptonValidationError);
    await expect(started).rejects.toMatchObject({
      code: "invalid-input",
      field: "CRIPTON_SESSION_BUDGET",
    });
    expect(fetchSpy, "no request is sent").not.toHaveBeenCalled();
  });

  it("Environment without per-call payment needs no session budget", async () => {
    stubEnvironment(false);

    await expect(startXrplMcpServer(), "building the server's kit").resolves.toBeUndefined();
  });

  it("Free tier from the environment still needs a session budget", async () => {
    stubEnvironment(true);
    vi.stubEnv("CRIPTON_TIER", undefined);
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error("no network in tests"));

    const started = startXrplMcpServer();

    await expect(started, "starting the server").rejects.toBeInstanceOf(CriptonValidationError);
    await expect(started).rejects.toMatchObject({
      code: "invalid-input",
      field: "CRIPTON_SESSION_BUDGET",
    });
    expect(fetchSpy, "no request is sent").not.toHaveBeenCalled();
  });
});
