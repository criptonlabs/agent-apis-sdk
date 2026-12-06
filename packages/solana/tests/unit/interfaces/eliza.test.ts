import type { Plugin } from "@elizaos/core";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { FakeTransport } from "../../../../core/tests/support/fake-transport.js";
import { createCriptonSolanaPlugin } from "../../../src/interfaces/eliza/plugin.js";
import {
  DESTINATION,
  SOURCE,
  healthFixture,
  kitOver,
  readiness,
  sentSignature,
  slotFixture,
  solanaFake,
  stopSubmitKits,
  submitKit,
} from "../../support/interface-kit.js";
import { recordingSigner } from "../../support/fake-external-solana-signer.js";
import { throwawayKey } from "../../support/keys.js";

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

/** The action over a fake API that answers readiness; `fake.requests` records every request. */
function actionOver(name: string) {
  const fake = solanaFake(readiness());
  const found = createCriptonSolanaPlugin(kitOver(fake)).actions.find((a) => a.name === name);
  if (!found) throw new Error(`missing action ${name}`);
  return { action: found, fake };
}

function plugin() {
  return createCriptonSolanaPlugin(kitOver(solanaFake(readiness())));
}

function action(name: string) {
  return actionOver(name).action;
}

/** The `destination` query parameter of the readiness request the action sent. */
function requestedDestination(fake: { requests: Array<{ url: string }> }): string | null {
  const request = fake.requests.find((r) => r.url.includes("/transfer-readiness"));
  return new URL(request?.url ?? "http://none/").searchParams.get("destination");
}

const TRANSFER = { source: SOURCE, destination: DESTINATION, mint: "SOL", amount: "0.01" };
const OTHER_DESTINATION = "So11111111111111111111111111111111111111112";
const TEXT_ONLY = { content: { text: `send 0.01 SOL from ${SOURCE} to ${DESTINATION}` } };

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.resetModules();
  await stopSubmitKits();
});

const SUBMIT_ACTIONS = [
  "CHECK_SOLANA_TRANSFER_READINESS",
  "PREPARE_SOLANA_TRANSFER",
  "SUBMIT_SOLANA_TRANSFER",
].sort();

