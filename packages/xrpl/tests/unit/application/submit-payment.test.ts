import {
  CriptonPaymentError,
  CriptonValidationError,
  type Meta,
  type SubmissionStatus,
} from "@criptonlabs/agent-apis-core";
import type { XrplClientFactory } from "@x402/xrpl";
import { Wallet } from "xrpl";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import {
  FakeTransport,
  type ScriptedResponse,
} from "../../../../core/tests/support/fake-transport.js";
import {
  createXrplAgentKit,
  PaymentNotReadyError,
  type FeeResponse,
  type PathsResponse,
  type PaymentIntent,
  type ReadinessResponse,
  type XrplAgentKit,
  type XrplKitConfig,
} from "../../../src/index.js";
import {
  createFakeXrplClientFactory,
  type FakeXrplClientFactory,
} from "../../support/fake-xrpl-client-factory.js";
import feeFixture from "../../fixtures/responses/fee.json" with { type: "json" };
import pathsFixture from "../../fixtures/responses/paths.json" with { type: "json" };
import readinessFixture from "../../fixtures/responses/payment-readiness.json" with { type: "json" };

// Members task 2.2 adds (design "Contracts", XRPL part), typed here so the RED file compiles.
interface PaymentSubmitLimits {
  maxAmount: string;
  maxSendMax?: string;
}
interface XrplSubmission {
  status: SubmissionStatus;
  hash: string;
  source: string;
  destination: string;
  destinationTag: number | null;
  asset: string;
  amount: string;
  sourceAsset: string | null;
  sendMax: string | null;
  delivered: { asset: string; amount: string } | null;
  code: string | null;
  ledgerIndex: number | null;
  lastLedgerSequence: number;
  feeXrp: string;
  warnings: readonly string[];
  meta: Meta;
}
type SubmittingKit = XrplAgentKit & {
  submitPayment(intent: PaymentIntent, limits: PaymentSubmitLimits): Promise<XrplSubmission>;
};
type SubmitKitConfig = Omit<XrplKitConfig, "wallet"> & {
  wallet?: NonNullable<XrplKitConfig["wallet"]> & { clientFactory?: XrplClientFactory };
};

const GATEHUB = "rhub8VRN55s94qWKDv6jmDy1pUykJzF3wq";
const DESTINATION = "rvYAfWj5gh67oV6fW32ZzP3Aw4Eubs59B";
const SOURCE_ASSET = `USD.${DESTINATION}`;
const RLUSD = "524C555344000000000000000000000000000000.rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De";
/** RLUSD with its 40-hex currency code in lower case, another accepted form of the same asset. */
const RLUSD_LOWER_HEX =
  "524c555344000000000000000000000000000000.rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De";

const META = {
  ledger_index: 104_200_050,
  ledger_state: "validated" as const,
  as_of: "2026-10-18T10:00:00.000Z",
  age_seconds: 1,
  cache: "miss" as const,
  stale: false,
};

/** The recorded readiness answer for `source`, overridden per scenario. */
function readiness(source: string, overrides: Partial<ReadinessResponse> = {}): ReadinessResponse {
  return {
    ...readinessFixture,
    verdict: "ready",
    reasons: [],
    warnings: [],
    checks_failed: [],
    source,
    destination: DESTINATION,
    asset: "XRP",
    amount: "10",
    destination_tag: null,
    meta: META,
    ...overrides,
  };
}

function fee(): FeeResponse {
  return {
    ...feeFixture,
    fee: { economy_drops: "10", standard_drops: "10", priority_drops: "5000" },
    meta: { ...META, ledger_state: "open" },
  };
}

/** A paths answer whose one alternative spends `1.394` of `USD.rvYAf…` (suggested SendMax `1.40794`). */
function usdPaths(source: string): PathsResponse {
  return {
    ...pathsFixture,
    paths_may_be_non_optimal: true,
    source,
    destination: DESTINATION,
    asset: "XRP",
    amount: "1",
    source_assets: [SOURCE_ASSET],
    alternatives: [
      {
        source_amount: { asset: SOURCE_ASSET, value: "1.394" },
        source_any_issuer: true,
        paths_count: 1,
        paths: [[{ currency: "XRP" }]],
        effective_price: "1.394",
        cheapest: true,
        suggested_send_max: "1.40794",
      },
    ],
    meta: META,
  };
}

