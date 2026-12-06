import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import { createPrivySigner } from "@solana/keychain-privy";
import {
  address,
  getAddressDecoder,
  getAddressEncoder,
  getBase64Encoder,
  getCompiledTransactionMessageDecoder,
  getPublicKeyFromAddress,
  getTransactionDecoder,
  isAddress,
  verifySignature,
  type MessagePartialSigner,
  type TransactionPartialSigner,
} from "@solana/kit";
import {
  decodeBase58,
  formatSIWSMessage,
  parseSIWxHeader,
  verifySolanaSignature,
} from "@x402/extensions/sign-in-with-x";
import type { Transport } from "@criptonlabs/agent-apis-core";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import {
  loadFixture,
  SOLANA_DEVNET,
  siwxChallenge,
} from "../../../core/tests/support/credit-fixtures.js";
import { FakeClock } from "../../../core/tests/support/fake-clock.js";
import { FakeTransport } from "../../../core/tests/support/fake-transport.js";
import { challenge } from "../../../core/tests/support/x402-fixtures.js";
import { createSolanaAgentKit, PAY_ASSET_MINTS, SOLANA_CAIP2 } from "../../src/index.js";
import readinessFixture from "../fixtures/responses/transfer-readiness-spl.json" with { type: "json" };
import { startFakeSolanaRpc, type FakeSolanaRpc } from "../support/fake-solana-rpc.js";
import { throwawayAddress } from "../support/keys.js";
import {
  guardedBaseUrl,
  recordingTransport,
  rejectionOf,
  type ChallengeEntry,
  type SentRequest,
} from "./e2e-env.js";
import { readPrivySolanaEnv, type PrivySolanaEnv } from "./privy-env.js";

// The kit payer with a Privy signer through the
// fake transport and the fake Solana RPC (no funds, no cluster), except settle. Credentials come
// from `CRIPTON_E2E_PRIVY_*` only. The log carries public facts only: addresses, versions,
// allowed or denied with the failure code, signature checks; never a credential, wallet id,
// authorization key, signed transaction or the failure's message.

/** The test destination: the address of 32 bytes of 0x01, a point nobody holds a key for. */
const TEST_DESTINATION = getAddressDecoder().decode(new Uint8Array(32).fill(1));
const DEVNET_USDC = PAY_ASSET_MINTS.USDC.devnet;
const DEVNET_EURC = PAY_ASSET_MINTS.EURC.devnet;
/** The per-payment cap of the test policies, atomic units (0.02 of a 6-decimal asset). */
const POLICY_CAP_ATOMIC = "20000";
const WITHIN_CAP_ATOMIC = "10000";
const ABOVE_CAP_ATOMIC = "30000";
/** The kit's own per-call limit: above the policy cap on purpose, so Privy is what refuses. */
const KIT_MAX_PER_CALL = "0.05";
const COMPUTE_BUDGET_PROGRAM = "ComputeBudget111111111111111111111111111111";
const MEMO_PROGRAM = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";
/** The SIWX domain of the SIWX case: the host of the local stack's API (`scripts/e2e-api-stack.mjs`). */
const SIWX_DOMAIN = "localhost:8787";
const BASE_URL = `http://${SIWX_DOMAIN}`;
const SLOT_URL = `${BASE_URL}/v1/pro/solana/slot/latest`;
const SIWX_RULE_PREFIX = `${SIWX_DOMAIN} wants you to sign in`;
const SETTLE_DESTINATION = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";

// Local policy types. Field names are copied from `@privy-io/node` 0.42.0
// (`resources/policies/policies.d.ts`): `SolanaProgramInstructionCondition` (`field: 'programId'`,
// `field_source: 'solana_program_instruction'`), `SolanaTokenProgramInstructionConditionField`
// (`instructionName`, `TransferChecked.destination|amount|mint`, ...) with
// `field_source: 'solana_token_program_instruction'`, and `MessageSigningField` (`content`) with
// `field_source: 'message'`. This package has no `@privy-io/node`, so they are repeated here.
interface PolicyCondition {
  field_source: "solana_program_instruction" | "solana_token_program_instruction" | "message";
  field:
    | "programId"
    | "instructionName"
    | "TransferChecked.destination"
    | "TransferChecked.amount"
    | "TransferChecked.mint"
    | "content";
  operator: "eq" | "lte" | "starts_with";
  value: string;
}