describe("Solana ElizaOS plugin", () => {
  it("Solana plugin shape", async () => {
    const shape = createCriptonSolanaPlugin((await submitKit({ send: null })).kit);
    expect(shape.name.length).toBeGreaterThan(0);
    expect(shape.description.length).toBeGreaterThan(0);
    expect(shape.actions.map((a) => a.name).sort()).toEqual(
      ["CHECK_SOLANA_TRANSFER_READINESS", "PREPARE_SOLANA_TRANSFER"].sort(),
    );
    expect(shape.providers.map((p) => p.name)).toEqual(["SOLANA_NETWORK_STATUS"]);
  });

  it("Solana plugin shape with send limits", async () => {
    const shape = createCriptonSolanaPlugin((await submitKit({ destinations: DESTINATION })).kit);
    expect(shape.actions.map((a) => a.name).sort()).toEqual(SUBMIT_ACTIONS);
    expect(shape.providers.map((p) => p.name)).toEqual(["SOLANA_NETWORK_STATUS"]);
  });

  it("Solana plugin has the ElizaOS 2 plugin type", async () => {
    // Compile-time scenario: `pnpm typecheck` checks this assignment. Type-only import, no cast.
    const typed: Plugin = createCriptonSolanaPlugin((await submitKit()).kit);
    expect(typed.name).toBe("criptonlabs-solana");
  });

  it("Default Solana plugin with send limits", async () => {
    vi.stubEnv("CRIPTON_SOLANA_PAYER_KEY", throwawayKey().base58);
    vi.stubEnv("CRIPTON_SOLANA_SEND_MAX", "SOL=0.5");
    vi.stubEnv("CRIPTON_SOLANA_SEND_BUDGET", "SOL=2");
    vi.stubEnv("CRIPTON_SOLANA_SEND_DESTINATIONS", DESTINATION);
    vi.resetModules();

    const { criptonSolanaPlugin } = await import("../../../src/interfaces/eliza/plugin.js");

    expect(criptonSolanaPlugin.actions.map((a) => a.name).sort()).toEqual(SUBMIT_ACTIONS);
    expect(criptonSolanaPlugin.providers.map((p) => p.name)).toEqual(["SOLANA_NETWORK_STATUS"]);
  });

  it("ElizaOS plugin from an external signer config lists no submit action", () => {
    // A config, not a kit: the plugin builds the kit lazily, so creating it sends nothing.
    const shape = createCriptonSolanaPlugin({
      wallet: { signer: recordingSigner().signer, network: "devnet" },
      send: { max: { SOL: "0.5" }, budget: { SOL: "2" } },
    });

    expect(
      shape.actions.map((a) => a.name),
      "the action names",
    ).not.toContain("SUBMIT_SOLANA_TRANSFER");
  });

  it("Solana action reads structured content", async () => {
    const runtime = fakeRuntime();
    const result = await action("PREPARE_SOLANA_TRANSFER").handler(runtime, {
      content: { source: SOURCE, destination: DESTINATION, mint: "SOL", amount: "0.01" },
    });
    expect(runtime.useModel).not.toHaveBeenCalled();
    expect(result.success).toBe(true);
    expect((result.data as { transaction: { feePayer: string } }).transaction.feePayer).toBe(
      SOURCE,
    );
  });

  it("Solana action extracts input from text", async () => {
    const runtime = fakeRuntime(JSON.stringify(TRANSFER), "text");
    const prepare = action("PREPARE_SOLANA_TRANSFER");
    const result = await prepare.handler(runtime, TEXT_ONLY);
    expect(runtime.useModel).toHaveBeenCalledTimes(1);
    expect(runtime.useModel).toHaveBeenCalledWith("TEXT_SMALL", {
      prompt: expect.any(String),
      stream: false,
    });
    const params = runtime.useModel.mock.calls[0]?.[1] as { prompt?: unknown } | undefined;
    const prompt = String(params?.prompt);
    expect(prompt).toContain(prepare.description);
    expect(prompt).toContain(`Fields: ${["source", "destination", "mint", "amount"].join(", ")}.`);
    expect(prompt).toContain(TEXT_ONLY.content.text);
    expect(runtime.composeState).not.toHaveBeenCalled();
    expect(result.success).toBe(true);
    expect((result.data as { transaction: { feePayer: string } }).transaction.feePayer).toBe(
      SOURCE,
    );
  });

  it("Solana action extracts input with an ElizaOS 1 object model", async () => {
    const runtime = fakeRuntime(TRANSFER, "object");
    const result = await action("PREPARE_SOLANA_TRANSFER").handler(runtime, TEXT_ONLY);
    expect(runtime.useModel).toHaveBeenCalledTimes(1);
    expect(runtime.useModel).toHaveBeenCalledWith("OBJECT_SMALL", {
      prompt: expect.any(String),
      stream: false,
    });
    expect(runtime.composeState).not.toHaveBeenCalled();
    expect(result.success).toBe(true);
    expect((result.data as { transaction: { feePayer: string } }).transaction.feePayer).toBe(
      SOURCE,
    );
  });

  it("Solana structured fields win over the model", async () => {
    const runtime = fakeRuntime({ ...TRANSFER, destination: OTHER_DESTINATION });
    const { action: prepare, fake } = actionOver("PREPARE_SOLANA_TRANSFER");
    const result = await prepare.handler(runtime, {
      content: { text: "send 0.01 SOL", destination: DESTINATION },
    });
    expect(runtime.useModel).toHaveBeenCalledTimes(1);
    expect(runtime.useModel).toHaveBeenCalledWith("TEXT_SMALL", {
      prompt: expect.any(String),
      stream: false,
    });
    expect(runtime.composeState).not.toHaveBeenCalled();
    expect(result.success, `the action succeeds (${result.text ?? ""})`).toBe(true);
    expect(requestedDestination(fake)).toBe(DESTINATION);
  });

  it("Solana action with missing input", async () => {
    const runtime = fakeRuntime({ source: SOURCE, mint: "SOL", amount: "0.01" });
    const result = await action("PREPARE_SOLANA_TRANSFER").handler(runtime, {
      content: { text: "send 0.01 SOL somewhere" },
    });
    expect(result.success).toBe(false);
    const json = JSON.parse(result.text ?? "") as { code: string; details?: { field?: string } };
    expect(json.code).toBe("invalid-input");
    expect(json.details?.field).toBe("destination");
  });

  it("Solana action with a failing model", async () => {
    const failure = new Error("model unavailable");
    const runtime = fakeRuntime({}, "none", failure);
    const { action: prepare, fake } = actionOver("PREPARE_SOLANA_TRANSFER");
    const result = await prepare.handler(runtime, TEXT_ONLY);
    expect(runtime.useModel).toHaveBeenCalledTimes(1);
    expect(runtime.useModel).toHaveBeenCalledWith("TEXT_SMALL", {
      prompt: expect.any(String),
      stream: false,
    });
    expect(runtime.composeState).not.toHaveBeenCalled();
    expect(result.success).toBe(false);
    const json = JSON.parse(result.text ?? "") as { code: string };
    expect(json.code).toBe("internal-error");
    expect(result.text).not.toContain(String(failure.stack));
    expect(result.text).not.toMatch(/\n\s+at /);
    expect(fake.requests, "no HTTP request is sent").toHaveLength(0);
  });

  it("Solana network status provider supplies the slot and health status", async () => {
    const provider = plugin().providers.find((p) => p.name === "SOLANA_NETWORK_STATUS");
    const result = await provider?.get(fakeRuntime(), { content: {} });
    const text = JSON.stringify(result);
    expect(text).toContain(String(slotFixture.slot));
    expect(text).toContain(healthFixture.status);
  });

  it("Solana submit action confirmed", async () => {
    const { kit, rpc, address } = await submitKit({ destinations: DESTINATION });
    const shape = createCriptonSolanaPlugin(kit);
    const submit = shape.actions.find((a) => a.name === "SUBMIT_SOLANA_TRANSFER");
    expect(
      shape.actions.map((a) => a.name),
      "SUBMIT_SOLANA_TRANSFER is an action",
    ).toContain("SUBMIT_SOLANA_TRANSFER");

    const result = await submit?.handler(fakeRuntime(), {
      content: { source: address, destination: DESTINATION, mint: "SOL", amount: "0.01" },
    });

    expect(result?.success, `the action succeeds (${result?.text ?? ""})`).toBe(true);
    expect(result?.data).toMatchObject({ status: "confirmed", signature: sentSignature(rpc) });
  });
});

