import {
  CriptonValidationError,
  createSharedSessionBudget,
  type ApiCall,
  type PaymentOption,
  type SharedSessionBudget,
} from "@criptonlabs/agent-apis-core";
import { x402Client } from "@x402/core/client";
import type { PaymentPayload, PaymentRequired } from "@x402/core/types";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { Wallet } from "xrpl";
import { createCriptonXrplTools } from "../../../src/interfaces/ai-sdk/tools.js";
import {
  FakeTransport,
  type ScriptedResponse,
} from "../../../../core/tests/support/fake-transport.js";
import { challenge, paid, xrplOption } from "../../../../core/tests/support/x402-fixtures.js";
import { createCriptonSolanaTools } from "../../../../solana/src/interfaces/ai-sdk/tools.js";
import slotFixture from "../../../../solana/tests/fixtures/responses/slot-latest.json" with { type: "json" };
import { throwawayKey } from "../../../../solana/tests/support/keys.js";
import feeFixture from "../../fixtures/responses/fee.json" with { type: "json" };
import { createFakeXrplClientFactory } from "../../support/fake-xrpl-client-factory.js";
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
  it("exposes exactly the 34 XRPL tool names", () => {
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

const SOLANA_MAINNET = "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp";
const USDC_MAINNET = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

/** A mainnet USDC entry in atomic units (6 decimals), paid to a throwaway address. */
function solanaOption(amount: string): PaymentOption {
  const address = throwawayKey().address;
  return {
    scheme: "exact",
    network: SOLANA_MAINNET,
    asset: USDC_MAINNET,
    amount,
    payTo: address,
    maxTimeoutSeconds: 60,
    extra: { feePayer: address },
  };
}

/** Both kits' payer variables beside the free-tier environment, without any limit. */
function stubPayerVariables(): void {
  stubFreeEnvironment();
  vi.stubEnv("CRIPTON_XRPL_NETWORK", undefined);
  vi.stubEnv("CRIPTON_SOLANA_NETWORK", undefined);
  vi.stubEnv("CRIPTON_XRPL_PAYER_SEED", Wallet.generate().seed as string);
  vi.stubEnv("CRIPTON_SOLANA_PAYER_KEY", throwawayKey().base58);
}

function responseOf(scripted: ScriptedResponse): Response {
  const body = typeof scripted.body === "string" ? scripted.body : JSON.stringify(scripted.body);
  return new Response(body, { status: scripted.status ?? 200, headers: scripted.headers ?? {} });
}

/** A per-call route: a 402 offering `option`, then a settled 200 with `body` for the signed retry. */
interface PaidRoute {
  option: PaymentOption;
  body: object;
}

interface SeenRequest {
  path: string;
  signed: boolean;
}

function urlOf(input: string | URL | Request): string {
  return input instanceof Request ? input.url : input.toString();
}

/** A fake `fetch` answering the XRPL and Solana routes by path; returns what it saw. */
function paidApi(routes: { xrpl: PaidRoute; solana: PaidRoute }): SeenRequest[] {
  const seen: SeenRequest[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
    const path = new URL(urlOf(input)).pathname;
    const signed = new Headers(init?.headers).has("payment-signature");
    seen.push({ path, signed });
    const route = path.includes("/solana/") ? routes.solana : routes.xrpl;
    const answer = signed ? { ...paid(), body: route.body } : challenge(route.option);
    return Promise.resolve(responseOf(answer));
  });
  return seen;
}

/** A payment payload for the first offered entry, without a node or an RPC. */
function stubPayload(required: PaymentRequired): Promise<PaymentPayload> {
  const [accepted] = required.accepts;
  if (accepted === undefined) return Promise.reject(new Error("no offered entry"));
  return Promise.resolve({ x402Version: 2, accepted, payload: { stub: true } });
}

/**
 * Stubs the x402 signing step that both payers share (the XRPL payer would reach a node, the
 * Solana payer an RPC); returns the networks it was asked to sign for, in order.
 */
function stubSigning(): () => string[] {
  const signing = vi
    .spyOn(x402Client.prototype, "createPaymentPayload")
    .mockImplementation(stubPayload);
  return () => signing.mock.calls.map(([required]) => required.accepts[0]?.network ?? "");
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
  it("Environment tool sets share one budget", async () => {
    stubPayerVariables();
    vi.stubEnv("CRIPTON_TIER", "pro");
    vi.stubEnv("CRIPTON_MAX_PER_CALL", "0.07");
    vi.stubEnv("CRIPTON_SESSION_BUDGET", "0.019");
    const seen = paidApi({
      xrpl: { option: xrplOption("0.012"), body: feeFixture },
      solana: { option: solanaOption("12000"), body: slotFixture },
    });
    const signedFor = stubSigning();
    const budget = createSharedSessionBudget("0.019");
    const xrplTools = createCriptonXrplTools(undefined, { sessionBudget: budget });
    const solanaTools = createCriptonSolanaTools(undefined, { sessionBudget: budget });
    await expect(xrplTools["xrpl_fee"]?.execute({}), "the XRPL tool pays").resolves.toBeDefined();

    const solanaCall = solanaTools["solana_latest_slot"]?.execute({});

    await expect(solanaCall, "the Solana tool").rejects.toMatchObject({
      name: "CriptonToolError",
      json: { code: "payment-budget-exhausted" },
    });
    expect(signedFor(), "networks signed for").toEqual(["xrpl:0"]);
    const signedPaths = seen.filter((request) => request.signed).map((request) => request.path);
    expect(signedPaths, "signed requests").toEqual(["/v1/pro/xrpl/fee"]);
  });

  it("Shared budget that differs from the environment's", () => {
    stubPayerVariables();
    vi.stubEnv("CRIPTON_MAX_PER_CALL", "0.07");
    vi.stubEnv("CRIPTON_SESSION_BUDGET", "0.50");
    const fetchSpy = fakeFetch();
    const sessionBudget = createSharedSessionBudget("1.00");

    const error = refusal(() => createCriptonXrplTools(undefined, { sessionBudget }));

    expect(error).toBeInstanceOf(CriptonValidationError);
    expect(error).toMatchObject({ code: "invalid-input", field: "CRIPTON_SESSION_BUDGET" });
    expect(fetchSpy, "no request is sent").not.toHaveBeenCalled();
  });

  it("Environment without a session budget is still refused", () => {
    stubPayerVariables();
    vi.stubEnv("CRIPTON_MAX_PER_CALL", "0.07");
    const fetchSpy = fakeFetch();
    const sessionBudget = createSharedSessionBudget("0.50");

    const error = refusal(() => createCriptonXrplTools(undefined, { sessionBudget }));

    expect(error).toBeInstanceOf(CriptonValidationError);
    expect(error).toMatchObject({ code: "invalid-input", field: "CRIPTON_SESSION_BUDGET" });
    expect(fetchSpy, "no request is sent").not.toHaveBeenCalled();
  });

  it("Configuration without a session budget uses the shared one", async () => {
    const node = createFakeXrplClientFactory();
    const fake = new FakeTransport()
      .respond(challenge(xrplOption("0.012")))
      .respond({ ...paid(), body: feeFixture });
    const budget = createSharedSessionBudget("0.50");
    const config = {
      transport: fake.transport,
      tier: "pro" as const,
      payment: { maxPerCall: "0.07" },
      wallet: { seed: Wallet.generate().seed as string, clientFactory: node.factory },
    };

    const map = createCriptonXrplTools(config, { sessionBudget: budget });
    await map["xrpl_fee"]?.execute({});

    expect(budget.spent()).toBe("0.012");
  });

  it("Shared budget without per-call payment", () => {
    stubFreeEnvironment();
    const sessionBudget = createSharedSessionBudget("0.50");

    const map = createCriptonXrplTools(undefined, { sessionBudget });

    expect(Object.keys(map).sort(), "the free-tier tool set").toEqual(TOOL_NAMES);
  });

  it("Shared budget with a ready kit", () => {
    const fake = new FakeTransport();
    const sessionBudget = createSharedSessionBudget("0.50");

    const error = refusal(() => createCriptonXrplTools(kitOver(fake), { sessionBudget }));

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

    const built = createCriptonXrplTools(equalAsDecimal, {
      sessionBudget: createSharedSessionBudget("0.019"),
    });
    const error = refusal(() => createCriptonXrplTools(config, { sessionBudget }));

    expect(Object.keys(built), "a budget equal as a decimal is accepted").toContain("xrpl_fee");
    expect(error).toBeInstanceOf(CriptonValidationError);
    expect(error).toMatchObject({ code: "invalid-input", field: "payment.sessionBudget" });
  });

  it("Forged shared budget with a limit that is not a decimal", () => {
    stubPayerVariables();
    vi.stubEnv("CRIPTON_MAX_PER_CALL", "0.07");
    vi.stubEnv("CRIPTON_SESSION_BUDGET", "0.50");
    const fetchSpy = fakeFetch();

    const error = refusal(() =>
      createCriptonXrplTools(undefined, { sessionBudget: forgedBudget("1e-2") }),
    );

    expect(error).toBeInstanceOf(CriptonValidationError);
    expect(error).toMatchObject({ code: "invalid-input", field: "sessionBudget" });
    expect(fetchSpy, "no request is sent").not.toHaveBeenCalled();
  });
});
