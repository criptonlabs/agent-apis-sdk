import {
  ApiClient,
  CriptonPaymentError,
  CriptonValidationError,
  type PaymentOption,
} from "@criptonlabs/agent-apis-core";
import * as core from "@criptonlabs/agent-apis-core";
import {
  findAssociatedTokenPda,
  getTransferCheckedInstructionDataDecoder,
  TOKEN_PROGRAM_ADDRESS,
  TRANSFER_CHECKED_DISCRIMINATOR,
} from "@solana-program/token";
import {
  address,
  getBase64Encoder,
  getCompiledTransactionMessageDecoder,
  getPublicKeyFromAddress,
  getTransactionDecoder,
  verifySignature,
  type CompiledTransactionMessage,
  type V1CompiledTransactionMessage,
} from "@solana/kit";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { z } from "zod";
import recorded038 from "../../../../core/tests/fixtures/challenge-slippage-038.json" with { type: "json" };
import recorded from "../../../../core/tests/fixtures/challenge-slippage-three-facilitators.json" with { type: "json" };
import { FakeTransport } from "../../../../core/tests/support/fake-transport.js";
import { challenge, problem } from "../../../../core/tests/support/x402-fixtures.js";
import {
  createSolanaAgentKit,
  type SolanaExternalSigner,
  type SolanaKitConfig,
} from "../../../src/index.js";
import { createSolanaPayer } from "../../../src/infrastructure/x402/solana-payer.js";
import {
  FAKE_BLOCKHASH,
  startFakeSolanaRpc,
  type FakeSolanaRpc,
} from "../../support/fake-solana-rpc.js";
import {
  impossibleLengthSigner,
  modifyingOnlySigner,
  otherBytesSigner,
  ownSigningErrorDictionarySigner,
  prototypeHidingDictionarySigner,
  recordingSigner,
  rejectingSigner,
  throwingDictionarySigner,
  throwingListSigner,
  undefinedAnswerSigner,
  wrongLengthSigner,
  wrongSignatureSigner,
} from "../../support/fake-external-solana-signer.js";
import readinessFixture from "../../fixtures/responses/transfer-readiness-spl.json" with { type: "json" };
import { throwawayAddress, throwawayKey, toBase58 } from "../../support/keys.js";

const DEVNET = "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1";
const MAINNET = "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp";
const DEVNET_USDC = "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU";
const RESOURCE_URL = "https://api.criptonlabs.com/v1/pro/solana/transfer-readiness";

const descriptor = { network: "solana", productToken: "agent-apis-solana/0.0.0" };
const anyBody = z.unknown();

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

function paid(network = DEVNET) {
  const settle = { success: true, transaction: "5".repeat(88), network, payer: "x" };
  return {
    status: 200,
    headers: { "PAYMENT-RESPONSE": Buffer.from(JSON.stringify(settle)).toString("base64") },
    body: { ok: true },
  };
}

interface DecodedPayment {
  payload: { accepted: unknown; payload: { transaction: string } };
  feePayer: string | undefined;
  signers: Record<string, boolean>;
  blockhash: string;
  version: number | "legacy";
}

function decodePayment(header: string | undefined): DecodedPayment {
  const payload = JSON.parse(Buffer.from(header ?? "", "base64").toString("utf8"));
  const wire = getBase64Encoder().encode(payload.payload.transaction);
  const tx = getTransactionDecoder().decode(wire);
  const message = getCompiledTransactionMessageDecoder().decode(tx.messageBytes);
  const signers = Object.fromEntries(
    Object.entries(tx.signatures).map(([signer, signature]) => [signer, signature !== null]),
  );
  return {
    payload,
    feePayer: message.staticAccounts[0],
    signers,
    blockhash: message.lifetimeToken,
    version: message.version,
  };
}

interface RecordedChallenge {
  resource: unknown;
  accepts: PaymentOption[];
  extensions: Record<string, unknown>;
}

interface RecordedFixture {
  headers: { "payment-required": string };
}

/** The recorded `/v1/pro/xrpl/slippage` challenge, decoded from its `PAYMENT-REQUIRED` as the core does. */
function recordedChallenge(fixture: RecordedFixture = recorded): RecordedChallenge {
  const header = fixture.headers["payment-required"];
  return JSON.parse(Buffer.from(header, "base64").toString("utf8"));
}

/** The USDC entry with `extra.transactionVersions` set to `versions` (absent when `undefined`). */
function versionedOption(versions?: readonly number[]): PaymentOption {
  const option = usdcOption();
  if (versions === undefined) return option;
  return { ...option, extra: { ...option.extra, transactionVersions: [...versions] } };
}

async function signDevnet(option: PaymentOption): Promise<string | undefined> {
  const payer = createSolanaPayer({
    key: throwawayKey().base58,
    network: "devnet",
    rpcUrl: rpc.url,
  });
  const headers = await payer.createPaymentHeaders(required(option), option);
  return headers["PAYMENT-SIGNATURE"];
}

async function signedVersion(versions?: readonly number[]): Promise<number | "legacy"> {
  return decodePayment(await signDevnet(versionedOption(versions))).version;
}

