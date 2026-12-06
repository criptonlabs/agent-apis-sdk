import {
  CriptonNetworkError,
  CriptonPaymentError,
  CriptonValidationError,
} from "@criptonlabs/agent-apis-core";
import {
  address,
  getBase58Decoder,
  getCompiledTransactionMessageDecoder,
  getPublicKeyFromAddress,
  getTransactionDecoder,
  verifySignature,
  type SignatureBytes,
} from "@solana/kit";
import { findAssociatedTokenPda } from "@solana-program/token";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { FakeClock } from "../../../../core/tests/support/fake-clock.js";
import { FakeSleeper } from "../../../../core/tests/support/fake-sleeper.js";
import {
  FakeTransport,
  type ScriptedResponse,
} from "../../../../core/tests/support/fake-transport.js";
import {
  createSolanaAgentKit,
  type SolanaAgentKit,
  type SolanaKitConfig,
  type TransferIntent,
  type TransferReadinessResponse,
  type TransferSubmitLimits,
} from "../../../src/index.js";
import solFixture from "../../fixtures/responses/transfer-readiness-sol.json" with { type: "json" };
import splFixture from "../../fixtures/responses/transfer-readiness-spl.json" with { type: "json" };
import {
  FAKE_BLOCKHASH,
  startFakeSolanaRpc,
  type FakeSolanaRpc,
  type FakeSolanaRpcOptions,
  type ScriptedStatus,
  type ScriptedTransaction,
} from "../../support/fake-solana-rpc.js";
import { recordingSigner } from "../../support/fake-external-solana-signer.js";
import { throwawayKey, type ThrowawayKey } from "../../support/keys.js";

const DESTINATION = "2wKupLR9q6wXYppw8Gr2NvWxKBUqm4PPJKkQfoxHDBg4";
const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const SYSTEM_PROGRAM = "11111111111111111111111111111111";
const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const ATA_PROGRAM = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL";
const LAST_VALID_BLOCK_HEIGHT = 400_000_150;
const LIFETIME = { blockhash: FAKE_BLOCKHASH, lastValidBlockHeight: LAST_VALID_BLOCK_HEIGHT };
const SECOND_BLOCKHASH = getBase58Decoder().decode(new Uint8Array(32).fill(8));
/** The blockhash of the API's transaction expiry example (OpenAPI 0.35.0), as the RPC's latest. */
const EXAMPLE_BLOCKHASH = "8BLYkYHZUjAgxoFbvV8QVSR6uFbgfhvLBSAHb9GJu8kV";
const EXAMPLE_LIFETIME = {
  blockhash: EXAMPLE_BLOCKHASH,
  lastValidBlockHeight: LAST_VALID_BLOCK_HEIGHT,
};
/** A finalized block height below the last valid block height: the transaction can still land. */
const HEIGHT_WITHIN_WINDOW = 400_000_004;
const FEE_LAMPORTS = 5000;
const ATA_RENT_LAMPORTS = 2_039_280;
const CUSTOM_ERROR = { InstructionError: [0, { Custom: 1 }] };
/** Fake time the API answer takes when a scenario needs a slow answer (more than 45 s). */
const SLOW_API_ANSWER_MS = 46_000;
/** The confirmation deadline, counted from the start of the submission call. */
const DEADLINE_MS = 45_000;
/** What the race below yields when the submission is still running after the advanced time. */
const STILL_RUNNING = "the submission was still running at the deadline";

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

function sol03Readiness(source: string): TransferReadinessResponse {
  return solReadiness(source, {
    amount: "0.3",
    amount_atomic: "300000000",
    net_amount_atomic: "300000000",
  });
}

/** Atomic amounts of the SOL readiness answers scripted per requested amount. */
const SOL_ATOMIC: Readonly<Record<string, string>> = { "0.3": "300000000", "0.2": "200000000" };

/** The SOL readiness answer for the requested `amount` (one of `SOL_ATOMIC`). */
function solAmountReadiness(source: string, amount: string): TransferReadinessResponse {
  const atomic = SOL_ATOMIC[amount] ?? "unscripted amount";
  return solReadiness(source, { amount, amount_atomic: atomic, net_amount_atomic: atomic });
}

function answerFor(
  readiness: (amount: string) => TransferReadinessResponse,
  url: URL,
): ScriptedResponse {
  if (url.pathname.endsWith("/transfer-readiness")) {
    return { body: readiness(url.searchParams.get("amount") ?? "") };
  }
  return { status: 404, body: {} };
}

