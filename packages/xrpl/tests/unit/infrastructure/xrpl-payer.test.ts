import {
  ApiClient,
  CriptonPaymentError,
  CriptonValidationError,
  type PaymentOption,
} from "@criptonlabs/agent-apis-core";
import * as core from "@criptonlabs/agent-apis-core";
import type { ClientXrplSigner, XrplClientFactory } from "@x402/xrpl";
import { describe, expect, it, vi } from "vite-plus/test";
import {
  decode,
  ECDSA,
  encodeForSigning,
  verifySignature,
  Wallet,
  type SubmittableTransaction,
  type Transaction,
} from "xrpl";
import { z } from "zod";
import recorded from "../../../../core/tests/fixtures/challenge-slippage-three-facilitators.json" with { type: "json" };
import { FakeTransport } from "../../../../core/tests/support/fake-transport.js";
import { challenge, paid, problem } from "../../../../core/tests/support/x402-fixtures.js";
import {
  createXrplAgentKit,
  createXrplRemoteSigner,
  type XrplAgentKit,
  type XrplKitConfig,
  type XrplPayerConfig,
} from "../../../src/index.js";
import { XRPL_DESCRIPTOR } from "../../../src/infrastructure/descriptor.js";
import { createXrplPayer } from "../../../src/infrastructure/x402/xrpl-payer.js";
import {
  addedFieldSigner,
  fixedBlobSigner,
  recordingSigner,
  throwingGetterSigner,
} from "../../support/fake-external-xrpl-signer.js";
import {
  createFakeXrplClientFactory,
  type FakeNodeOptions,
} from "../../support/fake-xrpl-client-factory.js";
import feeFixture from "../../fixtures/responses/fee.json" with { type: "json" };

const RLUSD_HEX = "524C555344000000000000000000000000000000";
const TESTNET_ISSUER = "rQhWct2fv4Vc4KRjRgMrxa8xPN9Zx9iLKV";

function testnetOption(extra: Record<string, unknown> = {}): PaymentOption {
  return {
    scheme: "exact",
    network: "xrpl:1",
    asset: RLUSD_HEX,
    amount: "0.012",
    payTo: Wallet.generate().classicAddress,
    maxTimeoutSeconds: 60,
    extra: { issuer: TESTNET_ISSUER, areFeesSponsored: false, ...extra },
  };
}

function required(option: PaymentOption): unknown {
  return {
    x402Version: 2,
    resource: { url: "https://api.criptonlabs.com/v1/pro/xrpl/fee" },
    accepts: [option],
  };
}

