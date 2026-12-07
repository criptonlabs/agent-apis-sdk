import { CriptonValidationError } from "@criptonlabs/agent-apis-core";
import type { McpServerLike } from "@criptonlabs/agent-apis-core/mcp";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vite-plus/test";
import {
  SOLANA_DEVNET,
  expectTokenAbsent,
  creditToken,
  loadFixture,
  siwxChallenge,
  type ResponseFixture,
} from "../../../../core/tests/support/credit-fixtures.js";
import { FakeClock } from "../../../../core/tests/support/fake-clock.js";
import { FakeTransport } from "../../../../core/tests/support/fake-transport.js";
import { challenge } from "../../../../core/tests/support/x402-fixtures.js";
import pkg from "../../../package.json" with { type: "json" };
import { createSolanaAgentKit, type SolanaAgentKit } from "../../../src/index.js";
import { readSolanaEnv } from "../../../src/infrastructure/config/solana-env.js";
import {
  createSolanaMcpServer,
  solanaMcpOptions,
  startSolanaMcpServer,
} from "../../../src/interfaces/mcp/server.js";
import creditSummary from "../../../../core/tests/fixtures/credit-summary.json" with { type: "json" };
import unknownReadiness from "../../fixtures/derived/transfer-readiness-unknown.json" with { type: "json" };
import feeReadiness from "../../fixtures/responses/fee-readiness.json" with { type: "json" };
import metricsFeeRegime from "../../fixtures/responses/metrics-fee-regime.json" with { type: "json" };
import paymentVerify from "../../fixtures/responses/payment-verify.json" with { type: "json" };
import transactionExpiry from "../../fixtures/responses/transaction-expiry.json" with { type: "json" };
import x402Preflight from "../../fixtures/responses/x402-preflight.json" with { type: "json" };
import { eurOneCreated, eurOneDevnetChallenge } from "../../support/eur-one-topup.js";
import { recordingSigner } from "../../support/fake-external-solana-signer.js";
import { startFakeSolanaRpc, type FakeSolanaRpc } from "../../support/fake-solana-rpc.js";
import { throwawayAddress, throwawayKey, type ThrowawayKey } from "../../support/keys.js";
import {
  DESTINATION,
  SOURCE,
  TOOL_NAMES,
  kitOver,
  readiness,
  sentSignature,
  slotFixture,
  solanaFake,
  stopSubmitKits,
  submitKit,
} from "../../support/interface-kit.js";

/**
 * `startSolanaMcpServer()` connects a stdio transport once its kit is built: the core's
 * `startMcpServer` resolves here instead, so the environment scenarios never take over the test
 * process's stdio. `createMcpServer`, which every other scenario uses, stays the real one.
 */
vi.mock("@criptonlabs/agent-apis-core/mcp", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@criptonlabs/agent-apis-core/mcp")>()),
  startMcpServer: async () => {},
}));

const closers: Array<() => Promise<void>> = [];

async function connect(kit: SolanaAgentKit): Promise<Client> {
  return connectServer(await createSolanaMcpServer(kit));
}

async function connectServer(server: McpServerLike): Promise<Client> {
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

function firstJson(result: { content?: unknown }): Record<string, unknown> {
  const content = result.content as Array<{ type: string; text: string }>;
  return JSON.parse(content[0]?.text ?? "") as Record<string, unknown>;
}

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  while (closers.length > 0) await closers.pop()?.();
  await stopSubmitKits();
});

let rpc: FakeSolanaRpc;

beforeAll(async () => {
  rpc = await startFakeSolanaRpc();
});

afterAll(async () => {
  await rpc.stop();
});

const SLOT_PRO_PATH = "/v1/pro/solana/slot/latest";

/** The spec-derived credit-debited answer of the slot route (`X-Credits-Remaining: EUR=0.9995;USD=0`). */
function creditPaidSlot(): ResponseFixture {
  const recorded = loadFixture("siwx-next-challenge");
  const { "x-siwx-next-challenge": _next, ...headers } = recorded.headers;
  return { ...recorded, headers };
}

