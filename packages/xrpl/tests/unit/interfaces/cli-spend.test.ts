import type { Transport } from "@criptonlabs/agent-apis-core";
import type { XrplClientFactory } from "@x402/xrpl";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { Wallet } from "xrpl";
import { FakeTransport } from "../../../../core/tests/support/fake-transport.js";
import { apiFree } from "../../../../core/tests/support/free-quota-fixtures.js";
import { challenge, paid, xrplOption } from "../../../../core/tests/support/x402-fixtures.js";
import { createXrplAgentKit, type XrplAgentKit, type XrplKitConfig } from "../../../src/index.js";
import { main } from "../../../src/interfaces/cli/main.js";
import { createFakeXrplClientFactory } from "../../support/fake-xrpl-client-factory.js";
import feeFixture from "../../fixtures/responses/fee.json" with { type: "json" };

/**
 * Why the two module mocks (the CLI tests run the kit's `main`):
 * `main` builds its kits with `createXrplAgentKit` over the global `fetch` and a real XRPL client,
 * and its `mcp` command opens a stdio MCP server. The first mock only adds the fake API transport
 * and the fake node's `clientFactory` to whatever configuration `main` passes (payment kept or
 * dropped exactly as `main` decides) and records each kit; the second resolves the core's
 * `startMcpServer` without taking over the test process's stdio.
 */
const harness = vi.hoisted(() => ({
  transport: undefined as Transport | undefined,
  clientFactory: undefined as XrplClientFactory | undefined,
  kits: [] as XrplAgentKit[],
}));

vi.mock("../../../src/index.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("../../../src/index.js")>();
  const withFakes = (config: XrplKitConfig): XrplKitConfig => {
    const wallet =
      config.wallet === undefined
        ? {}
        : { wallet: { ...config.wallet, clientFactory: harness.clientFactory } };
    const transport = harness.transport === undefined ? {} : { transport: harness.transport };
    return { ...config, ...transport, ...wallet } as XrplKitConfig;
  };
  return {
    ...original,
    createXrplAgentKit: (config: XrplKitConfig = {}) => {
      const kit = original.createXrplAgentKit(withFakes(config));
      harness.kits.push(kit);
      return kit;
    },
  };
});

vi.mock("@criptonlabs/agent-apis-core/mcp", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@criptonlabs/agent-apis-core/mcp")>()),
  startMcpServer: async () => {},
}));

const FREE_URL = "https://api.criptonlabs.com/v1/xrpl/fee";

/** A per-call route answering 402 with a mainnet RLUSD option, then 200 with a receipt. */
function paidRoute(): {
  fake: FakeTransport;
  node: ReturnType<typeof createFakeXrplClientFactory>;
} {
  const fake = new FakeTransport()
    .respond(challenge(xrplOption("0.012")))
    .respond({ ...paid(), body: feeFixture });
  const node = createFakeXrplClientFactory();
  harness.transport = fake.transport;
  harness.clientFactory = node.factory;
  return { fake, node };
}

