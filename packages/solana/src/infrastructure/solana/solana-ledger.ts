import { CriptonValidationError, type Clock, type Sleeper } from "@criptonlabs/agent-apis-core";
import {
  appendTransactionMessageInstructions,
  blockhash,
  createDefaultRpcTransport,
  createKeyPairSignerFromBytes,
  createSolanaRpcFromTransport,
  createTransactionMessage,
  getBase64EncodedWireTransaction,
  getSignatureFromTransaction,
  isJsonRpcPayload,
  isSolanaError,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signature as toSignature,
  signTransactionMessageWithSigners,
  SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE,
  type Base64EncodedWireTransaction,
  type KeyPairSigner,
  type RpcTransport,
  type TokenBalance,
} from "@solana/kit";
import { DEVNET_RPC_URL, MAINNET_RPC_URL } from "@x402/svm";
import type { SolanaLedgerPort, SolanaStatus, SolanaTxBalances } from "../../application/ports.js";
import type { TransferPlan } from "../../domain/prepared-transfer.js";
import type { SolanaNetworkName } from "../../domain/solana-assets.js";
import { errorCode, type TokenBalanceEntry } from "../../domain/submission.js";
import { parsePayerKey } from "../x402/payer-key.js";
import { transferInstructions } from "./instruction-builder.js";

export interface SolanaLedgerConfig {
  key: string;
  network: SolanaNetworkName;
  rpcUrl?: string;
}

/** The submission's deadline on the kit's clock (design D10, 10.2 W2). */
export interface SubmissionDeadline {
  deadlineMs: number;
  clock: Clock;
}

type Lifetime = { blockhash: string; lastValidBlockHeight: number };
type SendAnswer = Awaited<ReturnType<SolanaLedgerPort["send"]>>;
type SolanaRpc = ReturnType<typeof createSolanaRpcFromTransport>;
type GetTransactionAnswer = Awaited<ReturnType<ReturnType<SolanaRpc["getTransaction"]>["send"]>>;
type FoundTransaction = NonNullable<GetTransactionAnswer>;

/** The process clock, used when the configuration has none (as the core's API client does). */
export const SYSTEM_CLOCK: Clock = { nowMs: () => Date.now() };

/** Waits on the process timers, used when the configuration has no sleeper (design D10). */
export const SYSTEM_SLEEPER: Sleeper = {
  sleep: (ms) =>
    new Promise((resolve) => {
      setTimeout(resolve, ms);
    }),
};

/** The `@x402/svm` default RPC of each network, the one `createRpcClient` resolves (design D7). */
const DEFAULT_RPC_URLS: Record<SolanaNetworkName, string> = {
  mainnet: MAINNET_RPC_URL,
  devnet: DEVNET_RPC_URL,
};

/** The RPC's error of a failed preflight simulation, kept from the JSON-RPC answer of `sendTransaction`. */
interface KeptPreflight {
  err?: { value: unknown };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/**
 * Runs one RPC request with an abort signal fired once the time left until the deadline has passed
 * (design D10, 10.2 W2): the aborted request fails like any failed request.
 */
async function untilDeadline<T>(
  deadline: SubmissionDeadline,
  request: (abortSignal: AbortSignal) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  const remainingMs = Math.max(0, deadline.deadlineMs - deadline.clock.nowMs());
  const timer = setTimeout(() => controller.abort(), remainingMs);
  try {
    return await request(controller.signal);
  } finally {
    clearTimeout(timer);
  }
}

/** The wallet's key pair signer, as the payer derives it; never echoes the key. */
export async function walletSignerOf(key: string): Promise<KeyPairSigner> {
  const bytes = parsePayerKey(key, "key");
  try {
    return await createKeyPairSignerFromBytes(bytes);
  } catch {
    throw new CriptonValidationError("key", "key is not a valid Solana secret key");
  }
}

/** The raw `data.err` of a JSON-RPC answer reporting a failed preflight simulation; else undefined. */
function preflightErrOf(response: unknown): { value: unknown } | undefined {
  const error = isRecord(response) ? response["error"] : undefined;
  if (!isRecord(error)) return undefined;
  if (
    Number(error["code"]) !==
    SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE
  ) {
    return undefined;
  }
  const data = error["data"];
  return isRecord(data) && "err" in data ? { value: data["err"] } : undefined;
}

/**
 * The transport of `createSolanaRpc` over `url`, keeping the raw simulation error of a failed
 * preflight: `@solana/kit` keeps only a mapped cause in the error it raises.
 */
function keepingTransport(url: string, kept: KeptPreflight): RpcTransport {
  const transport = createDefaultRpcTransport({ url });
  return async <T>(config: Parameters<RpcTransport>[0]) => {
    const response = await transport<T>(config);
    if (isJsonRpcPayload(config.payload) && config.payload.method === "sendTransaction") {
      const err = preflightErrOf(response);
      if (err !== undefined) kept.err = err;
    }
    return response;
  };
}

async function signedWire(
  signer: KeyPairSigner,
  plan: TransferPlan,
  lifetime: Lifetime,
): Promise<{ wire: string; signature: string }> {
  const instructions = await transferInstructions(plan, signer);
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayerSigner(signer, m),
    (m) =>
      setTransactionMessageLifetimeUsingBlockhash(
        {
          blockhash: blockhash(lifetime.blockhash),
          lastValidBlockHeight: BigInt(lifetime.lastValidBlockHeight),
        },
        m,
      ),
    (m) => appendTransactionMessageInstructions(instructions, m),
  );
  const signed = await signTransactionMessageWithSigners(message);
  return {
    wire: getBase64EncodedWireTransaction(signed),
    signature: getSignatureFromTransaction(signed),
  };
}