describe("Solana ElizaOS plugin: limits and environment", () => {
  it("Solana plugin with send limits and no send destinations", async () => {
    const shape = createCriptonSolanaPlugin((await submitKit()).kit);

    expect(shape.actions.map((a) => a.name).sort()).toEqual(
      ["CHECK_SOLANA_TRANSFER_READINESS", "PREPARE_SOLANA_TRANSFER"].sort(),
    );
    expect(shape.providers.map((p) => p.name)).toEqual(["SOLANA_NETWORK_STATUS"]);
  });

  it("ElizaOS plugin from the environment without a session budget", async () => {
    vi.stubEnv("CRIPTON_TIER", "pro");
    vi.stubEnv("CRIPTON_SOLANA_PAYER_KEY", throwawayKey().base58);
    vi.stubEnv("CRIPTON_MAX_PER_CALL", "0.05");
    vi.stubEnv("CRIPTON_SESSION_BUDGET", undefined);
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error("no network in tests"));
    const shape = createCriptonSolanaPlugin();
    const prepare = shape.actions.find((a) => a.name === "PREPARE_SOLANA_TRANSFER");

    const result = await prepare?.handler(fakeRuntime(), { content: TRANSFER });

    expect(result?.success, "the action fails").toBe(false);
    expect(JSON.parse(result?.text ?? "{}")).toMatchObject({
      code: "invalid-input",
      details: { field: "CRIPTON_SESSION_BUDGET" },
    });
    expect(fetchSpy, "no request is sent").not.toHaveBeenCalled();
  });

  it("ElizaOS provider text is bounded", async () => {
    // A valid health body whose `status` (any API code string) pushes the JSON text past 2000.
    const long = { ...healthFixture, status: "u".repeat(3000) };
    const fake = new FakeTransport().respondWith((request) =>
      request.url.includes("/slot/latest") ? { body: slotFixture } : { body: long },
    );
    const shape = createCriptonSolanaPlugin(kitOver(fake));
    const provider = shape.providers.find((p) => p.name === "SOLANA_NETWORK_STATUS");

    const answer = await provider?.get(fakeRuntime(), { content: {} });

    const text = answer?.text ?? "";
    expect(text.endsWith("[truncated]"), "a cut text ends with [truncated]").toBe(true);
    expect(text.length, "2000 characters then the mark").toBeLessThanOrEqual(
      2000 + "[truncated]".length,
    );
    expect(
      (answer?.data as { health?: unknown } | undefined)?.health,
      "data holds the whole value",
    ).toMatchObject({ status: long.status });
  });
});

describe("solana-agent-tools: Solana ElizaOS plugin from a configuration", () => {
  it("Solana plugin configuration with send limits and no send destinations", () => {
    // A config, not a kit: the plugin builds the kit lazily, so creating it sends nothing.
    const shape = createCriptonSolanaPlugin({
      wallet: { key: throwawayKey().base58, network: "devnet" },
      send: { max: { SOL: "0.5" }, budget: { SOL: "2" } },
    });

    expect(
      shape.actions.map((a) => a.name),
      "the action names",
    ).not.toContain("SUBMIT_SOLANA_TRANSFER");
  });
});
