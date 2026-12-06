import type { XrplClientFactory } from "@x402/xrpl";
import { decode, hashes, RippledError, type Client } from "xrpl";

/**
 * One scripted answer of the node's `tx` lookup, in the shapes rippled sends and `xrpl` 4.7.0
 * hands back (`Client.request` resolves with the response, or rejects with `RippledError`).
 */
export type TxScript =
  | {
      kind: "validated";
      /** `meta.TransactionResult`. */
      result: string;
      /** `ledger_index`; default 14_000_002. */
      ledgerIndex?: number;
      /** `meta.delivered_amount`; default: the submitted `Amount` for `tesSUCCESS`, absent otherwise. */
      deliveredAmount?: unknown;
    }
  | { kind: "not-validated" }
  /** `txnNotFound`; rippled adds `searched_all` only when both `min_ledger` and `max_ledger` were sent. */
  | { kind: "not-found"; searchedAll: boolean }
  /** A failure that is not a rippled answer (for example `TimeoutError`, `DisconnectedError`). */
  | { kind: "throws"; error: Error };

/** The scripted answer of every `submit`: a preliminary `engine_result`, or a thrown error. */
export type SubmitScript =
  | { kind: "answer"; engineResult: string }
  | { kind: "throws"; error: Error };

export interface FakeNodeOptions {
  ticketSequences?: number[];
  /** When given, every autofill (one per signing) appends `"sign"` to it. */
  events?: string[];
  /** `account_info` `account_data.Sequence`; default 4_200_000. */
  sequence?: number;
  /** When given, `account_info` rejects with it (a plain network error such as `DisconnectedError`). */
  accountInfoError?: Error;
  /** Successive `getLedgerIndex` answers (validated ledger); the last one repeats. Default `[14_000_000]`. */
  validatedLedgers?: readonly number[];
  /** Default: `engine_result` `tesSUCCESS`. */
  submit?: SubmitScript;
  /** Successive `tx` answers; the last one repeats. Default: validated `tesSUCCESS`. */
  tx?: readonly TxScript[];
  /** When true, `connect` never resolves (a node whose connection never opens). Default: it resolves. */
  connectNeverResolves?: boolean;
  /** When true, `disconnect` never resolves (a connection that never finishes closing). Default: it resolves. */
  disconnectNeverResolves?: boolean;
  /** The `Fee` autofill fills when the transaction has none, in drops; default `"12"`. */
  fee?: string;
}

/** A `tx` lookup the test holds: the lookup stays pending until `release`. */
export interface HeldLookup {
  /** Resolves when the node receives the held lookup. */
  readonly reached: Promise<void>;
  release(): void;
}

export interface FakeXrplClientFactory {
  factory: XrplClientFactory;
  /** Every ws URL a client was created for. */
  readonly wsUrls: string[];
  /** Commands passed to `request`. */
  readonly requests: string[];
  /** Every submit-type call (submit, submitAndWait, submitReliable, request command submit*). */
  readonly submissions: string[];
  /** Every other client method call. */
  readonly calls: string[];
  /** Every `autofill` argument, in order. */
  readonly autofills: unknown[];
  /** Every blob submitted (`submit` method or `request` command `submit`), thrown answers included. */
  readonly blobs: string[];
  /** Ordered node interactions: `autofill`, `getLedgerIndex`, `submit` and each `request` command. */
  readonly log: string[];
  /** Holds the next `tx` lookup until the test releases it. */
  holdNextLookup(): HeldLookup;
  /** Resolves when the node receives a `connect` that never resolves (`connectNeverResolves`). */
  readonly stalledConnectReached: Promise<void>;
  /** Resolves when the node receives a `disconnect` that never resolves (`disconnectNeverResolves`). */
  readonly stalledDisconnectReached: Promise<void>;
}

interface Hold {
  reach: () => void;
  answer: Promise<void>;
}

interface NodeState {
  options: FakeNodeOptions;
  blobs: string[];
  holds: Hold[];
  ledgerReads: number;
  txReads: number;
  nextId: number;
}

type NodeRequest = Record<string, unknown> & { command?: string };

const DEFAULT_TX: TxScript = { kind: "validated", result: "tesSUCCESS" };

/** rippled's code and message of the preliminary results the tests script. */
const ENGINE_RESULTS: Readonly<Record<string, { code: number; message: string }>> = {
  tesSUCCESS: {
    code: 0,
    message: "The transaction was applied. Only final in a validated ledger.",
  },
  temBAD_AMOUNT: { code: -298, message: "Malformed: Bad amount." },
};

/** The scripted entry for read number `index`; the last entry repeats. */
function scripted<T>(list: readonly T[], index: number): T {
  return list[Math.min(index, list.length - 1)] as T;
}