/** A pro-tier devnet EURC wallet kit with the given credits configuration. */
function walletKitWith(
  fake: FakeTransport,
  key: ThrowawayKey,
  credits: { token?: string; topupBudget?: string },
): SolanaAgentKit {
  return createSolanaAgentKit({
    tier: "pro",
    transport: fake.transport,
    wallet: { key: key.base58, network: "devnet", asset: "EURC", rpcUrl: rpc.url },
    credits,
  });
}

/** A pro-tier devnet EURC wallet kit without a credit token, with `topupBudget` as its budget. */
function walletKit(fake: FakeTransport, key: ThrowawayKey, topupBudget: string): SolanaAgentKit {
  return walletKitWith(fake, key, { topupBudget });
}

/** A 201 token string outside the API token grammar, built at run time. */
function malformedToken(): string {
  return `not-a-credit-token-${crypto.randomUUID()}`;
}

/** An MCP client of the Solana server with the purchase tool's per-purchase cap. */
async function connectWithTopup(kit: SolanaAgentKit, maxAmount: string): Promise<Client> {
  return connectServer(await createSolanaMcpServer(kit, { topup: { maxAmount } }));
}

/** Lists the tools and asserts the purchase tool is there (so a missing tool fails as such). */
async function expectTopupListed(client: Client): Promise<void> {
  const { tools } = await client.listTools();
  expect(tools.map((t) => t.name)).toContain("solana_credits_topup");
}

function textOf(result: { content?: unknown }): string {
  const content = result.content as Array<{ type: string; text: string }>;
  return content[0]?.text ?? "";
}

const buyEurOne = (client: Client) =>
  client.callTool({ name: "solana_credits_topup", arguments: { bundle: "eur-1" } });

const VERIFY_SIGNATURE =
  "B7yABUkY4RudiDfoax94mfqVv2YuNJ4AVsg7LjdFT9Qm8bScsw3PoB2LxpuUqzCkiniKQJ9AKXfSfWaw1kWYFaF";
const VERIFY_RECIPIENT = "GEJySUi6LjHwQWKD2BDg3TiGKwhKmBU7JJTjZfk1RD54";
const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const PAY_TO = "29d2S7vB453rNYFdR5Ycwt7y9haRT5fwVwL9zTmBhfV2";
const PAYER = "6vk7icY2FzdMTzMGE4aNRSzovanAmS7xsv9uHwj4YuzY";
const FEE_ADDRESS = "83astBRguLMdt2h5U1Tpdq5tjFoJ6noeGwaY3mDLVcri";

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

/** The MCP call of `solana_submit_transfer` from `source` to the shared destination. */
function submitTransfer(client: Client, source: string, mint: string, amount: string) {
  return client.callTool({
    name: "solana_submit_transfer",
    arguments: { source, destination: DESTINATION, mint, amount },
  });
}

function lastQuery(fake: FakeTransport): Record<string, string> {
  const request = fake.requests.at(-1);
  if (request === undefined) throw new Error("no request sent");
  return Object.fromEntries(new URL(request.url).searchParams);
}

