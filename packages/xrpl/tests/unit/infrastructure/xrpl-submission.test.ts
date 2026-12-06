import {
  CriptonNetworkError,
  CriptonPaymentError,
  CriptonValidationError,
} from "@criptonlabs/agent-apis-core";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { decode, DisconnectedError, hashes, TimeoutError, Wallet } from "xrpl";
import { FakeClock } from "../../../../core/tests/support/fake-clock.js";
import { FakeSleeper } from "../../../../core/tests/support/fake-sleeper.js";
import {
  FakeTransport,
  type ScriptedResponse,
} from "../../../../core/tests/support/fake-transport.js";
import {
  createXrplAgentKit,
  type FeeResponse,
  type PathsResponse,
  type PaymentIntent,
  type PaymentSubmitLimits,
  PaymentNotReadyError,
  type ReadinessResponse,
  type XrplAgentKit,
  type XrplKitConfig,
} from "../../../src/index.js";
import { recordingSigner } from "../../support/fake-external-xrpl-signer.js";
import {
  createFakeXrplClientFactory,
  type FakeNodeOptions,
  type FakeXrplClientFactory,
} from "../../support/fake-xrpl-client-factory.js";
import feeFixture from "../../fixtures/responses/fee.json" with { type: "json" };
import pathsFixture from "../../fixtures/responses/paths.json" with { type: "json" };
import readinessFixture from "../../fixtures/responses/payment-readiness.json" with { type: "json" };

const DESTINATION = "rvYAfWj5gh67oV6fW32ZzP3Aw4Eubs59B";
const SOURCE_ASSET = `USD.${DESTINATION}`;
const RLUSD = "524C555344000000000000000000000000000000.rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De";
const RLUSD_AMOUNT = {
  currency: "524C555344000000000000000000000000000000",
  issuer: "rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De",
  value: "1.5",
};
const TESTNET_WS = "wss://s.altnet.rippletest.net:51233";
/** Fake time each API answer takes when a scenario needs slow answers (two answers: 46 s). */
const SLOW_API_ANSWER_MS = 23_000;
/** The confirmation deadline, counted from the start of the submission call. */
const DEADLINE_MS = 45_000;
/** What the race below yields when the submission is still running after the advanced time. */
const STILL_RUNNING = "the submission was still running at the deadline";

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