/** Tier `pro`, the payer seed and `CRIPTON_MAX_PER_CALL=0.05`. */
function payingEnv(extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return {
    CRIPTON_TIER: "pro",
    CRIPTON_XRPL_PAYER_SEED: Wallet.generate().seed as string,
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

afterEach(() => {
  harness.transport = undefined;
  harness.clientFactory = undefined;
  harness.kits.length = 0;
});

describe("agent-interfaces: one-shot CLI commands pay per call only with the opt-in", () => {
  it("Data command without the spend opt-in does not pay", async () => {
    const { fake, node } = paidRoute();
    const { io, out } = capture();

    const code = await main(["fee", "--json"], payingEnv(), io);

    expect(code, "exit code").toBe(3);
    expect(JSON.parse(out.join("") || "{}")).toMatchObject({ code: "payment-disabled" });
    expect(fake.requests, "exactly one request").toHaveLength(1);
    expect(node.autofills, "nothing is signed").toEqual([]);
  });

  it("Data command with the spend opt-in pays", async () => {
    const { fake } = paidRoute();
    const { io, out, err } = capture();

    const code = await main(["fee", "--json"], payingEnv({ CRIPTON_CLI_ALLOW_SPEND: "1" }), io);

    expect(code, `exit code (stderr: ${err.join("")})`).toBe(0);
    expect(JSON.parse(out.join(""))).toHaveProperty("fee");
    expect(fake.requests, "exactly two requests").toHaveLength(2);
    expect(fake.requests[1]?.headers, "the second carries the payment").toHaveProperty(
      "payment-signature",
    );
    expect(signedRequests(fake)).toBe(1);
  });

  it("MCP command keeps per-call payment", async () => {
    const { fake } = paidRoute();
    const { io } = capture();

    // The `mcp` command never returns (the server owns the process); its kit is recorded instead.
    void main(["mcp"], payingEnv({ CRIPTON_SESSION_BUDGET: "0.5" }), io);
    await until(() => harness.kits.length > 0);
    const kit = harness.kits.at(-1);
    expect(kit, "the mcp command built its kit").toBeDefined();

    const result = await (kit as XrplAgentKit).data.fee().then(
      (value) => value,
      (e: unknown) => e,
    );

    expect(result, "the paid call's result").not.toBeInstanceOf(Error);
    expect(fake.requests, "the 402 and the paid retry").toHaveLength(2);
    expect(signedRequests(fake), "one signed retry").toBe(1);
  });

  it("Free tier from the environment does not pay", async () => {
    const { fake, node } = paidRoute();
    const { io } = capture();

    // The `mcp` command never returns (the server owns the process); its kit is recorded instead.
    void main(["mcp"], freeTierEnv(payingEnv({ CRIPTON_SESSION_BUDGET: "0.5" })), io);
    await until(() => harness.kits.length > 0);
    const kit = harness.kits.at(-1);
    expect(kit, "the mcp command built its kit").toBeDefined();

    const result = await (kit as XrplAgentKit).data.fee().then(
      (value) => value,
      (e: unknown) => e,
    );

    expect(result, "the refused call").toMatchObject({ code: "payment-disabled" });
    expect(fake.requests, "exactly one request").toHaveLength(1);
    expect(signedRequests(fake), "no signed retry").toBe(0);
    expect(node.autofills, "nothing is signed").toEqual([]);
  });

  it("Free-tier command with the spend opt-in does not pay", async () => {
    const { fake, node } = paidRoute();
    const { io, out } = capture();

    const code = await main(
      ["fee", "--json"],
      freeTierEnv(payingEnv({ CRIPTON_CLI_ALLOW_SPEND: "1" })),
      io,
    );

    expect(code, "exit code").toBe(3);
    expect(JSON.parse(out.join("") || "{}")).toMatchObject({ code: "payment-disabled" });
    expect(fake.requests, "exactly one request").toHaveLength(1);
    expect(signedRequests(fake), "no signed retry").toBe(0);
    expect(node.autofills, "nothing is signed").toEqual([]);
  });
});

describe("agent-interfaces: spending command help names the opt-in", () => {
  it("Spending command help names the opt-in", async () => {
    const env = { CRIPTON_XRPL_SEND_MAX: "XRP=25", CRIPTON_XRPL_SEND_BUDGET: "XRP=100" };

    for (const command of ["submit-payment", "topup"]) {
      const { io, out } = capture();
      const code = await main([command, "--help"], env, io);
      const help = out.join("");

      expect(code, `${command} --help exit code`).toBe(0);
      expect(help, `${command} help`).toContain("CRIPTON_CLI_ALLOW_SPEND");
      expect(help, `${command} help`).toContain("per process");
    }
  });
});

/** A fake API that answers every request 404 and records it; the fake node records every signing. */
function recordingApi(): {
  fake: FakeTransport;
  node: ReturnType<typeof createFakeXrplClientFactory>;
} {
  const fake = new FakeTransport().respondWith(() => ({ status: 404, body: {} }));
  const node = createFakeXrplClientFactory();
  harness.transport = fake.transport;
  harness.clientFactory = node.factory;
  return { fake, node };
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
    const seed = Wallet.generate().seed as string;
    const address = Wallet.fromSeed(seed).classicAddress;
    const env = {
      CRIPTON_XRPL_PAYER_SEED: seed,
      CRIPTON_XRPL_SEND_MAX: "XRP=25",
      CRIPTON_XRPL_SEND_BUDGET: "XRP=100",
    };
    const runs = [
      ["topup", "usd-starter", "--max", "1.00", "--json"],
      [
        "submit-payment",
        "--from",
        address,
        "--to",
        "rvYAfWj5gh67oV6fW32ZzP3Aw4Eubs59B",
        "--asset",
        "XRP",
        "--amount",
        "10",
        "--json",
      ],
    ];

    for (const argv of runs) {
      const { fake, node } = recordingApi();
      const { io, out } = capture();

      const code = await main(argv, env, io);

      expect(JSON.parse(out.join("") || "{}"), `${argv[0]} output`).toMatchObject({
        code: "invalid-input",
        details: { field: "CRIPTON_CLI_ALLOW_SPEND" },
      });
      expect(code, `${argv[0]} exit code`).toBe(2);
      expect(fake.requests, `${argv[0]} sends no request`).toHaveLength(0);
      expect(node.log, `${argv[0]} reaches no node`).toEqual([]);
    }
  });
});