describe("Solana MCP server", () => {
  it("Solana server instructions", async () => {
    const client = await connect((await submitKit({ send: null })).kit);
    expect(client.getInstructions()).toBe(
      "Criptonlabs Agent APIs kit for Solana. Tools return data from the hosted API: prices, fees, liquidity, slippage, verdicts and scores are estimates that may be inaccurate or stale (check meta.stale). Nothing returned is financial, investment, legal or tax advice, or a recommendation to buy, sell or hold any asset. Signing tools are designed to act only within the limits the operator configured; the user is responsible for every action taken. The kit is provided as is, without warranty (Apache-2.0). The hosted API's Terms of Use: https://api.criptonlabs.com/terms.",
    );
  });

  it("Solana MCP tool list", async () => {
    const client = await connect((await submitKit({ send: null })).kit);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(TOOL_NAMES);
    for (const tool of tools) {
      expect((tool.description ?? "").length).toBeGreaterThan(0);
      expect(tool.inputSchema.type).toBe("object");
    }
  });

  it("Solana MCP tool list with purchase caps", async () => {
    const env = {
      CRIPTON_TIER: "pro",
      CRIPTON_SOLANA_PAYER_KEY: throwawayKey().base58,
      CRIPTON_TOPUP_MAX: "1.21",
      CRIPTON_TOPUP_BUDGET: "2.42",
    };
    const kit = createSolanaAgentKit({
      ...readSolanaEnv(env),
      transport: new FakeTransport().transport,
    });
    const client = await connectServer(await createSolanaMcpServer(kit, solanaMcpOptions(env)));
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([...TOOL_NAMES, "solana_credits_topup"].sort());
  });

  it("Solana MCP tool list with send limits", async () => {
    const client = await connect((await submitKit()).kit);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(
      [...TOOL_NAMES, "solana_submit_transfer"].sort(),
    );
    for (const tool of tools) {
      expect((tool.description ?? "").length).toBeGreaterThan(0);
      expect(tool.inputSchema.type).toBe("object");
    }
  });

  it("Prepare transfer tool annotations", async () => {
    const client = await connect((await submitKit({ send: null })).kit);
    const { tools } = await client.listTools();
    const prepare = tools.find((t) => t.name === "solana_prepare_transfer");
    const readOnly = { readOnlyHint: true, destructiveHint: false };
    expect(prepare?.annotations).toMatchObject(readOnly);
    for (const tool of tools) {
      expect(tool.annotations).toMatchObject({ ...readOnly, openWorldHint: true });
    }
  });

  it("Submit transfer tool annotations", async () => {
    const client = await connect((await submitKit()).kit);
    await expectListed(client, "solana_submit_transfer");
    const { tools } = await client.listTools();
    const submit = tools.find((t) => t.name === "solana_submit_transfer");
    expect(submit?.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: true,
    });
  });

  it("Transfer not ready through MCP", async () => {
    const ready = readiness({ verdict: "not_ready", reasons: ["insufficient_balance"] });
    const client = await connect(kitOver(solanaFake(ready)));
    const result = await client.callTool({
      name: "solana_prepare_transfer",
      arguments: { source: SOURCE, destination: DESTINATION, mint: "SOL", amount: "0.01" },
    });
    expect(result.isError).toBe(true);
    const json = firstJson(result) as { code: string; details?: { reasons?: string[] } };
    expect(json.code).toBe("transfer-not-ready");
    expect(json.details?.reasons).toEqual(["insufficient_balance"]);
  });

  it("Transfer readiness unknown through MCP", async () => {
    const unknown = { ...unknownReadiness, checks_failed: ["source_token_account"] };
    const client = await connect(kitOver(solanaFake(unknown)));
    const result = await client.callTool({
      name: "solana_prepare_transfer",
      arguments: {
        source: unknown.source,
        destination: unknown.destination,
        mint: unknown.mint,
        amount: unknown.amount,
      },
    });
    expect(result.isError).toBe(true);
    const json = firstJson(result) as { code: string; details?: { checksFailed?: string[] } };
    expect(json.code).toBe("transfer-readiness-unknown");
    expect(json.details?.checksFailed).toEqual(["source_token_account"]);
  });

  it("Latest slot through MCP", async () => {
    const client = await connect(kitOver(solanaFake()));
    const result = await client.callTool({ name: "solana_latest_slot", arguments: {} });
    expect(result.isError).not.toBe(true);
    expect(firstJson(result)).toMatchObject({ slot: slotFixture.slot });
  });

  it("Solana key without a cap", async () => {
    const config = readSolanaEnv({
      CRIPTON_TIER: "pro",
      CRIPTON_SOLANA_PAYER_KEY: throwawayKey().base58,
    });
    expect(config.payment).toBeUndefined();
    const option = {
      scheme: "exact",
      network: "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp",
      asset: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
      amount: "14520",
      payTo: throwawayAddress(),
      maxTimeoutSeconds: 60,
      extra: { feePayer: throwawayAddress() },
    };
    const fake = new FakeTransport().respondWith(() => challenge(option));
    const client = await connect(createSolanaAgentKit({ ...config, transport: fake.transport }));
    const result = await client.callTool({ name: "solana_latest_slot", arguments: {} });
    expect(result.isError).toBe(true);
    expect(firstJson(result).code).toBe("payment-disabled");
  });

  it("Solana credit status with SIWX", async () => {
    const fake = new FakeTransport().respond(creditPaidSlot());
    const kit = createSolanaAgentKit({
      tier: "pro",
      transport: fake.transport,
      wallet: { key: throwawayKey().base58, network: "devnet", rpcUrl: rpc.url },
      credits: { siwx: true },
    });
    await kit.data.latestSlot();
    expect(fake.requests).toHaveLength(1);

    const client = await connect(kit);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toContain("solana_credits_status");
    const result = await client.callTool({ name: "solana_credits_status", arguments: {} });

    expect(result.isError).not.toBe(true);
    expect(JSON.parse(textOf(result))).toEqual({
      hasToken: false,
      siwxEnabled: true,
      balance: { EUR: "0.9995", USD: "0" },
      topupSpent: "0",
    });
    expect(fake.requests, "the status call sends no HTTP request").toHaveLength(1);
  });

  it("Purchase tool annotations", async () => {
    const kit = walletKit(new FakeTransport(), throwawayKey(), "2.42");
    const client = await connectWithTopup(kit, "1.21");
    const { tools } = await client.listTools();
    const topup = tools.find((t) => t.name === "solana_credits_topup");
    expect(topup, "solana_credits_topup is listed").toBeDefined();
    expect(topup?.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    });
  });

  it("Purchase tool keeps the token out of the model", async () => {
    const key = throwawayKey();
    const token = creditToken();
    const fake = new FakeTransport()
      .respond(eurOneDevnetChallenge())
      .respond(eurOneCreated(key, token))
      .respond(creditPaidSlot());
    const kit = walletKit(fake, key, "2.42");
    const client = await connectWithTopup(kit, "1.21");
    await expectTopupListed(client);

    const result = await buyEurOne(client);

    expect(result.isError).not.toBe(true);
    const text = textOf(result);
    const purchase = JSON.parse(text) as Record<string, unknown>;
    expect(purchase).toMatchObject({
      bundle: "eur-1",
      denomination: "EUR",
      balance: "1",
      lotExpiresAt: "2027-11-12T18:20:05Z",
      pending: false,
      tokenKept: true,
    });
    expect(purchase).not.toHaveProperty("token");
    expectTokenAbsent([result, text], token);

    await client.callTool({ name: "solana_latest_slot", arguments: {} });
    const next = fake.requests.at(-1);
    expect(new URL(next?.url ?? "http://none/").pathname).toBe(SLOT_PRO_PATH);
    const bearer = next?.headers.authorization === `Bearer ${token}`;
    expect(bearer, "the next credits-only call carries the bought token as Bearer").toBe(true);
  });

  it("Purchase tool over its cap", async () => {
    const fake = new FakeTransport().respond(eurOneDevnetChallenge());
    const kit = walletKit(fake, throwawayKey(), "2.00");
    const client = await connectWithTopup(kit, "1.00");
    await expectTopupListed(client);

    const result = await buyEurOne(client);

    expect(result.isError).toBe(true);
    expect(firstJson(result).code).toBe("payment-over-cap");
    expect(fake.requests).toHaveLength(1);
    expect(
      fake.requests.some((r) => "payment-signature" in r.headers),
      "nothing signed",
    ).toBe(false);
  });

  it("Purchase tool budget exhausted", async () => {
    const key = throwawayKey();
    const fake = new FakeTransport()
      .respond(eurOneDevnetChallenge())
      .respond(eurOneCreated(key, creditToken()))
      .respond(eurOneDevnetChallenge());
    const kit = walletKit(fake, key, "2.00");
    const client = await connectWithTopup(kit, "1.21");
    await expectTopupListed(client);
    const first = await buyEurOne(client);
    expect(first.isError, "the first eur-1 is bought").not.toBe(true);

    const result = await buyEurOne(client);

    expect(result.isError).toBe(true);
    expect(firstJson(result).code).toBe("payment-budget-exhausted");
  });

  it("Purchase tool needs the pro tier", async () => {
    const env = {
      CRIPTON_TIER: "free",
      CRIPTON_SOLANA_PAYER_KEY: throwawayKey().base58,
      CRIPTON_TOPUP_MAX: "1.21",
      CRIPTON_TOPUP_BUDGET: "2.42",
    };
    const kit = createSolanaAgentKit({
      ...readSolanaEnv(env),
      transport: new FakeTransport().transport,
    });
    const client = await connectServer(await createSolanaMcpServer(kit, solanaMcpOptions(env)));
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(TOOL_NAMES);
  });

  it("Purchase tool without a budget", async () => {
    const kit = walletKitWith(new FakeTransport(), throwawayKey(), {});
    const client = await connectServer(
      await createSolanaMcpServer(kit, { topup: { maxAmount: "1.21" } }),
    );
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(TOOL_NAMES);
  });

  it("Purchase tool with a configured token", async () => {
    const key = throwawayKey();
    const configured = creditToken();
    const bought = creditToken();
    const fake = new FakeTransport()
      .respond(eurOneDevnetChallenge())
      .respond(eurOneCreated(key, bought))
      .respond(creditPaidSlot());
    const kit = walletKitWith(fake, key, { token: configured, topupBudget: "2.42" });
    const client = await connectWithTopup(kit, "1.21");
    await expectTopupListed(client);

    const result = await buyEurOne(client);

    expect(result.isError).not.toBe(true);
    const text = textOf(result);
    expect(JSON.parse(text)).toMatchObject({ tokenKept: false });
    expectTokenAbsent([result, text], configured);
    expectTokenAbsent([result, text], bought);

    await client.callTool({ name: "solana_latest_slot", arguments: {} });
    const next = fake.requests.at(-1);
    expect(new URL(next?.url ?? "http://none/").pathname).toBe(SLOT_PRO_PATH);
    const bearer = next?.headers.authorization === `Bearer ${configured}`;
    expect(bearer, "the next credits-only call carries the configured token as Bearer").toBe(true);
  });

  it("Purchase reported when the bought token cannot be kept", async () => {
    const key = throwawayKey();
    const malformed = malformedToken();
    const fake = new FakeTransport()
      .respond(eurOneDevnetChallenge())
      .respond(eurOneCreated(key, malformed));
    const kit = walletKit(fake, key, "2.42");
    const client = await connectWithTopup(kit, "1.21");
    await expectTopupListed(client);

    const result = await buyEurOne(client);

    expect(result.isError).not.toBe(true);
    const text = textOf(result);
    expect(JSON.parse(text)).toMatchObject({ bundle: "eur-1", tokenKept: false });
    expectTokenAbsent([result, text], malformed);
  });

  it("Solana payment verify tool", async () => {
    const verified = { ...paymentVerify, verdict: "paid" };
    const fake = routeFake({ "/v1/solana/payment/verify": verified });
    const client = await connect(kitOver(fake));
    await expectListed(client, "solana_payment_verify");

    const result = await client.callTool({
      name: "solana_payment_verify",
      arguments: {
        signature: VERIFY_SIGNATURE,
        recipient: VERIFY_RECIPIENT,
        mint: "SOL",
        amount: "0.02",
      },
    });

    expect(result.isError).not.toBe(true);
    expect(lastQuery(fake), "the request carries the four query parameters").toEqual({
      signature: VERIFY_SIGNATURE,
      recipient: VERIFY_RECIPIENT,
      mint: "SOL",
      amount: "0.02",
    });
    expect(firstJson(result)).toMatchObject({ verdict: "paid" });
    expect(firstJson(result)).toEqual(verified);
  });

  it("Solana preflight block is a result, not an error", async () => {
    const blocked = { ...x402Preflight, verdict: "block", blockers: ["pay_to_ata_missing"] };
    const fake = routeFake({ "/v1/solana/x402/preflight": blocked });
    const client = await connect(kitOver(fake));
    await expectListed(client, "solana_x402_preflight");

    const result = await client.callTool({
      name: "solana_x402_preflight",
      arguments: { asset: USDC_MINT, amount: "1000000", payTo: PAY_TO, payer: PAYER },
    });

    expect(result.isError, "a block verdict is not an error").not.toBe(true);
    expect(firstJson(result)).toMatchObject({
      verdict: "block",
      blockers: ["pay_to_ata_missing"],
    });
  });

  it("Fee readiness tool with counts", async () => {
    const fake = routeFake({ [`/v1/solana/account/${FEE_ADDRESS}/fee-readiness`]: feeReadiness });
    const client = await connect(kitOver(fake));
    await expectListed(client, "solana_fee_readiness");

    const result = await client.callTool({
      name: "solana_fee_readiness",
      arguments: { address: FEE_ADDRESS, transactionCount: 10, signatures: 2 },
    });

    expect(result.isError).not.toBe(true);
    expect(lastQuery(fake)).toEqual({ transaction_count: "10", signatures: "2" });
  });

  it("Transaction count out of range through MCP", async () => {
    const fake = routeFake({});
    const client = await connect(kitOver(fake));
    await expectListed(client, "solana_fee_readiness");

    // The SDK reports an input validation failure as an error result or as a rejected call.
    const outcome = await client
      .callTool({
        name: "solana_fee_readiness",
        arguments: { address: FEE_ADDRESS, transactionCount: 1001 },
      })
      .then(
        (result) => ({ failed: result.isError === true, text: JSON.stringify(result.content) }),
        (error: unknown) => ({ failed: true, text: String(error) }),
      );

    expect(outcome.failed, "the call fails").toBe(true);
    expect(outcome.text, "the failure names transactionCount").toContain("transactionCount");
    expect(
      outcome.text,
      "the input schema refuses it: the kit's own invalid-input problem would mean the handler ran",
    ).not.toContain("invalid-input");
    expect(fake.requests, "the handler does not run, so no request is sent").toHaveLength(0);
  });

  it("Signature of the wrong length through MCP", async () => {
    const fake = routeFake({ "/v1/solana/payment/verify": paymentVerify });
    const client = await connect(kitOver(fake));
    await expectListed(client, "solana_payment_verify");

    const result = await client.callTool({
      name: "solana_payment_verify",
      arguments: {
        signature: VERIFY_RECIPIENT,
        recipient: VERIFY_RECIPIENT,
        mint: "SOL",
        amount: "0.02",
      },
    });

    expect(result.isError).toBe(true);
    expect(firstJson(result)).toMatchObject({
      code: "invalid-input",
      details: { field: "signature" },
    });
    expect(fake.requests, "no HTTP request is sent").toHaveLength(0);
  });

  it("Solana submit tool confirmed", async () => {
    const { kit, rpc, address } = await submitKit();
    const client = await connect(kit);
    await expectListed(client, "solana_submit_transfer");

    const result = await submitTransfer(client, address, "SOL", "0.01");

    expect(result.isError, "a confirmed transfer is not an error").not.toBe(true);
    expect(firstJson(result)).toMatchObject({
      status: "confirmed",
      signature: sentSignature(rpc),
      delivered: { mint: "SOL", amount: "0.01" },
    });
  });

  it("Expired outcome is a result", async () => {
    const { kit, address } = await submitKit({ outcome: "expired" });
    const client = await connect(kit);
    await expectListed(client, "solana_submit_transfer");

    const result = await submitTransfer(client, address, "SOL", "0.01");

    expect(result.isError, "an expired outcome is not an error").not.toBe(true);
    expect(firstJson(result)).toMatchObject({ status: "expired" });
  });

  it("Mint not listed through MCP", async () => {
    const { kit, fake, rpc, address } = await submitKit();
    const client = await connect(kit);
    await expectListed(client, "solana_submit_transfer");

    const result = await submitTransfer(client, address, USDC_MINT, "1");

    expect(result.isError).toBe(true);
    expect(firstJson(result)).toMatchObject({
      code: "payment-over-cap",
      details: { reason: "asset_not_listed" },
    });
    expect(fake.requests, "no HTTP request is sent").toHaveLength(0);
    expect(rpc.methods, "no RPC request is sent").toHaveLength(0);
    expect(rpc.sent, "nothing is signed or sent").toHaveLength(0);
  });

  it("Solana MCP server name", async () => {
    const client = await connect(kitOver(solanaFake()));
    expect(client.getServerVersion()).toMatchObject({
      name: "criptonlabs-agent-apis-solana",
      version: pkg.version,
    });
  });
});

