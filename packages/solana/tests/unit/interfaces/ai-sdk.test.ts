import { CriptonValidationError, type ApiCall } from "@criptonlabs/agent-apis-core";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { FakeTransport } from "../../../../core/tests/support/fake-transport.js";
import { createCriptonSolanaTools } from "../../../src/interfaces/ai-sdk/tools.js";
import { throwawayKey } from "../../support/keys.js";
import {
  DESTINATION,
  SOURCE,
  TOOL_NAMES,
  healthFixture,
  kitOver,
  slotFixture,
  solanaFake,
  stopSubmitKits,
  submitKit,
} from "../../support/interface-kit.js";

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await stopSubmitKits();
});

describe("Solana AI SDK tools", () => {
  it("exposes exactly the 17 Solana tool names", () => {
    const map = createCriptonSolanaTools(kitOver(new FakeTransport()));
    expect(Object.keys(map).sort()).toEqual(TOOL_NAMES);
    for (const tool of Object.values(map)) {
      expect(tool.description.length).toBeGreaterThan(0);
      expect(typeof tool.execute).toBe("function");
    }
  });

  it("exposes the submit tool under send limits", async () => {
    const map = createCriptonSolanaTools((await submitKit()).kit);
    expect(Object.keys(map).sort()).toEqual([...TOOL_NAMES, "solana_submit_transfer"].sort());
  });

  it("solana_latest_slot executes over the kit and returns the slot data", async () => {
    const fake = solanaFake();
    const map = createCriptonSolanaTools(kitOver(fake));
    const result = (await map["solana_latest_slot"]?.execute({})) as { slot: number };
    expect(result.slot).toBe(slotFixture.slot);
    expect(new URL(fake.requests[0]?.url ?? "").pathname).toBe("/v1/solana/slot/latest");
  });

  it("builds its own kit from a config (transport used as given)", async () => {
    const fake = solanaFake();
    const map = createCriptonSolanaTools({ transport: fake.transport });
    const result = (await map["solana_latest_slot"]?.execute({})) as { slot: number };
    expect(result.slot).toBe(slotFixture.slot);
    expect(fake.requests).toHaveLength(1);
  });
});

const TRANSFER = { source: SOURCE, destination: DESTINATION, mint: "SOL", amount: "0.01" };

/** The environment of a free-tier process: nothing that selects a tier, a payer or a limit. */
function stubFreeEnvironment(): void {
  vi.stubEnv("CRIPTON_TIER", undefined);
  vi.stubEnv("CRIPTON_API_URL", undefined);
  vi.stubEnv("CRIPTON_MAX_PER_CALL", undefined);
  vi.stubEnv("CRIPTON_SESSION_BUDGET", undefined);
  vi.stubEnv("CRIPTON_SOLANA_PAYER_KEY", undefined);
}

/** A recording observer and the paths it saw. */
function recorder(): { onApiCall: (call: ApiCall) => void; paths: () => string[] } {
  const calls: ApiCall[] = [];
  return { onApiCall: (call) => calls.push(call), paths: () => calls.map((c) => c.path) };
}

function fakeFetch(): ReturnType<typeof vi.spyOn> {
  return vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(() => Promise.resolve(Response.json(healthFixture)));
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

    const map = createCriptonSolanaTools(undefined, { onApiCall: seen.onApiCall });
    await map["solana_network_health"]?.execute({});

    expect(seen.paths()).toEqual(["/v1/solana/health"]);
  });

  it("Requests of the prepare tool are observed", async () => {
    const seen = recorder();
    const fake = solanaFake();

    const map = createCriptonSolanaTools(
      { transport: fake.transport },
      { onApiCall: seen.onApiCall },
    );
    await map["solana_prepare_transfer"]?.execute(TRANSFER);

    expect(seen.paths()).toEqual(["/v1/solana/transfer-readiness"]);
  });

  it("Observer from a configuration", async () => {
    const seen = recorder();
    const fake = solanaFake();

    const map = createCriptonSolanaTools(
      { transport: fake.transport },
      { onApiCall: seen.onApiCall },
    );
    await map["solana_network_health"]?.execute({});

    expect(seen.paths()).toEqual(["/v1/solana/health"]);
  });

  it("Observer refused", () => {
    const fake = new FakeTransport();
    const options = { onApiCall: () => undefined };
    const own = { transport: fake.transport, onApiCall: () => undefined };

    const withKit = refusal(() => createCriptonSolanaTools(kitOver(fake), options));
    const withOwn = refusal(() => createCriptonSolanaTools(own, options));

    for (const error of [withKit, withOwn]) {
      expect(error).toBeInstanceOf(CriptonValidationError);
      expect(error).toMatchObject({ code: "invalid-input", field: "onApiCall" });
    }
    expect(fake.requests, "no request is sent").toHaveLength(0);
  });

  it("Observed tool set still needs a session budget", () => {
    vi.stubEnv("CRIPTON_TIER", "pro");
    vi.stubEnv("CRIPTON_SOLANA_PAYER_KEY", throwawayKey().base58);
    vi.stubEnv("CRIPTON_MAX_PER_CALL", "0.05");
    vi.stubEnv("CRIPTON_SESSION_BUDGET", undefined);
    const fetchSpy = fakeFetch();

    const error = refusal(() =>
      createCriptonSolanaTools(undefined, { onApiCall: () => undefined }),
    );

    expect(error).toBeInstanceOf(CriptonValidationError);
    expect(error).toMatchObject({ code: "invalid-input", field: "CRIPTON_SESSION_BUDGET" });
    expect(fetchSpy, "no request is sent").not.toHaveBeenCalled();
  });
});