interface SignedTransaction {
  wire: Uint8Array;
  signatures: Readonly<Record<string, unknown>>;
  message: CompiledTransactionMessage;
}

function decodeSigned(header: string | undefined): SignedTransaction {
  const payload = JSON.parse(Buffer.from(header ?? "", "base64").toString("utf8"));
  const wire = new Uint8Array(getBase64Encoder().encode(payload.payload.transaction));
  const tx = getTransactionDecoder().decode(wire);
  const message = getCompiledTransactionMessageDecoder().decode(tx.messageBytes);
  return { wire, signatures: tx.signatures, message };
}

// The API's version 1 precheck bounds.
const COMPUTE_BUDGET_PROGRAM = "ComputeBudget111111111111111111111111111111";
const MEMO_PROGRAM = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";
const PRIORITY_FEE_BITS = 0b11;
const COMPUTE_UNIT_LIMIT_BIT = 0b100;
const LOADED_ACCOUNTS_DATA_SIZE_LIMIT_BIT = 0b1000;
const KNOWN_BITS = 0b1111;
const MAX_COMPUTE_UNIT_LIMIT = 400_000n;
const MAX_PRIORITY_FEE_LAMPORTS = 2_000n;
const MAX_MICROLAMPORTS_PER_UNIT = 5_000_000n;
const MAX_V1_WIRE_BYTES = 4096;

function expectConfigMask(mask: number): void {
  expect([0, PRIORITY_FEE_BITS], "priority-fee bits both set or both clear").toContain(
    mask & PRIORITY_FEE_BITS,
  );
  expect(mask & COMPUTE_UNIT_LIMIT_BIT, "compute-unit-limit bit").toBe(COMPUTE_UNIT_LIMIT_BIT);
  expect(mask & LOADED_ACCOUNTS_DATA_SIZE_LIMIT_BIT, "loaded-accounts-data-size-limit bit").toBe(
    LOADED_ACCOUNTS_DATA_SIZE_LIMIT_BIT,
  );
  expect(mask & ~KNOWN_BITS, "heap-size bit and every higher bit").toBe(0);
}

interface V1Budget {
  lamports: bigint;
  units: bigint;
}

/** Config values follow their mask bits: priority fee (bits 0-1, u64), then compute-unit limit (bit 2, u32). */
function v1Budget(message: V1CompiledTransactionMessage): V1Budget {
  const hasFee = (message.configMask & PRIORITY_FEE_BITS) === PRIORITY_FEE_BITS;
  const lamports = hasFee ? configValue(message, 0, "u64", "priority fee") : 0n;
  const units = configValue(message, hasFee ? 1 : 0, "u32", "compute-unit limit");
  return { lamports, units };
}

function configValue(
  message: V1CompiledTransactionMessage,
  index: number,
  kind: "u32" | "u64",
  name: string,
): bigint {
  const value = message.configValues[index];
  expect(value?.kind, `${name} value`).toBe(kind);
  return BigInt(value?.value ?? -1);
}

function expectBudgetWithinPrecheck(message: V1CompiledTransactionMessage): void {
  const { lamports, units } = v1Budget(message);
  expect(units, "compute-unit limit").toBeGreaterThan(0n);
  expect(units, "compute-unit limit").toBeLessThanOrEqual(MAX_COMPUTE_UNIT_LIMIT);
  expect(lamports, "priority fee in lamports").toBeLessThanOrEqual(MAX_PRIORITY_FEE_LAMPORTS);
  expect(lamports * 1_000_000n, "priority fee per compute unit").toBeLessThanOrEqual(
    MAX_MICROLAMPORTS_PER_UNIT * units,
  );
}

function instructionPrograms(message: V1CompiledTransactionMessage): (string | undefined)[] {
  return message.instructionHeaders.map(
    (header) => message.staticAccounts[header.programAccountIndex],
  );
}

/** Exactly a `TransferChecked` of the entry's amount to its `payTo` token account, then a Memo. */
async function expectTransferThenMemo(
  message: V1CompiledTransactionMessage,
  option: PaymentOption,
): Promise<void> {
  expect(instructionPrograms(message), "instruction programs").toEqual([
    TOKEN_PROGRAM_ADDRESS,
    MEMO_PROGRAM,
  ]);
  const transfer = message.instructionPayloads[0];
  const data = getTransferCheckedInstructionDataDecoder().decode(
    transfer?.instructionData ?? new Uint8Array(),
  );
  expect(data.discriminator, "TransferChecked").toBe(TRANSFER_CHECKED_DISCRIMINATOR);
  expect(data.amount, "transfer amount").toBe(BigInt(option.amount));
  const [destination] = await findAssociatedTokenPda({
    owner: address(option.payTo),
    mint: address(option.asset),
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
  });
  const destinationIndex = transfer?.instructionAccountIndices[2] ?? -1;
  expect(message.staticAccounts[destinationIndex], "transfer destination").toBe(destination);
}

