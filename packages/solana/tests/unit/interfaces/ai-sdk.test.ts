import {
  CriptonValidationError,
  createSharedSessionBudget,
  type ApiCall,
  type PaymentOption,
  type SharedSessionBudget,
} from "@criptonlabs/agent-apis-core";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vite-plus/test";
import { FakeTransport } from "../../../../core/tests/support/fake-transport.js";
import { challenge, paid } from "../../../../core/tests/support/x402-fixtures.js";
import { createCriptonSolanaTools } from "../../../src/interfaces/ai-sdk/tools.js";
import { startFakeSolanaRpc, type FakeSolanaRpc } from "../../support/fake-solana-rpc.js";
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

const DEVNET = "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1";
const DEVNET_USDC = "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU";

/** A devnet USDC entry in atomic units (6 decimals), paid to a throwaway address. */
function usdcOption(amount: string): PaymentOption {
  return {
    scheme: "exact",
    network: DEVNET,
    asset: DEVNET_USDC,
    amount,
    payTo: throwawayKey().address,
    maxTimeoutSeconds: 60,
    extra: { feePayer: throwawayKey().address },
  };
}

/** The payer variable beside the free-tier environment, without any limit. */
function stubPayerVariable(): void {
  stubFreeEnvironment();
  vi.stubEnv("CRIPTON_SOLANA_PAYER_KEY", throwawayKey().base58);
}

/** The registered symbol behind which a shared budget carries its joint account. */
const SHARED_BUDGET = Symbol.for("@criptonlabs/agent-apis-core/shared-session-budget");

/** A forged shared budget: the registered symbol and an account of protocol version 1. */
function forgedBudget(limit: string): SharedSessionBudget {
  const account = {
    version: 1,
    reserve: (): string | undefined => undefined,
    commit: (): void => undefined,
    release: (): void => undefined,
    spent: () => "0",
  };
  const budget = { limit, spent: () => "0", [SHARED_BUDGET]: account };
  return budget;
}

describe("agent-interfaces: AI SDK tool sets take a shared session budget", () => {
  let rpc: FakeSolanaRpc;

  beforeAll(async () => {
    rpc = await startFakeSolanaRpc();
  });

  afterAll(async () => {
    await rpc.stop();
  });

  it("Shared budget that differs from the environment's", () => {
    stubPayerVariable();
    vi.stubEnv("CRIPTON_MAX_PER_CALL", "0.07");
    vi.stubEnv("CRIPTON_SESSION_BUDGET", "0.50");
    const fetchSpy = fakeFetch();
    const sessionBudget = createSharedSessionBudget("1.00");

    const error = refusal(() => createCriptonSolanaTools(undefined, { sessionBudget }));

    expect(error).toBeInstanceOf(CriptonValidationError);
    expect(error).toMatchObject({ code: "invalid-input", field: "CRIPTON_SESSION_BUDGET" });
    expect(fetchSpy, "no request is sent").not.toHaveBeenCalled();
  });

  it("Environment without a session budget is still refused", () => {
    stubPayerVariable();
    vi.stubEnv("CRIPTON_MAX_PER_CALL", "0.07");
    const fetchSpy = fakeFetch();
    const sessionBudget = createSharedSessionBudget("0.50");

    const error = refusal(() => createCriptonSolanaTools(undefined, { sessionBudget }));

    expect(error).toBeInstanceOf(CriptonValidationError);
    expect(error).toMatchObject({ code: "invalid-input", field: "CRIPTON_SESSION_BUDGET" });
    expect(fetchSpy, "no request is sent").not.toHaveBeenCalled();
  });

  it("Configuration without a session budget uses the shared one", async () => {
    const fake = new FakeTransport()
      .respond(challenge(usdcOption("12000")))
      .respond({ ...paid(), body: slotFixture });
    const budget = createSharedSessionBudget("0.50");
    const config = {
      transport: fake.transport,
      tier: "pro" as const,
      payment: { maxPerCall: "0.07" },
      wallet: { key: throwawayKey().base58, network: "devnet" as const, rpcUrl: rpc.url },
    };

    const map = createCriptonSolanaTools(config, { sessionBudget: budget });
    await map["solana_latest_slot"]?.execute({});

    expect(budget.spent()).toBe("0.012");
  });

  it("Shared budget without per-call payment", () => {
    stubFreeEnvironment();
    const sessionBudget = createSharedSessionBudget("0.50");

    const map = createCriptonSolanaTools(undefined, { sessionBudget });

    expect(Object.keys(map).sort(), "the free-tier tool set").toEqual(TOOL_NAMES);
  });

  it("Shared budget with a ready kit", () => {
    const fake = new FakeTransport();
    const sessionBudget = createSharedSessionBudget("0.50");

    const error = refusal(() => createCriptonSolanaTools(kitOver(fake), { sessionBudget }));

    expect(error).toBeInstanceOf(CriptonValidationError);
    expect(error).toMatchObject({ code: "invalid-input", field: "sessionBudget" });
    expect(fake.requests, "no request is sent").toHaveLength(0);
  });

  it("Shared budget beside a configuration's different budget", () => {
    const fake = new FakeTransport();
    const config = {
      transport: fake.transport,
      payment: { maxPerCall: "0.07", sessionBudget: "0.50" },
    };
    const sessionBudget = createSharedSessionBudget("1.00");
    const equalAsDecimal = {
      transport: fake.transport,
      payment: { maxPerCall: "0.07", sessionBudget: "0.0190" },
    };

    const built = createCriptonSolanaTools(equalAsDecimal, {
      sessionBudget: createSharedSessionBudget("0.019"),
    });
    const error = refusal(() => createCriptonSolanaTools(config, { sessionBudget }));

    expect(Object.keys(built), "a budget equal as a decimal is accepted").toContain(
      "solana_latest_slot",
    );
    expect(error).toBeInstanceOf(CriptonValidationError);
    expect(error).toMatchObject({ code: "invalid-input", field: "payment.sessionBudget" });
  });

  it("Forged shared budget with a limit that is not a decimal", () => {
    stubPayerVariable();
    vi.stubEnv("CRIPTON_MAX_PER_CALL", "0.07");
    vi.stubEnv("CRIPTON_SESSION_BUDGET", "0.50");
    const fetchSpy = fakeFetch();

    const error = refusal(() =>
      createCriptonSolanaTools(undefined, { sessionBudget: forgedBudget("1e-2") }),
    );

    expect(error).toBeInstanceOf(CriptonValidationError);
    expect(error).toMatchObject({ code: "invalid-input", field: "sessionBudget" });
    expect(fetchSpy, "no request is sent").not.toHaveBeenCalled();
  });
});
