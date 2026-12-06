import type { Plugin } from "@elizaos/core";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { Wallet } from "xrpl";
import { createCriptonXrplPlugin } from "../../../src/interfaces/eliza/plugin.js";
import {
  DESTINATION,
  SOURCE,
  kitOver,
  readiness,
  readinessFake,
  submitKit,
  submittedHash,
} from "../../support/interface-kit.js";
import { recordingSigner } from "../../support/fake-external-xrpl-signer.js";
import { FakeTransport } from "../../../../core/tests/support/fake-transport.js";
import feeFixture from "../../fixtures/responses/fee.json" with { type: "json" };

/** "object": the registry has an OBJECT_SMALL handler; "text": it has none; "none": no registry. */
type Registry = "object" | "text" | "none";

function registryFor(registry: Registry): { getModel?: (type: string) => unknown } {
  if (registry === "none") return {};
  const handler = async () => ({});
  return {
    getModel: (type: string) =>
      registry === "object" && type === "OBJECT_SMALL" ? handler : undefined,
  };
}

// Fake ElizaOS runtime: `useModel` records `(type, params)` and
// answers the scripted value (or rejects when `failure` is set); `composeState` is a spy that must
// never be called by an extraction.
function fakeRuntime(scripted: unknown = {}, registry: Registry = "none", failure?: Error) {
  const useModel = vi.fn<(type: string, params: object) => Promise<unknown>>(async () => {
    if (failure !== undefined) throw failure;
    return scripted;
  });
  const composeState = vi.fn<() => Promise<object>>(async () => ({
    values: {},
    data: {},
    text: "",
  }));
  return { useModel, composeState, getSetting: () => undefined, ...registryFor(registry) };
}

const READY = { verdict: "ready", reasons: [], warnings: [], checks_failed: [] };

/** The action over a fake API that answers readiness; `fake.requests` records every request. */
function actionOver(name: string, overrides: Record<string, unknown> = {}) {
  const fake = readinessFake(readiness(overrides));
  const plugin = createCriptonXrplPlugin(kitOver(fake));
  const found = plugin.actions.find((a) => a.name === name);
  if (!found) throw new Error(`missing action ${name}`);
  return { action: found, fake };
}