/** Signs the fixture's paid retry through `ApiClient` and returns the decoded `PAYMENT-SIGNATURE`. */
async function paidRetryPayload(
  fixture: typeof recorded038,
  payer: ReturnType<typeof createSolanaPayer>,
): Promise<{ accepted: PaymentOption }> {
  const fake = new FakeTransport().respond(fixture).respond(paid(MAINNET));
  const client = new ApiClient(descriptor, {
    tier: "pro",
    transport: fake.transport,
    wallet: payer,
    payment: { maxPerCall: "0.05" },
  });
  await client.request({ route: "slippage", schema: anyBody });
  const signature = fake.requests.at(-1)?.headers["payment-signature"];
  expect(signature, "the paid retry carries PAYMENT-SIGNATURE").toBeTypeOf("string");
  return JSON.parse(Buffer.from(signature ?? "", "base64").toString("utf8"));
}

function captureError(fn: () => unknown): unknown {
  try {
    fn();
  } catch (error) {
    return error;
  }
  return undefined;
}

function expectKeyRejected(raw: string): void {
  const thrown = captureError(() => createSolanaPayer({ key: raw, network: "devnet" }));
  expect(thrown).toBeInstanceOf(CriptonValidationError);
  const error = thrown as CriptonValidationError;
  expect(error.code).toBe("invalid-input");
  expect(error.field).toBe("key");
  expect(error.message).not.toContain(raw);
}

let rpc: FakeSolanaRpc;

beforeAll(async () => {
  rpc = await startFakeSolanaRpc();
});

afterAll(async () => {
  await rpc.stop();
});

describe("fake solana rpc", () => {
  it("answers getLatestBlockhash and records the method", async () => {
    const response = await fetch(rpc.url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getLatestBlockhash" }),
    });
    const body = (await response.json()) as { result: { value: { blockhash: string } } };
    expect(body.result.value.blockhash).toBe(FAKE_BLOCKHASH);
    expect(rpc.methods).toContain("getLatestBlockhash");
  });

  it("answers unknown methods with a JSON-RPC error", async () => {
    const response = await fetch(rpc.url, {
      method: "POST",
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "sendTransaction" }),
    });
    const body = (await response.json()) as { error?: { code: number } };
    expect(body.error?.code).toBe(-32601);
  });
});