/** The scripted API; each answer first advances `clock` by `answerMs` of fake time. */
function api(
  readiness: (amount: string) => TransferReadinessResponse,
  clock: FakeClock,
  answerMs: number,
): FakeTransport {
  return new FakeTransport().respondWith((request) => {
    clock.advance(answerMs);
    return answerFor(readiness, new URL(request.url));
  });
}

const rpcs: FakeSolanaRpc[] = [];

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  await Promise.all(rpcs.splice(0).map((rpc) => rpc.stop()));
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

interface KitOptions {
  /** The readiness answer for the wallet address and the requested amount. */
  readiness?: (address: string, amount: string) => TransferReadinessResponse;
  rpc: (address: string) => FakeSolanaRpcOptions | Promise<FakeSolanaRpcOptions>;
  send?: SolanaKitConfig["send"];
  /** Fake time each API answer takes; default 0. */
  apiAnswerMs?: number;
}

interface Setup {
  kit: SolanaAgentKit;
  fake: FakeTransport;
  rpc: FakeSolanaRpc;
  key: ThrowawayKey;
  clock: FakeClock;
}

/** A devnet kit whose throwaway key submits to the local fake RPC; polling runs on a fake clock. */
async function submitKit(options: KitOptions): Promise<Setup> {
  const key = throwawayKey();
  const rpc = await startFakeSolanaRpc(await options.rpc(key.address));
  rpcs.push(rpc);
  const clock = new FakeClock();
  const readinessOf = options.readiness ?? ((address: string) => solReadiness(address));
  const fake = api((amount) => readinessOf(key.address, amount), clock, options.apiAnswerMs ?? 0);
  const config: SolanaKitConfig = {
    transport: fake.transport,
    clock,
    sleeper: new FakeSleeper(clock),
    wallet: { key: key.base58, network: "devnet", rpcUrl: rpc.url },
    ...(options.send !== undefined ? { send: options.send } : {}),
  };
  return { kit: createSolanaAgentKit(config), fake, rpc, key, clock };
}

function finalized(slot: number, err: unknown = null): ScriptedStatus {
  return { confirmationStatus: "finalized", err, slot };
}

/** A SOL transfer of `lamports` from `source` to `destination`, with the network fee. */
function solTransaction(
  source: string,
  lamports: number,
  slot: number,
  destination = DESTINATION,
): ScriptedTransaction {
  return {
    slot,
    fee: FEE_LAMPORTS,
    lamports: {
      [source]: { pre: 2_000_000_000, post: 2_000_000_000 - lamports - FEE_LAMPORTS },
      [destination]: { pre: 500_000_000, post: 500_000_000 + lamports },
    },
  };
}

/** An RPC that answers the latest blockhash, the signature, `finalized` and the transaction. */
function confirmedRpc(
  transaction: ScriptedTransaction,
  extra: Partial<FakeSolanaRpcOptions> = {},
): FakeSolanaRpcOptions {
  return {
    latestBlockhashes: [LIFETIME],
    send: { kind: "signature" },
    statuses: [finalized(transaction.slot)],
    blockHeights: [HEIGHT_WITHIN_WINDOW],
    transaction,
    ...extra,
  };
}

function solIntent(source: string, amount = "0.01"): TransferIntent {
  return { source, destination: DESTINATION, mint: "SOL", amount };
}

function usdcIntent(source: string): TransferIntent {
  return { source, destination: DESTINATION, mint: USDC_MINT, amount: "1" };
}

