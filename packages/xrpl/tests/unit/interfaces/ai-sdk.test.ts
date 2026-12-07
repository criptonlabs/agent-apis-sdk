import { CriptonValidationError, type ApiCall } from "@criptonlabs/agent-apis-core";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { Wallet } from "xrpl";
import { createCriptonXrplTools } from "../../../src/interfaces/ai-sdk/tools.js";
import { FakeTransport } from "../../../../core/tests/support/fake-transport.js";
import feeFixture from "../../fixtures/responses/fee.json" with { type: "json" };
import {
  DESTINATION,
  SOURCE,
  TOOL_NAMES,
  kitOver,
  readiness,
  readinessFake,
  submitKit,
} from "../../support/interface-kit.js";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("XRPL AI SDK tools", () => {
  it("exposes exactly the 33 XRPL tool names", () => {
    const map = createCriptonXrplTools(kitOver(new FakeTransport()));
    expect(Object.keys(map).sort()).toEqual(TOOL_NAMES);
    for (const tool of Object.values(map)) {
      expect(tool.description.length).toBeGreaterThan(0);
      expect(typeof tool.execute).toBe("function");
    }
  });

  it("exposes the submit tool under send limits", () => {
    const map = createCriptonXrplTools(submitKit().kit);
    expect(Object.keys(map).sort()).toEqual([...TOOL_NAMES, "xrpl_submit_payment"].sort());
  });
});

const PAYMENT = { source: SOURCE, destination: DESTINATION, asset: "XRP", amount: "10" };

/** The environment of a free-tier process: nothing that selects a tier, a payer or a limit. */
function stubFreeEnvironment(): void {
  vi.stubEnv("CRIPTON_TIER", undefined);
  vi.stubEnv("CRIPTON_API_URL", undefined);
  vi.stubEnv("CRIPTON_MAX_PER_CALL", undefined);
  vi.stubEnv("CRIPTON_SESSION_BUDGET", undefined);
  vi.stubEnv("CRIPTON_XRPL_PAYER_SEED", undefined);
}

/** A recording observer and the paths it saw. */
function recorder(): { onApiCall: (call: ApiCall) => void; paths: () => string[] } {
  const calls: ApiCall[] = [];
  return { onApiCall: (call) => calls.push(call), paths: () => calls.map((c) => c.path) };
}

function fakeFetch(): ReturnType<typeof vi.spyOn> {
  return vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(() => Promise.resolve(Response.json(feeFixture)));
}

/** What `build` throws; the test fails when it does not throw. */
function refusal(build: () => unknown): unknown {
  try {
    build();
  } catch (error) {
    return error;
  }
  return undefined;
}

describe("agent-interfaces: AI SDK tool sets take a call observer", () => {
  it("Observer on a tool set from the environment", async () => {
    stubFreeEnvironment();
    fakeFetch();
    const seen = recorder();

    const map = createCriptonXrplTools(undefined, { onApiCall: seen.onApiCall });
    await map["xrpl_fee"]?.execute({});

    expect(seen.paths()).toEqual(["/v1/xrpl/fee"]);
  });

  it("Requests of the prepare tool are observed", async () => {
    const seen = recorder();
    const fake = readinessFake(readiness({ verdict: "ready", reasons: [], warnings: [] }));

    const map = createCriptonXrplTools(
      { transport: fake.transport },
      { onApiCall: seen.onApiCall },
    );
    await map["xrpl_prepare_payment"]?.execute(PAYMENT);

    expect(seen.paths()).toEqual(["/v1/xrpl/payment-readiness", "/v1/xrpl/fee"]);
  });

  it("Observer from a configuration", async () => {
    const seen = recorder();
    const fake = new FakeTransport().respond({ body: feeFixture });

    const map = createCriptonXrplTools(
      { transport: fake.transport },
      { onApiCall: seen.onApiCall },
    );
    await map["xrpl_fee"]?.execute({});

    expect(seen.paths()).toEqual(["/v1/xrpl/fee"]);
  });

  it("Observer refused", () => {
    const fake = new FakeTransport();
    const options = { onApiCall: () => undefined };
    const own = { transport: fake.transport, onApiCall: () => undefined };

    const withKit = refusal(() => createCriptonXrplTools(kitOver(fake), options));
    const withOwn = refusal(() => createCriptonXrplTools(own, options));

    for (const error of [withKit, withOwn]) {
      expect(error).toBeInstanceOf(CriptonValidationError);
      expect(error).toMatchObject({ code: "invalid-input", field: "onApiCall" });
    }
    expect(fake.requests, "no request is sent").toHaveLength(0);
  });

  it("Observed tool set still needs a session budget", () => {
    vi.stubEnv("CRIPTON_TIER", "pro");
    vi.stubEnv("CRIPTON_XRPL_PAYER_SEED", Wallet.generate().seed as string);
    vi.stubEnv("CRIPTON_MAX_PER_CALL", "0.05");
    vi.stubEnv("CRIPTON_SESSION_BUDGET", undefined);
    const fetchSpy = fakeFetch();

    const error = refusal(() => createCriptonXrplTools(undefined, { onApiCall: () => undefined }));

    expect(error).toBeInstanceOf(CriptonValidationError);
    expect(error).toMatchObject({ code: "invalid-input", field: "CRIPTON_SESSION_BUDGET" });
    expect(fetchSpy, "no request is sent").not.toHaveBeenCalled();
  });
});