describe("createSolanaPayer", () => {
  it("Base58 key payer", async () => {
    const key = throwawayKey();
    const payer = createSolanaPayer({ key: key.base58, network: "devnet", rpcUrl: rpc.url });
    const option = usdcOption();

    const headers = await payer.createPaymentHeaders(required(option), option);

    const decoded = decodePayment(headers["PAYMENT-SIGNATURE"]);
    expect(decoded.payload.accepted).toEqual(option);
    expect(decoded.feePayer).toBe(option.extra?.["feePayer"]);
    expect(decoded.signers[key.address]).toBe(true);
    expect(decoded.signers[option.extra?.["feePayer"] as string]).toBe(false);
    expect(decoded.blockhash).toBe(FAKE_BLOCKHASH);
  });

  it("JSON array key payer", async () => {
    const key = throwawayKey();
    const option = usdcOption();
    const fromBase58 = createSolanaPayer({ key: key.base58, network: "devnet", rpcUrl: rpc.url });
    const fromJson = createSolanaPayer({ key: key.jsonArray, network: "devnet", rpcUrl: rpc.url });

    const a = decodePayment(
      (await fromBase58.createPaymentHeaders(required(option), option))["PAYMENT-SIGNATURE"],
    );
    const b = decodePayment(
      (await fromJson.createPaymentHeaders(required(option), option))["PAYMENT-SIGNATURE"],
    );

    expect(Object.keys(b.payload)).toEqual(Object.keys(a.payload));
    expect(b.payload.accepted).toEqual(a.payload.accepted);
    expect(b.feePayer).toBe(a.feePayer);
    expect(Object.keys(b.signers).sort()).toEqual(Object.keys(a.signers).sort());
    expect(b.signers[key.address]).toBe(true);
  });

  it("Invalid Solana key", () => {
    const tenBytes = JSON.stringify(Array.from({ length: 10 }, (_, i) => i + 1));
    expectKeyRejected(tenBytes);
  });

  it("rejects base58 text that is not 64 bytes", () => {
    expectKeyRejected(toBase58(throwawayKey().bytes.slice(0, 32)));
  });

  it("rejects a JSON array with a value above 255", () => {
    const values = Array.from(throwawayKey().bytes);
    values[5] = 256;
    expectKeyRejected(JSON.stringify(values));
  });

  it("Atomic amount within the cap", async () => {
    const payer = createSolanaPayer({
      key: throwawayKey().base58,
      network: "devnet",
      rpcUrl: rpc.url,
    });
    const option = usdcOption("14520");
    expect(payer.decimalAmount?.(option)).toBe("0.01452");

    const fake = new FakeTransport().respond(challenge(option)).respond(paid());
    const client = new ApiClient(descriptor, {
      tier: "pro",
      transport: fake.transport,
      wallet: payer,
      payment: { maxPerCall: "0.05" },
    });
    await client.request({ route: "transfer-readiness", schema: anyBody });

    expect(client.spent()).toBe("0.01452");
    expect(fake.requests.at(-1)?.headers).toHaveProperty("payment-signature");
  });

  it("Signing sends nothing", async () => {
    const before = rpc.methods.length;
    const payer = createSolanaPayer({
      key: throwawayKey().base58,
      network: "devnet",
      rpcUrl: rpc.url,
    });
    const option = usdcOption();

    await payer.createPaymentHeaders(required(option), option);

    const called = rpc.methods.slice(before);
    expect(called.length).toBeGreaterThan(0);
    expect(called).not.toContain("sendTransaction");
    expect(called).not.toContain("sendRawTransaction");
  });

  it("Version 1 when the entry lists versions 0 and 1", async () => {
    const option = versionedOption([0, 1]);

    const decoded = decodePayment(await signDevnet(option));

    expect(decoded.version, "the signed transaction version").toBe(1);
    const accepted = decoded.payload.accepted as PaymentOption;
    expect(accepted.extra?.["transactionVersions"]).toEqual([0, 1]);
  });

  it("Version 0 when the entry lists only version 0", async () => {
    await expect(signedVersion([0])).resolves.toBe(0);
  });

  it("Version 0 when the entry lists no versions", async () => {
    expect(Object.keys(versionedOption().extra ?? {}), "extra has only feePayer").toEqual([
      "feePayer",
    ]);
    await expect(signedVersion()).resolves.toBe(0);
  });

  it("Version 1 when the entry lists only version 1", async () => {
    await expect(signedVersion([1])).resolves.toBe(1);
  });

  it("Malformed declared versions refused before signing", async () => {
    const before = rpc.methods.length;
    const base = usdcOption();
    const malformed: readonly unknown[] = [[2], ["1"], 1, []];

    for (const transactionVersions of malformed) {
      const option = { ...base, extra: { ...base.extra, transactionVersions } };
      await expect(signDevnet(option)).rejects.toThrow(/unsupported_transaction_version/);
    }

    const called = rpc.methods.slice(before);
    expect(called).not.toContain("sendTransaction");
    expect(called).not.toContain("sendRawTransaction");
  });

  it("Version 1 payment layout", async () => {
    const option = versionedOption([0, 1]);
    expect(option.amount).toBe("14520");

    const signed = decodeSigned(await signDevnet(option));

    expect(signed.message.version, "the signed message version").toBe(1);
    const message = signed.message as V1CompiledTransactionMessage;
    expectConfigMask(message.configMask);
    expectBudgetWithinPrecheck(message);
    expect(message.staticAccounts, "static accounts").not.toContain(COMPUTE_BUDGET_PROGRAM);
    expect(instructionPrograms(message), "instruction programs").not.toContain(
      COMPUTE_BUDGET_PROGRAM,
    );
    await expectTransferThenMemo(message, option);
    expect(signed.wire.length, "wire bytes").toBeLessThanOrEqual(MAX_V1_WIRE_BYTES);
    const feePayer = option.extra?.["feePayer"] as string;
    expect(message.staticAccounts[0], "fee payer").toBe(feePayer);
    expect(signed.signatures[feePayer], "fee payer signature").toBeNull();
  });

  it("Configured asset not offered", async () => {
    const payer = createSolanaPayer({
      key: throwawayKey().base58,
      network: "devnet",
      asset: "EURC",
      rpcUrl: rpc.url,
    });
    const option = usdcOption();
    expect(payer.selectOption([option])).toBeNull();

    const fake = new FakeTransport().respond(challenge(option)).respond(paid());
    const client = new ApiClient(descriptor, {
      tier: "pro",
      transport: fake.transport,
      wallet: payer,
      payment: { maxPerCall: "0.05" },
    });
    const error = await client
      .request({ route: "transfer-readiness", schema: anyBody })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(CriptonPaymentError);
    expect(error).toMatchObject({ code: "no-supported-payment-option" });
  });
});