/** The outcome, or the error the submission raised (the assertions then fail on its members). */
async function submission(
  kit: SolanaAgentKit,
  intent: TransferIntent,
  limits: TransferSubmitLimits,
): Promise<unknown> {
  return kit.submitTransfer(intent, limits).then(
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

interface CompiledMessage {
  staticAccounts: string[];
  lifetimeToken: string;
  instructions: { programAddressIndex: number; accountIndices?: number[]; data?: Uint8Array }[];
}

/** The `index`-th sent wire transaction, decoded. */
function decodedSent(rpc: FakeSolanaRpc, index = 0) {
  const tx = getTransactionDecoder().decode(rpc.sent[index] ?? new Uint8Array());
  const message = getCompiledTransactionMessageDecoder().decode(
    tx.messageBytes,
  ) as unknown as CompiledMessage;
  return { tx, message };
}

/** The signature of the `index`-th sent transaction (its first signature), base58. */
function sentSignature(rpc: FakeSolanaRpc, index = 0): string {
  if (rpc.sent[index] === undefined) return "no sent transaction";
  const first = Object.values(decodedSent(rpc, index).tx.signatures)[0];
  return first ? getBase58Decoder().decode(first) : "unsigned";
}

/** The sent transaction's instructions with their program, account addresses and data bytes. */
function instructionsOf(message: CompiledMessage) {
  return message.instructions.map((instruction) => ({
    program: message.staticAccounts[instruction.programAddressIndex],
    accounts: (instruction.accountIndices ?? []).map((i) => message.staticAccounts[i]),
    data: Array.from(instruction.data ?? []),
  }));
}

function countOf(methods: readonly string[], method: string): number {
  return methods.filter((m) => m === method).length;
}

function apiPaths(fake: FakeTransport): string[] {
  return fake.requests.map((request) => new URL(request.url).pathname);
}

function readinessCount(fake: FakeTransport): number {
  return apiPaths(fake).filter((path) => path.endsWith("/transfer-readiness")).length;
}

function spentOf(kit: SolanaAgentKit, asset: string): string {
  return kit.send.spent()[asset] ?? "0";
}

function u64le(value: bigint): number[] {
  const out = Buffer.alloc(8);
  out.writeBigUInt64LE(value);
  return Array.from(out);
}

async function ataOf(owner: string): Promise<string> {
  const [pda] = await findAssociatedTokenPda({
    mint: address(USDC_MINT),
    owner: address(owner),
    tokenProgram: address(TOKEN_PROGRAM),
  });
  return pda;
}

/** `1` USDC to the destination, creating its token account; the source pays rent and fee. */
async function usdcWithAtaTransaction(source: string): Promise<ScriptedTransaction> {
  const sourceAta = await ataOf(source);
  const destinationAta = await ataOf(DESTINATION);
  return {
    slot: 400_000_003,
    fee: FEE_LAMPORTS,
    lamports: {
      [source]: { pre: 2_000_000_000, post: 2_000_000_000 - ATA_RENT_LAMPORTS - FEE_LAMPORTS },
      [destinationAta]: { pre: 0, post: ATA_RENT_LAMPORTS },
    },
    tokens: [
      {
        account: sourceAta,
        owner: source,
        mint: USDC_MINT,
        decimals: 6,
        pre: "1109038551",
        post: "1108038551",
      },
      {
        account: destinationAta,
        owner: DESTINATION,
        mint: USDC_MINT,
        decimals: 6,
        pre: null,
        post: "1000000",
      },
    ],
  };
}

/** A failed USDC transfer: no token balance moves; the source pays the fee. */
function failedUsdcTransaction(source: string): ScriptedTransaction {
  return {
    slot: 400_000_003,
    fee: FEE_LAMPORTS,
    err: CUSTOM_ERROR,
    lamports: { [source]: { pre: 2_000_000_000, post: 2_000_000_000 - FEE_LAMPORTS } },
  };
}

function fetchUrl(input: string | URL | Request): string {
  if (typeof input === "string") return new URL(input).href;
  return input instanceof URL ? input.href : new URL(input.url).href;
}

/** Records every `fetch` URL; only the fake RPC is reachable, anything else is refused. */
function recordFetches(rpc: FakeSolanaRpc): string[] {
  const urls: string[] = [];
  const realFetch = globalThis.fetch;
  vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
    const url = fetchUrl(input);
    urls.push(url);
    if (url !== new URL(rpc.url).href) {
      return Promise.reject(new TypeError("fetch failed: only the fake RPC is reachable"));
    }
    return realFetch(input, init);
  });
  return urls;
}

