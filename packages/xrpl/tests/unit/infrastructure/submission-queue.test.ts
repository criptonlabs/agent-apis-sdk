import { CriptonPaymentError, type PaymentOption } from "@criptonlabs/agent-apis-core";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { Wallet } from "xrpl";
import { FakeClock } from "../../../../core/tests/support/fake-clock.js";
import { FakeSleeper } from "../../../../core/tests/support/fake-sleeper.js";
import {
  FakeTransport,
  type ScriptedResponse,
} from "../../../../core/tests/support/fake-transport.js";
import { challenge, paid, problem } from "../../../../core/tests/support/x402-fixtures.js";
import {
  createXrplAgentKit,
  type FeeResponse,
  type PaymentIntent,
  type ReadinessResponse,
  type XrplAgentKit,
} from "../../../src/index.js";
import {
  createFakeXrplClientFactory,
  type FakeXrplClientFactory,
} from "../../support/fake-xrpl-client-factory.js";
import feeFixture from "../../fixtures/responses/fee.json" with { type: "json" };
import readinessFixture from "../../fixtures/responses/payment-readiness.json" with { type: "json" };

const DESTINATION = "rvYAfWj5gh67oV6fW32ZzP3Aw4Eubs59B";
const RLUSD_HEX = "524C555344000000000000000000000000000000";
const TESTNET_ISSUER = "rQhWct2fv4Vc4KRjRgMrxa8xPN9Zx9iLKV";
const READINESS_URL = "https://api.criptonlabs.com/v1/pro/xrpl/payment-readiness";

const META = {
  ledger_index: 104_200_050,
  ledger_state: "validated" as const,
  as_of: "2026-10-18T10:00:00.000Z",
  age_seconds: 1,
  cache: "miss" as const,
  stale: false,
};

function readiness(source: string): ReadinessResponse {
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
  };
}

function fee(): FeeResponse {
  return {
    ...feeFixture,
    fee: { economy_drops: "10", standard_drops: "10", priority_drops: "5000" },
    meta: { ...META, ledger_state: "open" },
  };
}

/** A testnet RLUSD option, as the payer test scripts it. */
function testnetOption(): PaymentOption {
  return {
    scheme: "exact",
    network: "xrpl:1",
    asset: RLUSD_HEX,
    amount: "0.012",
    payTo: Wallet.generate().classicAddress,
    maxTimeoutSeconds: 60,
    extra: { issuer: TESTNET_ISSUER, areFeesSponsored: false },
  };
}

/** The readiness route's 402 answer with an RLUSD option. */
function readinessChallenge(): ScriptedResponse {
  const required = {
    x402Version: 2,
    resource: { url: READINESS_URL },
    accepts: [testnetOption()],
  };
  const header = Buffer.from(JSON.stringify(required)).toString("base64");
  return problem("payment-required", 402, { "PAYMENT-REQUIRED": header });
}

/** A settled paid retry answering `body`. */
function paidWith(body: object): ScriptedResponse {
  return { ...paid(), body };
}

interface Setup {
  kit: XrplAgentKit;
  fake: FakeTransport;
  node: FakeXrplClientFactory;
  address: string;
}

/** A testnet kit with tier `pro` and per-call payment whose wallet pays and submits on the fake node. */
function paidKit(): Setup {
  const wallet = Wallet.generate();
  const fake = new FakeTransport();
  const node = createFakeXrplClientFactory();
  const clock = new FakeClock();
  const kit = createXrplAgentKit({
    transport: fake.transport,
    tier: "pro",
    payment: { maxPerCall: "0.05" },
    clock,
    sleeper: new FakeSleeper(clock),
    wallet: { seed: wallet.seed as string, network: "testnet", clientFactory: node.factory },
  });
  return { kit, fake, node, address: wallet.classicAddress };
}

function xrpIntent(source: string): PaymentIntent {
  return { source, destination: DESTINATION, asset: "XRP", amount: "10" };
}

/** The outcome, or the error the submission raised. */
function submission(kit: XrplAgentKit, address: string): Promise<unknown> {
  return kit.submitPayment(xrpIntent(address), { maxAmount: "25" }).then(
    (outcome) => outcome,
    (e: unknown) => e,
  );
}

/** The paid call: the fee route, answered 402 then paid. */
function paidCall(kit: XrplAgentKit): Promise<unknown> {
  return kit.data.fee().then(
    (result) => result,
    (e: unknown) => e,
  );
}