describe("Solana payment payload", () => {
  it("Solana payment keeps the challenge extensions", async () => {
    const required = recordedChallenge();
    const usdc = required.accepts[0] as PaymentOption;
    const payer = createSolanaPayer({
      key: throwawayKey().base58,
      network: "mainnet",
      asset: "USDC",
      rpcUrl: rpc.url,
    });
    expect(payer.selectOption(required.accepts), "the chosen USDC entry").toBe(usdc);
    const fake = new FakeTransport().respond(recorded).respond(paid(MAINNET));
    const client = new ApiClient(descriptor, {
      tier: "pro",
      transport: fake.transport,
      wallet: payer,
      payment: { maxPerCall: "0.05" },
    });

    await client.request({ route: "slippage", schema: anyBody });

    const signature = fake.requests.at(-1)?.headers["payment-signature"];
    expect(signature, "the paid retry carries PAYMENT-SIGNATURE").toBeTypeOf("string");
    const payload = JSON.parse(Buffer.from(signature ?? "", "base64").toString("utf8"));
    expect(Object.keys(required.extensions)).toEqual([
      "bazaar",
      "com.criptonlabs/prepaid-credits",
      "sign-in-with-x",
    ]);
    expect(payload.extensions).toEqual(required.extensions);
    expect(payload.resource).toEqual(required.resource);
    expect(payload.accepted).toEqual(usdc);
  });

  it("Solana payment echoes the declared transaction versions", async () => {
    const required = recordedChallenge(recorded038);
    const solana = required.accepts.filter((entry) => entry.network.startsWith("solana:"));
    expect(solana, "six Solana entries").toHaveLength(6);
    for (const entry of solana) {
      expect(entry.extra?.["transactionVersions"], "declared versions").toEqual([0, 1]);
    }
    const usdc = required.accepts[0] as PaymentOption;
    const payer = createSolanaPayer({
      key: throwawayKey().base58,
      network: "mainnet",
      asset: "USDC",
      rpcUrl: rpc.url,
    });
    expect(payer.selectOption(required.accepts), "the chosen USDC entry").toBe(usdc);

    const payload = await paidRetryPayload(recorded038, payer);

    expect(payload.accepted).toEqual(usdc);
    expect(payload.accepted.extra).toEqual(usdc.extra);
    expect(Object.keys(payload.accepted.extra ?? {}).sort()).toEqual([
      "feePayer",
      "transactionVersions",
    ]);
    expect(payload.accepted.extra?.["transactionVersions"]).toEqual([0, 1]);
  });

  it("Entry without declared versions echoed without them", async () => {
    const option = usdcOption();
    expect(Object.keys(option.extra ?? {}), "extra has only feePayer").toEqual(["feePayer"]);

    const decoded = decodePayment(await signDevnet(option));

    const accepted = decoded.payload.accepted as PaymentOption;
    expect(Object.keys(accepted.extra ?? {})).toEqual(["feePayer"]);
    expect(accepted.extra).not.toHaveProperty("transactionVersions");
  });
});

describe("Solana kit wallet", () => {
  it("Solana wallet without per-call payment", async () => {
    const option = usdcOption();
    const header = Buffer.from(JSON.stringify(required(option))).toString("base64");
    const fake = new FakeTransport()
      .respond(problem("payment-required", 402, { "PAYMENT-REQUIRED": header }))
      .respond(paid());
    const kit = createSolanaAgentKit({
      transport: fake.transport,
      tier: "pro",
      wallet: { key: throwawayKey().base58, network: "devnet", rpcUrl: rpc.url },
    });
    const before = rpc.methods.length;

    const error = await kit.data
      .transferReadiness({
        source: throwawayAddress(),
        destination: throwawayAddress(),
        mint: "SOL",
        amount: "0.001",
      })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(CriptonPaymentError);
    expect(error).toMatchObject({ code: "payment-disabled" });
    expect(fake.requests).toHaveLength(1);
    expect(fake.requests[0]?.url).toContain("/v1/pro/solana/transfer-readiness");
    expect(fake.requests.some((r) => "payment-signature" in r.headers)).toBe(false);
    expect(rpc.methods.slice(before)).toEqual([]);
    expect(kit.spent()).toBe("0");
  });
});

type KitWallet = NonNullable<SolanaKitConfig["wallet"]>;

/** A kit wallet of a deliberately invalid shape; cast because the wallet type rejects it. */
function invalidWallet(fields: Readonly<Record<string, unknown>>): KitWallet {
  return fields as unknown as KitWallet;
}

/** The paid `transfer-readiness` answer: a settled `PAYMENT-RESPONSE` and a valid readiness body. */
function paidReadiness() {
  return { ...paid(), body: readinessFixture };
}

/** Creates a devnet pro kit with `maxPerCall` 0.05 over `wallet` and makes one paid readiness call. */
async function paidReadinessCall(
  fake: FakeTransport,
  wallet: KitWallet,
): Promise<ReturnType<typeof createSolanaAgentKit>> {
  const kit = createSolanaAgentKit({
    transport: fake.transport,
    tier: "pro",
    payment: { maxPerCall: "0.05" },
    wallet,
  });
  await kit.data.transferReadiness({
    source: readinessFixture.source,
    destination: readinessFixture.destination,
    mint: readinessFixture.mint,
    amount: readinessFixture.amount,
  });
  return kit;
}

/** Whether the `PAYMENT-SIGNATURE` transaction carries a valid signature of `signer` over its message. */
async function carriesValidSignature(header: string | undefined, signer: string): Promise<boolean> {
  const payload = JSON.parse(Buffer.from(header ?? "", "base64").toString("utf8"));
  const tx = getTransactionDecoder().decode(getBase64Encoder().encode(payload.payload.transaction));
  const signature = tx.signatures[address(signer)];
  if (signature === null || signature === undefined) return false;
  const publicKey = await getPublicKeyFromAddress(address(signer));
  return verifySignature(publicKey, signature, tx.messageBytes);
}