describe("submitTransfer: submit a transfer from an intent", () => {
  it("SOL transfer confirmed", async () => {
    const { kit, fake, rpc, key } = await submitKit({
      rpc: (source) => confirmedRpc(solTransaction(source, 10_000_000, 400_000_002)),
    });

    const outcome = await submission(kit, solIntent(key.address), { maxAmount: "0.5" });

    expectOutcome(outcome, {
      status: "confirmed",
      signature: sentSignature(rpc),
      delivered: { mint: "SOL", amount: "0.01" },
      slot: 400_000_002,
    });
    expect(readinessCount(fake), "one transfer readiness request").toBe(1);
    expect(countOf(rpc.methods, "sendTransaction"), "one sendTransaction").toBe(1);
  });

  it("USDC transfer with account creation confirmed", async () => {
    const { kit, rpc, key } = await submitKit({
      readiness: (source) =>
        usdcReadiness(source, {
          verdict: "ready",
          decimals: 6,
          amount_atomic: "1000000",
          requires_ata_creation: true,
          ata_creation_lamports: String(ATA_RENT_LAMPORTS),
        }),
      rpc: async (source) => confirmedRpc(await usdcWithAtaTransaction(source)),
    });

    const outcome = await submission(kit, usdcIntent(key.address), { maxAmount: "10" });

    expectOutcome(outcome, {
      status: "confirmed",
      delivered: { mint: USDC_MINT, amount: "1" },
    });
    expect(rpc.sent, "one signed transaction sent").toHaveLength(1);
    const [first] = instructionsOf(decodedSent(rpc).message);
    expect(first?.program, "the first instruction is the associated token program's").toBe(
      ATA_PROGRAM,
    );
    expect(first?.accounts.slice(0, 4), "payer, destination account, owner and mint").toEqual([
      key.address,
      await ataOf(DESTINATION),
      DESTINATION,
      USDC_MINT,
    ]);
  });
});

describe("submitTransfer: the kit signs the transfer it built", () => {
  it("Signed SOL transfer", async () => {
    const { kit, rpc, key } = await submitKit({
      rpc: (source) => confirmedRpc(solTransaction(source, 10_000_000, 400_000_002)),
    });

    await submission(kit, solIntent(key.address), { maxAmount: "0.5" });

    expect(rpc.sent, "one signed transaction sent").toHaveLength(1);
    const { tx, message } = decodedSent(rpc);
    expect(message.staticAccounts[0], "the wallet pays the fee").toBe(key.address);
    expect(message.lifetimeToken, "the RPC's latest blockhash as lifetime").toBe(FAKE_BLOCKHASH);
    expect(instructionsOf(message)).toEqual([
      {
        program: SYSTEM_PROGRAM,
        accounts: [key.address, DESTINATION],
        data: [2, 0, 0, 0, ...u64le(10_000_000n)],
      },
    ]);
    const signature = Object.values(tx.signatures)[0] as SignatureBytes;
    const publicKey = await getPublicKeyFromAddress(address(key.address));
    expect(await verifySignature(publicKey, signature, tx.messageBytes), "signature verifies").toBe(
      true,
    );
  });

  it("RPC unavailable before signing", async () => {
    const { kit, rpc, key } = await submitKit({
      rpc: (source) =>
        confirmedRpc(solTransaction(source, 10_000_000, 400_000_002), {
          latestBlockhashes: ["drop"],
        }),
      send: { budget: { SOL: "0.5" } },
    });

    const error = await submission(kit, solIntent(key.address), { maxAmount: "0.5" });

    expect(error).toBeInstanceOf(CriptonNetworkError);
    expect((error as CriptonNetworkError).code).toBe("network-error");
    expect(rpc.methods, "nothing is sent").not.toContain("sendTransaction");
    expect(rpc.sent, "no transaction attempt").toHaveLength(0);
    expect(spentOf(kit, "SOL"), "nothing counted").toBe("0");
  });
});

describe("submitTransfer: Solana send budget per asset", () => {
  it("Solana budget spent refuses before readiness", async () => {
    const { kit, fake, rpc, key } = await submitKit({
      readiness: sol03Readiness,
      rpc: (source) => confirmedRpc(solTransaction(source, 300_000_000, 400_000_002)),
      send: { budget: { SOL: "0.5" } },
    });
    const first = await submission(kit, solIntent(key.address, "0.3"), { maxAmount: "0.5" });
    expectOutcome(first, { status: "confirmed" });
    expect(spentOf(kit, "SOL"), "the confirmed submission counts").toBe("0.3");

    const error = await submission(kit, solIntent(key.address, "0.3"), { maxAmount: "0.5" });

    expect(error).toBeInstanceOf(CriptonPaymentError);
    expect((error as CriptonPaymentError).code).toBe("payment-budget-exhausted");
    expect(readinessCount(fake), "no readiness request for the refused submission").toBe(1);
    expect(rpc.sent, "nothing more is signed").toHaveLength(1);
  });

  it("Solana submission without a budget", async () => {
    const { kit, rpc, key } = await submitKit({
      readiness: sol03Readiness,
      // The first status lookup has not seen the first transaction yet (inside its window).
      rpc: (source) =>
        confirmedRpc(solTransaction(source, 300_000_000, 400_000_002), {
          latestBlockhashes: [
            LIFETIME,
            { blockhash: SECOND_BLOCKHASH, lastValidBlockHeight: LAST_VALID_BLOCK_HEIGHT + 1 },
          ],
          statuses: [null, finalized(400_000_002)],
        }),
    });

    const first = await submission(kit, solIntent(key.address, "0.3"), { maxAmount: "0.5" });
    const second = await submission(kit, solIntent(key.address, "0.3"), { maxAmount: "0.5" });

    expectOutcome(first, { status: "confirmed" });
    expectOutcome(second, { status: "confirmed" });
    expect(rpc.sent, "both transfers signed and sent").toHaveLength(2);
  });
});

