import { CriptonValidationError, type PaymentOption } from "@criptonlabs/agent-apis-core";
import {
  address,
  getBase64Encoder,
  getCompiledTransactionMessageDecoder,
  getPublicKeyFromAddress,
  getTransactionDecoder,
  verifySignature,
  type Transaction,
  type TransactionPartialSigner,
} from "@solana/kit";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { FakeTransport } from "../../../../core/tests/support/fake-transport.js";
import { challenge } from "../../../../core/tests/support/x402-fixtures.js";
import {
  createSolanaAgentKit,
  createSolanaPayer,
  type SolanaAgentKit,
  type SolanaKitConfig,
  type SolanaPayerConfig,
} from "../../../src/index.js";
import readinessFixture from "../../fixtures/responses/transfer-readiness-spl.json" with { type: "json" };
import {
  compositeSigner,
  emptySigner,
  extraSignatureSigner,
  inPlaceAlteringSigner,
  transactionOnlySigner,
  wrongSignatureSigner,
  type FakeExternalSigner,
} from "../../support/fake-external-solana-signer.js";
import { startFakeSolanaRpc, type FakeSolanaRpc } from "../../support/fake-solana-rpc.js";
import { throwawayAddress, throwawayKey } from "../../support/keys.js";

const DEVNET = "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1";
const DEVNET_USDC = "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU";
const RESOURCE_URL = "https://api.criptonlabs.com/v1/pro/solana/transfer-readiness";

type KitWallet = NonNullable<SolanaKitConfig["wallet"]>;

/** A devnet USDC entry; its fee payer and `payTo` are fresh addresses nobody keeps the key of. */
function usdcOption(amount = "14520"): PaymentOption {
  return {
    scheme: "exact",
    network: DEVNET,
    asset: DEVNET_USDC,
    amount,
    payTo: throwawayAddress(),
    maxTimeoutSeconds: 60,
    extra: { feePayer: throwawayAddress() },
  };
}

function required(option: PaymentOption): unknown {
  return { x402Version: 2, resource: { url: RESOURCE_URL }, accepts: [option] };
}

function feePayerOf(option: PaymentOption): string {
  return option.extra?.["feePayer"] as string;
}

/** The paid `transfer-readiness` answer: a settled `PAYMENT-RESPONSE` and a valid readiness body. */
function paidReadiness() {
  const settle = { success: true, transaction: "5".repeat(88), network: DEVNET, payer: "x" };
  return {
    status: 200,
    headers: { "PAYMENT-RESPONSE": Buffer.from(JSON.stringify(settle)).toString("base64") },
    body: readinessFixture,
  };
}

/** The signer form's optional version restriction, as given. */
interface VersionRestriction {
  transactionVersions?: NonNullable<SolanaPayerConfig["transactionVersions"]>;
}

/** A devnet USDC payer configuration with an external `signer`. */
function signerPayerConfig(
  signer: TransactionPartialSigner,
  restriction: VersionRestriction = {},
): SolanaPayerConfig {
  return { signer, network: "devnet", asset: "USDC", rpcUrl: rpc.url, ...restriction };
}

/** A devnet kit wallet with an external `signer`. */
function signerWallet(
  signer: TransactionPartialSigner,
  restriction: VersionRestriction = {},
): KitWallet {
  return { signer, network: "devnet", rpcUrl: rpc.url, ...restriction };
}

/** Signs `option` with a devnet USDC payer over the external signer; resolves to `PAYMENT-SIGNATURE`. */
async function signWithPayer(
  signer: TransactionPartialSigner,
  option: PaymentOption,
  restriction: VersionRestriction = {},
): Promise<string | undefined> {
  const payer = createSolanaPayer(signerPayerConfig(signer, restriction));
  const headers = await payer.createPaymentHeaders(required(option), option);
  return headers["PAYMENT-SIGNATURE"];
}

/** The transaction of a `PAYMENT-SIGNATURE` header, decoded with Kit's decoders. */
function decodedTransaction(header: string | undefined): Transaction {
  const payload = JSON.parse(Buffer.from(header ?? "", "base64").toString("utf8"));
  return getTransactionDecoder().decode(getBase64Encoder().encode(payload.payload.transaction));
}

/** The version of `tx`'s compiled message. */
function versionOf(tx: Transaction): number | "legacy" {
  return getCompiledTransactionMessageDecoder().decode(tx.messageBytes).version;
}

/** A devnet USDC entry whose `extra.transactionVersions` is `versions`. */
function versionedOption(versions: readonly number[]): PaymentOption {
  const option = usdcOption();
  return { ...option, extra: { ...option.extra, transactionVersions: [...versions] } };
}

/** What `create` threw; `undefined` when it returned. */
function creationError(create: () => unknown): unknown {
  try {
    create();
  } catch (error) {
    return error;
  }
  return undefined;
}

/** What creating a devnet kit over a transaction-only signer with `transactionVersions` threw. */
function creationErrorWith(transactionVersions: unknown): unknown {
  // Cast: the restriction under test may be of an invalid shape, which the wallet type rejects.
  const restriction = { transactionVersions } as VersionRestriction;
  const wallet = signerWallet(transactionOnlySigner().signer, restriction);
  return creationError(() => createSolanaAgentKit({ tier: "pro", wallet }));
}

/** Whether `tx` carries a valid signature of `signer` over its message bytes. */
async function hasValidSignature(tx: Transaction, signer: string): Promise<boolean> {
  const signature = tx.signatures[address(signer)];
  if (signature === null || signature === undefined) return false;
  const publicKey = await getPublicKeyFromAddress(address(signer));
  return verifySignature(publicKey, signature, tx.messageBytes);
}