function fee(standardDrops = "10"): FeeResponse {
  return {
    ...feeFixture,
    fee: { economy_drops: "10", standard_drops: standardDrops, priority_drops: "5000" },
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
  /** The fee route's `standard_drops`; default `10`. */
  feeDrops?: string;
}

function answerFor(script: ApiScript, path: string): ScriptedResponse {
  if (path.endsWith("/payment-readiness")) return { body: script.readiness };
  if (path.endsWith("/paths") && script.paths !== undefined) return { body: script.paths };
  if (path.endsWith("/fee")) return { body: fee(script.feeDrops) };
  return { status: 404, body: {} };
}

/** The scripted API; each answer first advances `clock` by `answerMs` of fake time. */
function api(script: ApiScript, clock: FakeClock, answerMs: number): FakeTransport {
  return new FakeTransport().respondWith((request) => {
    clock.advance(answerMs);
    return answerFor(script, new URL(request.url).pathname);
  });
}

interface KitOptions {
  script?: (address: string) => ApiScript;
  node?: FakeNodeOptions;
  send?: XrplKitConfig["send"];
  wsUrl?: string;
  /** Fake time each API answer takes; default 0. */
  apiAnswerMs?: number;
}

interface Setup {
  kit: XrplAgentKit;
  fake: FakeTransport;
  node: FakeXrplClientFactory;
  address: string;
  seed: string;
  clock: FakeClock;
}

/** A testnet kit whose generated wallet submits to the fake node; polling runs on a fake clock. */
function submitKit(options: KitOptions = {}): Setup {
  const wallet = Wallet.generate();
  const seed = wallet.seed as string;
  const address = wallet.classicAddress;
  const clock = new FakeClock();
  const fake = api(
    options.script?.(address) ?? { readiness: readiness(address) },
    clock,
    options.apiAnswerMs ?? 0,
  );
  const node = createFakeXrplClientFactory(options.node);
  const config: XrplKitConfig = {
    transport: fake.transport,
    clock,
    sleeper: new FakeSleeper(clock),
    wallet: {
      seed,
      network: "testnet",
      clientFactory: node.factory,
      ...(options.wsUrl !== undefined ? { wsUrl: options.wsUrl } : {}),
    },
    ...(options.send !== undefined ? { send: options.send } : {}),
  };
  return { kit: createXrplAgentKit(config), fake, node, address, seed, clock };
}

function xrpIntent(source: string, extra: Partial<PaymentIntent> = {}): PaymentIntent {
  return { source, destination: DESTINATION, asset: "XRP", amount: "10", ...extra };
}

function rlusdIntent(source: string): PaymentIntent {
  return { source, destination: DESTINATION, asset: RLUSD, amount: "1.5" };
}

function rlusdScript(address: string): ApiScript {
  return { readiness: readiness(address, { asset: RLUSD, amount: "1.5" }) };
}

/** The outcome, or the error the submission raised (the assertions then fail on its members). */
async function submission(
  kit: XrplAgentKit,
  intent: PaymentIntent,
  limits: PaymentSubmitLimits,
): Promise<unknown> {
  return kit.submitPayment(intent, limits).then(
    (outcome) => outcome,
    (e: unknown) => e,
  );
}

/** The members of `outcome` named in `expected`, for an exact comparison. */
function membersOf(outcome: unknown, expected: Record<string, unknown>): Record<string, unknown> {
  const record = (outcome ?? {}) as Record<string, unknown>;
  return Object.fromEntries(Object.keys(expected).map((key) => [key, record[key]]));
}

function expectOutcome(outcome: unknown, expected: Record<string, unknown>): void {
  expect(membersOf(outcome, expected)).toEqual(expected);
}

/** The hash of the one submitted blob, computed from the recorded blob. */
function signedHash(node: FakeXrplClientFactory): string {
  const blob = node.blobs[0];
  return blob === undefined ? "no submitted blob" : hashes.hashSignedTx(blob);
}

function apiPaths(fake: FakeTransport): string[] {
  return fake.requests.map((request) => new URL(request.url).pathname);
}

function countEnding(paths: readonly string[], suffix: string): number {
  return paths.filter((path) => path.endsWith(suffix)).length;
}

function spentOf(kit: XrplAgentKit, asset: string): string {
  return kit.send.spent()[asset] ?? "0";
}

function signSpy() {
  return vi.spyOn(Wallet.prototype, "sign");
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/**
 * Lets `ms` of time pass on both the kit's fake clock and the fake timers, and yields the
 * submission's result, or `STILL_RUNNING` when it has not ended once that time has passed.
 */
async function afterTimePasses(clock: FakeClock, running: Promise<unknown>, ms: number) {
  const limit = new Promise<string>((resolve) => {
    setTimeout(() => resolve(STILL_RUNNING), ms + 1);
  });
  const raced = Promise.race([running, limit]);
  clock.advance(ms);
  await vi.advanceTimersByTimeAsync(ms + 1);
  return raced;
}

describe("submitPayment: submit a payment from an intent", () => {
  it("XRP payment confirmed", async () => {
    const { kit, fake, node, address } = submitKit({
      script: (source) => ({ readiness: readiness(source, { destination_tag: 12345 }) }),
      node: {
        tx: [
          {
            kind: "validated",
            result: "tesSUCCESS",
            deliveredAmount: "10000000",
            ledgerIndex: 14_000_002,
          },
        ],
      },
    });

    const outcome = await submission(kit, xrpIntent(address, { destinationTag: 12345 }), {
      maxAmount: "25",
    });

    expectOutcome(outcome, {
      status: "confirmed",
      hash: signedHash(node),
      delivered: { asset: "XRP", amount: "10" },
      ledgerIndex: 14_000_002,
    });
    const paths = apiPaths(fake);
    expect(countEnding(paths, "/payment-readiness"), "one payment readiness request").toBe(1);
    expect(countEnding(paths, "/fee"), "one fee request").toBe(1);
    expect(node.blobs, "one submission to the node").toHaveLength(1);
  });

  it("Issued currency delivered amount", async () => {
    const { kit, address } = submitKit({
      script: rlusdScript,
      node: { tx: [{ kind: "validated", result: "tesSUCCESS", deliveredAmount: RLUSD_AMOUNT }] },
    });

    const outcome = await submission(kit, rlusdIntent(address), { maxAmount: "10" });

    expectOutcome(outcome, { status: "confirmed", delivered: { asset: RLUSD, amount: "1.5" } });
  });
});

describe("submitPayment: the kit signs the payment it built", () => {
  it("Signed fields", async () => {
    const { kit, node, address, seed } = submitKit({
      script: (source) => ({ readiness: readiness(source, { destination_tag: 12345 }) }),
      node: { validatedLedgers: [14_000_000], sequence: 4_200_000 },
    });

    await submission(kit, xrpIntent(address, { destinationTag: 12345 }), { maxAmount: "25" });

    expect(node.blobs, "one signed transaction submitted").toHaveLength(1);
    expect(decode(node.blobs[0] as string)).toEqual({
      TransactionType: "Payment",
      Account: address,
      Destination: DESTINATION,
      Amount: "10000000",
      DestinationTag: 12345,
      Fee: "10",
      Flags: 0,
      Sequence: 4_200_000,
      LastLedgerSequence: 14_000_004,
      SigningPubKey: Wallet.fromSeed(seed).publicKey,
      TxnSignature: expect.any(String),
    });
    expect(node.autofills, "the kit signs its own fields, never autofilled ones").toEqual([]);
  });

  it("Node unavailable before signing", async () => {
    const { kit, node, address } = submitKit({
      send: { budget: { XRP: "30" } },
      node: { accountInfoError: new DisconnectedError("websocket was closed") },
    });
    const sign = signSpy();

    const error = await submission(kit, xrpIntent(address), { maxAmount: "25" });

    expect(error).toBeInstanceOf(CriptonNetworkError);
    expect((error as CriptonNetworkError).code).toBe("network-error");
    expect(sign, "nothing is signed").not.toHaveBeenCalled();
    expect(node.blobs, "nothing is submitted").toEqual([]);
    expect(spentOf(kit, "XRP"), "nothing is counted").toBe("0");
  });
});

describe("submitPayment: cross-currency SendMax is bounded", () => {
  it("Cross-currency budget counts the SendMax", async () => {
    const { kit, address } = submitKit({
      script: (source) => ({
        readiness: readiness(source, { amount: "1" }),
        paths: usdPaths(source),
      }),
      send: { budget: { XRP: "30", [SOURCE_ASSET]: "5" } },
    });

    await submission(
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

    expect(spentOf(kit, SOURCE_ASSET)).toBe("1.40794");
    // The built fee is 10 drops (`fee()`): the network fee counts toward `XRP`.
    expect(spentOf(kit, "XRP")).toBe("0.00001");
  });
});

describe("submitPayment: XRPL confirmation from the node", () => {
  it("Validated failure", async () => {
    const { kit, address } = submitKit({
      script: rlusdScript,
      node: { tx: [{ kind: "validated", result: "tecPATH_DRY" }] },
    });

    const outcome = await submission(kit, rlusdIntent(address), { maxAmount: "10" });

    expectOutcome(outcome, { status: "failed", code: "tecPATH_DRY", delivered: null });
  });

  it("Expired after the last ledger", async () => {
    const { kit, address } = submitKit({
      node: {
        validatedLedgers: [14_000_000, 14_000_005],
        tx: [{ kind: "not-found", searchedAll: true }],
      },
    });

    const outcome = await submission(kit, xrpIntent(address), { maxAmount: "25" });

    expectOutcome(outcome, { status: "expired", lastLedgerSequence: 14_000_004, feeXrp: "0" });
  });

  it("Node without the full history", async () => {
    const { kit, node, address } = submitKit({
      node: {
        validatedLedgers: [14_000_000, 14_000_005],
        tx: [{ kind: "not-found", searchedAll: false }],
      },
    });

    const outcome = await submission(kit, xrpIntent(address), { maxAmount: "25" });

    expectOutcome(outcome, {
      status: "pending",
      hash: signedHash(node),
      lastLedgerSequence: 14_000_004,
    });
  });

  it("Node unreachable after submission", async () => {
    const { kit, node, address } = submitKit({
      node: {
        submit: { kind: "throws", error: new DisconnectedError("websocket was closed") },
        tx: [{ kind: "throws", error: new TimeoutError("Timeout for request") }],
      },
    });
    const sign = signSpy();

    const outcome = await submission(kit, xrpIntent(address), { maxAmount: "25" });

    expectOutcome(outcome, { status: "pending", hash: signedHash(node) });
    expect(sign, "signed once").toHaveBeenCalledTimes(1);
    expect(node.blobs, "submitted once").toHaveLength(1);
  });
});

describe("submitPayment: an XRPL submission stays within its time limit", () => {
  it("Deadline passed before signing", async () => {
    const { kit, node, address } = submitKit({
      send: { budget: { XRP: "30" } },
      apiAnswerMs: SLOW_API_ANSWER_MS,
    });
    const sign = signSpy();

    const error = await submission(kit, xrpIntent(address), { maxAmount: "25" });

    expect(error).toBeInstanceOf(CriptonNetworkError);
    expect((error as CriptonNetworkError).code).toBe("timeout");
    expect(sign, "nothing is signed").not.toHaveBeenCalled();
    expect(node.blobs, "nothing is submitted").toEqual([]);
    expect(spentOf(kit, "XRP"), "nothing is counted").toBe("0");
  });

  it("Stalled node request ends at the deadline", async () => {
    vi.useFakeTimers();
    const { kit, node, address, clock } = submitKit();
    const held = node.holdNextLookup();
    const startMs = clock.nowMs();

    const running = submission(kit, xrpIntent(address), { maxAmount: "25" });
    await held.reached;
    const remainingMs = startMs + DEADLINE_MS - clock.nowMs();
    const outcome = await afterTimePasses(clock, running, remainingMs);

    expect(outcome, "the submission ended once 45 s had passed").not.toBe(STILL_RUNNING);
    expectOutcome(outcome, { status: "pending", hash: signedHash(node) });
  });

  it("Stalled connection before signing ends at the deadline", async () => {
    vi.useFakeTimers();
    const { kit, node, address, clock } = submitKit({
      send: { budget: { XRP: "30" } },
      node: { connectNeverResolves: true },
    });
    const sign = signSpy();
    const startMs = clock.nowMs();

    const running = submission(kit, xrpIntent(address), { maxAmount: "25" });
    await node.stalledConnectReached;
    const remainingMs = startMs + DEADLINE_MS - clock.nowMs();
    const error = await afterTimePasses(clock, running, remainingMs);

    expect(error, "the submission ended once 45 s had passed").not.toBe(STILL_RUNNING);
    expect(error).toBeInstanceOf(CriptonNetworkError);
    expect((error as CriptonNetworkError).code).toBe("timeout");
    expect(sign, "nothing is signed").not.toHaveBeenCalled();
    expect(node.blobs, "nothing is submitted").toEqual([]);
    expect(spentOf(kit, "XRP"), "nothing is counted").toBe("0");
  });

  it("Stalled connection close ends at the deadline", async () => {
    vi.useFakeTimers();
    const { kit, node, address, clock } = submitKit({ node: { disconnectNeverResolves: true } });
    const startMs = clock.nowMs();

    const running = submission(kit, xrpIntent(address), { maxAmount: "25" });
    await node.stalledDisconnectReached;
    const remainingMs = startMs + DEADLINE_MS - clock.nowMs();
    const outcome = await afterTimePasses(clock, running, remainingMs);

    expect(outcome, "the submission ended once 45 s had passed").not.toBe(STILL_RUNNING);
    expectOutcome(outcome, { status: "confirmed", hash: signedHash(node) });
  });
});

describe("submitPayment: malformed XRPL payments are rejected", () => {
  it("Malformed payment rejected", async () => {
    const { kit, node, address } = submitKit({
      node: { submit: { kind: "answer", engineResult: "temBAD_AMOUNT" } },
    });

    const outcome = await submission(kit, xrpIntent(address), { maxAmount: "25" });

    expectOutcome(outcome, { status: "rejected", code: "temBAD_AMOUNT", feeXrp: "0" });
    expect(node.requests, "no transaction lookup").not.toContain("tx");
  });

  it("Preliminary success is not a confirmation", async () => {
    const { kit, address } = submitKit({
      node: {
        submit: { kind: "answer", engineResult: "tesSUCCESS" },
        tx: [{ kind: "validated", result: "tecUNFUNDED_PAYMENT" }],
      },
    });

    const outcome = await submission(kit, xrpIntent(address), { maxAmount: "25" });

    expectOutcome(outcome, { status: "failed", code: "tecUNFUNDED_PAYMENT" });
  });
});

describe("submitPayment: no verification after an XRPL submission", () => {
  it("Submission sends no verification", async () => {
    const { kit, fake, address } = submitKit();

    const outcome = await submission(kit, xrpIntent(address), { maxAmount: "25" });

    expectOutcome(outcome, { status: "confirmed" });
    const paths = apiPaths(fake);
    expect(paths.at(-1), "no API request after the fee request").toMatch(/\/fee$/);
    expect(
      paths.filter((p) => p.includes("/payment/verify") || p.includes("/x402/preflight")),
    ).toEqual([]);
  });
});

describe("submitPayment: the XRPL seed never leaves the signer", () => {
  it("Seed absent from the outcome", async () => {
    const { kit, address, seed } = submitKit();

    const outcome = await submission(kit, xrpIntent(address), { maxAmount: "25" });

    expectOutcome(outcome, { status: "confirmed" });
    expect(JSON.stringify(outcome)).not.toContain(seed);
  });
});

describe("xrpl-payment-option: XRPL payer configuration", () => {
  it("Submissions use the configured node", async () => {
    const { kit, node, address } = submitKit({ wsUrl: TESTNET_WS });

    await submission(kit, xrpIntent(address), { maxAmount: "25" });

    expect(node.wsUrls.length, "the submission reached the node").toBeGreaterThan(0);
    expect(new Set(node.wsUrls)).toEqual(new Set([TESTNET_WS]));
  });
});

/** What `build` threw, or `undefined` when it returned. */
function thrownBy(build: () => unknown): unknown {
  try {
    build();
  } catch (error) {
    return error;
  }
  return undefined;
}

describe("payment-submission: XRPL submissions need a wallet seed", () => {
  it("Send limits with an external signer", () => {
    const external = recordingSigner();
    const node = createFakeXrplClientFactory();

    const thrown = thrownBy(() =>
      createXrplAgentKit({
        transport: new FakeTransport().transport,
        wallet: { signer: external.signer, network: "testnet", clientFactory: node.factory },
        send: { max: { XRP: "25" }, budget: { XRP: "100" } },
      }),
    );

    expect(thrown, "the error creating the kit").toBeInstanceOf(CriptonValidationError);
    expect(thrown).toMatchObject({ code: "invalid-input", field: "send" });
  });

  it("Submission from an external signer wallet", async () => {
    const external = recordingSigner();
    const node = createFakeXrplClientFactory();
    const fake = new FakeTransport().respondWith((request) =>
      answerFor({ readiness: readiness(external.classicAddress) }, new URL(request.url).pathname),
    );
    const kit = createXrplAgentKit({
      transport: fake.transport,
      wallet: { signer: external.signer, network: "testnet", clientFactory: node.factory },
    });

    const call = kit.submitPayment(xrpIntent(external.classicAddress, { amount: "1" }), {
      maxAmount: "1",
    });

    await expect(call, "the submission").rejects.toBeInstanceOf(CriptonValidationError);
    await expect(call).rejects.toMatchObject({
      code: "invalid-input",
      field: "wallet",
      message: expect.stringContaining("need a wallet seed"),
    });
    expect(fake.requests, "API requests sent").toHaveLength(0);
    expect(node.requests, "node requests sent").toEqual([]);
    expect(external.record.transactions, "Payments the signer was asked to sign").toHaveLength(0);
  });
});

const GATEHUB = "rhub8VRN55s94qWKDv6jmDy1pUykJzF3wq";
const RLUSD_ONE = { ...RLUSD_AMOUNT, value: "1" };

/** The kit's `send` with the send members, through a cast. */
function sendWith(fields: Record<string, unknown>): NonNullable<XrplKitConfig["send"]> {
  return fields as NonNullable<XrplKitConfig["send"]>;
}

/** Readiness `ready` for `amount` of `asset` to `destination`, and a fee of `feeDrops` drops. */
function scriptOf(asset: string, amount: string, feeDrops = "12", destination = DESTINATION) {
  return (source: string): ApiScript => ({
    readiness: readiness(source, { asset, amount, destination }),
    feeDrops,
  });
}

describe("payment-submission: XRPL fee counts toward the XRP send budget", () => {
  it("Fee counted with an XRP payment", async () => {
    const { kit, address } = submitKit({
      script: scriptOf("XRP", "10"),
      send: { max: { XRP: "25" }, budget: { XRP: "100" } },
    });

    const outcome = await submission(kit, xrpIntent(address), { maxAmount: "25" });

    expectOutcome(outcome, { status: "confirmed" });
    expect(spentOf(kit, "XRP")).toBe("10.000012");
  });

  it("Fee counted for a failed payment", async () => {
    const { kit, address } = submitKit({
      script: scriptOf(RLUSD, "1"),
      send: { max: { [RLUSD]: "10" }, budget: { XRP: "1", [RLUSD]: "50" } },
      node: { tx: [{ kind: "validated", result: "tecPATH_DRY" }] },
    });

    const outcome = await submission(
      kit,
      { source: address, destination: DESTINATION, asset: RLUSD, amount: "1" },
      { maxAmount: "10" },
    );

    expectOutcome(outcome, { status: "failed" });
    expect(spentOf(kit, RLUSD), "the RLUSD amount is released").toBe("0");
    expect(spentOf(kit, "XRP"), "the burnt fee counts").toBe("0.000012");
  });

  it("Fee exhausts the XRP send budget", async () => {
    // GIVEN 10 XRP already counted: 9.999988 XRP plus its 12-drop fee (exactly 10 once the fee counts).
    const { kit, node, address } = submitKit({
      script: scriptOf("XRP", "9.999988"),
      send: { max: { XRP: "10", [RLUSD]: "10" }, budget: { XRP: "10", [RLUSD]: "50" } },
    });
    const first = await submission(kit, xrpIntent(address, { amount: "9.999988" }), {
      maxAmount: "10",
    });
    expectOutcome(first, { status: "confirmed" });
    const sign = signSpy();

    const error = await submission(
      kit,
      { source: address, destination: DESTINATION, asset: RLUSD, amount: "1" },
      { maxAmount: "10" },
    );

    expect(error).toBeInstanceOf(CriptonPaymentError);
    expect(error).toMatchObject({ code: "payment-budget-exhausted" });
    expect(sign, "nothing is signed").not.toHaveBeenCalled();
    expect(node.blobs, "only the first payment was submitted").toHaveLength(1);
  });

  it("Budget without XRP caps the fee only", async () => {
    const { kit, address } = submitKit({
      script: scriptOf(RLUSD, "1"),
      send: { max: { [RLUSD]: "10" }, budget: { [RLUSD]: "50" } },
      node: { tx: [{ kind: "validated", result: "tesSUCCESS", deliveredAmount: RLUSD_ONE }] },
    });

    const outcome = await submission(
      kit,
      { source: address, destination: DESTINATION, asset: RLUSD, amount: "1" },
      { maxAmount: "10" },
    );

    expectOutcome(outcome, { status: "confirmed" });
    expect(spentOf(kit, RLUSD)).toBe("1");
    expect(kit.send.spent(), "no counted amount for XRP").not.toHaveProperty("XRP");
  });
});

describe("payment-preparation: operator fee cap on the submission path", () => {
  it("Submission fee above the operator cap", async () => {
    const { kit, node, address } = submitKit({
      script: scriptOf("XRP", "1", "5000"),
      send: { max: { XRP: "25" }, budget: { XRP: "100" }, maxFeeDrops: "1000" },
    });
    const sign = signSpy();

    const error = await submission(kit, xrpIntent(address, { amount: "1" }), { maxAmount: "25" });

    expect(error).toBeInstanceOf(PaymentNotReadyError);
    expect(error).toMatchObject({ code: "fee-over-cap" });
    expect(sign, "nothing is signed").not.toHaveBeenCalled();
    expect(node.blobs, "nothing is submitted").toHaveLength(0);
    expect(spentOf(kit, "XRP")).toBe("0");
  });
});

describe("payment-submission: XRPL send destination allowlist", () => {
  const XRP_LIMITS = { max: { XRP: "25" }, budget: { XRP: "100" } };

  it("Destination not in the XRPL allowlist", async () => {
    const { kit, fake, node, address } = submitKit({
      script: scriptOf("XRP", "1", "10", GATEHUB),
      send: sendWith({ ...XRP_LIMITS, destinations: [DESTINATION] }),
    });
    const sign = signSpy();

    const error = await submission(
      kit,
      { source: address, destination: GATEHUB, asset: "XRP", amount: "1" },
      { maxAmount: "25" },
    );

    expect(error).toBeInstanceOf(CriptonValidationError);
    expect(error).toMatchObject({ code: "invalid-input", field: "destination" });
    expect(fake.requests, "no API request").toHaveLength(0);
    expect(node.requests, "no node request").toEqual([]);
    expect(sign, "nothing is signed").not.toHaveBeenCalled();
    expect(spentOf(kit, "XRP"), "nothing is counted").toBe("0");
  });

  it("Listed XRPL destination submits", async () => {
    const { kit, address } = submitKit({
      script: (source) => ({
        readiness: readiness(source, { amount: "1", destination_tag: 12345 }),
      }),
      send: sendWith({ ...XRP_LIMITS, destinations: [DESTINATION] }),
    });

    const outcome = await submission(
      kit,
      xrpIntent(address, { amount: "1", destinationTag: 12345 }),
      { maxAmount: "25" },
    );

    expectOutcome(outcome, { status: "confirmed" });
  });

  it("XRPL destinations without an allowlist", async () => {
    const { kit, address } = submitKit({
      script: scriptOf("XRP", "1", "10", GATEHUB),
      send: XRP_LIMITS,
    });

    const outcome = await submission(
      kit,
      { source: address, destination: GATEHUB, asset: "XRP", amount: "1" },
      { maxAmount: "25" },
    );

    expectOutcome(outcome, { status: "confirmed" });
  });

  it("Invalid XRPL allowlist entry", () => {
    const thrown = thrownBy(() =>
      createXrplAgentKit({
        transport: new FakeTransport().transport,
        wallet: { seed: Wallet.generate().seed as string, network: "testnet" },
        send: sendWith({ destinations: ["not-an-address"] }),
      }),
    );

    expect(thrown, "the error creating the kit").toBeInstanceOf(CriptonValidationError);
    expect(thrown).toMatchObject({ code: "invalid-input", field: "send.destinations" });
  });
});