function action(name: string, overrides: Record<string, unknown> = {}) {
  return actionOver(name, overrides).action;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("XRPL ElizaOS plugin", () => {
  it("Plugin shape", () => {
    const plugin = createCriptonXrplPlugin(submitKit({ send: null }).kit);
    expect(plugin.name.length).toBeGreaterThan(0);
    expect(plugin.description.length).toBeGreaterThan(0);
    expect(plugin.actions.map((a) => a.name).sort()).toEqual(
      ["CHECK_XRPL_PAYMENT_READINESS", "PREPARE_XRPL_PAYMENT", "QUOTE_XRPL_DEX"].sort(),
    );
    expect(plugin.providers.map((p) => p.name)).toEqual(["XRPL_FEE_STATUS"]);
  });

  it("Plugin shape with send limits", () => {
    const plugin = createCriptonXrplPlugin(submitKit({ destinations: DESTINATION }).kit);
    expect(plugin.actions.map((a) => a.name).sort()).toEqual(
      [
        "CHECK_XRPL_PAYMENT_READINESS",
        "PREPARE_XRPL_PAYMENT",
        "QUOTE_XRPL_DEX",
        "SUBMIT_XRPL_PAYMENT",
      ].sort(),
    );
    expect(plugin.providers.map((p) => p.name)).toEqual(["XRPL_FEE_STATUS"]);
  });

  it("XRPL plugin has the ElizaOS 2 plugin type", () => {
    // Compile-time scenario: `pnpm typecheck` checks this assignment. Type-only import, no cast.
    const typed: Plugin = createCriptonXrplPlugin(submitKit().kit);
    expect(typed.name).toBe("criptonlabs-xrpl");
  });

  it("Default plugin with send limits", async () => {
    vi.stubEnv("CRIPTON_XRPL_PAYER_SEED", Wallet.generate().seed as string);
    vi.stubEnv("CRIPTON_XRPL_SEND_MAX", "XRP=25");
    vi.stubEnv("CRIPTON_XRPL_SEND_BUDGET", "XRP=100");
    vi.stubEnv("CRIPTON_XRPL_SEND_DESTINATIONS", DESTINATION);
    vi.resetModules();

    const { criptonXrplPlugin } = await import("../../../src/interfaces/eliza/plugin.js");

    expect(criptonXrplPlugin.actions.map((a) => a.name).sort()).toEqual(
      [
        "CHECK_XRPL_PAYMENT_READINESS",
        "PREPARE_XRPL_PAYMENT",
        "QUOTE_XRPL_DEX",
        "SUBMIT_XRPL_PAYMENT",
      ].sort(),
    );
    expect(criptonXrplPlugin.providers.map((p) => p.name)).toEqual(["XRPL_FEE_STATUS"]);
  });

  it("ElizaOS plugin from an external signer config lists no submit action", () => {
    // A config, not a kit: the plugin builds the kit lazily, so creating it sends nothing.
    const plugin = createCriptonXrplPlugin({
      wallet: { signer: recordingSigner().signer, network: "testnet" },
      send: { max: { XRP: "25" }, budget: { XRP: "100" } },
    });

    expect(
      plugin.actions.map((a) => a.name),
      "the action names",
    ).not.toContain("SUBMIT_XRPL_PAYMENT");
  });

  it("Action reads structured content", async () => {
    const runtime = fakeRuntime();
    const result = await action("PREPARE_XRPL_PAYMENT", READY).handler(runtime, {
      content: { source: SOURCE, destination: DESTINATION, asset: "XRP", amount: "10" },
    });
    expect(runtime.useModel).not.toHaveBeenCalled();
    expect(result.success).toBe(true);
    expect(
      (result.data as { transaction: { TransactionType: string } }).transaction.TransactionType,
    ).toBe("Payment");
  });

  it("Action extracts input from text", async () => {
    const runtime = fakeRuntime(
      JSON.stringify({ source: SOURCE, destination: DESTINATION, asset: "XRP", amount: "10" }),
      "text",
    );
    const prepare = action("PREPARE_XRPL_PAYMENT", READY);
    const message = `send 10 XRP from ${SOURCE} to ${DESTINATION}`;
    const result = await prepare.handler(runtime, { content: { text: message } });
    expect(runtime.useModel).toHaveBeenCalledTimes(1);
    expect(runtime.useModel).toHaveBeenCalledWith("TEXT_SMALL", {
      prompt: expect.any(String),
      stream: false,
    });
    const params = runtime.useModel.mock.calls[0]?.[1] as { prompt?: unknown } | undefined;
    const prompt = String(params?.prompt);
    expect(prompt).toContain(prepare.description);
    expect(prompt).toContain(
      `Fields: ${[
        "source",
        "destination",
        "asset",
        "amount",
        "destinationTag",
        "sourceAsset",
        "sendMaxTolerancePct",
        "feeTier",
        "maxFeeDrops",
      ].join(", ")}.`,
    );
    expect(prompt).toContain(message);
    expect(runtime.composeState).not.toHaveBeenCalled();
    expect(result.success).toBe(true);
    expect((result.data as { transaction: { Destination: string } }).transaction.Destination).toBe(
      DESTINATION,
    );
  });

  it("Action extracts input with an ElizaOS 1 object model", async () => {
    const runtime = fakeRuntime(
      { source: SOURCE, destination: DESTINATION, asset: "XRP", amount: "10" },
      "object",
    );
    const result = await action("PREPARE_XRPL_PAYMENT", READY).handler(runtime, {
      content: { text: `send 10 XRP from ${SOURCE} to ${DESTINATION}` },
    });
    expect(runtime.useModel).toHaveBeenCalledTimes(1);
    expect(runtime.useModel).toHaveBeenCalledWith("OBJECT_SMALL", {
      prompt: expect.any(String),
      stream: false,
    });
    expect(runtime.composeState).not.toHaveBeenCalled();
    expect(result.success).toBe(true);
    expect((result.data as { transaction: { Destination: string } }).transaction.Destination).toBe(
      DESTINATION,
    );
  });

  it("Action with missing input", async () => {
    const runtime = fakeRuntime({ source: SOURCE, asset: "XRP", amount: "10" });
    const result = await action("PREPARE_XRPL_PAYMENT").handler(runtime, {
      content: { text: "send 10 XRP somewhere" },
    });
    expect(result.success).toBe(false);
    const json = JSON.parse(result.text ?? "") as { code: string; details?: { field?: string } };
    expect(json.code).toBe("invalid-input");
    expect(json.details?.field).toBe("destination");
  });

  it("Action with a failing model", async () => {
    const failure = new Error("model unavailable");
    const runtime = fakeRuntime({}, "none", failure);
    const { action: prepare, fake } = actionOver("PREPARE_XRPL_PAYMENT", READY);
    const result = await prepare.handler(runtime, {
      content: { text: `send 10 XRP from ${SOURCE} to ${DESTINATION}` },
    });
    expect(runtime.useModel).toHaveBeenCalledTimes(1);
    expect(result.success).toBe(false);
    const json = JSON.parse(result.text ?? "") as { code: string };
    expect(json.code).toBe("internal-error");
    expect(result.text).not.toContain(String(failure.stack));
    expect(result.text).not.toMatch(/\n\s+at /);
    expect(fake.requests, "no HTTP request is sent").toHaveLength(0);
  });

  it("Submit action confirmed", async () => {
    const { kit, node, address } = submitKit({ destinations: DESTINATION });
    const plugin = createCriptonXrplPlugin(kit);
    const submit = plugin.actions.find((a) => a.name === "SUBMIT_XRPL_PAYMENT");
    expect(
      plugin.actions.map((a) => a.name),
      "SUBMIT_XRPL_PAYMENT is an action",
    ).toContain("SUBMIT_XRPL_PAYMENT");
    const runtime = fakeRuntime();

    const result = await submit?.handler(runtime, {
      content: { source: address, destination: DESTINATION, asset: "XRP", amount: "10" },
    });

    expect(result?.success, `the action succeeds (${result?.text ?? ""})`).toBe(true);
    expect(result?.data).toMatchObject({ status: "confirmed", hash: submittedHash(node) });
  });
});

describe("XRPL ElizaOS plugin: limits and environment", () => {
  it("Plugin with send limits and no send destinations", () => {
    const plugin = createCriptonXrplPlugin(submitKit().kit);

    expect(plugin.actions.map((a) => a.name).sort()).toEqual(
      ["CHECK_XRPL_PAYMENT_READINESS", "PREPARE_XRPL_PAYMENT", "QUOTE_XRPL_DEX"].sort(),
    );
    expect(plugin.providers.map((p) => p.name)).toEqual(["XRPL_FEE_STATUS"]);
  });

  it("ElizaOS plugin from the environment without a session budget", async () => {
    vi.stubEnv("CRIPTON_TIER", "pro");
    vi.stubEnv("CRIPTON_XRPL_PAYER_SEED", Wallet.generate().seed as string);
    vi.stubEnv("CRIPTON_MAX_PER_CALL", "0.05");
    vi.stubEnv("CRIPTON_SESSION_BUDGET", undefined);
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error("no network in tests"));
    const plugin = createCriptonXrplPlugin();
    const prepare = plugin.actions.find((a) => a.name === "PREPARE_XRPL_PAYMENT");

    const result = await prepare?.handler(fakeRuntime(), {
      content: { source: SOURCE, destination: DESTINATION, asset: "XRP", amount: "10" },
    });

    expect(result?.success, "the action fails").toBe(false);
    expect(JSON.parse(result?.text ?? "{}")).toMatchObject({
      code: "invalid-input",
      details: { field: "CRIPTON_SESSION_BUDGET" },
    });
    expect(fetchSpy, "no request is sent").not.toHaveBeenCalled();
  });

  it("ElizaOS provider text is bounded", async () => {
    // A valid fee body whose JSON text passes 2000 characters (an unconstrained string field).
    const long = { ...feeFixture, escalation_multiplier: `1.${"0".repeat(3000)}` };
    const fake = new FakeTransport().respondWith(() => ({ body: long }));
    const plugin = createCriptonXrplPlugin(kitOver(fake));
    const provider = plugin.providers.find((p) => p.name === "XRPL_FEE_STATUS");

    const answer = await provider?.get(fakeRuntime(), {}, {});

    const text = answer?.text ?? "";
    expect(text.endsWith("[truncated]"), "a cut text ends with [truncated]").toBe(true);
    expect(text.length, "2000 characters then the mark").toBeLessThanOrEqual(
      2000 + "[truncated]".length,
    );
    expect(
      (answer?.data as { fee?: unknown } | undefined)?.fee,
      "data holds the whole value",
    ).toMatchObject({ escalation_multiplier: long.escalation_multiplier });
  });
});

describe("xrpl-agent-tools: ElizaOS plugin from a configuration", () => {
  it("Plugin configuration with send limits and no send destinations", () => {
    // A config, not a kit: the plugin builds the kit lazily, so creating it sends nothing.
    const plugin = createCriptonXrplPlugin({
      wallet: { seed: Wallet.generate().seed as string, network: "testnet" },
      send: { max: { XRP: "25" }, budget: { XRP: "100" } },
    });

    expect(
      plugin.actions.map((a) => a.name),
      "the action names",
    ).not.toContain("SUBMIT_XRPL_PAYMENT");
  });
});
