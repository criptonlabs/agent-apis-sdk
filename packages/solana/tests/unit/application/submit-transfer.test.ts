import {
  CriptonPaymentError,
  CriptonResponseError,
  CriptonValidationError,
  type SubmissionStatus,
} from "@criptonlabs/agent-apis-core";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import {
  FakeTransport,
  type ScriptedResponse,
} from "../../../../core/tests/support/fake-transport.js";
import {
  createSolanaAgentKit,
  TransferNotReadyError,
  type SolanaAgentKit,
  type SolanaKitConfig,
  type SolanaMeta,
  type TransferIntent,
  type TransferReadinessResponse,
} from "../../../src/index.js";
import solFixture from "../../fixtures/responses/transfer-readiness-sol.json" with { type: "json" };
import splFixture from "../../fixtures/responses/transfer-readiness-spl.json" with { type: "json" };
import { startFakeSolanaRpc, type FakeSolanaRpc } from "../../support/fake-solana-rpc.js";
import { throwawayKey, type ThrowawayKey } from "../../support/keys.js";

// Members task 5.2 adds (design "Contracts", Solana part), typed here so the RED file compiles.
interface TransferSubmitLimits {
  maxAmount: string;
}
interface SolanaSubmission {
  status: SubmissionStatus;
  signature: string;
  source: string;
  destination: string;
  mint: string;
  amount: string;
  delivered: { mint: string; amount: string } | null;
  code: string | null;
  slot: number | null;
  lastValidBlockHeight: number;
  feeSol: string | null;
  ataCreated: boolean;
  warnings: readonly string[];
  meta: SolanaMeta;
}
type SubmittingKit = SolanaAgentKit & {
  submitTransfer(intent: TransferIntent, limits: TransferSubmitLimits): Promise<SolanaSubmission>;
};
type SubmitKitConfig = SolanaKitConfig & {
  send?: { max?: Record<string, string>; budget?: Record<string, string> };
};

const OTHER_SOURCE = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const DESTINATION = "2wKupLR9q6wXYppw8Gr2NvWxKBUqm4PPJKkQfoxHDBg4";
const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

/** The recorded SOL readiness answer for `source`, overridden per scenario. */
function solReadiness(
  source: string,
  overrides: Partial<TransferReadinessResponse> = {},
): TransferReadinessResponse {
  return { ...(solFixture as TransferReadinessResponse), source, ...overrides };
}

/** The recorded USDC readiness answer for `source`, overridden per scenario. */
function usdcReadiness(
  source: string,
  overrides: Partial<TransferReadinessResponse> = {},
): TransferReadinessResponse {
  return { ...(splFixture as TransferReadinessResponse), source, ...overrides };
}

function answerFor(readiness: TransferReadinessResponse, path: string): ScriptedResponse {
  if (path.endsWith("/transfer-readiness")) return { body: readiness };
  return { status: 404, body: {} };
}

function api(readiness: TransferReadinessResponse): FakeTransport {
  return new FakeTransport().respondWith((request) =>
    answerFor(readiness, new URL(request.url).pathname),
  );
}

let rpc: FakeSolanaRpc;

beforeEach(async () => {
  rpc = await startFakeSolanaRpc();
});

afterEach(async () => {
  await rpc.stop();
});

interface Setup {
  kit: SubmittingKit;
  fake: FakeTransport;
  key: ThrowawayKey;
}

interface ConfigSetup {
  config: SubmitKitConfig;
  fake: FakeTransport;
  key: ThrowawayKey;
}

/** The configuration of a devnet kit whose throwaway key signs against the local fake RPC. */
function walletConfig(
  readiness: (address: string) => TransferReadinessResponse,
  extra: Pick<SubmitKitConfig, "send"> = {},
): ConfigSetup {
  const key = throwawayKey();
  const fake = api(readiness(key.address));
  const config: SubmitKitConfig = {
    transport: fake.transport,
    wallet: { key: key.base58, network: "devnet", rpcUrl: rpc.url },
    ...extra,
  };
  return { config, fake, key };
}

