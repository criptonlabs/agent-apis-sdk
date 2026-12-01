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

function fakeRuntime(scripted: unknown = {}) {
  return {
    useModel: vi.fn<() => Promise<unknown>>(async () => scripted),
    composeState: async () => ({ values: {}, data: {}, text: "" }),
    getSetting: () => undefined,
  };
}

const READY = { verdict: "ready", reasons: [], warnings: [], checks_failed: [] };

function action(name: string, overrides: Record<string, unknown> = {}) {
  const plugin = createCriptonXrplPlugin(kitOver(readinessFake(readiness(overrides))));
  const found = plugin.actions.find((a) => a.name === name);
  if (!found) throw new Error(`missing action ${name}`);
  return found;
}

afterEach(() => {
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
    const plugin = createCriptonXrplPlugin(submitKit().kit);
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

  it("Default plugin with send limits", async () => {
    vi.stubEnv("CRIPTON_XRPL_PAYER_SEED", Wallet.generate().seed as string);
    vi.stubEnv("CRIPTON_XRPL_SEND_MAX", "XRP=25");
    vi.stubEnv("CRIPTON_XRPL_SEND_BUDGET", "XRP=100");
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
    const runtime = fakeRuntime({
      source: SOURCE,
      destination: DESTINATION,
      asset: "XRP",
      amount: "10",
    });
    const result = await action("PREPARE_XRPL_PAYMENT", READY).handler(runtime, {
      content: { text: `send 10 XRP from ${SOURCE} to ${DESTINATION}` },
    });
    expect(runtime.useModel).toHaveBeenCalled();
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

  it("Submit action confirmed", async () => {
    const { kit, node, address } = submitKit();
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
