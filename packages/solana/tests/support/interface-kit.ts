import { getBase58Decoder, getTransactionDecoder } from "@solana/kit";
import { FakeClock } from "../../../core/tests/support/fake-clock.js";
import { FakeSleeper } from "../../../core/tests/support/fake-sleeper.js";
import {
  FakeTransport,
  type RecordedRequest,
  type ScriptedResponse,
} from "../../../core/tests/support/fake-transport.js";
import {
  createSolanaAgentKit,
  type SolanaAgentKit,
  type SolanaKitConfig,
} from "../../src/index.js";
import { readSolanaEnv } from "../../src/infrastructure/config/solana-env.js";
import healthHistoryFixture from "../fixtures/responses/health-history.json" with { type: "json" };
import healthFixture from "../fixtures/responses/health.json" with { type: "json" };
import slotFixture from "../fixtures/responses/slot-latest.json" with { type: "json" };
import tokenFixture from "../fixtures/responses/token.json" with { type: "json" };
import readinessFixture from "../fixtures/responses/transfer-readiness-sol.json" with { type: "json" };
import {
  FAKE_BLOCKHASH,
  startFakeSolanaRpc,
  type FakeSolanaRpc,
  type FakeSolanaRpcOptions,
  type ScriptedTransaction,
} from "./fake-solana-rpc.js";
import { throwawayKey } from "./keys.js";

export const SOURCE = readinessFixture.source;
export const DESTINATION = readinessFixture.destination;

export const TOOL_NAMES = [
  "solana_latest_slot",
  "solana_network_health",
  "solana_health_history",
  "solana_token",
  "solana_transfer_readiness",
  "solana_prepare_transfer",
  "solana_credits_status",
  "solana_address_kind",
  "solana_stablecoin",
  "solana_payment_verify",
  "solana_fee_readiness",
  "solana_token_hygiene",
  "solana_x402_preflight",
  "solana_transaction_expiry",
  "solana_metrics_fee_regime",
  "solana_metrics_stablecoin_supply",
  "solana_credits_summary",
].sort();

export { slotFixture, healthFixture };

export function readiness(overrides: Record<string, unknown> = {}): object {
  return { ...readinessFixture, ...overrides };
}

/** Route fragment -> body; `health/history` precedes `health` so the longer route wins. */
function routes(ready: object): Array<[string, object]> {
  return [
    ["/transfer-readiness", ready],
    ["/slot/latest", slotFixture],
    ["/health/history", healthHistoryFixture],
    ["/health", healthFixture],
    ["/token/", tokenFixture],
  ];
}

/** Answers every Solana route by URL with the real fixtures, so call order does not matter. */
export function solanaFake(ready: object = readiness()): FakeTransport {
  const table = routes(ready);
  return new FakeTransport().respondWith((request: RecordedRequest): ScriptedResponse => {
    const hit = table.find(([fragment]) => request.url.includes(fragment));
    return hit ? { body: hit[1] } : { status: 404, body: {} };
  });
}

export function kitOver(fake: FakeTransport): SolanaAgentKit {
  return createSolanaAgentKit({ transport: fake.transport });
}

/** The USDC mint, as the send limits and the calls state it. */
export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

/** The values of `CRIPTON_SOLANA_SEND_MAX` and `CRIPTON_SOLANA_SEND_BUDGET`. */
export interface SendVariables {
  max: string;
  budget: string;
}

/** The send limits of the submit scenarios: 0.5 SOL per transfer, 2 SOL per process. */
export const SOL_SEND_LIMITS: SendVariables = { max: "SOL=0.5", budget: "SOL=2" };

/** How the fake RPC answers after the send: finalized, past the last valid block height, or failing. */
export type SubmitOutcome = "confirmed" | "expired" | "pending";

export interface SubmitKitOptions {
  /** What the RPC does after the send; default `confirmed` (the 0.01 SOL transfer is finalized). */
  outcome?: SubmitOutcome;
  /** The send variables; `null` sets neither. Default: `SOL_SEND_LIMITS`. */
  send?: SendVariables | null;
  /** `CRIPTON_SOLANA_SEND_DESTINATIONS`; default: not set. */
  destinations?: string;
}