describe("submitTransfer: Solana confirmation from the node", () => {
  it("Finalized with an error", async () => {
    const { kit, key } = await submitKit({
      readiness: (source) => usdcReadiness(source),
      rpc: (source) =>
        confirmedRpc(failedUsdcTransaction(source), {
          statuses: [finalized(400_000_003, CUSTOM_ERROR)],
        }),
    });

    const outcome = await submission(kit, usdcIntent(key.address), { maxAmount: "10" });

    expectOutcome(outcome, {
      status: "failed",
      code: '{"InstructionError":[0,{"Custom":1}]}',
      delivered: null,
      feeSol: "0.000005",
    });
  });

  it("Transaction unreadable after finalization", async () => {
    const { kit, key } = await submitKit({
      rpc: (source) =>
        confirmedRpc(solTransaction(source, 10_000_000, 400_000_002), { transaction: "drop" }),
    });

    const outcome = await submission(kit, solIntent(key.address), { maxAmount: "0.5" });

    expectOutcome(outcome, { status: "confirmed", delivered: null });
  });

  it("Expired blockhash", async () => {
    const { kit, rpc, key } = await submitKit({
      rpc: () => ({
        latestBlockhashes: [LIFETIME],
        send: { kind: "signature" },
        statuses: [null],
        blockHeights: [400_000_151],
        transaction: null,
      }),
    });

    const outcome = await submission(kit, solIntent(key.address), { maxAmount: "0.5" });

    expectOutcome(outcome, {
      status: "expired",
      lastValidBlockHeight: 400_000_150,
      feeSol: "0",
    });
    expect(rpc.methods, "the finalized block height was read").toContain("getBlockHeight");
    const lookups = rpc.requests.filter((r) => r.method === "getSignatureStatuses");
    expect(lookups.length, "the status was looked up").toBeGreaterThan(0);
    expect(
      lookups.map((r) => r.params[1]),
      "every status lookup searches the history",
    ).toEqual(lookups.map(() => ({ searchTransactionHistory: true })));
  });

  it("RPC unreachable after sending", async () => {
    const { kit, rpc, key } = await submitKit({
      rpc: () => ({
        latestBlockhashes: [LIFETIME],
        send: { kind: "drop" },
        statuses: ["drop"],
        blockHeights: ["drop"],
        transaction: "drop",
      }),
    });

    const outcome = await submission(kit, solIntent(key.address), { maxAmount: "0.5" });

    expectOutcome(outcome, { status: "pending", signature: sentSignature(rpc) });
    expect(rpc.sent, "signed once and sent once").toHaveLength(1);
    expect(countOf(rpc.methods, "sendTransaction"), "one sendTransaction").toBe(1);
  });
});

describe("submitTransfer: a Solana submission stays within its time limit", () => {
  it("Solana deadline passed before signing", async () => {
    const { kit, rpc, key } = await submitKit({
      rpc: (source) => confirmedRpc(solTransaction(source, 10_000_000, 400_000_002)),
      send: { budget: { SOL: "0.5" } },
      apiAnswerMs: SLOW_API_ANSWER_MS,
    });

    const error = await submission(kit, solIntent(key.address), { maxAmount: "0.5" });

    expect(error).toBeInstanceOf(CriptonNetworkError);
    expect((error as CriptonNetworkError).code).toBe("timeout");
    expect(rpc.methods, "nothing is sent").not.toContain("sendTransaction");
    expect(rpc.sent, "no transaction attempt").toHaveLength(0);
    expect(spentOf(kit, "SOL"), "nothing counted").toBe("0");
  });

  it("Stalled RPC request ends at the deadline", async () => {
    vi.useFakeTimers();
    const { kit, rpc, key, clock } = await submitKit({
      rpc: (source) => confirmedRpc(solTransaction(source, 10_000_000, 400_000_002)),
    });
    const held = rpc.holdNextStatus();
    const startMs = clock.nowMs();

    const running = submission(kit, solIntent(key.address), { maxAmount: "0.5" });
    await held.reached;
    const remainingMs = startMs + DEADLINE_MS - clock.nowMs();
    const outcome = await afterTimePasses(clock, running, remainingMs);

    expect(outcome, "the submission ended once 45 s had passed").not.toBe(STILL_RUNNING);
    expectOutcome(outcome, { status: "pending", signature: sentSignature(rpc) });
  });
});

