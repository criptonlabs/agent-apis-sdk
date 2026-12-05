import type { CallOptions, KitResponse } from "@criptonlabs/agent-apis-core";
import type {
  FeeReadinessResponse,
  MetricsFeeRegimeResponse,
  MetricsStablecoinSupplyResponse,
  SlotLatestResponse,
  SolanaAddressKindResponse,
  SolanaHealthHistoryResponse,
  SolanaHealthResponse,
  SolanaPaymentVerifyResponse,
  SolanaStablecoinResponse,
  SolanaTokenResponse,
  SolanaX402PreflightResponse,
  TokenHygieneResponse,
  TransactionExpiryResponse,
  TransferReadinessResponse,
} from "../domain/api-types.js";
import type { PreparedInstruction, TransferPlan } from "../domain/prepared-transfer.js";
import type { InFlightTransfer } from "../domain/submission.js";

/** Every data method takes the call options last (design D11). */
export interface SolanaDataPort {
  latestSlot(options?: CallOptions): Promise<KitResponse<SlotLatestResponse>>;
  health(options?: CallOptions): Promise<KitResponse<SolanaHealthResponse>>;
  healthHistory(
    q?: {
      window?: "1h" | "24h" | "7d";
    },
    options?: CallOptions,
  ): Promise<KitResponse<SolanaHealthHistoryResponse>>;
  token(mint: string, options?: CallOptions): Promise<KitResponse<SolanaTokenResponse>>;
  transferReadiness(
    q: {
      source: string;
      destination: string;
      mint: string;
      amount: string;
    },
    options?: CallOptions,
  ): Promise<KitResponse<TransferReadinessResponse>>;
  addressKind(
    address: string,
    options?: CallOptions,
  ): Promise<KitResponse<SolanaAddressKindResponse>>;
  stablecoin(mint: string, options?: CallOptions): Promise<KitResponse<SolanaStablecoinResponse>>;
  paymentVerify(
    q: {
      signature: string;
      recipient: string;
      mint: string;
      amount: string;
      reference?: string;
      source?: string;
    },
    options?: CallOptions,
  ): Promise<KitResponse<SolanaPaymentVerifyResponse>>;
  feeReadiness(
    address: string,
    q?: { transactionCount?: number; signatures?: number },
    options?: CallOptions,
  ): Promise<KitResponse<FeeReadinessResponse>>;
  tokenHygiene(address: string, options?: CallOptions): Promise<KitResponse<TokenHygieneResponse>>;
  x402Preflight(
    q: { asset: string; amount: string; payTo: string; payer: string }, // amount: base units, digits
    options?: CallOptions,
  ): Promise<KitResponse<SolanaX402PreflightResponse>>;
  transactionExpiry(
    q: { signature: string; blockhash: string; lastValidBlockHeight?: number },
    options?: CallOptions,
  ): Promise<KitResponse<TransactionExpiryResponse>>;
  metricsFeeRegime(options?: CallOptions): Promise<KitResponse<MetricsFeeRegimeResponse>>;
  metricsStablecoinSupply(
    q: { mint: string; window?: "1h" | "24h" | "7d" | "30d" },
    options?: CallOptions,
  ): Promise<KitResponse<MetricsStablecoinSupplyResponse>>;
}

export type SolanaStatus =
  | { kind: "finalized"; err: unknown; slot: number } // err: null when the transaction succeeded
  | { kind: "in-flight" } // processed or confirmed
  | { kind: "unknown" }; // no status

export interface SolanaTxBalances {
  accountKeys: readonly string[];
  preBalances: readonly string[];
  postBalances: readonly string[];
  preTokenBalances: readonly { owner: string; mint: string; amount: string }[];
  postTokenBalances: readonly { owner: string; mint: string; amount: string }[];
  fee: string; // lamports
  slot: number;
}

export interface SolanaLedgerPort {
  latestBlockhash(): Promise<{ blockhash: string; lastValidBlockHeight: number }>;
  /** Encodes the plan with the wallet as authority and fee payer, signs; the key never leaves the adapter. */
  sign(
    plan: TransferPlan,
    lifetime: { blockhash: string; lastValidBlockHeight: number },
  ): Promise<{ wire: string; signature: string }>;
  send(wire: string): Promise<{ kind: "sent" } | { kind: "rejected"; code: string }>;
  status(signature: string): Promise<SolanaStatus>;
  finalizedBlockHeight(): Promise<number>;
  transaction(signature: string): Promise<SolanaTxBalances | null>;
}

/**
 * The Solana submissions in flight in the process, from their blockhash to their outcome (design D2
 * step 11, 8.1 F2); every kit of the process shares them.
 */
export interface InFlightTransfersPort {
  /** Registers a submission about to sign; false, registering nothing, when an identical one is in flight. */
  claim(transfer: InFlightTransfer): boolean;
  /** Removes a registration once its submission has its outcome or failed before sending. */
  clear(transfer: InFlightTransfer): void;
}

/** Turns a transfer plan into instruction descriptions (encoding lives in infrastructure). */
export interface TransferInstructionBuilder {
  build(plan: TransferPlan): Promise<PreparedInstruction[]>;
}