interface PaidCallOutcome {
  /** What the call rejected with; `undefined` when it resolved. */
  error: unknown;
  /** Requests the kit sent. */
  requests: number;
  /** The kit's session spend; `undefined` when the kit was not created. */
  spent: string | undefined;
}

/** One paid readiness call through a devnet pro kit with `maxPerCall` 0.05 over the external signer. */
async function paidCallThrough(signer: TransactionPartialSigner): Promise<PaidCallOutcome> {
  const fake = new FakeTransport().respond(challenge(usdcOption())).respond(paidReadiness());
  const state: { kit?: SolanaAgentKit } = {};
  const call = async () => {
    state.kit = createSolanaAgentKit({
      transport: fake.transport,
      tier: "pro",
      payment: { maxPerCall: "0.05" },
      wallet: signerWallet(signer),
    });
    await state.kit.data.transferReadiness({
      source: readinessFixture.source,
      destination: readinessFixture.destination,
      mint: readinessFixture.mint,
      amount: readinessFixture.amount,
    });
  };
  const error = await call().then(
    () => undefined,
    (e: unknown) => e,
  );
  return { error, requests: fake.requests.length, spent: state.kit?.spent() };
}

async function expectRefusedBeforeSending(
  external: FakeExternalSigner<TransactionPartialSigner>,
): Promise<void> {
  const outcome = await paidCallThrough(external.signer);

  expect(outcome.error, "the call rejects").toBeInstanceOf(Error);
  expect(outcome.requests, "requests sent").toBe(1);
  expect(outcome.spent, "session spend").toBe("0");
  expect(external.record.transactions, "transactions the signer was asked to sign").toHaveLength(1);
}

let rpc: FakeSolanaRpc;

beforeAll(async () => {
  rpc = await startFakeSolanaRpc();
});

afterAll(async () => {
  await rpc.stop();
});

describe("External Solana signers are guarded", () => {
  it("Composite signer used only as a partial signer", async () => {
    const external = compositeSigner();
    const option = usdcOption();

    const signing = signWithPayer(external.signer, option);

    await expect(signing, "the payment is signed").resolves.toBeTypeOf("string");
    expect(external.record.transactionCalls, "signTransactions calls").toBe(1);
    expect(external.record.modifyCalls, "modifyAndSignTransactions calls").toBe(0);
  });

  it("Signature of another address dropped", async () => {
    const option = usdcOption();
    const feePayer = feePayerOf(option);
    const external = extraSignatureSigner(feePayer);

    const signing = signWithPayer(external.signer, option);

    await expect(signing, "the payment is signed").resolves.toBeTypeOf("string");
    const tx = decodedTransaction(await signing);
    await expect(hasValidSignature(tx, external.address), "the signer's signature").resolves.toBe(
      true,
    );
    expect(tx.signatures[address(feePayer)], "the fee payer's signature").toBeNull();
  });

  it("Invalid external signature refused before sending", async () => {
    await expectRefusedBeforeSending(wrongSignatureSigner());
  });

  it("Missing external signature refused before sending", async () => {
    await expectRefusedBeforeSending(emptySigner());
  });

  it("Signer that alters the message bytes in place refused before sending", async () => {
    await expectRefusedBeforeSending(inPlaceAlteringSigner());
  });
});

describe("Transaction versions of an external Solana signer", () => {
  it("Signer restricted to version 0", async () => {
    const external = transactionOnlySigner();
    const option = versionedOption([0, 1]);

    const signing = signWithPayer(external.signer, option, { transactionVersions: [0] });

    await expect(signing, "the payment is signed").resolves.toBeTypeOf("string");
    expect(versionOf(decodedTransaction(await signing)), "the signed transaction version").toBe(0);
  });

  it("Signer without a version restriction", async () => {
    const external = transactionOnlySigner();
    const option = versionedOption([0, 1]);

    const signing = signWithPayer(external.signer, option);

    await expect(signing, "the payment is signed").resolves.toBeTypeOf("string");
    expect(versionOf(decodedTransaction(await signing)), "the signed transaction version").toBe(1);
  });

  it("No common transaction version", async () => {
    const external = transactionOnlySigner();
    const option = versionedOption([1]);

    const signing = signWithPayer(external.signer, option, { transactionVersions: [0] });

    await expect(signing, "the signing rejects").rejects.toThrow(/unsupported_transaction_version/);
    expect(external.record.transactionCalls, "signTransactions calls").toBe(0);
  });

  it("Invalid transaction version restriction", () => {
    // `new Array(1)` is the sparse list `[,]`: length 1, its only slot a hole, not a version.
    const invalid: readonly unknown[] = [[], [2], [0, 0], new Array<unknown>(1)];

    const outcomes = invalid.map((transactionVersions) => {
      const error = creationErrorWith(transactionVersions);
      return {
        transactionVersions,
        validationError: error instanceof CriptonValidationError,
        error,
      };
    });

    expect(outcomes, "creation outcome per restriction").toMatchObject(
      invalid.map((transactionVersions) => ({
        transactionVersions,
        validationError: true,
        error: { code: "invalid-input", field: "wallet.transactionVersions" },
      })),
    );
  });

  it("Transaction versions on a key wallet", () => {
    const key = throwawayKey().base58;
    // A key wallet's type forbids `transactionVersions`; cast to give it one anyway.
    const wallet = { key, network: "devnet", transactionVersions: [0] } as unknown as KitWallet;

    const error = creationError(() => createSolanaAgentKit({ tier: "pro", wallet }));

    expect(error, "the creation error").toBeInstanceOf(CriptonValidationError);
    expect(error, "the creation error fields").toMatchObject({
      code: "invalid-input",
      field: "wallet.transactionVersions",
    });
    expect((error as Error).message, "the message").not.toContain(key);
  });
});