describe("createXrplPayer", () => {
  it("Testnet payer", async () => {
    const seed = Wallet.generate().seed as string;
    const fake = createFakeXrplClientFactory();
    const payer = createXrplPayer({ seed, network: "testnet", clientFactory: fake.factory });
    const option = testnetOption();

    const headers = await payer.createPaymentHeaders(required(option), option);

    const signature = headers["PAYMENT-SIGNATURE"];
    expect(signature).toBeTypeOf("string");
    const payload = JSON.parse(Buffer.from(signature as string, "base64").toString("utf8"));
    expect(payload.accepted.network).toBe("xrpl:1");
  });

  it("Invalid seed", () => {
    let thrown: unknown;
    try {
      createXrplPayer({ seed: "not-a-seed" });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(CriptonValidationError);
    const error = thrown as CriptonValidationError;
    expect(error.code).toBe("invalid-input");
    expect(error.field).toBe("seed");
    expect(error.message).not.toContain("not-a-seed");
  });

  it("No ticket creation", async () => {
    const seed = Wallet.generate().seed as string;
    const fake = createFakeXrplClientFactory({ ticketSequences: [] });
    const payer = createXrplPayer({ seed, network: "testnet", clientFactory: fake.factory });
    const option = testnetOption({ assetTransferMethod: "ticketSequence" });

    await payer.createPaymentHeaders(required(option), option).catch(() => undefined);

    expect(fake.requests).toContain("account_objects");
    expect(fake.submissions).toEqual([]);
  });

  it("delegates option selection to the RLUSD policy", () => {
    const payer = createXrplPayer({
      seed: Wallet.generate().seed as string,
      network: "testnet",
      clientFactory: createFakeXrplClientFactory().factory,
    });
    const wanted = testnetOption();
    const solana: PaymentOption = { ...wanted, network: "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp" };

    expect(payer.selectOption([solana, wanted])).toBe(wanted);
  });
});

interface RecordedChallenge {
  resource: unknown;
  accepts: PaymentOption[];
  extensions: Record<string, unknown>;
}

/** The recorded `/v1/pro/xrpl/slippage` challenge, decoded from its `PAYMENT-REQUIRED` as the core does. */
function recordedChallenge(): RecordedChallenge {
  const header = recorded.headers["payment-required"];
  return JSON.parse(Buffer.from(header, "base64").toString("utf8"));
}

describe("XRPL payment payload", () => {
  it("XRPL payment keeps the challenge extensions", async () => {
    const required = recordedChallenge();
    const rlusd = required.accepts.at(-1) as PaymentOption;
    const payer = createXrplPayer({
      seed: Wallet.generate().seed as string,
      network: "mainnet",
      clientFactory: createFakeXrplClientFactory().factory,
    });
    const option = payer.selectOption(required.accepts);
    expect(option).toBe(rlusd);

    const headers = await payer.createPaymentHeaders(required, option as PaymentOption);

    const signature = headers["PAYMENT-SIGNATURE"] as string;
    const payload = JSON.parse(Buffer.from(signature, "base64").toString("utf8"));
    expect(Object.keys(required.extensions)).toEqual([
      "bazaar",
      "com.criptonlabs/prepaid-credits",
      "sign-in-with-x",
    ]);
    expect(payload.extensions).toEqual(required.extensions);
    expect(payload.resource).toEqual(required.resource);
    expect(payload.accepted).toEqual(rlusd);
  });
});

type KitWallet = NonNullable<XrplKitConfig["wallet"]>;

const INVOICE_ID = "B".repeat(64);

/** A testnet RLUSD entry of `amount` with an `invoiceId`. */
function testnetEntry(amount: string): PaymentOption {
  return { ...testnetOption({ invoiceId: INVOICE_ID }), amount };
}

/** A testnet kit wallet with an external `signer` on the fake node. */
function signerWallet(signer: ClientXrplSigner, clientFactory: XrplClientFactory): KitWallet {
  return { signer, network: "testnet", clientFactory };
}

/** What `build` returned, or what it threw. */
function attempt<T>(build: () => T): { value: T | undefined; error: unknown } {
  try {
    return { value: build(), error: undefined };
  } catch (error) {
    return { value: undefined, error };
  }
}

/** The `signedTxBlob` of a `PAYMENT-SIGNATURE` header. */
function signedTxBlobOf(header: string | undefined): string {
  const payload = JSON.parse(Buffer.from(header ?? "", "base64").toString("utf8"));
  return String(payload.payload.signedTxBlob);
}

/** The single-signing encoding of a decoded blob, or of a transaction with `signingPubKey` set. */
function signingEncodingOf(tx: Record<string, unknown>, signingPubKey?: unknown): string {
  const fields = signingPubKey === undefined ? tx : { ...tx, SigningPubKey: signingPubKey };
  return encodeForSigning(fields as unknown as Transaction);
}

describe("XRPL kit wallet", () => {
  it("Wallet without per-call payment", async () => {
    const option = testnetOption();
    const challenge = {
      x402Version: 2,
      resource: { url: "https://api.criptonlabs.com/v1/pro/xrpl/payment-readiness" },
      accepts: [option],
    };
    const header = Buffer.from(JSON.stringify(challenge)).toString("base64");
    const fake = new FakeTransport().respond(
      problem("payment-required", 402, { "PAYMENT-REQUIRED": header }),
    );
    const kit = createXrplAgentKit({
      transport: fake.transport,
      tier: "pro",
      // Unreachable local WebSocket: a kit that tried to sign could never reach a ledger.
      wallet: {
        seed: Wallet.generate().seed as string,
        network: "testnet",
        wsUrl: "ws://127.0.0.1:9",
      },
    });

    const error = await kit.data
      .paymentReadiness({
        source: Wallet.generate().classicAddress,
        destination: Wallet.generate().classicAddress,
      })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(CriptonPaymentError);
    expect(error).toMatchObject({ code: "payment-disabled" });
    expect(fake.requests).toHaveLength(1);
    expect(fake.requests[0]?.url).toContain("/v1/pro/xrpl/payment-readiness");
    expect(fake.requests.some((r) => "payment-signature" in r.headers)).toBe(false);
    expect(kit.spent()).toBe("0");
  });

  it("External signer payer", async () => {
    const external = recordingSigner();
    const node = createFakeXrplClientFactory();
    const fake = new FakeTransport()
      .respond(challenge(testnetEntry("0.0121")))
      .respond({ ...paid(), body: feeFixture });
    const created = attempt(() =>
      createXrplAgentKit({
        transport: fake.transport,
        tier: "pro",
        payment: { maxPerCall: "0.05" },
        wallet: signerWallet(external.signer, node.factory),
      }),
    );
    expect(created.error, "creating the kit").toBeUndefined();
    const kit = created.value as XrplAgentKit;

    const result = await kit.data.fee();

    expect(result.data.fee.standard_drops).toBe(feeFixture.fee.standard_drops);
    expect(external.record.transactions, "Payments the signer was asked to sign").toHaveLength(1);
    const asked = external.record.transactions[0] as SubmittableTransaction;
    expect(asked).toMatchObject({ TransactionType: "Payment", Account: external.classicAddress });
    expect(fake.requests).toHaveLength(2);
    const blob = signedTxBlobOf(fake.requests[1]?.headers["payment-signature"]);
    const decoded = decode(blob);
    expect(signingEncodingOf(decoded), "the blob is the Payment the signer was asked to sign").toBe(
      signingEncodingOf({ ...asked }, decoded.SigningPubKey),
    );
    expect(verifySignature(blob), "the blob's signature is valid").toBe(true);
    expect(kit.spent()).toBe("0.0121");
  });

  it("Wallet with both a seed and a signer", () => {
    const seed = Wallet.generate().seed as string;
    // Cast: a wallet with both a seed and a signer is the invalid shape under test.
    const wallet = { seed, signer: recordingSigner().signer } as unknown as KitWallet;

    const { error } = attempt(() => createXrplAgentKit({ tier: "pro", wallet }));

    expect(error).toBeInstanceOf(CriptonValidationError);
    expect(error).toMatchObject({ code: "invalid-input", field: "wallet" });
    expect((error as Error).message).not.toContain(seed);
  });

  it("Signer with an invalid classic address", () => {
    const signer = { ...recordingSigner().signer, classicAddress: "not-an-address" };
    const wallet = signerWallet(signer, createFakeXrplClientFactory().factory);

    const { error } = attempt(() => createXrplAgentKit({ tier: "pro", wallet }));

    expect(error).toBeInstanceOf(CriptonValidationError);
    expect(error).toMatchObject({ code: "invalid-input", field: "wallet.signer" });
  });
});

describe("x402-payment: external signers keep the kit's spend rules", () => {
  it("Session budget exhausted before the external signer", async () => {
    const external = recordingSigner();
    const node = createFakeXrplClientFactory();
    const fake = new FakeTransport()
      .respond(challenge(testnetEntry("0.0121")))
      .respond({ ...paid(), body: feeFixture })
      .respond(challenge(testnetEntry("0.0121")));
    const kit = createXrplAgentKit({
      transport: fake.transport,
      tier: "pro",
      payment: { maxPerCall: "0.05", sessionBudget: "0.02" },
      wallet: { signer: external.signer, network: "testnet", clientFactory: node.factory },
    });
    await expect(kit.data.fee(), "the first paid call").resolves.toBeDefined();
    expect(kit.spent(), "spent after the first paid call").toBe("0.0121");

    const second = kit.data.fee();

    await expect(second, "the second paid call").rejects.toBeInstanceOf(CriptonPaymentError);
    await expect(second).rejects.toMatchObject({ code: "payment-budget-exhausted" });
    expect(external.record.transactions, "Payments the signer was asked to sign").toHaveLength(1);
  });

  it("External signer without a cap signs nothing", async () => {
    const external = recordingSigner();
    const node = createFakeXrplClientFactory();
    const fake = new FakeTransport().respond(challenge(testnetEntry("0.0121")));
    const kit = createXrplAgentKit({
      transport: fake.transport,
      tier: "pro",
      wallet: { signer: external.signer, network: "testnet", clientFactory: node.factory },
    });

    const call = kit.data.fee();

    await expect(call, "the per-call route").rejects.toBeInstanceOf(CriptonPaymentError);
    await expect(call).rejects.toMatchObject({ code: "payment-disabled" });
    expect(external.record.transactions, "Payments the signer was asked to sign").toHaveLength(0);
  });
});

const feeSchema = z.object({
  fee: z.object({ standard: z.string() }),
  meta: z.object({ stale: z.boolean() }),
});

/** An XRPL testnet payer for `seed` signing on the shared fake factory (it records every signing). */
function testnetClient(seed: string, fake: FakeTransport, events: string[]): ApiClient {
  const wallet = createXrplPayer({
    seed,
    network: "testnet",
    clientFactory: createFakeXrplClientFactory({ events }).factory,
  });
  return new ApiClient(XRPL_DESCRIPTOR, {
    tier: "pro",
    transport: fake.transport,
    wallet,
    payment: { maxPerCall: "0.05" },
  });
}

/** An XRPL testnet payer over an external `signer` on its own fake node recording into `events`. */
function signerClient(signer: ClientXrplSigner, fake: FakeTransport, events: string[]): ApiClient {
  const config: XrplPayerConfig = {
    signer,
    network: "testnet",
    clientFactory: createFakeXrplClientFactory({ events }).factory,
  };
  return new ApiClient(XRPL_DESCRIPTOR, {
    tier: "pro",
    transport: fake.transport,
    wallet: createXrplPayer(config),
    payment: { maxPerCall: "0.05" },
  });
}

const payFee = (client: ApiClient) => client.request({ route: "fee", schema: feeSchema });

/** One macrotask turn: every continuation that can run without the pending paid retry has run. */
const nextTurn = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Two 402 challenges, then a first paid retry that stays pending, then an answer for the second. */
function twoChallengesFirstRetryPending(fake: FakeTransport) {
  fake.respond(challenge(testnetOption())).respond(challenge(testnetOption()));
  const firstRetry = fake.defer();
  fake.respond(paid());
  return firstRetry;
}

describe("XRPL payments of one account", () => {
  it("Two kits of one account pay one at a time", async () => {
    const seed = Wallet.generate().seed as string;
    const events: string[] = [];
    const fake = new FakeTransport();
    const firstRetry = twoChallengesFirstRetryPending(fake);
    const kitA = testnetClient(seed, fake, events);
    const kitB = testnetClient(seed, fake, events);

    const calls = Promise.allSettled([payFee(kitA), payFee(kitB)]);
    await firstRetry.reached;
    await nextTurn();
    expect(events, "only the first payment is signed while its paid retry is pending").toEqual([
      "sign",
    ]);
    events.push("release");
    firstRetry.release(paid());
    const results = await calls;

    expect(events).toEqual(["sign", "release", "sign"]);
    expect(results.map((r) => r.status)).toEqual(["fulfilled", "fulfilled"]);
  });

  it("A kit created after another kit's payments finished still pays one at a time", async () => {
    const seed = Wallet.generate().seed as string;
    const events: string[] = [];
    const fake = new FakeTransport().respond(challenge(testnetOption())).respond(paid());
    const kitA = testnetClient(seed, fake, events);
    await payFee(kitA);
    const kitB = testnetClient(seed, fake, events);
    events.length = 0;
    const firstRetry = twoChallengesFirstRetryPending(fake);

    const calls = Promise.allSettled([payFee(kitA), payFee(kitB)]);
    await firstRetry.reached;
    await nextTurn();
    expect(events, "only the first payment is signed while its paid retry is pending").toEqual([
      "sign",
    ]);
    events.push("release");
    firstRetry.release(paid());
    const results = await calls;

    expect(events).toEqual(["sign", "release", "sign"]);
    expect(results.map((r) => r.status)).toEqual(["fulfilled", "fulfilled"]);
  });

  it("Different accounts pay independently", async () => {
    const events: string[] = [];
    const fake = new FakeTransport();
    const firstRetry = twoChallengesFirstRetryPending(fake);
    const kitA = testnetClient(Wallet.generate().seed as string, fake, events);
    const kitB = testnetClient(Wallet.generate().seed as string, fake, events);

    const calls = Promise.allSettled([payFee(kitA), payFee(kitB)]);
    await firstRetry.reached;
    await nextTurn();
    expect(events, "the second payment is signed without waiting").toEqual(["sign", "sign"]);
    firstRetry.release(paid());
    const results = await calls;

    expect(results.map((r) => r.status)).toEqual(["fulfilled", "fulfilled"]);
  });

  it("External signer shares the line of a seed wallet of the same account", async () => {
    const seed = Wallet.generate().seed as string;
    const events: string[] = [];
    const fake = new FakeTransport();
    const firstRetry = twoChallengesFirstRetryPending(fake);
    const kitA = testnetClient(seed, fake, events);
    const external = recordingSigner(Wallet.fromSeed(seed));
    const created = attempt(() => signerClient(external.signer, fake, events));
    expect(created.error, "creating the external signer kit").toBeUndefined();
    const kitB = created.value as ApiClient;

    const calls = Promise.allSettled([payFee(kitA), payFee(kitB)]);
    await firstRetry.reached;
    await nextTurn();
    expect(events, "only the first payment is signed while its paid retry is pending").toEqual([
      "sign",
    ]);
    events.push("release");
    firstRetry.release(paid());
    const results = await calls;

    expect(events).toEqual(["sign", "release", "sign"]);
    expect(results.map((r) => r.status)).toEqual(["fulfilled", "fulfilled"]);
  });

  it("Payment busy after the wait limit", async () => {
    vi.useFakeTimers();
    try {
      const events: string[] = [];
      const fake = new FakeTransport();
      const firstRetry = twoChallengesFirstRetryPending(fake);
      const kit = testnetClient(Wallet.generate().seed as string, fake, events);

      const calls = Promise.allSettled([payFee(kit), payFee(kit)]);
      await firstRetry.reached;
      await vi.advanceTimersByTimeAsync(20_000);

      firstRetry.release(paid());
      const results = await calls;
      const rejected = results.filter((r) => r.status === "rejected");
      expect(rejected, "the waiting call fails once the wait limit passed").toHaveLength(1);
      const error = (rejected[0] as PromiseRejectedResult).reason;
      expect(error).toBeInstanceOf(CriptonPaymentError);
      expect(error).toMatchObject({ code: "payment-busy" });
      expect(events, "the second payment is never signed").toEqual(["sign"]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("xrpl-agent-tools: XRPL secure node URL", () => {
  it("Cleartext XRPL node URL in code refused", () => {
    const { error } = attempt(() =>
      createXrplAgentKit({
        wallet: { seed: Wallet.generate().seed as string, wsUrl: "ws://xrpl.example.com:51233" },
      }),
    );

    expect(error, "the error creating the kit").toBeInstanceOf(CriptonValidationError);
    expect(error).toMatchObject({ code: "invalid-input", field: "wallet.wsUrl" });
  });

  it("Local XRPL node over ws", () => {
    const { error } = attempt(() =>
      createXrplAgentKit({
        wallet: { seed: Wallet.generate().seed as string, wsUrl: "ws://127.0.0.1:6006" },
      }),
    );

    expect(error, "the error creating the kit").toBeUndefined();
  });
});

describe("x402-payment: signing refusals are reported as such", () => {
  it("XRPL remote signer failure is a signing error", async () => {
    expect(typeof core.CriptonSigningError, "CriptonSigningError is exported").toBe("function");
    const account = Wallet.generate(ECDSA.secp256k1);
    const signer = createXrplRemoteSigner({
      classicAddress: account.classicAddress,
      publicKey: account.publicKey,
      signForSigning: async () => {
        throw new Error("vendor-detail-1234");
      },
    });
    const fake = new FakeTransport().respond(challenge(testnetEntry("0.0121")));
    const kit = createXrplAgentKit({
      transport: fake.transport,
      tier: "pro",
      payment: { maxPerCall: "0.05" },
      wallet: signerWallet(signer, createFakeXrplClientFactory().factory),
    });

    const error = await kit.data.fee().then(
      () => undefined,
      (e: unknown) => e,
    );

    expect(error, "the paid call's error").toBeInstanceOf(core.CriptonSigningError);
    expect(error).toMatchObject({ code: "signing-refused" });
    expect(String((error as Error | undefined)?.message)).not.toContain("vendor-detail-1234");
    expect(JSON.stringify(error)).not.toContain("vendor-detail-1234");
    expect((error as Error).cause).toBeUndefined();
    expect(fake.requests, "exactly one request").toHaveLength(1);
  });
});

describe("x402-payment: signing refusals are reported as such (guard)", () => {
  it("XRPL guard refusal is a signing error", async () => {
    expect(typeof core.CriptonSigningError, "CriptonSigningError is exported").toBe("function");
    const external = addedFieldSigner();
    const fake = new FakeTransport().respond(challenge(testnetEntry("0.0121")));
    const kit = createXrplAgentKit({
      transport: fake.transport,
      tier: "pro",
      payment: { maxPerCall: "0.05" },
      wallet: signerWallet(external.signer, createFakeXrplClientFactory().factory),
    });

    const error = await kit.data.fee().then(
      () => undefined,
      (e: unknown) => e,
    );

    expect(error, "the paid call's error").toBeInstanceOf(core.CriptonSigningError);
    expect(error).toMatchObject({ code: "signing-refused" });
    expect((error as Error).cause).toBeUndefined();
    expect(fake.requests, "exactly one request").toHaveLength(1);
  });
});

/** A testnet seed wallet on `clientFactory`, with `maxFeeDrops` when given. */
function seedWallet(clientFactory: XrplClientFactory, maxFeeDrops?: string): KitWallet {
  const seed = Wallet.generate().seed as string;
  const fee = maxFeeDrops === undefined ? {} : { maxFeeDrops };
  return { seed, network: "testnet", clientFactory, ...fee };
}

/** A testnet `pro` kit paying per call (`maxPerCall` `0.05`) from `wallet` over `fake`. */
function perCallKit(fake: FakeTransport, wallet: KitWallet, sessionBudget?: string): XrplAgentKit {
  const budget = sessionBudget === undefined ? {} : { sessionBudget };
  return createXrplAgentKit({
    transport: fake.transport,
    tier: "pro",
    payment: { maxPerCall: "0.05", ...budget },
    wallet,
  });
}

/** One 402 with a testnet RLUSD entry of `0.0121`, then a paid 200 (reached only if a kit pays). */
function challengeThenPaid(): FakeTransport {
  return new FakeTransport()
    .respond(challenge(testnetEntry("0.0121")))
    .respond({ ...paid(), body: feeFixture });
}

/** What the paid call rejected with; undefined when it resolved. */
async function rejectionOf(call: Promise<unknown>): Promise<unknown> {
  return call.then(
    () => undefined,
    (e: unknown) => e,
  );
}

function expectFeeOverCap(error: unknown): void {
  expect(error, "the paid call's error").toBeInstanceOf(core.CriptonPaymentError);
  expect(error).toMatchObject({ code: "fee-over-cap" });
}

describe("xrpl-payment-option: XRPL payment network fee cap", () => {
  it("Payment fee above the cap signs nothing", async () => {
    // The factory reads `options.fee` on each autofill, so the following call can lower it.
    const nodeOptions: FakeNodeOptions = { fee: "101" };
    const node = createFakeXrplClientFactory(nodeOptions);
    const fake = new FakeTransport().respond(challenge(testnetEntry("0.0121")));
    const kit = perCallKit(fake, seedWallet(node.factory, "100"), "0.0121");

    const error = await rejectionOf(kit.data.fee());

    expectFeeOverCap(error);
    expect((error as CriptonPaymentError).reason, "the error's reason").toBeUndefined();
    expect((error as CriptonPaymentError).options, "the error's options").toEqual([]);
    expect(
      new core.CriptonToolError(error).json.details?.untrustedApiText,
      "the tool JSON's mark",
    ).toBeUndefined();
    expect(fake.requests, "exactly one request").toHaveLength(1);
    expect(kit.spent(), "the session spend").toBe("0");

    nodeOptions.fee = "12";
    fake.respond(challenge(testnetEntry("0.0121"))).respond({ ...paid(), body: feeFixture });
    await expect(kit.data.fee(), "the following paid call").resolves.toBeDefined();
    const blob = signedTxBlobOf(fake.requests.at(-1)?.headers["payment-signature"]);
    expect(decode(blob).Fee, "the following Payment's Fee").toBe("12");
    expect(kit.spent(), "the session spend after the following call").toBe("0.0121");
  });

  it("Payment fee cap above the default", async () => {
    const node = createFakeXrplClientFactory({ fee: "15000" });
    const fake = challengeThenPaid();
    const kit = perCallKit(fake, seedWallet(node.factory, "20000"));

    const result = await kit.data.fee();

    expect(result.data.fee.standard_drops).toBe(feeFixture.fee.standard_drops);
    expect(fake.requests).toHaveLength(2);
    const blob = signedTxBlobOf(fake.requests[1]?.headers["payment-signature"]);
    expect(decode(blob).Fee, "the signed Payment's Fee").toBe("15000");
  });

  it("External signer payment fee above the default cap", async () => {
    const external = recordingSigner();
    const node = createFakeXrplClientFactory({ fee: "10001" });
    const fake = challengeThenPaid();
    const kit = perCallKit(fake, signerWallet(external.signer, node.factory));

    const error = await rejectionOf(kit.data.fee());

    expectFeeOverCap(error);
    expect(external.record.transactions, "Payments the signer was asked to sign").toHaveLength(0);
    expect(fake.requests, "exactly one request").toHaveLength(1);
    expect(kit.spent(), "the session spend").toBe("0");
  });

  it("Payment fee at the default cap", async () => {
    const node = createFakeXrplClientFactory({ fee: "10000" });
    const fake = challengeThenPaid();
    const kit = perCallKit(fake, seedWallet(node.factory));

    const result = await kit.data.fee();

    expect(result.data.fee.standard_drops).toBe(feeFixture.fee.standard_drops);
    expect(fake.requests).toHaveLength(2);
    const blob = signedTxBlobOf(fake.requests[1]?.headers["payment-signature"]);
    expect(decode(blob).Fee, "the signed Payment's Fee").toBe("10000");
    expect(kit.spent(), "the session spend").toBe("0.0121");
  });

  it("Payment fee cap that is not integer drops", () => {
    const wallet = seedWallet(createFakeXrplClientFactory().factory, "1.5");

    const { error } = attempt(() => createXrplAgentKit({ tier: "pro", wallet }));

    expect(error, "the error creating the kit").toBeInstanceOf(CriptonValidationError);
    expect(error).toMatchObject({ code: "invalid-input", field: "wallet.maxFeeDrops" });
  });
});

describe("x402-payment: signing refusals are reported as such (unreadable answer)", () => {
  it("XRPL signer answer that throws when read is a signing error", async () => {
    expect(typeof core.CriptonSigningError, "CriptonSigningError is exported").toBe("function");
    const external = throwingGetterSigner("vendor-detail-1234");
    const fake = challengeThenPaid();
    const kit = perCallKit(
      fake,
      signerWallet(external.signer, createFakeXrplClientFactory().factory),
    );

    const error = await rejectionOf(kit.data.fee());

    expect(error, "the paid call's error").toBeInstanceOf(core.CriptonSigningError);
    expect(error).toMatchObject({ code: "signing-refused" });
    expect((error as Error).cause, "the error's cause").toBeUndefined();
    expect(String((error as Error).message)).not.toContain("vendor-detail-1234");
    expect(JSON.stringify(error)).not.toContain("vendor-detail-1234");
    expect(fake.requests, "exactly one request").toHaveLength(1);
    expect(kit.spent(), "the session spend").toBe("0");
  });
});

/** What a per-call kit whose signer answers `blob` raised, with its transport and the kit. */
async function fixedBlobRefusal(blob: string) {
  const external = fixedBlobSigner(blob);
  const fake = challengeThenPaid();
  const kit = perCallKit(
    fake,
    signerWallet(external.signer, createFakeXrplClientFactory().factory),
  );
  const error = await rejectionOf(kit.data.fee());
  return { error, fake, kit };
}

describe("xrpl-payment-option: XRPL signed blob length is capped", () => {
  it("XRPL signer blob that is too long is refused", async () => {
    const blob = "ab".repeat(4097);
    expect(blob, "the signer's blob").toHaveLength(8194);

    const { error, fake, kit } = await fixedBlobRefusal(blob);

    expect(error, "the paid call's error").toBeInstanceOf(core.CriptonSigningError);
    expect(error).toMatchObject({ code: "signing-refused" });
    expect((error as Error).cause, "the error's cause").toBeUndefined();
    expect(String((error as Error).message)).toContain("a blob that is too long");
    expect(fake.requests, "exactly one request").toHaveLength(1);
    expect(kit.spent(), "the session spend").toBe("0");

    const odd = `${"ab".repeat(4096)}a`;
    expect(odd, "the odd-length blob").toHaveLength(8193);
    const oddRefusal = await fixedBlobRefusal(odd);
    expect(oddRefusal.error, "the odd-length blob's error").toBeInstanceOf(
      core.CriptonSigningError,
    );
    expect(oddRefusal.error).toMatchObject({ code: "signing-refused" });
    expect((oddRefusal.error as Error).cause, "the odd-length error's cause").toBeUndefined();
    expect(String((oddRefusal.error as Error).message), "length checked before hex").toContain(
      "a blob that is too long",
    );
    expect(oddRefusal.fake.requests, "exactly one request").toHaveLength(1);
    expect(oddRefusal.kit.spent(), "the session spend").toBe("0");
  });

  it("XRPL signer blob at the length cap is checked as a blob", async () => {
    const blob = "ab".repeat(4096);
    expect(blob, "the signer's blob").toHaveLength(8192);

    const { error, fake, kit } = await fixedBlobRefusal(blob);

    expect(error, "the paid call's error").toBeInstanceOf(core.CriptonSigningError);
    expect(error).toMatchObject({ code: "signing-refused" });
    expect((error as Error).cause, "the error's cause").toBeUndefined();
    expect(String((error as Error).message)).toContain("a blob that does not decode");
    expect(String((error as Error).message)).not.toContain("too long");
    expect(fake.requests, "exactly one request").toHaveLength(1);
    expect(kit.spent(), "the session spend").toBe("0");
  });
});