/** One macrotask turn: every continuation that can run without a held answer has run. */
const nextTurn = () => new Promise((resolve) => setTimeout(resolve, 0));

async function turns(count: number): Promise<void> {
  for (let i = 0; i < count; i += 1) await nextTurn();
}

/** Flushes pending continuations under fake timers without moving the clock, until `done`. */
async function flushUntil(done: () => boolean): Promise<void> {
  for (let i = 0; i < 50 && !done(); i += 1) await vi.advanceTimersByTimeAsync(0);
}

function only(log: readonly string[], entries: readonly string[]): string[] {
  return log.filter((entry) => entries.includes(entry));
}

function submissionSignings(sign: ReturnType<typeof signSpy>): unknown[] {
  return sign.mock.calls.filter(
    ([tx]) => (tx as { Destination?: string }).Destination === DESTINATION,
  );
}

function signSpy() {
  return vi.spyOn(Wallet.prototype, "sign");
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("submitPayment: submissions share the account's payment line", () => {
  it("Submission waits for a pending paid call", async () => {
    const { kit, fake, node, address } = paidKit();
    fake.respond(challenge(testnetOption()));
    const paidRetry = fake.defer();
    fake.respond({ body: readiness(address) }).respond({ body: fee() });

    const call = paidCall(kit);
    await paidRetry.reached;
    const outcome = submission(kit, address);
    await turns(10);
    expect(node.requests, "no Sequence read while the paid retry is pending").not.toContain(
      "account_info",
    );
    node.log.push("paid retry answered");
    paidRetry.release(paidWith(fee()));
    await Promise.all([call, outcome]);

    expect(only(node.log, ["paid retry answered", "account_info"])).toEqual([
      "paid retry answered",
      "account_info",
    ]);
  });

  it("Paid call waits for a pending submission", async () => {
    const { kit, fake, node, address } = paidKit();
    fake.respond({ body: readiness(address) }).respond({ body: fee() });
    fake.respond(challenge(testnetOption())).respond(paidWith(fee()));
    const lookup = node.holdNextLookup();

    const outcome = submission(kit, address);
    await Promise.race([lookup.reached, outcome]);
    expect(node.requests, "the submission waits for its confirmation").toContain("tx");
    const call = paidCall(kit);
    await turns(10);
    expect(node.autofills, "no x402 payment signed while the submission waits").toEqual([]);
    lookup.release();
    await Promise.all([outcome, call]);

    const payment = node.log.indexOf("autofill");
    expect(payment, "the x402 payment is signed after the submission").toBeGreaterThan(-1);
    expect(node.log.lastIndexOf("tx"), "the outcome's lookup comes before it").toBeLessThan(
      payment,
    );
  });

  it("Submission busy after the wait limit", async () => {
    vi.useFakeTimers();
    try {
      const { kit, fake, node, address } = paidKit();
      const sign = signSpy();
      fake.respond(challenge(testnetOption()));
      const paidRetry = fake.defer();
      fake.respond({ body: readiness(address) }).respond({ body: fee() });

      const call = paidCall(kit);
      await paidRetry.reached;
      const outcome = submission(kit, address);
      await flushUntil(() => fake.requests.length === 4);
      await vi.advanceTimersByTimeAsync(20_000);
      paidRetry.release(paidWith(fee()));
      const error = await outcome;
      await call;

      expect(error).toBeInstanceOf(CriptonPaymentError);
      expect(error).toMatchObject({ code: "payment-busy" });
      expect(submissionSignings(sign), "nothing is signed").toEqual([]);
      expect(node.blobs, "nothing is submitted").toEqual([]);
      expect(kit.send.spent()["XRP"] ?? "0", "nothing is counted").toBe("0");
    } finally {
      vi.useRealTimers();
    }
  });

  it("Paid readiness before the line", async () => {
    const { kit, fake, node, address } = paidKit();
    fake.respond(readinessChallenge());
    fake.respond(paidWith(readiness(address))).respond({ body: fee() });

    const outcome = await submission(kit, address);

    expect(only(node.log, ["autofill", "account_info"]), "paid before the line").toEqual([
      "autofill",
      "account_info",
    ]);
    expect(outcome, "the outcome is returned").not.toBeInstanceOf(Error);
    expect(typeof (outcome as { status?: unknown }).status).toBe("string");
  });
});