describe("Solana kit external signer", () => {
  it("External signer payer", async () => {
    const external = recordingSigner();
    const option = usdcOption("14520");
    const fake = new FakeTransport().respond(challenge(option)).respond(paidReadiness());
    const wallet: KitWallet = { signer: external.signer, network: "devnet", rpcUrl: rpc.url };

    const call = paidReadinessCall(fake, wallet);

    await expect(call, "the paid call through the external signer").resolves.toBeDefined();
    const kit = await call;
    expect(external.record.transactions, "transactions the signer was asked to sign").toHaveLength(
      1,
    );
    const header = fake.requests.at(-1)?.headers["payment-signature"];
    await expect(carriesValidSignature(header, external.address)).resolves.toBe(true);
    expect(kit.spent()).toBe("0.01452");
  });

  it("Wallet with both a key and a signer", () => {
    const key = throwawayKey();
    const wallet = invalidWallet({
      key: key.base58,
      signer: recordingSigner().signer,
      network: "devnet",
      rpcUrl: rpc.url,
    });

    const thrown = captureError(() => createSolanaAgentKit({ tier: "pro", wallet }));

    expect(thrown).toBeInstanceOf(CriptonValidationError);
    const error = thrown as CriptonValidationError;
    expect(error.code).toBe("invalid-input");
    expect(error.field).toBe("wallet");
    expect(error.message).not.toContain(key.base58);
  });

  it("Signer that is not a partial transaction signer", () => {
    const external = modifyingOnlySigner();
    expect(Object.keys(external.signer).sort()).toEqual(["address", "modifyAndSignTransactions"]);
    const wallet = invalidWallet({ signer: external.signer, network: "devnet", rpcUrl: rpc.url });

    const thrown = captureError(() => createSolanaAgentKit({ tier: "pro", wallet }));

    expect(thrown).toBeInstanceOf(CriptonValidationError);
    expect(thrown).toMatchObject({ code: "invalid-input", field: "wallet.signer" });
  });
});

describe("x402-payment: external signers keep the kit's spend rules", () => {
  it("Call above the cap never reaches the external signer", async () => {
    const external = recordingSigner();
    const fake = new FakeTransport().respond(challenge(usdcOption("14520")));
    const kit = createSolanaAgentKit({
      transport: fake.transport,
      tier: "pro",
      payment: { maxPerCall: "0.01" },
      wallet: { signer: external.signer, network: "devnet", rpcUrl: rpc.url },
    });

    const call = kit.data.transferReadiness({
      source: readinessFixture.source,
      destination: readinessFixture.destination,
      mint: readinessFixture.mint,
      amount: readinessFixture.amount,
    });

    await expect(call, "the paid call above the cap").rejects.toBeInstanceOf(CriptonPaymentError);
    await expect(call).rejects.toMatchObject({ code: "payment-over-cap" });
    expect(external.record.transactionCalls, "signTransactions calls").toBe(0);
    expect(external.record.messageCalls, "signMessages calls").toBe(0);
    expect(fake.requests, "requests sent").toHaveLength(1);
  });
});

describe("solana-agent-tools: Solana secure RPC URL", () => {
  it("Cleartext Solana RPC URL in code refused", () => {
    const thrown = captureError(() =>
      createSolanaAgentKit({
        wallet: { key: throwawayKey().base58, rpcUrl: "http://rpc.example.com" },
      }),
    );

    expect(thrown, "the error creating the kit").toBeInstanceOf(CriptonValidationError);
    expect(thrown).toMatchObject({ code: "invalid-input", field: "wallet.rpcUrl" });
  });

  it("Local Solana RPC over http", () => {
    const thrown = captureError(() =>
      createSolanaAgentKit({
        wallet: { key: throwawayKey().base58, rpcUrl: "http://127.0.0.1:8899" },
      }),
    );

    expect(thrown, "the error creating the kit").toBeUndefined();
  });
});

/** The error a paid readiness call raised through an external `signer` (or `undefined`), the kit and the fake API. */
async function paidCallThroughSigner(signer: SolanaExternalSigner) {
  const fake = new FakeTransport().respond(challenge(usdcOption("14520")));
  const kit = createSolanaAgentKit({
    transport: fake.transport,
    tier: "pro",
    payment: { maxPerCall: "0.05" },
    wallet: { signer, network: "devnet", rpcUrl: rpc.url },
  });
  const error = await kit.data
    .transferReadiness({
      source: readinessFixture.source,
      destination: readinessFixture.destination,
      mint: readinessFixture.mint,
      amount: readinessFixture.amount,
    })
    .then(
      () => undefined,
      (e: unknown) => e,
    );
  return { error, fake, kit };
}