const EXPIRY_BLOCKHASH = "8BLYkYHZUjAgxoFbvV8QVSR6uFbgfhvLBSAHb9GJu8kV";
const EXPIRY_HEIGHT = 444222848;

describe("Solana MCP tools of the API 0.35 routes", () => {
  it("Transaction expiry tool", async () => {
    const waiting = { ...transactionExpiry, verdict: "wait", blockhash_valid: true };
    const fake = routeFake({ "/v1/solana/transaction/expiry": waiting });
    const client = await connect(kitOver(fake));
    await expectListed(client, "solana_transaction_expiry");

    const result = await client.callTool({
      name: "solana_transaction_expiry",
      arguments: {
        signature: VERIFY_SIGNATURE,
        blockhash: EXPIRY_BLOCKHASH,
        lastValidBlockHeight: EXPIRY_HEIGHT,
      },
    });

    expect(result.isError, "a wait verdict is not an error").not.toBe(true);
    expect(fake.requests).toHaveLength(1);
    expect(lastQuery(fake), "the request carries the three query parameters").toEqual({
      signature: VERIFY_SIGNATURE,
      blockhash: EXPIRY_BLOCKHASH,
      last_valid_block_height: String(EXPIRY_HEIGHT),
    });
    expect(firstJson(result)).toMatchObject({ verdict: "wait" });
  });

  it("Load spike is a result, not an error", async () => {
    const spike = { ...metricsFeeRegime, load_regime: "spike", fee_regime: "spike" };
    const fake = routeFake({ "/v1/solana/metrics/fee-regime": spike });
    const client = await connect(kitOver(fake));
    await expectListed(client, "solana_metrics_fee_regime");

    const result = await client.callTool({ name: "solana_metrics_fee_regime", arguments: {} });

    expect(result.isError, "a spike is not an error").not.toBe(true);
    expect(firstJson(result)).toMatchObject({ load_regime: "spike", fee_regime: "spike" });
  });

  it("Blockhash of the wrong length through MCP", async () => {
    const fake = routeFake({ "/v1/solana/transaction/expiry": transactionExpiry });
    const client = await connect(kitOver(fake));
    await expectListed(client, "solana_transaction_expiry");

    const result = await client.callTool({
      name: "solana_transaction_expiry",
      arguments: { signature: VERIFY_SIGNATURE, blockhash: VERIFY_SIGNATURE },
    });

    expect(result.isError).toBe(true);
    expect(firstJson(result)).toMatchObject({
      code: "invalid-input",
      details: { field: "blockhash" },
    });
    expect(fake.requests, "no HTTP request is sent").toHaveLength(0);
  });

  it("Fee regime tool gives no fee value", async () => {
    const client = await connect(kitOver(solanaFake()));
    const tools = await expectListed(client, "solana_metrics_fee_regime");
    const description =
      tools.find((t) => t.name === "solana_metrics_fee_regime")?.description ?? "";

    expect(description, "the description names solana_fee_readiness").toContain(
      "solana_fee_readiness",
    );
    expect(description, "the description says the tool returns no fee value").toMatch(
      /\b(?:not|no|never)\b[^.]*\bfee\b/i,
    );
  });
});

