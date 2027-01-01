import type { PaymentOption, Transport } from "@criptonlabs/agent-apis-core";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { FakeTransport } from "../../../../core/tests/support/fake-transport.js";
import { apiFree } from "../../../../core/tests/support/free-quota-fixtures.js";
import { challenge } from "../../../../core/tests/support/x402-fixtures.js";
import {
  createSolanaAgentKit,
  type SolanaAgentKit,
  type SolanaKitConfig,
} from "../../../src/index.js";
import { main } from "../../../src/interfaces/cli/main.js";
import { startFakeSolanaRpc, type FakeSolanaRpc } from "../../support/fake-solana-rpc.js";
import { DESTINATION, slotFixture } from "../../support/interface-kit.js";
import { throwawayAddress, throwawayKey } from "../../support/keys.js";

/**
 * Why the two module mocks (the CLI tests run the kit's `main`):
 * `main` builds its kits with `createSolanaAgentKit` over the global `fetch`, and its `mcp` command
 * opens a stdio MCP server. The first mock only adds the fake API transport to whatever
 * configuration `main` passes (payment kept or dropped exactly as `main` decides) and records each
 * kit; the second resolves the core's `startMcpServer` without taking over the test process's
 * stdio. The Solana RPC is a real local fake server reached through `CRIPTON_SOLANA_RPC_URL`.
 */
const harness = vi.hoisted(() => ({
  transport: undefined as Transport | undefined,
  kits: [] as SolanaAgentKit[],
}));

vi.mock("../../../src/index.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("../../../src/index.js")>();
  const withFakes = (config: SolanaKitConfig): SolanaKitConfig =>
    harness.transport === undefined ? config : { ...config, transport: harness.transport };
  return {
    ...original,
    createSolanaAgentKit: (config: SolanaKitConfig = {}) => {
      const kit = original.createSolanaAgentKit(withFakes(config));
      harness.kits.push(kit);
      return kit;
    },
  };
});

vi.mock("@criptonlabs/agent-apis-core/mcp", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@criptonlabs/agent-apis-core/mcp")>()),
  startMcpServer: async () => {},
}));

const DEVNET = "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1";
const DEVNET_USDC = "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU";

const FREE_URL = "https://api.criptonlabs.com/v1/solana/slot/latest";

/** A devnet USDC entry of `amount` atomic units. */
function usdcOption(amount = "14520"): PaymentOption {
  return {
    scheme: "exact",
    network: DEVNET,
    asset: DEVNET_USDC,
    amount,
    payTo: throwawayAddress(),
    maxTimeoutSeconds: 60,
    extra: { feePayer: throwawayAddress() },
  };
}

/** A settled 200 answer carrying the latest slot. */
function paidSlot() {
  const settle = { success: true, transaction: "5".repeat(88), network: DEVNET, payer: "x" };
  return {
    status: 200,
    headers: { "PAYMENT-RESPONSE": Buffer.from(JSON.stringify(settle)).toString("base64") },
    body: slotFixture,
  };
}

const rpcs: FakeSolanaRpc[] = [];

/** The fake Solana RPC of one test; stopped after it. */
async function fakeRpc(): Promise<FakeSolanaRpc> {
  const rpc = await startFakeSolanaRpc();
  rpcs.push(rpc);
  return rpc;
}

/** A per-call route answering 402 with a devnet USDC option, then 200 with a receipt. */
async function paidRoute(): Promise<{ fake: FakeTransport; rpc: FakeSolanaRpc }> {
  const fake = new FakeTransport().respond(challenge(usdcOption())).respond(paidSlot());
  harness.transport = fake.transport;
  return { fake, rpc: await fakeRpc() };
}

/** Tier `pro`, the payer key on devnet over `rpc`, and `CRIPTON_MAX_PER_CALL=0.05`. */
function payingEnv(rpc: FakeSolanaRpc, extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return {
    CRIPTON_TIER: "pro",
    CRIPTON_SOLANA_PAYER_KEY: throwawayKey().base58,
    CRIPTON_SOLANA_NETWORK: "devnet",
    CRIPTON_SOLANA_RPC_URL: rpc.url,
    CRIPTON_MAX_PER_CALL: "0.05",
    ...extra,
  };
}

/** The paying environment without `CRIPTON_TIER`, which means the free tier. */
function freeTierEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const { CRIPTON_TIER: _tier, ...rest } = env;
  return rest;
}