/** A devnet kit whose throwaway key signs against the local fake RPC. */
function walletKit(
  readiness: (address: string) => TransferReadinessResponse,
  extra: Pick<SubmitKitConfig, "send"> = {},
): Setup {
  const { config, ...setup } = walletConfig(readiness, extra);
  return { kit: createSolanaAgentKit(config) as SubmittingKit, ...setup };
}

/** What `create` throws; its result when it throws nothing. */
function thrownBy(create: () => unknown): unknown {
  try {
    return create();
  } catch (error) {
    return error;
  }
}

/** The method does not exist before task 5.2: fail on this assertion, never on a TypeError. */
function expectSubmitTransfer(kit: SubmittingKit): void {
  expect(typeof kit.submitTransfer, "kit.submitTransfer exists").toBe("function");
}

/** No RPC request at all: signing needs the latest blockhash first (design D2 steps 11-12, D7). */
function expectNothingSigned(): void {
  expect(rpc.methods).toEqual([]);
}

async function refusal(
  kit: SubmittingKit,
  intent: TransferIntent,
  limits: TransferSubmitLimits,
): Promise<unknown> {
  return kit.submitTransfer(intent, limits).then(
    (outcome) => outcome,
    (e: unknown) => e,
  );
}

describe("submitTransfer: only the Solana wallet's own address", () => {
  it("Solana submission without a wallet", async () => {
    const fake = api(solReadiness(OTHER_SOURCE));
    const kit = createSolanaAgentKit({ transport: fake.transport }) as SubmittingKit;
    expectSubmitTransfer(kit);

    const error = await refusal(
      kit,
      { source: OTHER_SOURCE, destination: DESTINATION, mint: "SOL", amount: "0.01" },
      { maxAmount: "0.5" },
    );

    expect(error).toBeInstanceOf(CriptonValidationError);
    expect((error as CriptonValidationError).code).toBe("invalid-input");
    expect((error as CriptonValidationError).field).toBe("wallet");
    expect(fake.requests).toEqual([]);
    expect(rpc.methods).toEqual([]);
  });

  it("Solana source that is not the wallet", async () => {
    const { kit, fake, key } = walletKit(() => solReadiness(OTHER_SOURCE));
    expect(key.address).not.toBe(OTHER_SOURCE);
    expectSubmitTransfer(kit);

    const error = await refusal(
      kit,
      { source: OTHER_SOURCE, destination: DESTINATION, mint: "SOL", amount: "0.01" },
      { maxAmount: "0.5" },
    );

    expect(error).toBeInstanceOf(CriptonValidationError);
    expect((error as CriptonValidationError).code).toBe("invalid-input");
    expect((error as CriptonValidationError).field).toBe("source");
    expect(fake.requests).toEqual([]);
    expectNothingSigned();
  });
});

describe("submitTransfer: a maximum on every Solana submission", () => {
  it("Solana submission without a maximum", async () => {
    const { kit, fake, key } = walletKit((source) => solReadiness(source));
    expectSubmitTransfer(kit);

    const error = await refusal(
      kit,
      { source: key.address, destination: DESTINATION, mint: "SOL", amount: "0.01" },
      {} as TransferSubmitLimits,
    );

    expect(error).toBeInstanceOf(CriptonValidationError);
    expect((error as CriptonValidationError).code).toBe("invalid-input");
    expect((error as CriptonValidationError).field).toBe("maxAmount");
    expect(fake.requests).toEqual([]);
    expect(rpc.methods).toEqual([]);
  });

  it("USDC amount above the maximum", async () => {
    const { kit, fake, key } = walletKit((source) =>
      usdcReadiness(source, { amount: "12", amount_atomic: "12000000" }),
    );
    expectSubmitTransfer(kit);

    const error = await refusal(
      kit,
      { source: key.address, destination: DESTINATION, mint: USDC_MINT, amount: "12" },
      { maxAmount: "10" },
    );

    expect(error).toBeInstanceOf(CriptonPaymentError);
    expect((error as CriptonPaymentError).code).toBe("payment-over-cap");
    expect(fake.requests).toEqual([]);
    expectNothingSigned();
  });
});