export interface SubmitKit {
  /** The kit read from `env` over the fakes. */
  kit: SolanaAgentKit;
  /** The API; it records every request and answers readiness `ready` for the wallet. */
  fake: FakeTransport;
  /** The Solana RPC the wallet submits to; it records every method and wire transaction. */
  rpc: FakeSolanaRpc;
  /** The throwaway wallet's address (devnet). */
  address: string;
  /** `CRIPTON_SOLANA_PAYER_KEY`, the network, the fake RPC's URL and the send variables. */
  env: NodeJS.ProcessEnv;
  /** The configuration read from the environment, over the fake API, clock and sleeper. */
  configure: (config: SolanaKitConfig) => SolanaKitConfig;
}

const SLOT = 400_000_002;
const LAST_VALID_BLOCK_HEIGHT = 400_000_150;
/** A finalized block height below the last valid block height: the transaction can still land. */
const HEIGHT_WITHIN_WINDOW = 400_000_004;
const FEE_LAMPORTS = 5000;
const TRANSFER_LAMPORTS = 10_000_000;
const LIFETIME = { blockhash: FAKE_BLOCKHASH, lastValidBlockHeight: LAST_VALID_BLOCK_HEIGHT };

/** The finalized 0.01 SOL transfer from `source` to the shared destination, with the network fee. */
function finalizedTransfer(source: string): ScriptedTransaction {
  return {
    slot: SLOT,
    fee: FEE_LAMPORTS,
    lamports: {
      [source]: { pre: 2_000_000_000, post: 2_000_000_000 - TRANSFER_LAMPORTS - FEE_LAMPORTS },
      [DESTINATION]: { pre: 500_000_000, post: 500_000_000 + TRANSFER_LAMPORTS },
    },
  };
}

/** The RPC script of an outcome: every call after the send is answered, or fails, as it states. */
function rpcScript(outcome: SubmitOutcome, source: string): FakeSolanaRpcOptions {
  const base = { latestBlockhashes: [LIFETIME], send: { kind: "signature" } } as const;
  if (outcome === "expired") {
    return {
      ...base,
      statuses: [null],
      blockHeights: [LAST_VALID_BLOCK_HEIGHT + 1],
      transaction: null,
    };
  }
  if (outcome === "pending") {
    return { ...base, statuses: ["drop"], blockHeights: ["drop"], transaction: "drop" };
  }
  return {
    ...base,
    statuses: [{ confirmationStatus: "finalized", err: null, slot: SLOT }],
    blockHeights: [HEIGHT_WITHIN_WINDOW],
    transaction: finalizedTransfer(source),
  };
}

function sendEnv(send: SendVariables | null): NodeJS.ProcessEnv {
  if (send === null) return {};
  return { CRIPTON_SOLANA_SEND_MAX: send.max, CRIPTON_SOLANA_SEND_BUDGET: send.budget };
}

const started: FakeSolanaRpc[] = [];

/** Stops every fake RPC the submit kits started; a test file calls it after each test. */
export async function stopSubmitKits(): Promise<void> {
  await Promise.all(started.splice(0).map((rpc) => rpc.stop()));
}

/**
 * A kit with a `throwawayKey()` devnet wallet read from the environment over the fake
 * API, the fake Solana RPC and a fake sleeper on a fake clock: polling never waits.
 */
export async function submitKit(options: SubmitKitOptions = {}): Promise<SubmitKit> {
  const key = throwawayKey();
  const rpc = await startFakeSolanaRpc(rpcScript(options.outcome ?? "confirmed", key.address));
  started.push(rpc);
  const fake = solanaFake(readiness({ source: key.address }));
  const clock = new FakeClock();
  const sleeper = new FakeSleeper(clock);
  const env = {
    CRIPTON_SOLANA_PAYER_KEY: key.base58,
    CRIPTON_SOLANA_NETWORK: "devnet",
    CRIPTON_SOLANA_RPC_URL: rpc.url,
    ...sendEnv(options.send === undefined ? SOL_SEND_LIMITS : options.send),
    ...(options.destinations === undefined
      ? {}
      : { CRIPTON_SOLANA_SEND_DESTINATIONS: options.destinations }),
  };
  const configure = (config: SolanaKitConfig): SolanaKitConfig => ({
    ...config,
    transport: fake.transport,
    clock,
    sleeper,
  });
  const kit = createSolanaAgentKit(configure(readSolanaEnv(env)));
  return { kit, fake, rpc, address: key.address, env, configure };
}

/** The signature of the `index`-th wire transaction the RPC received; a marker text when none. */
export function sentSignature(rpc: FakeSolanaRpc, index = 0): string {
  const wire = rpc.sent[index];
  if (wire === undefined) return "no sent transaction";
  const first = Object.values(getTransactionDecoder().decode(wire).signatures)[0];
  return first ? getBase58Decoder().decode(first) : "unsigned";
}