describe("x402-payment: signing refusals are reported as such", () => {
  it("Solana signature refusal is a signing error", async () => {
    expect(typeof core.CriptonSigningError, "CriptonSigningError is exported").toBe("function");
    const external = wrongSignatureSigner();

    const { error, fake, kit } = await paidCallThroughSigner(external.signer);

    expect(error, "the paid call's error").toBeInstanceOf(core.CriptonSigningError);
    expect(error).toMatchObject({ code: "signing-refused" });
    expect(String((error as Error | undefined)?.message), "names the signer's address").toContain(
      external.address,
    );
    expect((error as Error).cause).toBeUndefined();
    expect(fake.requests, "exactly one request").toHaveLength(1);
    expect(kit.spent(), "the session spend").toBe("0");
  });

  it("Solana signer failure is a signing error", async () => {
    expect(typeof core.CriptonSigningError, "CriptonSigningError is exported").toBe("function");
    const external = rejectingSigner("vendor-detail-1234");

    const { error, fake, kit } = await paidCallThroughSigner(external.signer);

    expect(error, "the paid call's error").toBeInstanceOf(core.CriptonSigningError);
    expect(error).toMatchObject({ code: "signing-refused" });
    expect(String((error as Error | undefined)?.message)).not.toContain("vendor-detail-1234");
    expect(JSON.stringify(error)).not.toContain("vendor-detail-1234");
    expect((error as Error).cause).toBeUndefined();
    expect(fake.requests, "exactly one request").toHaveLength(1);
    expect(kit.spent(), "the session spend").toBe("0");
  });

  it("Solana guard refusal is a signing error", async () => {
    expect(typeof core.CriptonSigningError, "CriptonSigningError is exported").toBe("function");
    const external = otherBytesSigner();

    const { error, fake } = await paidCallThroughSigner(external.signer);

    expect(error, "the paid call's error").toBeInstanceOf(core.CriptonSigningError);
    expect(error).toMatchObject({ code: "signing-refused" });
    expect((error as Error).cause).toBeUndefined();
    expect(external.record.transactionCalls, "the signer was asked once").toBe(1);
    expect(fake.requests, "exactly one request").toHaveLength(1);
  });

  it("Solana signer answer that is not a list is a signing error", async () => {
    expect(typeof core.CriptonSigningError, "CriptonSigningError is exported").toBe("function");
    const external = undefinedAnswerSigner();

    const { error, fake } = await paidCallThroughSigner(external.signer);

    expect(error, "the paid call's error").toBeInstanceOf(core.CriptonSigningError);
    expect(error).toMatchObject({ code: "signing-refused" });
    expect(external.record.transactionCalls, "the signer was asked once").toBe(1);
    expect(fake.requests, "exactly one request").toHaveLength(1);
  });
});

/**
 * Asserts the refusal shape: `CriptonSigningError`, `signing-refused`, no `cause`, one request,
 * spend `0`.
 */
function expectUnreadableAnswerRefused(
  { error, fake, kit }: Awaited<ReturnType<typeof paidCallThroughSigner>>,
  signerCalls: number,
): void {
  expect(error, "the paid call's error").toBeInstanceOf(core.CriptonSigningError);
  expect(error).toMatchObject({ code: "signing-refused" });
  expect((error as Error | undefined)?.cause, "the error's cause").toBeUndefined();
  expect(signerCalls, "the signer was asked once").toBe(1);
  expect(fake.requests, "exactly one request").toHaveLength(1);
  expect(kit.spent(), "the session spend").toBe("0");
}

/** Asserts the message names a signature of the wrong length, not an unreadable answer. */
function expectWrongLengthMessage(error: unknown): void {
  const message = String((error as Error | undefined)?.message);
  expect(message, "the error's message").toContain("a signature of the wrong length");
  expect(message, "the error's message").not.toContain("unreadable");
}

/**
 * The error when it is the kit's `CriptonSigningError`, else `undefined`. The class check runs in a
 * try, so a rejection value whose prototype lookup throws fails the test's assertions instead of
 * escaping them.
 */
function kitSigningErrorOrUndefined(value: unknown): core.CriptonSigningError | undefined {
  try {
    return value instanceof core.CriptonSigningError ? value : undefined;
  } catch {
    return undefined;
  }
}

/** Asserts the identity-rule refusal: an unreadable answer with no vendor text anywhere. */
function expectUnreadableAnswerWithoutVendorText(
  outcome: Awaited<ReturnType<typeof paidCallThroughSigner>>,
  signerCalls: number,
): void {
  const error = kitSigningErrorOrUndefined(outcome.error);
  expect(error, "the paid call's error is the kit's CriptonSigningError").toBeDefined();
  expectUnreadableAnswerRefused({ ...outcome, error }, signerCalls);
  const message = String(error?.message);
  expect(message, "the error's message").toContain("an unreadable answer");
  expect(message, "the error's message").not.toContain("vendor-detail-1234");
  expect(JSON.stringify(error?.toJSON()), "the error's JSON").not.toContain("vendor-detail-1234");
  expect(JSON.stringify(new core.CriptonToolError(error).json), "the tool JSON").not.toContain(
    "vendor-detail-1234",
  );
}