describe("createSolanaAgentKit: Solana send limits checked when the kit is created", () => {
  it("Solana send maximum that is not a decimal", () => {
    const { config, fake } = walletConfig((source) => solReadiness(source), {
      send: { max: { SOL: "1e3" }, budget: { SOL: "2" } },
    });

    const error = thrownBy(() => createSolanaAgentKit(config));

    expect(error, "kit creation raises").toBeInstanceOf(CriptonValidationError);
    expect((error as CriptonValidationError).code).toBe("invalid-input");
    expect((error as CriptonValidationError).field).toBe("send.max");
    expect((error as CriptonValidationError).message, "the entry is not echoed").not.toContain(
      "1e3",
    );
    expect(fake.requests, "no API request").toEqual([]);
    expect(rpc.methods, "no RPC request").toEqual([]);
  });

  it("Solana send budget with an invalid mint", () => {
    const { config, fake } = walletConfig((source) => solReadiness(source), {
      send: { max: { SOL: "0.5" }, budget: { USDC: "10" } },
    });

    const error = thrownBy(() => createSolanaAgentKit(config));

    expect(error, "kit creation raises").toBeInstanceOf(CriptonValidationError);
    expect((error as CriptonValidationError).code).toBe("invalid-input");
    expect((error as CriptonValidationError).field).toBe("send.budget");
    expect((error as CriptonValidationError).message, "the entry is not echoed").not.toContain(
      "USDC",
    );
    expect(fake.requests, "no API request").toEqual([]);
    expect(rpc.methods, "no RPC request").toEqual([]);
  });
});

describe("submitTransfer: readiness gates Solana signing", () => {
  it("Transfer not ready at signing time", async () => {
    const { kit, key } = walletKit((source) =>
      solReadiness(source, { verdict: "not_ready", reasons: ["insufficient_balance"] }),
    );
    expectSubmitTransfer(kit);

    const error = await refusal(
      kit,
      { source: key.address, destination: DESTINATION, mint: "SOL", amount: "0.01" },
      { maxAmount: "0.5" },
    );

    expect(error).toBeInstanceOf(TransferNotReadyError);
    expect((error as TransferNotReadyError).code).toBe("transfer-not-ready");
    expect((error as TransferNotReadyError).reasons).toEqual(["insufficient_balance"]);
    expectNothingSigned();
  });

  it("Readiness for another amount at signing time", async () => {
    const { kit, key } = walletKit((source) =>
      usdcReadiness(source, {
        verdict: "ready",
        decimals: 6,
        amount: "1",
        amount_atomic: "2000000",
      }),
    );
    expectSubmitTransfer(kit);

    const error = await refusal(
      kit,
      { source: key.address, destination: DESTINATION, mint: USDC_MINT, amount: "1" },
      { maxAmount: "10" },
    );

    expect(error).toBeInstanceOf(CriptonResponseError);
    expect((error as CriptonResponseError).code).toBe("invalid-response");
    expectNothingSigned();
  });
});

describe("submitTransfer: the Solana key never leaves the signer", () => {
  it("Key absent from a refusal", async () => {
    const { kit, key } = walletKit((source) => solReadiness(source), {
      send: { budget: { SOL: "0.005" } },
    });
    expectSubmitTransfer(kit);

    const error = await refusal(
      kit,
      { source: key.address, destination: DESTINATION, mint: "SOL", amount: "0.01" },
      { maxAmount: "0.5" },
    );

    expect(error).toBeInstanceOf(CriptonPaymentError);
    expect((error as CriptonPaymentError).code).toBe("payment-budget-exhausted");
    const serialized = JSON.stringify(error);
    expect(serialized).not.toContain(key.base58);
    expect(serialized).not.toContain(key.jsonArray);
  });
});