interface PolicyRule {
  name: string;
  method: "signTransaction" | "signMessage";
  action: "ALLOW";
  conditions: PolicyCondition[];
}

interface SolanaPolicy {
  name: string;
  version: "1.0";
  chain_type: "solana";
  rules: PolicyRule[];
}

function condition(
  source: PolicyCondition["field_source"],
  field: PolicyCondition["field"],
  operator: PolicyCondition["operator"],
  value: string,
): PolicyCondition {
  return { field_source: source, field, operator, value };
}

function programRule(name: string, programId: string): PolicyRule {
  const conditions = [condition("solana_program_instruction", "programId", "eq", programId)];
  return { name, method: "signTransaction", action: "ALLOW", conditions };
}

function transferRule(name: string, fields: PolicyCondition[]): PolicyRule {
  const token = (
    field: PolicyCondition["field"],
    operator: PolicyCondition["operator"],
    v: string,
  ) => condition("solana_token_program_instruction", field, operator, v);
  const conditions = [
    token("instructionName", "eq", "TransferChecked"),
    token("TransferChecked.mint", "eq", DEVNET_USDC),
    token("TransferChecked.amount", "lte", POLICY_CAP_ATOMIC),
    ...fields,
  ];
  return { name, method: "signTransaction", action: "ALLOW", conditions };
}

/** The associated token account of `owner` for `mint`, the `TransferChecked.destination` of a payment. */
async function tokenAccountOf(owner: string, mint: string): Promise<string> {
  const [pda] = await findAssociatedTokenPda({
    mint: address(mint),
    owner: address(owner),
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
  });
  return pda;
}

async function testPolicies(): Promise<SolanaPolicy[]> {
  const destination = await tokenAccountOf(TEST_DESTINATION, DEVNET_USDC);
  const budget = programRule("Allow ComputeBudget", COMPUTE_BUDGET_PROGRAM);
  const memo = programRule("Allow Memo", MEMO_PROGRAM);
  const destinationCondition = condition(
    "solana_token_program_instruction",
    "TransferChecked.destination",
    "eq",
    destination,
  );
  const siwx: PolicyRule = {
    name: "Allow SIWX proofs of the test domain",
    method: "signMessage",
    action: "ALLOW",
    conditions: [condition("message", "content", "starts_with", SIWX_RULE_PREFIX)],
  };
  return [
    {
      name: "cripton-e2e-solana",
      version: "1.0",
      chain_type: "solana",
      rules: [
        budget,
        memo,
        transferRule("Allow capped USDC to the test destination", [destinationCondition]),
        siwx,
      ],
    },
    {
      name: "cripton-e2e-solana-mint",
      version: "1.0",
      chain_type: "solana",
      rules: [budget, memo, transferRule("Allow capped USDC to any destination", [])],
    },
  ];
}

const credentials = readPrivySolanaEnv();
const skipReason = credentials.kind === "skip" ? credentials.reason : undefined;
if (skipReason !== undefined) console.info(skipReason);
const needsCredentials = credentials.kind === "skip";
const needsStack = needsCredentials || process.env["CRIPTON_E2E_BASE_URL"] === undefined;

function privyEnv(): PrivySolanaEnv {
  if (credentials.kind !== "ready") throw new Error("Privy credentials are not set");
  return credentials.env;
}

type PrivySigner = Awaited<ReturnType<typeof createPrivySigner>>;
type ObservedSigner = TransactionPartialSigner & MessagePartialSigner;

/** The public facts of a signer failure: its code, the HTTP status and a known Privy error code. */
const PRIVY_CODES = [
  "policy_violation",
  "insufficient_funds",
  "invalid_data",
  "unauthorized",
  "forbidden",
  "not_found",
  "invalid_request",
];

function privyCodeOf(error: unknown): string {
  const text = error instanceof Error ? error.message : "";
  return PRIVY_CODES.find((code) => text.includes(code)) ?? "unknown";
}

function describeFailure(error: unknown): string {
  const fields = (typeof error === "object" && error !== null ? error : {}) as {
    code?: unknown;
    context?: { status?: unknown };
  };
  const code = typeof fields.code === "string" ? fields.code : "no-code";
  const status = typeof fields.context?.status === "number" ? fields.context.status : "none";
  return `code ${code} http ${status} privy ${privyCodeOf(error)}`;
}

/**
 * Runs a Privy setup call; a failure is rethrown as a new error with only public facts and no
 * cause, because the vendor error can carry the request URL (with the wallet id) or the answer body.
 */