describe("Solana MCP credit summary tool", () => {
  /** The recorded credits-only challenge (`accepts` `[]`), bound to the summary and listing devnet. */
  const summaryChallenge = () =>
    siwxChallenge("challenge-fee-credits-only", {
      url: "https://api.criptonlabs.com/v1/pro/credits/summary",
      chainIds: [SOLANA_DEVNET],
    });

  it("Solana credit summary tool with a SIWX proof", async () => {
    const fake = new FakeTransport()
      .respond(summaryChallenge())
      .respond({ status: 200, headers: {}, body: creditSummary });
    const kit = createSolanaAgentKit({
      transport: fake.transport,
      clock: new FakeClock(),
      wallet: { key: throwawayKey().base58, network: "devnet", rpcUrl: rpc.url },
    });
    const client = await connect(kit);
    await expectListed(client, "solana_credits_summary");

    const result = await client.callTool({ name: "solana_credits_summary", arguments: {} });

    expect(result.isError).not.toBe(true);
    const json = firstJson(result);
    for (const member of ["pockets", "lots", "usage"]) {
      expect(json, `the result carries ${member}`).toHaveProperty(member);
    }
    expect(fake.requests).toHaveLength(2);
    const retry = fake.requests[1]?.headers ?? {};
    expect(retry["sign-in-with-x"], "the retry carried SIGN-IN-WITH-X").toBeDefined();
    expect(retry, "the retry carried no PAYMENT-SIGNATURE").not.toHaveProperty("payment-signature");
  });

  it("Solana credit summary tool without credentials", async () => {
    const fake = new FakeTransport();
    const client = await connect(createSolanaAgentKit({ transport: fake.transport }));
    await expectListed(client, "solana_credits_summary");

    const result = await client.callTool({ name: "solana_credits_summary", arguments: {} });

    expect(result.isError).toBe(true);
    expect(firstJson(result)).toMatchObject({
      code: "invalid-input",
      details: { field: "credentials" },
    });
    expect(fake.requests, "no HTTP request is sent").toHaveLength(0);
  });
});

