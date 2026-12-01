import type { Clock, Sleeper } from "@criptonlabs/agent-apis-core";
import { resolveXrplWsUrl, type XrplClientFactory } from "@x402/xrpl";
import { Client, Wallet, type Payment, type TxResponse } from "xrpl";
import type { XrplLedgerPort, XrplLookup } from "../../application/ports.js";
import type { XrplNetworkName } from "../../domain/rlusd-option.js";
import { XRPL_CAIP2 } from "../../domain/rlusd.js";

export interface XrplLedgerConfig {
  seed: string;
  network: XrplNetworkName;
  wsUrl?: string;
  clientFactory?: XrplClientFactory;
}

/** The submission's deadline on the kit's clock (design D10, 10.2 W2). */
export interface SubmissionDeadline {
  deadlineMs: number;
  clock: Clock;
}

/** A node request bounded by the submission's deadline. */
type Bounded = <T>(request: Promise<T>) => Promise<T>;

/** The process clock, used when the configuration has none (as the core's API client does). */
export const SYSTEM_CLOCK: Clock = { nowMs: () => Date.now() };

/** Waits on the process timers, used when the configuration has no sleeper (design D10). */
export const SYSTEM_SLEEPER: Sleeper = {
  sleep: (ms) =>
    new Promise((resolve) => {
      setTimeout(resolve, ms);
    }),
};

const DEFAULT_CLIENT_FACTORY: XrplClientFactory = (wsUrl) => new Client(wsUrl);

function abandonedRequest(): Error {
  return new Error("The node request was abandoned at the submission deadline");
}

/**
 * Each request raced against the time left until the deadline (design D10, 10.2 W2): at the
 * deadline it is abandoned, failing like any failed request, and its late answer is ignored.
 */
function boundedBy(deadline: SubmissionDeadline): Bounded {
  return async (request) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const abandoned = new Promise<never>((_resolve, reject) => {
      const remainingMs = Math.max(0, deadline.deadlineMs - deadline.clock.nowMs());
      timer = setTimeout(() => reject(abandonedRequest()), remainingMs);
    });
    try {
      return await Promise.race([request, abandoned]);
    } finally {
      clearTimeout(timer);
    }
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function unreadableLookup(): Error {
  return new Error("The node's transaction lookup could not be read");
}

/** A `tx` answer (API v2: the transaction under `tx_json`) as a lookup; unreadable answers throw. */
function answeredLookup(result: TxResponse["result"]): XrplLookup {
  if (result.validated !== true) return { kind: "not-validated" };
  const meta: unknown = result.meta;
  if (!isRecord(meta) || typeof meta["TransactionResult"] !== "string") throw unreadableLookup();
  const fee = result.tx_json.Fee;
  if (result.ledger_index === undefined || fee === undefined) throw unreadableLookup();
  return {
    kind: "validated",
    result: meta["TransactionResult"],
    ledgerIndex: result.ledger_index,
    deliveredAmount: meta["delivered_amount"],
    fee,
  };
}

/** rippled's `txnNotFound` (rejected by `xrpl` with the whole response as `data`); null otherwise. */
function notFoundOf(error: unknown): XrplLookup | null {
  const data: unknown = isRecord(error) ? error["data"] : undefined;
  if (!isRecord(data) || data["error"] !== "txnNotFound") return null;
  return { kind: "not-found", searchedAll: data["searched_all"] === true };
}

async function lookupOf(
  client: Client,
  bounded: Bounded,
  hash: string,
  minLedger: number,
  maxLedger: number,
): Promise<XrplLookup> {
  try {
    const response = await bounded(
      client.request({
        command: "tx",
        transaction: hash,
        min_ledger: minLedger,
        max_ledger: maxLedger,
      }),
    );
    return answeredLookup(response.result);
  } catch (error) {
    const notFound = notFoundOf(error);
    if (notFound === null) throw error;
    return notFound;
  }
}

/** The account's `Sequence` in the current ledger and the latest validated ledger index (design D3). */
async function accountStateOf(
  client: Client,
  bounded: Bounded,
  account: string,
): Promise<{ sequence: number; validatedLedger: number }> {
  const info = await bounded(
    client.request({
      command: "account_info",
      account,
      ledger_index: "current",
    }),
  );
  const validatedLedger = await bounded(client.getLedgerIndex());
  return { sequence: info.result.account_data.Sequence, validatedLedger };
}

async function engineResultOf(
  client: Client,
  bounded: Bounded,
  blob: string,
): Promise<{ engineResult: string }> {
  const response = await bounded(client.request({ command: "submit", tx_blob: blob }));
  return { engineResult: response.result.engine_result };
}

/**
 * The XRPL node of one submission (design D4) at `wsUrl`, or the `@x402/xrpl` default of the
 * network; it connects on its first request, abandons every request still in flight at the
 * submission's deadline (design D10), the connection's opening and closing included, and signs
 * with the wallet, whose seed stays here.
 */
export function createXrplLedger(
  cfg: XrplLedgerConfig,
  deadline: SubmissionDeadline,
): XrplLedgerPort {
  const url = cfg.wsUrl ?? resolveXrplWsUrl(XRPL_CAIP2[cfg.network]);
  const client = (cfg.clientFactory ?? DEFAULT_CLIENT_FACTORY)(url);
  const bounded = boundedBy(deadline);
  let connecting: Promise<void> | undefined;
  // The client is never a promise's value: a client double may answer any property, `then` too.
  const connected = (): Promise<void> => {
    connecting ??= client.connect();
    return connecting;
  };
  return {
    accountState: async (account) => {
      await bounded(connected());
      return accountStateOf(client, bounded, account);
    },
    validatedLedger: async () => {
      await bounded(connected());
      return bounded(client.getLedgerIndex());
    },
    sign: (tx) => {
      const signed = Wallet.fromSeed(cfg.seed).sign(tx as Payment);
      return { blob: signed.tx_blob, hash: signed.hash };
    },
    submit: async (blob) => {
      await bounded(connected());
      return engineResultOf(client, bounded, blob);
    },
    lookup: async (hash, minLedger, maxLedger) => {
      await bounded(connected());
      return lookupOf(client, bounded, hash, minLedger, maxLedger);
    },
    close: () => bounded(client.disconnect()),
  };
}