describe("submitTransfer: identical Solana transfers are not sent twice", () => {
  it("Identical transfer in flight", async () => {
    const { kit, rpc, key } = await submitKit({
      readiness: sol03Readiness,
      rpc: (source) => confirmedRpc(solTransaction(source, 300_000_000, 400_000_002)),
    });
    const held = rpc.holdNextStatus();
    const first = submission(kit, solIntent(key.address, "0.3"), { maxAmount: "0.5" });
    await held.reached;

    const second = await submission(kit, solIntent(key.address, "0.3"), { maxAmount: "0.5" });
    const sendsWhileInFlight = countOf(rpc.methods, "sendTransaction");
    held.release();
    await first;

    expect(second).toBeInstanceOf(CriptonPaymentError);
    expect((second as CriptonPaymentError).code).toBe("payment-busy");
    expect(sendsWhileInFlight, "exactly one sendTransaction").toBe(1);
  });

  it("Different transfer in flight", async () => {
    const { kit, rpc, key } = await submitKit({
      readiness: solAmountReadiness,
      rpc: (source) => confirmedRpc(solTransaction(source, 300_000_000, 400_000_002)),
    });
    const held = rpc.holdNextStatus();
    const first = submission(kit, solIntent(key.address, "0.3"), { maxAmount: "0.5" });
    await held.reached;

    const second = await submission(kit, solIntent(key.address, "0.2"), { maxAmount: "0.5" });
    const sendsWhileInFlight = countOf(rpc.methods, "sendTransaction");
    held.release();
    await first;

    expect(second, "the second transfer is not refused").not.toBeInstanceOf(Error);
    expect(rpc.sent, "both transfers signed and sent").toHaveLength(2);
    expect(sendsWhileInFlight, "two sendTransaction").toBe(2);
  });
});

describe("submitTransfer: simulation failures are rejected", () => {
  it("Preflight failure rejected", async () => {
    const { kit, rpc, key } = await submitKit({
      readiness: (source) => usdcReadiness(source),
      rpc: () => ({
        latestBlockhashes: [LIFETIME],
        send: { kind: "preflight-failure", err: CUSTOM_ERROR },
        statuses: [null],
        blockHeights: [HEIGHT_WITHIN_WINDOW],
        transaction: null,
      }),
    });

    const outcome = await submission(kit, usdcIntent(key.address), { maxAmount: "10" });

    expectOutcome(outcome, {
      status: "rejected",
      code: '{"InstructionError":[0,{"Custom":1}]}',
      feeSol: "0",
    });
    expect(rpc.methods, "no status lookup").not.toContain("getSignatureStatuses");
  });
});

describe("submitTransfer: no verification after a Solana submission", () => {
  it("Solana submission sends no verification", async () => {
    const { kit, fake, key } = await submitKit({
      rpc: (source) => confirmedRpc(solTransaction(source, 10_000_000, 400_000_002)),
    });

    const outcome = await submission(kit, solIntent(key.address), { maxAmount: "0.5" });

    expectOutcome(outcome, { status: "confirmed" });
    const paths = apiPaths(fake);
    expect(paths.at(-1), "no API request after the transfer readiness request").toMatch(
      /\/transfer-readiness$/,
    );
    expect(
      paths.filter((p) => p.includes("/payment/verify") || p.includes("/x402/preflight")),
    ).toEqual([]);
  });
});