/** A pro-tier devnet EURC kit whose wallet has an external signer, with `credits.topupBudget` 5. */
function externalSignerKit(): SolanaAgentKit {
  return createSolanaAgentKit({
    tier: "pro",
    transport: new FakeTransport().transport,
    wallet: { signer: recordingSigner().signer, network: "devnet", asset: "EURC", rpcUrl: rpc.url },
    credits: { topupBudget: "5" },
  });
}

describe("Solana MCP server for an external signer kit", () => {
  it("No submission tool for an external signer wallet", async () => {
    const client = await connect(externalSignerKit());

    const { tools } = await client.listTools();

    const names = tools.map((t) => t.name);
    expect(names, "solana_submit_transfer is not listed").not.toContain("solana_submit_transfer");
    expect(names.sort()).toEqual(TOOL_NAMES);
  });

  it("Purchase tool for an external signer kit", async () => {
    const client = await connectWithTopup(externalSignerKit(), "1.21");

    await expectTopupListed(client);
  });

  it("External signer kit without the purchase option", async () => {
    const client = await connect(externalSignerKit());

    const { tools } = await client.listTools();

    const names = tools.map((t) => t.name);
    expect(names, "solana_credits_topup is not listed").not.toContain("solana_credits_topup");
    expect(names.sort()).toEqual(TOOL_NAMES);
  });
});