async function privySetup<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    throw new Error(`Privy setup failed: ${describeFailure(error)}`);
  }
}

function recordFailures<A extends unknown[], R>(
  call: (...args: A) => Promise<R>,
  failures: string[],
): (...args: A) => Promise<R> {
  return async (...args) => {
    try {
      return await call(...args);
    } catch (error) {
      failures.push(describeFailure(error));
      throw error;
    }
  };
}

/** The Privy signer, built as the README recipe does, behind a wrapper that records failures. */
async function observedSigner(
  walletId: string,
  failures: string[],
): Promise<{ signer: ObservedSigner; address: string }> {
  const env = privyEnv();
  const signer: PrivySigner = await privySetup(() =>
    createPrivySigner({
      appId: env.appId,
      appSecret: env.appSecret,
      walletId,
      ...(env.authorizationKey
        ? { authorizationContext: { authorization_private_keys: [env.authorizationKey] } }
        : {}),
    }),
  );
  const observed: ObservedSigner = {
    address: signer.address,
    signTransactions: recordFailures(signer.signTransactions.bind(signer), failures),
    signMessages: recordFailures(signer.signMessages.bind(signer), failures),
  };
  return { signer: observed, address: signer.address };
}

function entryOf(mint: string, payTo: string, amount: string) {
  return {
    scheme: "exact",
    network: SOLANA_CAIP2.devnet,
    asset: mint,
    amount,
    payTo,
    maxTimeoutSeconds: 60,
    extra: { feePayer: throwawayAddress(), transactionVersions: [0, 1] },
  };
}

function paidReadiness() {
  const settle = { success: true, transaction: "5".repeat(88), network: SOLANA_CAIP2.devnet };
  return {
    status: 200,
    headers: { "PAYMENT-RESPONSE": Buffer.from(JSON.stringify(settle)).toString("base64") },
    body: readinessFixture,
  };
}

interface PaymentRun {
  failures: string[];
  sent: number;
  header: string | undefined;
  rejected: boolean;
}

interface PaymentCase {
  walletId: string;
  mint: string;
  payTo: string;
  amount: string;
  asset?: "USDC" | "EURC";
  transactionVersions?: readonly (0 | 1)[];
}

/** One paid readiness call through the kit payer with the Privy signer; nothing leaves the process. */
async function pay(
  rpc: FakeSolanaRpc,
  spec: PaymentCase,
): Promise<PaymentRun & { address: string }> {
  const failures: string[] = [];
  const { signer, address: signerAddress } = await observedSigner(spec.walletId, failures);
  const fake = new FakeTransport()
    .respond(challenge(entryOf(spec.mint, spec.payTo, spec.amount)))
    .respond(paidReadiness());
  const kit = createSolanaAgentKit({
    transport: fake.transport,
    tier: "pro",
    payment: { maxPerCall: KIT_MAX_PER_CALL },
    wallet: {
      signer,
      network: "devnet",
      rpcUrl: rpc.url,
      ...(spec.asset === undefined ? {} : { asset: spec.asset }),
      ...(spec.transactionVersions === undefined
        ? {}
        : { transactionVersions: spec.transactionVersions }),
    },
  });
  const failure = await rejectionOf(
    kit.data.transferReadiness({
      source: readinessFixture.source,
      destination: readinessFixture.destination,
      mint: readinessFixture.mint,
      amount: readinessFixture.amount,
    }),
  );
  return {
    failures,
    sent: fake.requests.length,
    header: fake.requests.at(-1)?.headers["payment-signature"],
    rejected: failure !== undefined,
    address: signerAddress,
  };
}

interface SignedFacts {
  version: number | "legacy";
  signedBySigner: boolean;
}

/** The decoded version and whether the signer's signature verifies over the message bytes. */
async function signedFacts(header: string | undefined, signer: string): Promise<SignedFacts> {
  const payload = JSON.parse(Buffer.from(header ?? "", "base64").toString("utf8"));
  const wire = getBase64Encoder().encode(payload.payload.transaction);
  const tx = getTransactionDecoder().decode(wire);
  const message = getCompiledTransactionMessageDecoder().decode(tx.messageBytes);
  const signature = tx.signatures[address(signer)];
  const verified =
    signature === null || signature === undefined
      ? false
      : await verifySignature(
          await getPublicKeyFromAddress(address(signer)),
          signature,
          tx.messageBytes,
        );
  return { version: message.version, signedBySigner: verified };
}