describe("transfer-submission: a Solana outcome names its blockhash", () => {
  it("Pending outcome carries its blockhash", async () => {
    const { kit, fake, rpc, key } = await submitKit({
      // The send is answered; every RPC call after it fails.
      rpc: () => ({
        latestBlockhashes: [EXAMPLE_LIFETIME],
        send: { kind: "signature" },
        statuses: ["drop"],
        blockHeights: ["drop"],
        transaction: "drop",
      }),
      send: { max: { SOL: "0.5" }, budget: { SOL: "2" } },
    });

    const outcome = await submission(kit, solIntent(key.address), { maxAmount: "0.5" });

    expectOutcome(outcome, {
      status: "pending",
      blockhash: EXAMPLE_BLOCKHASH,
      lastValidBlockHeight: 400_000_150,
    });
    expect(decodedSent(rpc).message.lifetimeToken, "signed with that blockhash").toBe(
      EXAMPLE_BLOCKHASH,
    );
    const paths = apiPaths(fake);
    const readinessAt = paths.findIndex((path) => path.endsWith("/transfer-readiness"));
    expect(readinessAt, "the transfer readiness request was sent").toBeGreaterThanOrEqual(0);
    expect(paths.slice(readinessAt + 1), "no API request after the readiness request").toEqual([]);
  });

  it("Confirmed outcome carries its blockhash", async () => {
    const { kit, rpc, key } = await submitKit({
      rpc: (source) =>
        confirmedRpc(solTransaction(source, 10_000_000, 400_000_002), {
          latestBlockhashes: [EXAMPLE_LIFETIME],
        }),
    });

    const outcome = await submission(kit, solIntent(key.address), { maxAmount: "0.5" });

    expectOutcome(outcome, { status: "confirmed", blockhash: EXAMPLE_BLOCKHASH });
    expect(decodedSent(rpc).message.lifetimeToken, "signed with that blockhash").toBe(
      EXAMPLE_BLOCKHASH,
    );
  });
});

describe("submitTransfer: the Solana key never leaves the signer", () => {
  it("Key absent from the outcome", async () => {
    const { kit, key } = await submitKit({
      rpc: (source) => confirmedRpc(solTransaction(source, 10_000_000, 400_000_002)),
    });

    const outcome = await submission(kit, solIntent(key.address), { maxAmount: "0.5" });

    expectOutcome(outcome, { status: "confirmed" });
    const serialized = JSON.stringify(outcome);
    expect(serialized).not.toContain(key.base58);
    expect(serialized).not.toContain(key.jsonArray);
  });
});