describe("agent-interfaces: long-running entries from the environment need a session budget", () => {
  /** Tier `pro` and the payer key; `perCall` adds `CRIPTON_MAX_PER_CALL=0.05`; no session budget. */
  function stubEnvironment(perCall: boolean): void {
    vi.stubEnv("CRIPTON_TIER", "pro");
    vi.stubEnv("CRIPTON_SOLANA_PAYER_KEY", throwawayKey().base58);
    vi.stubEnv("CRIPTON_MAX_PER_CALL", perCall ? "0.05" : undefined);
    vi.stubEnv("CRIPTON_SESSION_BUDGET", undefined);
  }

  it("MCP from the environment without a session budget", async () => {
    stubEnvironment(true);
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error("no network in tests"));

    const started = startSolanaMcpServer();

    await expect(started, "starting the server").rejects.toBeInstanceOf(CriptonValidationError);
    await expect(started).rejects.toMatchObject({
      code: "invalid-input",
      field: "CRIPTON_SESSION_BUDGET",
    });
    expect(fetchSpy, "no request is sent").not.toHaveBeenCalled();
  });

  it("Environment without per-call payment needs no session budget", async () => {
    stubEnvironment(false);

    await expect(startSolanaMcpServer(), "building the server's kit").resolves.toBeUndefined();
  });

  it("Free tier from the environment still needs a session budget", async () => {
    stubEnvironment(true);
    vi.stubEnv("CRIPTON_TIER", undefined);
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error("no network in tests"));

    const started = startSolanaMcpServer();

    await expect(started, "starting the server").rejects.toBeInstanceOf(CriptonValidationError);
    await expect(started).rejects.toMatchObject({
      code: "invalid-input",
      field: "CRIPTON_SESSION_BUDGET",
    });
    expect(fetchSpy, "no request is sent").not.toHaveBeenCalled();
  });
});