describe("agent-interfaces: long-running entries from the environment need a session budget", () => {
  it("MCP command without a session budget", async () => {
    const { fake } = recordingApi();
    const { io, out, err } = capture();
    const env = payingEnv({ CRIPTON_CLI_ALLOW_SPEND: "1" });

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
function spentQuotaRoute(): ReturnType<typeof paidRoute> {
  const first = challenge(xrplOption("0.012"));
  const fake = new FakeTransport()
    .respond({ ...first, body: { ...(first.body as object), free: apiFree } })
    .respond({ ...paid(), body: feeFixture });
  harness.transport = fake.transport;
  const node = createFakeXrplClientFactory();
  harness.clientFactory = node.factory;
  return { fake, node };
}

/** The free tier with the payer, the cap and the option to pay after the free quota. */
function quotaEnv(extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return freeTierEnv(payingEnv({ CRIPTON_PAY_AFTER_FREE_QUOTA: "on", ...extra }));
}

/** The kit of the `mcp` command; the command never returns, so its kit is recorded instead. */
async function mcpKit(env: NodeJS.ProcessEnv): Promise<XrplAgentKit> {
  const { io } = capture();
  void main(["mcp"], env, io);
  await until(() => harness.kits.length > 0);
  const kit = harness.kits.at(-1);
  expect(kit, "the mcp command built its kit").toBeDefined();
  return kit as XrplAgentKit;
}

/** The result of the kit's free route call, or the error it raised. */
function feeCall(kit: XrplAgentKit): Promise<unknown> {
  return kit.data.fee().then(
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
    const { fake } = spentQuotaRoute();

    const kit = await mcpKit(quotaEnv({ CRIPTON_SESSION_BUDGET: "0.5" }));
    const result = await feeCall(kit);

    expect(result, "the paid call's result").toHaveProperty("data.fee");
    expectPaidOnce(fake);
  });

  it("One-shot command still needs the spend opt-in", async () => {
    const { fake, node } = spentQuotaRoute();
    const { io, out } = capture();

    const code = await main(["fee", "--json"], quotaEnv(), io);

    expect(code, "exit code").toBe(3);
    expect(JSON.parse(out.join("") || "{}")).toMatchObject({ code: "payment-disabled" });
    expect(fake.requests, "exactly one request").toHaveLength(1);
    expect(signedRequests(fake), "no signed retry").toBe(0);
    expect(node.autofills, "nothing is signed").toEqual([]);
  });

  it("One-shot command with the spend opt-in pays after the free quota", async () => {
    const { fake } = spentQuotaRoute();
    const { io, out, err } = capture();

    const code = await main(["fee", "--json"], quotaEnv({ CRIPTON_CLI_ALLOW_SPEND: "1" }), io);

    expect(code, `exit code (stderr: ${err.join("")})`).toBe(0);
    expect(JSON.parse(out.join(""))).toHaveProperty("fee");
    expectPaidOnce(fake);
  });

  it("Invalid option to pay after the free quota", async () => {
    const { fake } = spentQuotaRoute();
    const { io, out, err } = capture();

    const code = await main(
      ["fee", "--json"],
      quotaEnv({ CRIPTON_PAY_AFTER_FREE_QUOTA: "yes" }),
      io,
    );

    expect(code, "exit code").toBe(2);
    expect(out.join("") + err.join("")).toContain("CRIPTON_PAY_AFTER_FREE_QUOTA");
    expect(fake.requests, "no request is sent").toHaveLength(0);
  });

  it("Option on without a maximum per call", async () => {
    const { fake, node } = spentQuotaRoute();
    const { CRIPTON_MAX_PER_CALL: _max, ...env } = quotaEnv();

    const result = await feeCall(await mcpKit(env));

    expect(result, "the refused call").toMatchObject({ code: "payment-disabled" });
    expect(fake.requests, "exactly one request").toHaveLength(1);
    expect(signedRequests(fake), "no signed retry").toBe(0);
    expect(node.autofills, "nothing is signed").toEqual([]);
  });

  it("Option on in code reaches the client", async () => {
    const { fake } = spentQuotaRoute();
    const kit = createXrplAgentKit({
      wallet: { seed: Wallet.generate().seed as string },
      payment: { maxPerCall: "0.05", afterFreeQuota: true },
    });

    const result = await feeCall(kit);

    expect(result, "the paid call's result").toHaveProperty("data.fee");
    expectPaidOnce(fake);
  });
});