describe("solana-payment-option: Solana payer configuration", () => {
  it("Solana submissions use the configured RPC", async () => {
    const { kit, rpc, key } = await submitKit({
      rpc: (source) => confirmedRpc(solTransaction(source, 10_000_000, 400_000_002)),
    });
    const urls = recordFetches(rpc);

    await submission(kit, solIntent(key.address), { maxAmount: "0.5" });

    expect(rpc.methods, "the submission reached the RPC").toContain("sendTransaction");
    expect(new Set(urls)).toEqual(new Set([new URL(rpc.url).href]));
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

describe("transfer-submission: Solana submissions need a wallet key", () => {
  it("Send limits with an external signer", () => {
    const external = recordingSigner();

    const thrown = thrownBy(() =>
      createSolanaAgentKit({
        transport: new FakeTransport().transport,
        wallet: { signer: external.signer, network: "devnet" },
        send: { max: { SOL: "0.5" }, budget: { SOL: "2" } },
      }),
    );

    expect(thrown, "the error creating the kit").toBeInstanceOf(CriptonValidationError);
    expect(thrown).toMatchObject({ code: "invalid-input", field: "send" });
  });

  it("Submission from an external signer wallet", async () => {
    const external = recordingSigner();
    const rpc = await startFakeSolanaRpc(
      confirmedRpc(solTransaction(external.address, 10_000_000, 400_000_002)),
    );
    rpcs.push(rpc);
    const fake = new FakeTransport().respondWith(() => ({ body: solReadiness(external.address) }));
    const kit = createSolanaAgentKit({
      transport: fake.transport,
      wallet: { signer: external.signer, network: "devnet", rpcUrl: rpc.url },
    });

    const call = kit.submitTransfer(solIntent(external.address, "0.01"), { maxAmount: "0.01" });

    await expect(call, "the submission").rejects.toBeInstanceOf(CriptonValidationError);
    await expect(call).rejects.toMatchObject({
      code: "invalid-input",
      field: "wallet",
      message: expect.stringContaining("need a wallet key"),
    });
    expect(fake.requests, "API requests sent").toHaveLength(0);
    expect(rpc.methods, "RPC requests sent").toEqual([]);
    expect(external.record.transactionCalls, "signTransactions calls").toBe(0);
    expect(external.record.messageCalls, "signMessages calls").toBe(0);
  });
});

/** `send` with the send members, through a cast. */
function sendWith(fields: Record<string, unknown>): NonNullable<SolanaKitConfig["send"]> {
  return fields as NonNullable<SolanaKitConfig["send"]>;
}

/** An owner address that is not `DESTINATION`. */
const OTHER_DESTINATION = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const SOL_LIMITS = { max: { SOL: "0.5" }, budget: { SOL: "2" } };

/** A kit whose API and RPC answer a 0.01 SOL transfer to `OTHER_DESTINATION` as finalized. */
function otherDestinationKit(send: SolanaKitConfig["send"]): Promise<Setup> {
  return submitKit({
    readiness: (source) => solReadiness(source, { destination: OTHER_DESTINATION }),
    rpc: (source) =>
      confirmedRpc(solTransaction(source, 10_000_000, 400_000_002, OTHER_DESTINATION)),
    send,
  });
}

function toOtherDestination(source: string): TransferIntent {
  return { source, destination: OTHER_DESTINATION, mint: "SOL", amount: "0.01" };
}

describe("transfer-submission: Solana send destination allowlist", () => {
  it("Destination not in the Solana allowlist", async () => {
    const { kit, fake, rpc, key } = await otherDestinationKit(
      sendWith({ ...SOL_LIMITS, destinations: [DESTINATION] }),
    );

    const error = await submission(kit, toOtherDestination(key.address), { maxAmount: "0.5" });

    expect(error, "the submission's error").toBeInstanceOf(CriptonValidationError);
    expect(error).toMatchObject({ code: "invalid-input", field: "destination" });
    expect(fake.requests, "no API request").toHaveLength(0);
    expect(rpc.methods, "no RPC request").toEqual([]);
    expect(rpc.sent, "nothing is signed and sent").toHaveLength(0);
    expect(spentOf(kit, "SOL"), "nothing is counted").toBe("0");
  });

  it("Listed Solana destination submits", async () => {
    const { kit, key } = await submitKit({
      rpc: (source) => confirmedRpc(solTransaction(source, 10_000_000, 400_000_002)),
      send: sendWith({ ...SOL_LIMITS, destinations: [DESTINATION] }),
    });

    const outcome = await submission(kit, solIntent(key.address), { maxAmount: "0.5" });

    expectOutcome(outcome, { status: "confirmed" });
  });

  it("Solana destinations without an allowlist", async () => {
    const { kit, key } = await otherDestinationKit(sendWith(SOL_LIMITS));

    const outcome = await submission(kit, toOtherDestination(key.address), { maxAmount: "0.5" });

    expectOutcome(outcome, { status: "confirmed" });
  });

  it("Invalid Solana allowlist entry", () => {
    const thrown = thrownBy(() =>
      createSolanaAgentKit({
        transport: new FakeTransport().transport,
        wallet: { key: throwawayKey().base58, network: "devnet" },
        send: sendWith({ destinations: ["not-an-address"] }),
      }),
    );

    expect(thrown, "the error creating the kit").toBeInstanceOf(CriptonValidationError);
    expect(thrown).toMatchObject({ code: "invalid-input", field: "send.destinations" });
  });
});

const COMPUTE_BUDGET_PROGRAM = "ComputeBudget111111111111111111111111111111";

describe("transfer-submission: Solana submissions take no fee from the API", () => {
  it("No priority fee instruction", async () => {
    const { kit, rpc, key } = await submitKit({
      readiness: (source) =>
        usdcReadiness(source, {
          verdict: "ready",
          decimals: 6,
          amount_atomic: "1000000",
          requires_ata_creation: true,
          ata_creation_lamports: String(ATA_RENT_LAMPORTS),
        }),
      rpc: async (source) => confirmedRpc(await usdcWithAtaTransaction(source)),
      send: sendWith({ max: { [USDC_MINT]: "10" }, budget: { [USDC_MINT]: "50" } }),
    });

    const outcome = await submission(kit, usdcIntent(key.address), { maxAmount: "10" });

    expectOutcome(outcome, { status: "confirmed" });
    expect(rpc.sent, "one signed transaction sent").toHaveLength(1);
    const programs = instructionsOf(decodedSent(rpc).message).map((i) => i.program);
    expect(programs, "no compute budget instruction").not.toContain(COMPUTE_BUDGET_PROGRAM);
    expect(programs, "only the associated token account and token programs").toEqual([
      ATA_PROGRAM,
      TOKEN_PROGRAM,
    ]);
  });
});