describe("x402-payment: every read of a Solana signer's answer is guarded", () => {
  it("Solana signer answer that throws its own signing error is an unreadable answer", async () => {
    expect(typeof core.CriptonSigningError, "CriptonSigningError is exported").toBe("function");
    const external = ownSigningErrorDictionarySigner("vendor-detail-1234");

    const outcome = await paidCallThroughSigner(external.signer);

    expectUnreadableAnswerWithoutVendorText(outcome, external.record.transactionCalls);
  });

  it("Solana signer answer that throws a value hiding its prototype is an unreadable answer", async () => {
    expect(typeof core.CriptonSigningError, "CriptonSigningError is exported").toBe("function");
    const external = prototypeHidingDictionarySigner("vendor-detail-1234");

    const outcome = await paidCallThroughSigner(external.signer);

    expectUnreadableAnswerWithoutVendorText(outcome, external.record.transactionCalls);
  });

  it("Solana signer answer that throws when read is a signing error", async () => {
    expect(typeof core.CriptonSigningError, "CriptonSigningError is exported").toBe("function");
    const external = throwingDictionarySigner("vendor-detail-1234");

    const outcome = await paidCallThroughSigner(external.signer);

    expectUnreadableAnswerRefused(outcome, external.record.transactionCalls);
    const message = String((outcome.error as Error | undefined)?.message);
    expect(message, "the error's message").not.toContain("vendor-detail-1234");
    expect(JSON.stringify(outcome.error), "the error's JSON").not.toContain("vendor-detail-1234");
  });

  it("Solana signer answer list that throws when read is a signing error", async () => {
    expect(typeof core.CriptonSigningError, "CriptonSigningError is exported").toBe("function");
    const external = throwingListSigner("vendor-detail-1234");

    const outcome = await paidCallThroughSigner(external.signer);

    expectUnreadableAnswerRefused(outcome, external.record.transactionCalls);
  });

  it("Solana signature of an impossible length is a signing error", async () => {
    expect(typeof core.CriptonSigningError, "CriptonSigningError is exported").toBe("function");
    const external = impossibleLengthSigner();

    const outcome = await paidCallThroughSigner(external.signer);

    expectUnreadableAnswerRefused(outcome, external.record.transactionCalls);
    expectWrongLengthMessage(outcome.error);
  });

  it("Solana signature of the wrong length is a signing error", async () => {
    expect(typeof core.CriptonSigningError, "CriptonSigningError is exported").toBe("function");
    const external = wrongLengthSigner();

    const { error, fake } = await paidCallThroughSigner(external.signer);

    expect(error, "the paid call's error").toBeInstanceOf(core.CriptonSigningError);
    expect(error).toMatchObject({ code: "signing-refused" });
    expectWrongLengthMessage(error);
    expect(external.record.transactionCalls, "the signer was asked once").toBe(1);
    expect(fake.requests, "exactly one request").toHaveLength(1);
  });
});

/** A USDC entry whose `extra.feePayer` is `feePayer`, of any JSON shape. */
function feePayerOption(feePayer: unknown, amount: string): PaymentOption {
  const option = usdcOption(amount);
  return { ...option, extra: { feePayer } };
}

/** A paid readiness call challenged with two USDC entries, both with `feePayer` as fee payer. */
async function feePayerReadinessCall(wallet: KitWallet, feePayer: unknown) {
  const accepts = [feePayerOption(feePayer, "12100"), feePayerOption(feePayer, "14520")];
  const body = { x402Version: 2, resource: { url: RESOURCE_URL }, accepts };
  const header = Buffer.from(JSON.stringify(body)).toString("base64");
  const fake = new FakeTransport()
    .respond(problem("payment-required", 402, { "PAYMENT-REQUIRED": header }))
    .respond(paidReadiness());
  const error = await paidReadinessCall(fake, wallet).then(
    () => undefined,
    (e: unknown) => e,
  );
  const signed = fake.requests.filter((request) => "payment-signature" in request.headers);
  return { error, signed };
}

function expectNoSupportedOption(error: unknown): void {
  expect(error, "the paid call's error").toBeInstanceOf(CriptonPaymentError);
  expect(error).toMatchObject({ code: "no-supported-payment-option" });
}

describe("The paying wallet never pays the network fee", () => {
  it("Self-paid option skipped for a dearer one", () => {
    const key = throwawayKey();
    const payer = createSolanaPayer({ key: key.base58, network: "devnet", rpcUrl: rpc.url });
    const other = usdcOption("14520");

    const selected = payer.selectOption([feePayerOption(key.address, "12100"), other]);

    expect(selected, "the option with another fee payer").toBe(other);
  });

  it("Only self-paid options offered to a key wallet", async () => {
    const key = throwawayKey();
    const wallet: KitWallet = { key: key.base58, network: "devnet", rpcUrl: rpc.url };

    const { error, signed } = await feePayerReadinessCall(wallet, key.address);

    expect(signed, "requests carrying PAYMENT-SIGNATURE").toHaveLength(0);
    expectNoSupportedOption(error);
  });

  it("Only self-paid options offered to an external signer", async () => {
    const external = recordingSigner();
    const wallet: KitWallet = { signer: external.signer, network: "devnet", rpcUrl: rpc.url };

    const { error, signed } = await feePayerReadinessCall(wallet, external.address);

    expect(external.record.transactionCalls, "signTransactions calls").toBe(0);
    expect(signed, "requests carrying PAYMENT-SIGNATURE").toHaveLength(0);
    expectNoSupportedOption(error);
  });

  it("Fee payer that is not a string", async () => {
    const key = throwawayKey();
    const wallet: KitWallet = { key: key.base58, network: "devnet", rpcUrl: rpc.url };

    const { error, signed } = await feePayerReadinessCall(wallet, [key.address]);

    expect(signed, "requests carrying PAYMENT-SIGNATURE").toHaveLength(0);
    expectNoSupportedOption(error);
  });
});
