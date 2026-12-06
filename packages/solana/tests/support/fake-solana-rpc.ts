import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import {
  getBase58Decoder,
  getBase58Encoder,
  getBase64Encoder,
  getCompiledTransactionMessageDecoder,
  getTransactionDecoder,
} from "@solana/kit";
import { getMintEncoder, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";

/** A status the RPC reports for a signature it has seen (`getSignatureStatuses` entry). */
export interface ScriptedStatus {
  confirmationStatus: "processed" | "confirmed" | "finalized";
  /** The transaction error (`null` when it succeeded), as the RPC's JSON. */
  err: unknown;
  slot: number;
}

/** Lamport balance of one account of the transaction, before and after it. */
export interface LamportChange {
  pre: number;
  post: number;
}

/** Token balance of one token account of the transaction; `null` when the account did not exist. */
export interface TokenChange {
  account: string;
  owner: string;
  mint: string;
  decimals: number;
  pre: string | null;
  post: string | null;
  programId?: string;
}

/**
 * The finalized transaction `getTransaction` (`json`) answers for a sent signature. Account keys,
 * header and instructions come from the sent wire; accounts absent from `lamports` keep
 * `UNCHANGED_LAMPORTS`.
 */
export interface ScriptedTransaction {
  slot: number;
  fee: number;
  err?: unknown;
  lamports?: Readonly<Record<string, LamportChange>>;
  tokens?: readonly TokenChange[];
}

/** How `sendTransaction` answers: the signature, a failed preflight simulation, or no answer. */
export type SendScript =
  | { kind: "signature" }
  | { kind: "preflight-failure"; err: unknown }
  | { kind: "drop" };

/** A scripted answer, or `"drop"`: the connection is closed without an HTTP answer. */
export type Step<T> = T | "drop";

export interface FakeSolanaRpcOptions {
  /** One per `getLatestBlockhash` call, the last one repeating; default `FAKE_BLOCKHASH`, `400000150`. */
  latestBlockhashes?: readonly Step<{ blockhash: string; lastValidBlockHeight: number }>[];
  /** Absent: `sendTransaction` is not supported (JSON-RPC error -32601). */
  send?: SendScript;
  /** One per `getSignatureStatuses` call, the last one repeating; absent: not supported. */
  statuses?: readonly Step<ScriptedStatus | null>[];
  /** One per `getBlockHeight` call, the last one repeating; absent: not supported. */
  blockHeights?: readonly Step<number>[];
  /** The answer of every `getTransaction` call for a sent signature; absent: not supported. */
  transaction?: Step<ScriptedTransaction | null>;
}

/** A `getSignatureStatuses` answer the test holds: it stays unsent until `release`. */
export interface HeldStatus {
  /** Resolves when the RPC receives the held status lookup. */
  readonly reached: Promise<void>;
  release(): void;
}

export interface FakeSolanaRpc {
  url: string;
  /** Every JSON-RPC method name received, in order. */
  methods: string[];
  /** Every JSON-RPC request received (method and params), in order. */
  requests: { method: string; params: unknown[] }[];
  /** The wire bytes of every `sendTransaction` attempt, in order (whatever the answer). */
  sent: Uint8Array[];
  /** Holds the answer of the next `getSignatureStatuses` call until the test releases it. */
  holdNextStatus(): HeldStatus;
  stop(): Promise<void>;
}

interface RpcRequest {
  id: unknown;
  method: string;
  params?: unknown[];
}

type Answer = { result: unknown } | { error: { code: number; message: string; data?: unknown } };

interface Hold {
  reach: () => void;
  answer: Promise<void>;
}

interface RpcState {
  options: FakeSolanaRpcOptions;
  record: FakeSolanaRpc;
  calls: Record<string, number>;
  statusHolds: Hold[];
}

const SLOT = 400_000_000;
const BLOCKHASH = getBase58Decoder().decode(new Uint8Array(32).fill(7));
const UNCHANGED_LAMPORTS = 1_000_000_000;
const base58 = getBase58Decoder();

function mintAccount(decimals: number): unknown {
  const data = getMintEncoder().encode({
    mintAuthority: null,
    supply: 1_000_000_000_000n,
    decimals,
    isInitialized: true,
    freezeAuthority: null,
  });
  return {
    data: [Buffer.from(data).toString("base64"), "base64"],
    executable: false,
    lamports: 1_461_600,
    owner: TOKEN_PROGRAM_ADDRESS,
    rentEpoch: 0,
    space: data.length,
  };
}

/** The scripted step of the `n`-th call (0-based), the last one repeating. */
function stepAt<T>(steps: readonly T[], n: number): T | undefined {
  return steps[Math.min(n, steps.length - 1)];
}

function nextCall(state: RpcState, method: string): number {
  const n = state.calls[method] ?? 0;
  state.calls[method] = n + 1;
  return n;
}

function notSupported(method: string): Answer {
  return { error: { code: -32601, message: `fake-solana-rpc: ${method} not supported` } };
}

function textOf(param: unknown): string {
  return typeof param === "string" ? param : "";
}

/** Wire bytes of a `sendTransaction` param: base64 or base58 (the RPC's default) per `encoding`. */
function wireOf(params: unknown[]): Uint8Array {
  const config = (params[1] ?? {}) as { encoding?: string };
  const text = textOf(params[0]);
  if (config.encoding === "base64") return new Uint8Array(getBase64Encoder().encode(text));
  return new Uint8Array(getBase58Encoder().encode(text));
}

/** The transaction's signature: its first signature (the fee payer's), base58. */
function signatureOf(wire: Uint8Array): string {
  try {
    const first = Object.values(getTransactionDecoder().decode(wire).signatures)[0];
    return first ? base58.decode(first) : "";
  } catch {
    return "";
  }
}

function sentWire(state: RpcState, signature: string): Uint8Array | undefined {
  if (signature === "") return undefined;
  return state.record.sent.find((wire) => signatureOf(wire) === signature);
}

/** Agave's `RpcSimulateTransactionResult` of a failed preflight (JSON-RPC error -32002 `data`). */
function preflightFailure(err: unknown): Answer {
  return {
    error: {
      code: -32002,
      message:
        "Transaction simulation failed: Error processing Instruction 0: custom program error: 0x1",
      data: {
        accounts: null,
        err,
        fee: null,
        innerInstructions: null,
        loadedAccountsDataSize: 0,
        loadedAddresses: null,
        logs: [],
        postBalances: null,
        postTokenBalances: null,
        preBalances: null,
        preTokenBalances: null,
        replacementBlockhash: null,
        returnData: null,
        unitsConsumed: 0,
      },
    },
  };
}

function sendTransaction(state: RpcState, params: unknown[]): Step<Answer> {
  const wire = wireOf(params);
  state.record.sent.push(wire);
  const script = state.options.send;
  if (script === undefined) return notSupported("sendTransaction");
  if (script.kind === "drop") return "drop";
  const skipPreflight = (params[1] as { skipPreflight?: boolean } | undefined)?.skipPreflight;
  if (script.kind === "preflight-failure" && skipPreflight !== true) {
    return preflightFailure(script.err);
  }
  return { result: signatureOf(wire) };
}

function statusEntry(status: ScriptedStatus): unknown {
  return {
    slot: status.slot,
    confirmations: status.confirmationStatus === "finalized" ? null : 1,
    err: status.err,
    status: status.err === null ? { Ok: null } : { Err: status.err },
    confirmationStatus: status.confirmationStatus,
  };
}

/** Each requested signature: the scripted status when it was sent here, else `null` (unseen). */
function getSignatureStatuses(state: RpcState, params: unknown[]): Step<Answer> {
  const steps = state.options.statuses;
  if (steps === undefined) return notSupported("getSignatureStatuses");
  const step = stepAt(steps, nextCall(state, "getSignatureStatuses"));
  if (step === "drop") return "drop";
  const signatures = (params[0] ?? []) as string[];
  const value = signatures.map((signature) =>
    step && sentWire(state, signature) ? statusEntry(step) : null,
  );
  return { result: { context: { slot: SLOT + 3 }, value } };
}

function getBlockHeight(state: RpcState): Step<Answer> {
  const steps = state.options.blockHeights;
  if (steps === undefined) return notSupported("getBlockHeight");
  const step = stepAt(steps, nextCall(state, "getBlockHeight"));
  return step === "drop" ? "drop" : { result: step };
}

function getLatestBlockhash(state: RpcState): Step<Answer> {
  const steps = state.options.latestBlockhashes ?? [
    { blockhash: BLOCKHASH, lastValidBlockHeight: SLOT + 150 },
  ];
  const value = stepAt(steps, nextCall(state, "getLatestBlockhash"));
  return value === "drop" ? "drop" : { result: { context: { slot: SLOT }, value } };
}

/** Decimal text of a raw token amount (trailing zeros trimmed, as `uiAmountString`). */
function uiAmountString(amount: string, decimals: number): string {
  const padded = amount.padStart(decimals + 1, "0");
  const whole = padded.slice(0, padded.length - decimals);
  const fraction = padded.slice(padded.length - decimals).replace(/0+$/, "");
  return fraction === "" ? whole : `${whole}.${fraction}`;
}

function tokenBalance(change: TokenChange, accountIndex: number, amount: string): unknown {
  const ui = uiAmountString(amount, change.decimals);
  return {
    accountIndex,
    mint: change.mint,
    owner: change.owner,
    programId: change.programId ?? TOKEN_PROGRAM_ADDRESS,
    uiTokenAmount: {
      amount,
      decimals: change.decimals,
      uiAmount: Number(ui),
      uiAmountString: ui,
    },
  };
}

function tokenBalances(
  keys: readonly string[],
  tokens: readonly TokenChange[],
  side: "pre" | "post",
): unknown[] {
  return tokens.flatMap((change) => {
    const amount = change[side];
    const index = keys.indexOf(change.account);
    return amount === null || index < 0 ? [] : [tokenBalance(change, index, amount)];
  });
}

interface CompiledMessage {
  header: {
    numSignerAccounts: number;
    numReadonlySignerAccounts: number;
    numReadonlyNonSignerAccounts: number;
  };
  staticAccounts: string[];
  lifetimeToken: string;
  instructions: {
    programAddressIndex: number;
    accountIndices?: number[];
    data?: Uint8Array;
  }[];
}

function messageJson(message: CompiledMessage): unknown {
  return {
    accountKeys: message.staticAccounts,
    header: {
      numReadonlySignedAccounts: message.header.numReadonlySignerAccounts,
      numReadonlyUnsignedAccounts: message.header.numReadonlyNonSignerAccounts,
      numRequiredSignatures: message.header.numSignerAccounts,
    },
    instructions: message.instructions.map((instruction) => ({
      accounts: instruction.accountIndices ?? [],
      data: base58.decode(instruction.data ?? new Uint8Array()),
      programIdIndex: instruction.programAddressIndex,
      stackHeight: null,
    })),
    recentBlockhash: message.lifetimeToken,
    addressTableLookups: [],
  };
}

function balances(keys: readonly string[], script: ScriptedTransaction, side: "pre" | "post") {
  return keys.map((key) => script.lamports?.[key]?.[side] ?? UNCHANGED_LAMPORTS);
}

/** `getTransaction` with `encoding: "json"` and `maxSupportedTransactionVersion: 0`. */
function transactionJson(wire: Uint8Array, script: ScriptedTransaction): unknown {
  const tx = getTransactionDecoder().decode(wire);
  const message = getCompiledTransactionMessageDecoder().decode(
    tx.messageBytes,
  ) as unknown as CompiledMessage;
  const keys = message.staticAccounts;
  const err = script.err ?? null;
  const tokens = script.tokens ?? [];
  return {
    blockTime: 1_795_000_000,
    slot: script.slot,
    version: 0,
    meta: {
      computeUnitsConsumed: 450,
      err,
      fee: script.fee,
      innerInstructions: [],
      loadedAddresses: { readonly: [], writable: [] },
      logMessages: [],
      postBalances: balances(keys, script, "post"),
      postTokenBalances: tokenBalances(keys, tokens, "post"),
      preBalances: balances(keys, script, "pre"),
      preTokenBalances: tokenBalances(keys, tokens, "pre"),
      rewards: [],
      status: err === null ? { Ok: null } : { Err: err },
    },
    transaction: { message: messageJson(message), signatures: [signatureOf(wire)] },
  };
}

function getTransaction(state: RpcState, params: unknown[]): Step<Answer> {
  const script = state.options.transaction;
  if (script === undefined) return notSupported("getTransaction");
  if (script === "drop") return "drop";
  const wire = sentWire(state, textOf(params[0]));
  if (script === null || wire === undefined) return { result: null };
  return { result: transactionJson(wire, script) };
}

type Handler = (state: RpcState, params: unknown[]) => Step<Answer>;

const handlers: Record<string, Handler> = {
  getAccountInfo: () => ({ result: { context: { slot: SLOT }, value: mintAccount(6) } }),
  getLatestBlockhash,
  sendTransaction,
  getSignatureStatuses,
  getBlockHeight,
  getTransaction,
};

function answer(state: RpcState, request: RpcRequest): Step<Answer> {
  const params = request.params ?? [];
  state.record.methods.push(request.method);
  state.record.requests.push({ method: request.method, params });
  const handler = Object.hasOwn(handlers, request.method) ? handlers[request.method] : undefined;
  return handler ? handler(state, params) : notSupported(request.method);
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function holdOf(state: RpcState): HeldStatus {
  let reach: () => void = () => undefined;
  let release: () => void = () => undefined;
  const reached = new Promise<void>((resolve) => {
    reach = resolve;
  });
  const answer = new Promise<void>((resolve) => {
    release = resolve;
  });
  state.statusHolds.push({ reach, answer });
  return { reached, release };
}

/** Waits for the test to release a held status lookup; other methods answer at once. */
async function heldUntilReleased(state: RpcState, method: string): Promise<void> {
  if (method !== "getSignatureStatuses") return;
  const hold = state.statusHolds.shift();
  if (hold === undefined) return;
  hold.reach();
  await hold.answer;
}

function listener(state: RpcState) {
  return async (req: IncomingMessage, res: ServerResponse) => {
    const request = JSON.parse(await readBody(req)) as RpcRequest;
    const reply = answer(state, request);
    await heldUntilReleased(state, request.method);
    if (reply === "drop") {
      req.socket.destroy();
      return;
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ jsonrpc: "2.0", id: request.id, ...reply }));
  };
}

function close(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
    server.closeAllConnections();
  });
}

/**
 * Local JSON-RPC server on 127.0.0.1 (random port) answering a 6-decimal Token-program mint and a
 * blockhash, and, when scripted, `sendTransaction`, `getSignatureStatuses`, `getBlockHeight` and
 * `getTransaction` as a Solana RPC does (u64 values as JSON numbers).
 */
export async function startFakeSolanaRpc(
  options: FakeSolanaRpcOptions = {},
): Promise<FakeSolanaRpc> {
  const record: FakeSolanaRpc = {
    url: "",
    methods: [],
    requests: [],
    sent: [],
    holdNextStatus: () => holdOf(state),
    stop: () => Promise.resolve(),
  };
  const state: RpcState = { options, record, calls: {}, statusHolds: [] };
  const server = createServer((req, res) => void listener(state)(req, res));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  record.url = `http://127.0.0.1:${port}`;
  record.stop = () => close(server);
  return record;
}

export const FAKE_BLOCKHASH = BLOCKHASH;