function verdict(run: PaymentRun): "allowed" | "denied" {
  return run.rejected ? "denied" : "allowed";
}

function logCase(name: string, signer: string, run: PaymentRun, facts?: SignedFacts): void {
  const detail =
    facts === undefined ? "" : ` version ${facts.version} signature ${facts.signedBySigner}`;
  const why = run.failures.length === 0 ? "" : ` (${run.failures.join("; ")})`;
  console.info(`${name} wallet ${signer} ${verdict(run)}${detail}${why}`);
}

async function expectAllowed(name: string, run: PaymentRun & { address: string }, version: number) {
  const facts = await signedFacts(run.header, run.address);
  logCase(name, run.address, run, facts);
  expect(verdict(run), `${name} is allowed`).toBe("allowed");
  expect(facts.version, `${name} signed version`).toBe(version);
  expect(facts.signedBySigner, `${name} signature verifies`).toBe(true);
}

function expectDenied(name: string, run: PaymentRun & { address: string }): void {
  logCase(name, run.address, run);
  expect(verdict(run), `${name} is denied`).toBe("denied");
  expect(run.sent, `${name} requests sent (only the unpaid one)`).toBe(1);
}

function expectNothingSigned(run: PaymentRun): void {
  expect(run.header, "no payment signature was sent").toBeUndefined();
}

let rpc: FakeSolanaRpc;

beforeAll(async () => {
  rpc = await startFakeSolanaRpc();
});

afterAll(async () => {
  await rpc.stop();
});

describe("Privy Solana runners", () => {
  it("Privy policies", async () => {
    const policies = await testPolicies();

    expect(getAddressEncoder().encode(TEST_DESTINATION)).toEqual(new Uint8Array(32).fill(1));
    expect(policies.every((policy) => policy.rules.length > 0)).toBe(true);
    console.info(`Test destination (owner) ${TEST_DESTINATION}`);
    console.info(`Create these Privy Solana policies:\n${JSON.stringify(policies, null, 2)}`);
  });

  it.skipIf(needsCredentials)(
    "Privy signs a version 1 payment",
    async () => {
      const run = await pay(rpc, {
        walletId: privyEnv().walletId,
        mint: DEVNET_USDC,
        payTo: TEST_DESTINATION,
        amount: WITHIN_CAP_ATOMIC,
      });

      // Recorded, not asserted: allowed means Privy parses version 1.
      const facts = run.rejected ? undefined : await signedFacts(run.header, run.address);
      logCase("v1", run.address, run, facts);
      const consistent = facts === undefined || (facts.version === 1 && facts.signedBySigner);
      expect(consistent, "v1: a signed payment is version 1 and verifies").toBe(true);
    },
    60_000,
  );

  it.skipIf(needsCredentials)(
    "Privy signs a version 0 payment",
    async () => {
      const run = await pay(rpc, {
        walletId: privyEnv().walletId,
        mint: DEVNET_USDC,
        payTo: TEST_DESTINATION,
        amount: WITHIN_CAP_ATOMIC,
        transactionVersions: [0],
      });

      await expectAllowed("v0", run, 0);
    },
    60_000,
  );

  it.skipIf(needsCredentials)(
    "Privy denies an amount above the policy cap",
    async () => {
      const run = await pay(rpc, {
        walletId: privyEnv().walletId,
        mint: DEVNET_USDC,
        payTo: TEST_DESTINATION,
        amount: ABOVE_CAP_ATOMIC,
      });

      expectDenied("amount", run);
      expectNothingSigned(run);
    },
    60_000,
  );

  it.skipIf(needsCredentials)(
    "Privy denies another destination",
    async () => {
      const run = await pay(rpc, {
        walletId: privyEnv().walletId,
        mint: DEVNET_USDC,
        payTo: throwawayAddress(),
        amount: WITHIN_CAP_ATOMIC,
      });

      expectDenied("destination", run);
      expectNothingSigned(run);
    },
    60_000,
  );

  it.skipIf(
    needsCredentials || credentials.kind !== "ready" || credentials.env.mintWalletId === undefined,
  )(
    "Privy evaluates the mint",
    async () => {
      const run = await pay(rpc, {
        walletId: privyEnv().mintWalletId as string,
        mint: DEVNET_EURC,
        payTo: TEST_DESTINATION,
        amount: WITHIN_CAP_ATOMIC,
        asset: "EURC",
      });

      // Recorded, not asserted: denied means `TransferChecked.mint` is evaluated.
      logCase("mint", run.address, run);
      expect(run.sent, "mint requests sent").toBeGreaterThan(0);
    },
    60_000,
  );

  it.skipIf(needsCredentials)(
    "Privy signs a SIWX proof",
    async () => {
      const failures: string[] = [];
      const { signer, address: signerAddress } = await observedSigner(
        privyEnv().walletId,
        failures,
      );
      const recorded = loadFixture("siwx-next-challenge");
      const { "x-siwx-next-challenge": _next, ...headers } = recorded.headers;
      const fake = new FakeTransport()
        .respond(
          siwxChallenge("challenge-fee-credits-only", { url: SLOT_URL, chainIds: [SOLANA_DEVNET] }),
        )
        .respond({ ...recorded, headers });
      const kit = createSolanaAgentKit({
        baseUrl: BASE_URL,
        tier: "pro",
        transport: fake.transport,
        clock: new FakeClock(),
        wallet: { signer, network: "devnet" },
        credits: { siwx: true },
      });

      const failure = await rejectionOf(kit.data.latestSlot());

      const header = fake.requests[1]?.headers["sign-in-with-x"] ?? "";
      const valid = header === "" ? false : proofVerifies(header, signerAddress);
      console.info(
        `siwx wallet ${signerAddress} ${failure === undefined ? "allowed" : "denied"} ` +
          `signature ${valid}${failures.length === 0 ? "" : ` (${failures.join("; ")})`}`,
      );
      expect(failure === undefined, "the SIWX call succeeded").toBe(true);
      expect(valid, "the proof verifies under the wallet's address").toBe(true);
    },
    60_000,
  );

  it.skipIf(needsStack)(
    "Privy payment settles on devnet",
    async () => {
      const baseUrl = guardedBaseUrl();
      const failures: string[] = [];
      const { signer, address: signerAddress } = await observedSigner(
        privyEnv().walletId,
        failures,
      );
      const sent: SentRequest[] = [];
      const kit = createSolanaAgentKit({
        baseUrl,
        tier: "pro",
        transport: announcingTransport(sent),
        payment: { maxPerCall: KIT_MAX_PER_CALL },
        wallet: { signer, network: "devnet" },
      });

      const response = await kit.data.transferReadiness({
        source: signerAddress,
        destination: SETTLE_DESTINATION,
        mint: "SOL",
        amount: "0.001",
      });

      const paid = sent.find((request) => request.paymentVersion !== null);
      console.info(
        `settle wallet ${signerAddress} version ${paid?.paymentVersion} ` +
          `receipt ${response.receipt?.transaction}`,
      );
      expect(response.receipt, "a receipt").not.toBeNull();
      expect(response.receipt?.network).toBe(SOLANA_CAIP2.devnet);
    },
    120_000,
  );
});