/** One `sendTransaction` (design D8): a failed preflight is final; any other failure throws. */
async function sendWire(
  rpc: SolanaRpc,
  kept: KeptPreflight,
  wire: string,
  abortSignal: AbortSignal,
): Promise<SendAnswer> {
  try {
    await rpc
      .sendTransaction(wire as Base64EncodedWireTransaction, {
        encoding: "base64",
        preflightCommitment: "confirmed",
      })
      .send({ abortSignal });
    return { kind: "sent" };
  } catch (error) {
    const preflight = kept.err;
    const rejected = isSolanaError(
      error,
      SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE,
    );
    if (!rejected || preflight === undefined) throw error;
    return { kind: "rejected", code: errorCode(preflight.value) };
  }
}

async function statusOf(
  rpc: SolanaRpc,
  signature: string,
  abortSignal: AbortSignal,
): Promise<SolanaStatus> {
  const { value } = await rpc
    .getSignatureStatuses([toSignature(signature)], { searchTransactionHistory: true })
    .send({ abortSignal });
  const entry = value[0];
  if (entry === null || entry === undefined) return { kind: "unknown" };
  if (entry.confirmationStatus !== "finalized") return { kind: "in-flight" };
  return { kind: "finalized", err: entry.err, slot: Number(entry.slot) };
}

function tokenBalancesOf(balances: readonly TokenBalance[] | undefined): TokenBalanceEntry[] {
  return (balances ?? []).flatMap((balance) =>
    balance.owner === undefined
      ? []
      : [{ owner: balance.owner, mint: balance.mint, amount: balance.uiTokenAmount.amount }],
  );
}

function balancesOf(
  tx: FoundTransaction,
  meta: NonNullable<FoundTransaction["meta"]>,
): SolanaTxBalances {
  return {
    accountKeys: tx.transaction.message.accountKeys,
    preBalances: meta.preBalances.map(String),
    postBalances: meta.postBalances.map(String),
    preTokenBalances: tokenBalancesOf(meta.preTokenBalances),
    postTokenBalances: tokenBalancesOf(meta.postTokenBalances),
    fee: String(meta.fee),
    slot: Number(tx.slot),
  };
}

async function transactionOf(
  rpc: SolanaRpc,
  signature: string,
  abortSignal: AbortSignal,
): Promise<SolanaTxBalances | null> {
  const tx = await rpc
    .getTransaction(toSignature(signature), {
      commitment: "finalized",
      encoding: "json",
      maxSupportedTransactionVersion: 0,
    })
    .send({ abortSignal });
  if (tx === null || tx.meta === null) return null;
  return balancesOf(tx, tx.meta);
}

async function latestLifetimeOf(rpc: SolanaRpc, abortSignal: AbortSignal): Promise<Lifetime> {
  const { value } = await rpc.getLatestBlockhash().send({ abortSignal });
  return {
    blockhash: value.blockhash,
    lastValidBlockHeight: Number(value.lastValidBlockHeight),
  };
}

/**
 * The Solana RPC of one submission (design D7, D8) at `rpcUrl`, or the `@x402/svm` default of the
 * network; every request still in flight at the submission's deadline is aborted (design D10), and
 * it signs with the wallet, whose key stays here.
 */
export function createSolanaLedger(
  cfg: SolanaLedgerConfig,
  deadline: SubmissionDeadline,
): SolanaLedgerPort {
  const kept: KeptPreflight = {};
  const url =
    cfg.rpcUrl !== undefined && cfg.rpcUrl !== "" ? cfg.rpcUrl : DEFAULT_RPC_URLS[cfg.network];
  const rpc = createSolanaRpcFromTransport(keepingTransport(url, kept));
  return {
    latestBlockhash: () => untilDeadline(deadline, (signal) => latestLifetimeOf(rpc, signal)),
    sign: async (plan, lifetime) => signedWire(await walletSignerOf(cfg.key), plan, lifetime),
    send: (wire) => untilDeadline(deadline, (signal) => sendWire(rpc, kept, wire, signal)),
    status: (signature) => untilDeadline(deadline, (signal) => statusOf(rpc, signature, signal)),
    finalizedBlockHeight: () =>
      untilDeadline(deadline, async (abortSignal) =>
        Number(await rpc.getBlockHeight({ commitment: "finalized" }).send({ abortSignal })),
      ),
    transaction: (signature) =>
      untilDeadline(deadline, (signal) => transactionOf(rpc, signature, signal)),
  };
}