function capture() {
  const out: string[] = [];
  const err: string[] = [];
  return {
    out,
    err,
    io: { stdout: (t: string) => out.push(t), stderr: (t: string) => err.push(t) },
  };
}

function signedRequests(fake: FakeTransport): number {
  return fake.requests.filter((request) => "payment-signature" in request.headers).length;
}

/** Yields until `ready` holds, at most `turns` macrotask turns. */
async function until(ready: () => boolean, turns = 50): Promise<void> {
  for (let turn = 0; turn < turns && !ready(); turn += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

afterEach(async () => {
  harness.transport = undefined;
  harness.kits.length = 0;
  await Promise.all(rpcs.splice(0).map((rpc) => rpc.stop()));
});

describe("agent-interfaces: one-shot CLI commands pay per call only with the opt-in", () => {
  it("Data command without the spend opt-in does not pay", async () => {
    const { fake, rpc } = await paidRoute();
    const { io, out } = capture();

    const code = await main(["slot", "--json"], payingEnv(rpc), io);

    expect(code, "exit code").toBe(3);
    expect(JSON.parse(out.join("") || "{}")).toMatchObject({ code: "payment-disabled" });
    expect(fake.requests, "exactly one request").toHaveLength(1);
    expect(rpc.methods, "nothing is signed").toEqual([]);
  });

  it("Data command with the spend opt-in pays", async () => {
    const { fake, rpc } = await paidRoute();
    const { io, out, err } = capture();

    const code = await main(
      ["slot", "--json"],
      payingEnv(rpc, { CRIPTON_CLI_ALLOW_SPEND: "1" }),
      io,
    );

    expect(code, `exit code (stderr: ${err.join("")})`).toBe(0);
    expect(JSON.parse(out.join(""))).toHaveProperty("slot");
    expect(fake.requests, "exactly two requests").toHaveLength(2);
    expect(fake.requests[1]?.headers, "the second carries the payment").toHaveProperty(
      "payment-signature",
    );
    expect(signedRequests(fake)).toBe(1);
  });

  it("MCP command keeps per-call payment", async () => {
    const { fake, rpc } = await paidRoute();
    const { io } = capture();

    // The `mcp` command never returns (the server owns the process); its kit is recorded instead.
    void main(["mcp"], payingEnv(rpc, { CRIPTON_SESSION_BUDGET: "0.5" }), io);
    await until(() => harness.kits.length > 0);
    const kit = harness.kits.at(-1);
    expect(kit, "the mcp command built its kit").toBeDefined();

    const result = await (kit as SolanaAgentKit).data.latestSlot().then(
      (value) => value,
      (e: unknown) => e,
    );

    expect(result, "the paid call's result").not.toBeInstanceOf(Error);
    expect(fake.requests, "the 402 and the paid retry").toHaveLength(2);
    expect(signedRequests(fake), "one signed retry").toBe(1);
  });

  it("Free tier from the environment does not pay", async () => {
    const { fake, rpc } = await paidRoute();
    const { io } = capture();

    // The `mcp` command never returns (the server owns the process); its kit is recorded instead.
    void main(["mcp"], freeTierEnv(payingEnv(rpc, { CRIPTON_SESSION_BUDGET: "0.5" })), io);
    await until(() => harness.kits.length > 0);
    const kit = harness.kits.at(-1);
    expect(kit, "the mcp command built its kit").toBeDefined();

    const result = await (kit as SolanaAgentKit).data.latestSlot().then(
      (value) => value,
      (e: unknown) => e,
    );

    expect(result, "the refused call").toMatchObject({ code: "payment-disabled" });
    expect(fake.requests, "exactly one request").toHaveLength(1);
    expect(signedRequests(fake), "no signed retry").toBe(0);
    expect(rpc.methods, "nothing is signed").toEqual([]);
  });

  it("Free-tier command with the spend opt-in does not pay", async () => {
    const { fake, rpc } = await paidRoute();
    const { io, out } = capture();

    const code = await main(
      ["slot", "--json"],
      freeTierEnv(payingEnv(rpc, { CRIPTON_CLI_ALLOW_SPEND: "1" })),
      io,
    );

    expect(code, "exit code").toBe(3);
    expect(JSON.parse(out.join("") || "{}")).toMatchObject({ code: "payment-disabled" });
    expect(fake.requests, "exactly one request").toHaveLength(1);
    expect(signedRequests(fake), "no signed retry").toBe(0);
    expect(rpc.methods, "nothing is signed").toEqual([]);
  });
});

describe("agent-interfaces: spending command help names the opt-in", () => {
  it("Spending command help names the opt-in", async () => {
    const env = { CRIPTON_SOLANA_SEND_MAX: "SOL=0.5", CRIPTON_SOLANA_SEND_BUDGET: "SOL=2" };

    for (const command of ["submit-transfer", "topup"]) {
      const { io, out } = capture();
      const code = await main([command, "--help"], env, io);
      const help = out.join("");

      expect(code, `${command} --help exit code`).toBe(0);
      expect(help, `${command} help`).toContain("CRIPTON_CLI_ALLOW_SPEND");
      expect(help, `${command} help`).toContain("per process");
    }
  });
});

/** A fake API that answers every request 404 and records it. */
function recordingApi(): FakeTransport {
  const fake = new FakeTransport().respondWith(() => ({ status: 404, body: {} }));
  harness.transport = fake.transport;
  return fake;
}

/** `main`'s result, or `STILL_RUNNING` when it has not returned after `turns` macrotask turns. */
const STILL_RUNNING = "the command was still running";
async function settledWithin(running: Promise<number>, turns = 50): Promise<number | string> {
  let done: number | string = STILL_RUNNING;
  void running.then((code) => {
    done = code;
  });
  await until(() => done !== STILL_RUNNING, turns);
  return done;
}

describe("agent-interfaces: CLI commands that spend need the operator's opt-in", () => {
  it("Spending command without the spend opt-in", async () => {
    const key = throwawayKey();
    const rpc = await fakeRpc();
    const env = {
      CRIPTON_SOLANA_PAYER_KEY: key.base58,
      CRIPTON_SOLANA_NETWORK: "devnet",
      CRIPTON_SOLANA_RPC_URL: rpc.url,
      CRIPTON_SOLANA_SEND_MAX: "SOL=0.5",
      CRIPTON_SOLANA_SEND_BUDGET: "SOL=2",
    };
    const runs = [
      ["topup", "eur-1", "--max", "1.21", "--json"],
      [
        "submit-transfer",
        "--from",
        key.address,
        "--to",
        DESTINATION,
        "--mint",
        "SOL",
        "--amount",
        "0.01",
        "--json",
      ],
    ];

    for (const argv of runs) {
      const fake = recordingApi();
      const { io, out } = capture();

      const code = await main(argv, env, io);

      expect(JSON.parse(out.join("") || "{}"), `${argv[0]} output`).toMatchObject({
        code: "invalid-input",
        details: { field: "CRIPTON_CLI_ALLOW_SPEND" },
      });
      expect(code, `${argv[0]} exit code`).toBe(2);
      expect(fake.requests, `${argv[0]} sends no request`).toHaveLength(0);
      expect(rpc.methods, `${argv[0]} reaches no RPC`).toEqual([]);
    }
  });
});

describe("agent-interfaces: long-running entries from the environment need a session budget", () => {
  it("MCP command without a session budget", async () => {
    const fake = recordingApi();
    const rpc = await fakeRpc();
    const { io, out, err } = capture();
    const env = payingEnv(rpc, { CRIPTON_CLI_ALLOW_SPEND: "1" });

    const code = await settledWithin(main(["mcp", "--json"], env, io));

    expect(code, "exit code (a refusal returns; a started server never does)").toBe(2);
    expect(JSON.parse(out.join("") || "{}"), `output (stderr: ${err.join("")})`).toMatchObject({
      code: "invalid-input",
      details: { field: "CRIPTON_SESSION_BUDGET" },
    });
    expect(fake.requests, "no request is sent").toHaveLength(0);
  });
});

/** A free route answering 402 with `free` in the body only, then 200 with a receipt. */
async function spentQuotaRoute(): ReturnType<typeof paidRoute> {
  const first = challenge(usdcOption());
  const fake = new FakeTransport()
    .respond({ ...first, body: { ...(first.body as object), free: apiFree } })
    .respond(paidSlot());
  harness.transport = fake.transport;
  return { fake, rpc: await fakeRpc() };
}

/** The free tier with the payer, the cap and the option to pay after the free quota. */
function quotaEnv(rpc: FakeSolanaRpc, extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return freeTierEnv(payingEnv(rpc, { CRIPTON_PAY_AFTER_FREE_QUOTA: "on", ...extra }));
}

/** The kit of the `mcp` command; the command never returns, so its kit is recorded instead. */
async function mcpKit(env: NodeJS.ProcessEnv): Promise<SolanaAgentKit> {
  const { io } = capture();
  void main(["mcp"], env, io);
  await until(() => harness.kits.length > 0);
  const kit = harness.kits.at(-1);
  expect(kit, "the mcp command built its kit").toBeDefined();
  return kit as SolanaAgentKit;
}

/** The result of the kit's free route call, or the error it raised. */
function slotCall(kit: SolanaAgentKit): Promise<unknown> {
  return kit.data.latestSlot().then(
    (value) => value,
    (e: unknown) => e,
  );
}

/** Paid once: the 402, then the signed retry, both on the free address. */
function expectPaidOnce(fake: FakeTransport): void {
  expect(
    fake.requests.map((request) => request.url),
    "both requests go to the free address",
  ).toEqual([FREE_URL, FREE_URL]);
  expect(fake.requests[1]?.headers, "the second carries the payment").toHaveProperty(
    "payment-signature",
  );
  expect(signedRequests(fake), "one signed retry").toBe(1);
}

describe("agent-interfaces: paying after the free quota", () => {
  it("Option to pay after the free quota from the environment", async () => {
    const { fake, rpc } = await spentQuotaRoute();

    const kit = await mcpKit(quotaEnv(rpc, { CRIPTON_SESSION_BUDGET: "0.5" }));
    const result = await slotCall(kit);

    expect(result, "the paid call's result").toHaveProperty("data.slot");
    expectPaidOnce(fake);
  });

  it("One-shot command still needs the spend opt-in", async () => {
    const { fake, rpc } = await spentQuotaRoute();
    const { io, out } = capture();

    const code = await main(["slot", "--json"], quotaEnv(rpc), io);

    expect(code, "exit code").toBe(3);
    expect(JSON.parse(out.join("") || "{}")).toMatchObject({ code: "payment-disabled" });
    expect(fake.requests, "exactly one request").toHaveLength(1);
    expect(signedRequests(fake), "no signed retry").toBe(0);
    expect(rpc.methods, "nothing is signed").toEqual([]);
  });

  it("One-shot command with the spend opt-in pays after the free quota", async () => {
    const { fake, rpc } = await spentQuotaRoute();
    const { io, out, err } = capture();

    const code = await main(
      ["slot", "--json"],
      quotaEnv(rpc, { CRIPTON_CLI_ALLOW_SPEND: "1" }),
      io,
    );

    expect(code, `exit code (stderr: ${err.join("")})`).toBe(0);
    expect(JSON.parse(out.join(""))).toHaveProperty("slot");
    expectPaidOnce(fake);
  });

  it("Invalid option to pay after the free quota", async () => {
    const { fake, rpc } = await spentQuotaRoute();
    const { io, out, err } = capture();

    const code = await main(
      ["slot", "--json"],
      quotaEnv(rpc, { CRIPTON_PAY_AFTER_FREE_QUOTA: "yes" }),
      io,
    );

    expect(code, "exit code").toBe(2);
    expect(out.join("") + err.join("")).toContain("CRIPTON_PAY_AFTER_FREE_QUOTA");
    expect(fake.requests, "no request is sent").toHaveLength(0);
  });

  it("Option on without a maximum per call", async () => {
    const { fake, rpc } = await spentQuotaRoute();
    const { CRIPTON_MAX_PER_CALL: _max, ...env } = quotaEnv(rpc);

    const result = await slotCall(await mcpKit(env));

    expect(result, "the refused call").toMatchObject({ code: "payment-disabled" });
    expect(fake.requests, "exactly one request").toHaveLength(1);
    expect(signedRequests(fake), "no signed retry").toBe(0);
    expect(rpc.methods, "nothing is signed").toEqual([]);
  });

  it("Option on in code reaches the client", async () => {
    const { fake, rpc } = await spentQuotaRoute();
    const kit = createSolanaAgentKit({
      wallet: { key: throwawayKey().base58, network: "devnet", rpcUrl: rpc.url },
      payment: { maxPerCall: "0.05", afterFreeQuota: true },
    });

    const result = await slotCall(kit);

    expect(result, "the paid call's result").toHaveProperty("data.slot");
    expectPaidOnce(fake);
  });
});