interface ApiScript {
  readiness: ReadinessResponse;
  paths?: PathsResponse;
}

function answerFor(script: ApiScript, path: string): ScriptedResponse {
  if (path.endsWith("/payment-readiness")) return { body: script.readiness };
  if (path.endsWith("/paths") && script.paths !== undefined) return { body: script.paths };
  if (path.endsWith("/fee")) return { body: fee() };
  return { status: 404, body: {} };
}

function api(script: ApiScript): FakeTransport {
  return new FakeTransport().respondWith((request) =>
    answerFor(script, new URL(request.url).pathname),
  );
}

interface Setup {
  kit: SubmittingKit;
  fake: FakeTransport;
  node: FakeXrplClientFactory;
  address: string;
  seed: string;
}

type WalletSetup = Omit<Setup, "kit"> & { config: SubmitKitConfig };

/** The configuration of a testnet kit whose generated wallet signs on the fake XRPL client factory. */
function walletConfig(
  script: (address: string) => ApiScript,
  send?: XrplKitConfig["send"],
): WalletSetup {
  const wallet = Wallet.generate();
  const seed = wallet.seed as string;
  const address = wallet.classicAddress;
  const fake = api(script(address));
  const node = createFakeXrplClientFactory();
  const config: SubmitKitConfig = {
    transport: fake.transport,
    wallet: { seed, network: "testnet", clientFactory: node.factory },
    ...(send !== undefined ? { send } : {}),
  };
  return { config, fake, node, address, seed };
}

/** A testnet kit whose generated wallet signs on the fake XRPL client factory. */
function walletKit(script: (address: string) => ApiScript, send?: XrplKitConfig["send"]): Setup {
  const { config, ...setup } = walletConfig(script, send);
  return { kit: createXrplAgentKit(config) as SubmittingKit, ...setup };
}

/** What `create` throws, or what it returns when it throws nothing. */
function thrownBy(create: () => unknown): unknown {
  try {
    return create();
  } catch (error) {
    return error;
  }
}

function readinessRequests(fake: FakeTransport): number {
  return fake.requests.filter((request) =>
    new URL(request.url).pathname.endsWith("/payment-readiness"),
  ).length;
}

function expectNoNodeRequest(node: FakeXrplClientFactory): void {
  expect(node.wsUrls).toEqual([]);
  expect(node.requests).toEqual([]);
  expect(node.calls).toEqual([]);
  expect(node.submissions).toEqual([]);
}

/** The method does not exist before task 2.2: fail on this assertion, never on a TypeError. */
function expectSubmitPayment(kit: SubmittingKit): void {
  expect(typeof kit.submitPayment, "kit.submitPayment exists").toBe("function");
}

function signSpy() {
  return vi.spyOn(Wallet.prototype, "sign");
}