function validatedLedgers(state: NodeState): readonly number[] {
  return state.options.validatedLedgers ?? [14_000_000];
}

function readValidatedLedger(state: NodeState): number {
  const index = scripted(validatedLedgers(state), state.ledgerReads);
  state.ledgerReads += 1;
  return index;
}

/** A successful response as `Client.request` resolves it (status removed by the request manager). */
function response(state: NodeState, result: Record<string, unknown>): unknown {
  state.nextId += 1;
  return { id: state.nextId, type: "response", result };
}

function accountInfo(state: NodeState, request: NodeRequest): unknown {
  if (state.options.accountInfoError !== undefined) throw state.options.accountInfoError;
  const lastRead = scripted(validatedLedgers(state), Math.max(state.ledgerReads - 1, 0));
  const ledger =
    request.ledger_index === "validated"
      ? { ledger_index: lastRead, validated: true }
      : { ledger_current_index: lastRead + 1, validated: false };
  return response(state, {
    account_data: {
      Account: request.account,
      Balance: "100000000",
      Flags: 0,
      LedgerEntryType: "AccountRoot",
      OwnerCount: 0,
      Sequence: state.options.sequence ?? 4_200_000,
    },
    ...ledger,
  });
}

function submitAnswer(state: NodeState, blob: string): unknown {
  state.blobs.push(blob);
  const script = state.options.submit ?? { kind: "answer", engineResult: "tesSUCCESS" };
  if (script.kind === "throws") throw script.error;
  const engine = script.engineResult;
  const malformed = engine.startsWith("tem");
  const known = ENGINE_RESULTS[engine];
  return response(state, {
    accepted: !malformed,
    applied: engine === "tesSUCCESS",
    broadcast: !malformed,
    kept: !malformed,
    queued: false,
    engine_result: engine,
    ...(known ? { engine_result_code: known.code, engine_result_message: known.message } : {}),
    tx_blob: blob,
    tx_json: { ...decode(blob), hash: hashes.hashSignedTx(blob) },
  });
}

/** The decoded submitted transaction whose hash is `hash`; empty when none matches. */
function submittedTx(state: NodeState, hash: unknown): Record<string, unknown> {
  const blob = state.blobs.find((b) => hashes.hashSignedTx(b) === hash);
  return blob === undefined ? {} : decode(blob);
}

/** The `tx` result: API v1 puts the transaction fields in `result`, API v2 (the default) in `tx_json`. */
function txResult(
  state: NodeState,
  request: NodeRequest,
  fields: Record<string, unknown>,
): unknown {
  const tx = submittedTx(state, request.transaction);
  const body = request.api_version === 1 ? { ...tx, ...fields } : { ...fields, tx_json: tx };
  return response(state, body);
}

function deliveredOf(state: NodeState, request: NodeRequest, script: TxScript): unknown {
  if (script.kind !== "validated") return undefined;
  if (script.deliveredAmount !== undefined) return script.deliveredAmount;
  if (script.result !== "tesSUCCESS") return undefined;
  return submittedTx(state, request.transaction).Amount;
}

function validatedTx(
  state: NodeState,
  request: NodeRequest,
  script: Extract<TxScript, { kind: "validated" }>,
): unknown {
  const delivered = deliveredOf(state, request, script);
  const meta = {
    AffectedNodes: [],
    TransactionIndex: 0,
    TransactionResult: script.result,
    ...(delivered !== undefined ? { delivered_amount: delivered } : {}),
  };
  return txResult(state, request, {
    hash: request.transaction,
    ledger_index: script.ledgerIndex ?? 14_000_002,
    meta,
    validated: true,
  });
}

/** The rejection `xrpl` raises for rippled's `txnNotFound` error response. */
function txnNotFound(state: NodeState, request: NodeRequest, searchedAll: boolean): RippledError {
  state.nextId += 1;
  const ranged = request.min_ledger !== undefined && request.max_ledger !== undefined;
  const data = {
    id: state.nextId,
    status: "error",
    type: "response",
    error: "txnNotFound",
    error_code: 29,
    error_message: "Transaction not found.",
    ...(ranged ? { searched_all: searchedAll } : {}),
    request,
  };
  return new RippledError(data.error_message, data);
}

function txAnswerOf(state: NodeState, request: NodeRequest, script: TxScript): unknown {
  switch (script.kind) {
    case "validated":
      return validatedTx(state, request, script);
    case "not-validated":
      return txResult(state, request, { hash: request.transaction, validated: false });
    case "not-found":
      throw txnNotFound(state, request, script.searchedAll);
    case "throws":
      throw script.error;
  }
}

async function txAnswer(state: NodeState, request: NodeRequest): Promise<unknown> {
  const hold = state.holds.shift();
  if (hold !== undefined) {
    hold.reach();
    await hold.answer;
  }
  const script = scripted(state.options.tx ?? [DEFAULT_TX], state.txReads);
  state.txReads += 1;
  return txAnswerOf(state, request, script);
}