/** Whether the proof names `signer` and its signature verifies over the SIWS message. */
function proofVerifies(header: string, signer: string): boolean {
  const payload = parseSIWxHeader(header);
  const message = formatSIWSMessage(
    {
      domain: payload.domain,
      uri: payload.uri,
      version: payload.version,
      chainId: payload.chainId,
      type: payload.type,
      nonce: payload.nonce,
      issuedAt: payload.issuedAt,
      ...(payload.expirationTime !== undefined ? { expirationTime: payload.expirationTime } : {}),
      ...(payload.statement !== undefined ? { statement: payload.statement } : {}),
    },
    payload.address,
  );
  return (
    payload.address === signer &&
    verifySolanaSignature(message, decodeBase58(payload.signature), decodeBase58(signer))
  );
}

/** The destination token account of each devnet entry (public), printed before anything is signed. */
async function announce(entries: readonly ChallengeEntry[] | null): Promise<void> {
  for (const entry of entries ?? []) {
    if (entry.network !== SOLANA_CAIP2.devnet) continue;
    if (!isAddress(entry.payTo ?? "") || !isAddress(entry.asset ?? "")) continue;
    const account = await tokenAccountOf(entry.payTo as string, entry.asset as string);
    console.info(`settle allow destination token account ${account} (mint ${entry.asset})`);
  }
}

/** The recording transport that also prints the 402's destination token accounts when it arrives. */
function announcingTransport(log: SentRequest[]): Transport {
  const inner = recordingTransport(log);
  return async (url, init) => {
    const response = await inner(url, init);
    await announce(log.at(-1)?.challengeEntries ?? null);
    return response;
  };
}