async function refusal(
  kit: SubmittingKit,
  intent: PaymentIntent,
  limits: PaymentSubmitLimits,
): Promise<unknown> {
  return kit.submitPayment(intent, limits).then(
    (outcome) => outcome,
    (e: unknown) => e,
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("submitPayment: only the wallet's own account", () => {
  it("Submission without a wallet", async () => {
    const fake = api({ readiness: readiness(GATEHUB) });
    const node = createFakeXrplClientFactory();
    const kit = createXrplAgentKit({ transport: fake.transport }) as SubmittingKit;
    expectSubmitPayment(kit);

    const error = await refusal(
      kit,
      { source: GATEHUB, destination: DESTINATION, asset: "XRP", amount: "10" },
      { maxAmount: "25" },
    );

    expect(error).toBeInstanceOf(CriptonValidationError);
    expect((error as CriptonValidationError).code).toBe("invalid-input");
    expect((error as CriptonValidationError).field).toBe("wallet");
    expect(fake.requests).toEqual([]);
    expectNoNodeRequest(node);
  });

  it("Source that is not the wallet", async () => {
    const { kit, fake, node, address } = walletKit(() => ({ readiness: readiness(GATEHUB) }));
    expect(address).not.toBe(GATEHUB);
    const sign = signSpy();
    expectSubmitPayment(kit);

    const error = await refusal(
      kit,
      { source: GATEHUB, destination: DESTINATION, asset: "XRP", amount: "10" },
      { maxAmount: "25" },
    );

    expect(error).toBeInstanceOf(CriptonValidationError);
    expect((error as CriptonValidationError).code).toBe("invalid-input");
    expect((error as CriptonValidationError).field).toBe("source");
    expect(fake.requests).toEqual([]);
    expectNoNodeRequest(node);
    expect(sign).not.toHaveBeenCalled();
  });
});

describe("submitPayment: a maximum on every XRPL submission", () => {
  it("Submission without a maximum", async () => {
    const { kit, fake, node, address } = walletKit((source) => ({ readiness: readiness(source) }));
    expectSubmitPayment(kit);

    const error = await refusal(
      kit,
      { source: address, destination: DESTINATION, asset: "XRP", amount: "10" },
      {} as PaymentSubmitLimits,
    );

    expect(error).toBeInstanceOf(CriptonValidationError);
    expect((error as CriptonValidationError).code).toBe("invalid-input");
    expect((error as CriptonValidationError).field).toBe("maxAmount");
    expect(fake.requests).toEqual([]);
    expectNoNodeRequest(node);
  });

  it("XRP amount above the maximum", async () => {
    const { kit, fake, node, address } = walletKit((source) => ({
      readiness: readiness(source, { amount: "30" }),
    }));
    const sign = signSpy();
    expectSubmitPayment(kit);

    const error = await refusal(
      kit,
      { source: address, destination: DESTINATION, asset: "XRP", amount: "30" },
      { maxAmount: "25" },
    );

    expect(error).toBeInstanceOf(CriptonPaymentError);
    expect((error as CriptonPaymentError).code).toBe("payment-over-cap");
    expect(fake.requests).toEqual([]);
    expectNoNodeRequest(node);
    expect(sign).not.toHaveBeenCalled();
  });
});

describe("submitPayment: cross-currency SendMax is bounded", () => {
  it("Cross-currency submission without a SendMax maximum", async () => {
    const { kit, fake, node, address } = walletKit((source) => ({
      readiness: readiness(source, { amount: "1" }),
      paths: usdPaths(source),
    }));
    expectSubmitPayment(kit);

    const error = await refusal(
      kit,
      {
        source: address,
        destination: DESTINATION,
        asset: "XRP",
        amount: "1",
        sourceAsset: SOURCE_ASSET,
        sendMaxTolerancePct: "1",
      },
      { maxAmount: "5" },
    );

    expect(error).toBeInstanceOf(CriptonValidationError);
    expect((error as CriptonValidationError).code).toBe("invalid-input");
    expect((error as CriptonValidationError).field).toBe("maxSendMax");
    expect(fake.requests).toEqual([]);
    expectNoNodeRequest(node);
  });

  it("SendMax above its maximum", async () => {
    const { kit, node, address } = walletKit((source) => ({
      readiness: readiness(source, { amount: "1" }),
      paths: usdPaths(source),
    }));
    const sign = signSpy();
    expectSubmitPayment(kit);

    const error = await refusal(
      kit,
      {
        source: address,
        destination: DESTINATION,
        asset: "XRP",
        amount: "1",
        sourceAsset: SOURCE_ASSET,
        sendMaxTolerancePct: "1",
      },
      { maxAmount: "5", maxSendMax: "1.4" },
    );

    expect(error).toBeInstanceOf(CriptonPaymentError);
    expect((error as CriptonPaymentError).code).toBe("payment-over-cap");
    expectNoNodeRequest(node);
    expect(sign).not.toHaveBeenCalled();
  });

  it("Cross-currency source asset missing from the budget", async () => {
    const { kit, fake, node, address } = walletKit(
      (source) => ({
        readiness: readiness(source, { amount: "1" }),
        paths: usdPaths(source),
      }),
      { budget: { XRP: "30" } },
    );
    expectSubmitPayment(kit);

    const error = await refusal(
      kit,
      {
        source: address,
        destination: DESTINATION,
        asset: "XRP",
        amount: "1",
        sourceAsset: SOURCE_ASSET,
        sendMaxTolerancePct: "1",
      },
      { maxAmount: "5", maxSendMax: "2" },
    );

    expect(error).toBeInstanceOf(CriptonPaymentError);
    expect((error as CriptonPaymentError).code).toBe("payment-over-cap");
    expect((error as CriptonPaymentError).reason).toBe("asset_not_listed");
    expect(fake.requests, "no API request").toEqual([]);
    expectNoNodeRequest(node);
  });
});

describe("createXrplAgentKit: XRPL send limits checked when the kit is created", () => {
  it("Send budget that is not a decimal", () => {
    const { config, fake, node } = walletConfig((source) => ({ readiness: readiness(source) }), {
      max: { XRP: "25" },
      budget: { XRP: "abc" },
    });

    const error = thrownBy(() => createXrplAgentKit(config));

    expect(error, "kit creation raises").toBeInstanceOf(CriptonValidationError);
    expect((error as CriptonValidationError).code).toBe("invalid-input");
    expect((error as CriptonValidationError).field).toBe("send.budget");
    expect(fake.requests, "no API request").toEqual([]);
    expectNoNodeRequest(node);
  });

  it("Send budget keyed in another form", async () => {
    const { kit, fake, address } = walletKit(
      (source) => ({
        readiness: readiness(source, {
          verdict: "not_ready",
          reasons: ["destination_tag_required"],
          asset: RLUSD,
          amount: "1",
        }),
      }),
      { budget: { [RLUSD_LOWER_HEX]: "50" } },
    );
    const sign = signSpy();
    expectSubmitPayment(kit);

    const error = await refusal(
      kit,
      { source: address, destination: DESTINATION, asset: RLUSD, amount: "1" },
      { maxAmount: "10" },
    );

    expect(error).toBeInstanceOf(PaymentNotReadyError);
    expect((error as PaymentNotReadyError).code).toBe("payment-not-ready");
    expect(readinessRequests(fake), "exactly one payment readiness request").toBe(1);
    expect(sign, "nothing is signed").not.toHaveBeenCalled();
  });
});

describe("submitPayment: readiness gates XRPL signing", () => {
  it("Payment not ready at signing time", async () => {
    const { kit, node, address } = walletKit((source) => ({
      readiness: readiness(source, {
        verdict: "not_ready",
        reasons: ["destination_tag_required"],
      }),
    }));
    const sign = signSpy();
    expectSubmitPayment(kit);

    const error = await refusal(
      kit,
      { source: address, destination: DESTINATION, asset: "XRP", amount: "10" },
      { maxAmount: "25" },
    );

    expect(error).toBeInstanceOf(PaymentNotReadyError);
    expect((error as PaymentNotReadyError).code).toBe("payment-not-ready");
    expect((error as PaymentNotReadyError).reasons).toEqual(["destination_tag_required"]);
    expectNoNodeRequest(node);
    expect(sign).not.toHaveBeenCalled();
  });

  it("Readiness unknown at signing time", async () => {
    const { kit, address } = walletKit((source) => ({
      readiness: readiness(source, { verdict: "unknown" }),
    }));
    const sign = signSpy();
    expectSubmitPayment(kit);

    const error = await refusal(
      kit,
      { source: address, destination: DESTINATION, asset: "XRP", amount: "10" },
      { maxAmount: "25" },
    );

    expect(error).toBeInstanceOf(PaymentNotReadyError);
    expect((error as PaymentNotReadyError).code).toBe("payment-readiness-unknown");
    expect(sign).not.toHaveBeenCalled();
  });
});

describe("submitPayment: the XRPL seed never leaves the signer", () => {
  it("Seed absent from a refusal", async () => {
    const { kit, address, seed } = walletKit((source) => ({
      readiness: readiness(source, { amount: "30" }),
    }));
    expectSubmitPayment(kit);

    const error = await refusal(
      kit,
      { source: address, destination: DESTINATION, asset: "XRP", amount: "30" },
      { maxAmount: "25" },
    );

    expect(error).toBeInstanceOf(CriptonPaymentError);
    expect((error as CriptonPaymentError).code).toBe("payment-over-cap");
    expect(JSON.stringify(error)).not.toContain(seed);
  });
});