function accountObjects(tickets: readonly number[]): unknown {
  return {
    result: {
      account_objects: tickets.map((n) => ({
        LedgerEntryType: "Ticket",
        TicketSequence: n,
      })),
    },
  };
}

async function requestAnswer(state: NodeState, request: NodeRequest): Promise<unknown> {
  const command = String(request.command);
  if (command === "account_objects") return accountObjects(state.options.ticketSequences ?? []);
  if (command === "account_info") return accountInfo(state, request);
  if (command === "submit") return submitAnswer(state, String(request.tx_blob));
  if (command === "tx") return txAnswer(state, request);
  return { result: {} };
}

function holdOf(state: NodeState): HeldLookup {
  let reach: () => void = () => undefined;
  let release: () => void = () => undefined;
  const reached = new Promise<void>((resolve) => {
    reach = resolve;
  });
  const answer = new Promise<void>((resolve) => {
    release = resolve;
  });
  state.holds.push({ reach, answer });
  return { reached, release };
}

/** A connection call that never resolves, and when the node received it. */
interface Stall {
  readonly reached: Promise<void>;
  readonly call: () => Promise<never>;
}

function stallOf(): Stall {
  let reach: () => void = () => undefined;
  const reached = new Promise<void>((resolve) => {
    reach = resolve;
  });
  return {
    reached,
    call: () => {
      reach();
      return new Promise<never>(() => undefined);
    },
  };
}

/** `connect` and `disconnect`: each resolves at once, unless its option makes it never resolve. */
function connectionHandlers(
  options: FakeNodeOptions,
  stalls: { connect: Stall; disconnect: Stall },
): Record<"connect" | "disconnect", () => Promise<void>> {
  const resolved = async (): Promise<void> => undefined;
  return {
    connect: options.connectNeverResolves === true ? stalls.connect.call : resolved,
    disconnect: options.disconnectNeverResolves === true ? stalls.disconnect.call : resolved,
  };
}

/**
 * Answers connect, getLedgerIndex, autofill, account_objects, account_info, submit and tx with
 * plausible testnet data in the `xrpl` 4.7.0 shapes; records submissions and every node interaction.
 */
export function createFakeXrplClientFactory(options: FakeNodeOptions = {}): FakeXrplClientFactory {
  const wsUrls: string[] = [];
  const requests: string[] = [];
  const submissions: string[] = [];
  const calls: string[] = [];
  const autofills: unknown[] = [];
  const log: string[] = [];
  const state: NodeState = {
    options,
    blobs: [],
    holds: [],
    ledgerReads: 0,
    txReads: 0,
    nextId: 0,
  };
  const stalls = { connect: stallOf(), disconnect: stallOf() };

  const handlers: Record<string, (...args: unknown[]) => unknown> = {
    ...connectionHandlers(options, stalls),
    isConnected: () => true,
    getLedgerIndex: async () => {
      log.push("getLedgerIndex");
      return readValidatedLedger(state);
    },
    autofill: async (tx: unknown) => {
      autofills.push(tx);
      log.push("autofill");
      options.events?.push("sign");
      const payment = tx as Record<string, unknown>;
      const ticket = payment.TicketSequence !== undefined;
      return {
        ...payment,
        Fee: payment.Fee ?? options.fee ?? "12",
        Sequence: ticket ? 0 : 4_200_000,
        LastLedgerSequence: payment.LastLedgerSequence ?? 14_000_020,
      };
    },
    submit: async (blob: unknown) => {
      submissions.push("submit");
      log.push("submit");
      return submitAnswer(state, String(blob));
    },
    request: async (req: unknown) => {
      const request = req as NodeRequest;
      const command = String(request.command);
      requests.push(command);
      log.push(command);
      if (command.startsWith("submit")) submissions.push(`request:${command}`);
      return requestAnswer(state, request);
    },
  };

  const factory: XrplClientFactory = (wsUrl) => {
    wsUrls.push(wsUrl);
    const client = new Proxy(
      {},
      {
        get(_target, property) {
          const name = String(property);
          const handler = handlers[name];
          if (handler) return handler;
          return async () => {
            if (name.startsWith("submit")) submissions.push(name);
            else calls.push(name);
            return { result: {} };
          };
        },
      },
    );
    return client as unknown as Client;
  };

  return {
    factory,
    wsUrls,
    requests,
    submissions,
    calls,
    autofills,
    blobs: state.blobs,
    log,
    holdNextLookup: () => holdOf(state),
    stalledConnectReached: stalls.connect.reached,
    stalledDisconnectReached: stalls.disconnect.reached,
  };
}
