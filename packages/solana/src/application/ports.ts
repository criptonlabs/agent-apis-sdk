import type { CallOptions, KitResponse } from "@criptonlabs/agent-apis-core";
import type {
  FeeReadinessResponse,
  SlotLatestResponse,
  SolanaAddressKindResponse,
  SolanaHealthHistoryResponse,
  SolanaHealthResponse,
  SolanaPaymentVerifyResponse,
  SolanaStablecoinResponse,
  SolanaTokenResponse,
  SolanaX402PreflightResponse,
  TokenHygieneResponse,
  TransferReadinessResponse,
} from "../domain/api-types.js";
import type { PreparedInstruction, TransferPlan } from "../domain/prepared-transfer.js";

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
}

/** Turns a transfer plan into instruction descriptions (encoding lives in infrastructure). */
export interface TransferInstructionBuilder {
  build(plan: TransferPlan): Promise<PreparedInstruction[]>;
}
