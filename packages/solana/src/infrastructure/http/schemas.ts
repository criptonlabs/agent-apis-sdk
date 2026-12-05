// Zod response schemas per OpenAPI path (snapshot 0.35.0), typed against the generated api-types
// (kit-api-sync-0-27 design D1, D2; kit-sync-035 design D2).
import { codeList } from "@criptonlabs/agent-apis-core";
import { z } from "zod";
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
} from "../../domain/api-types.js";

export const SOLANA_ROUTE_PATHS = [
  "/v1/solana/slot/latest",
  "/v1/solana/health",
  "/v1/solana/health/history",
  "/v1/solana/token/{mint}",
  "/v1/solana/transfer-readiness",
  "/v1/solana/address/{address}/kind",
  "/v1/solana/stablecoin/{mint}",
  "/v1/solana/payment/verify",
  "/v1/solana/account/{address}/fee-readiness",
  "/v1/solana/account/{address}/token-hygiene",
  "/v1/solana/x402/preflight",
  "/v1/solana/transaction/expiry",
  "/v1/solana/metrics/fee-regime",
  "/v1/solana/metrics/stablecoin-supply",
] as const;

export type SolanaRoutePath = (typeof SOLANA_ROUTE_PATHS)[number];

const str = z.string();
const strNull = z.string().nullable();
const int = z.number().int();

const metaFields = {
  commitment: z.enum(["finalized"]),
  as_of: str,
  age_seconds: int,
  cache: codeList(["hit", "miss", "stale"]),
  stale: z.boolean(),
};
const meta = z.object({ slot: int, ...metaFields });
const metaNullableSlot = z.object({ slot: int.nullable(), ...metaFields });

const transferFeeNext = z
  .object({ transfer_fee_pct: str, transfer_fee_max: str, epoch: int })
  .nullable();

const slotLatestSchema = z.object({
  slot: int,
  block_time: strNull,
  meta,
}) satisfies z.ZodType<SlotLatestResponse>;

const healthSchema = z.object({
  status: codeList(["up", "down", "unknown", "unavailable"]),
  slot: int.nullable(),
  latency_ms: z.number().nullable(),
  last_probe_at: strNull,
  meta: metaNullableSlot,
}) satisfies z.ZodType<SolanaHealthResponse>;

const healthHistorySchema = z.object({
  window: z.enum(["1h", "24h", "7d"]),
  bucket_seconds: int,
  buckets: z.array(
    z.object({
      start: str,
      samples: int,
      up: int,
      uptime_pct: str,
      avg_latency_ms: z.number().nullable(),
    }),
  ),
  meta: metaNullableSlot,
}) satisfies z.ZodType<SolanaHealthHistoryResponse>;

const tokenSchema = z.object({
  mint: str,
  token_program: str,
  decimals: int,
  supply_atomic: str,
  supply: str,
  mint_authority: strNull,
  freeze_authority: strNull,
  extensions: z.array(str),
  transfer_fee_pct: strNull,
  transfer_fee_max: strNull,
  transfer_fee_next: transferFeeNext,
  transfer_fee_authority: strNull,
  paused: z.boolean().nullable(),
  default_account_state: codeList(["initialized", "frozen"]).nullable(),
  interest_rate_pct: strNull,
  ui_multiplier: strNull,
  ui_multiplier_next: strNull,
  ui_multiplier_next_at: strNull,
  permanent_delegate: strNull,
  transfer_hook_program_id: strNull,
  mint_close_authority: strNull,
  metadata_address: strNull,
  verdict: codeList(["safe", "warn", "danger"]),
  reasons: z.array(
    codeList([
      "permanent_delegate",
      "transfer_hook",
      "pausable",
      "default_account_frozen",
      "mint_authority_set",
      "freeze_authority_set",
      "transfer_fee",
      "mint_close_authority",
      "unknown_extension",
      "scaled_ui_amount",
      "interest_bearing",
      "confidential_transfer",
      "transfer_hook_authority",
      "permissioned_burn",
      "non_transferable",
    ]),
  ),
  meta: metaNullableSlot,
}) satisfies z.ZodType<SolanaTokenResponse>;

// Transfer readiness without `meta`: the body of the route and the `readiness` of the preflight.
const transferReadinessFields = {
  source: str,
  destination: str,
  mint: str,
  amount: str,
  amount_atomic: str,
  source_balance: z.object({ asset: str, value: str, value_atomic: str }).nullable(),
  decimals: int,
  token_program: strNull,
  source_token_account: strNull,
  destination_token_account: strNull,
  verdict: codeList(["ready", "not_ready", "unknown"]),
  reasons: z.array(
    codeList([
      "insufficient_balance",
      "insufficient_sol_for_fees",
      "source_below_rent_exempt",
      "destination_below_rent_exempt",
      "source_frozen",
      "destination_frozen",
      "non_transferable",
      "mint_paused",
      "destination_ata_occupied",
      "destination_frozen_on_creation",
      "destination_not_wallet",
      "destination_ata_owner_mismatch",
      "source_not_system_account",
      "destination_confidential_only",
    ]),
  ),
  warnings: z.array(
    codeList([
      "destination_off_curve",
      "memo_required",
      "destination_program_owned",
      "ui_amount_scaled",
      "transfer_fee_changing",
    ]),
  ),
  checks_failed: z.array(codeList(["source_token_account", "destination_token_account"])),
  requires_ata_creation: z.boolean(),
  ata_creation_lamports: strNull,
  transfer_fee_atomic: strNull,
  net_amount_atomic: str,
  destination_kind: codeList([
    "not_found",
    "wallet",
    "nonce",
    "token_account",
    "mint",
    "token_multisig",
    "program",
    "stake",
    "vote",
    "other",
  ]),
  ui_multiplier: strNull,
  interest_rate_pct: strNull,
  transfer_fee_next: transferFeeNext,
};

const transferReadinessSchema = z.object({
  ...transferReadinessFields,
  meta: metaNullableSlot,
}) satisfies z.ZodType<TransferReadinessResponse>;

const addressKindSchema = z.object({
  address: str,
  kind: codeList([
    "not_found",
    "wallet",
    "nonce",
    "token_account",
    "mint",
    "token_multisig",
    "program",
    "stake",
    "vote",
    "other",
  ]),
  on_curve: z.boolean().nullable(),
  token_owner: strNull,
  mint: strNull,
  token_program: strNull,
  is_ata: z.boolean().nullable(),
  frozen: z.boolean().nullable(),
  owner_program: strNull,
  payment_hints: z.array(
    codeList([
      "pay_token_owner",
      "not_a_payment_destination",
      "program_owned_destination",
      "pda_wallet",
    ]),
  ),
  meta: metaNullableSlot,
}) satisfies z.ZodType<SolanaAddressKindResponse>;

const stablecoinSchema = z.object({
  mint: str,
  canonical: z.boolean(),
  registry_entry: z
    .object({
      symbol: str,
      peg: codeList(["USD", "EUR"]),
      issuer_name: str,
      source_url: str,
    })
    .nullable(),
  posture: z
    .object({
      token_program: str,
      mint_authority_set: z.boolean(),
      freeze_authority_set: z.boolean(),
      extensions: z.array(str),
    })
    .nullable(),
  mint_authority: strNull,
  freeze_authority: strNull,
  posture_matches_registry: z.boolean().nullable(),
  posture_differences: z.array(str),
  snapshot_date: strNull,
  meta: metaNullableSlot,
}) satisfies z.ZodType<SolanaStablecoinResponse>;

const paymentVerifySchema = z.object({
  verdict: codeList([
    "not_found",
    "not_final",
    "failed",
    "unverifiable",
    "reference_mismatch",
    "wrong_sender",
    "paid",
    "underpaid",
    "wrong_asset",
    "wrong_recipient",
  ]),
  failure_code: strNull,
  expected: z.object({ asset: str, value: str, value_atomic: strNull }),
  delivered: z.object({ asset: str, value: strNull, value_atomic: str }).nullable(),
  excess: z.object({ asset: str, value: str, value_atomic: str }).nullable(),
  slot: int.nullable(),
  settled_at: strNull,
  valuation: z
    .object({
      value_usd: str,
      value_eur: str,
      usd_per_eur: str,
      fx_rate_date: str,
      flag: codeList(["assumed_parity", "eur_parity"]),
      data_source: str,
      note: str,
    })
    .nullable(),
  signature: str,
  recipient: str,
  reference: strNull,
  source: strNull,
  meta: metaNullableSlot,
}) satisfies z.ZodType<SolanaPaymentVerifyResponse>;

const feeReadinessSchema = z.object({
  verdict: codeList(["ready", "not_ready"]),
  account_kind: codeList(["none", "system", "nonce", "other"]),
  required_fee_sol: str,
  rent_exempt_minimum_sol: strNull,
  reasons: z.array(codeList(["account_not_found", "not_fee_payer", "insufficient_sol_for_fees"])),
  warnings: z.array(codeList(["nonce_account"])),
  address: str,
  transaction_count: int,
  signatures: int,
  meta: metaNullableSlot,
}) satisfies z.ZodType<FeeReadinessResponse>;

const tokenHygieneSchema = z.object({
  address: str,
  token_accounts_scanned: int,
  closable_accounts: int,
  reclaimable_rent_sol: str,
  close_blocked: z.object({
    withheld_transfer_fees: int,
    confidential_balance: int,
    foreign_close_authority: int,
  }),
  delegated_accounts: int,
  frozen_accounts: int,
  truncated: z.boolean(),
  verdict: codeList(["risk", "action_available", "clean"]),
  reasons: z.array(
    codeList([
      "active_token_delegates",
      "frozen_token_accounts",
      "reclaimable_rent",
      "close_blocked",
      "scan_truncated",
    ]),
  ),
  meta: metaNullableSlot,
}) satisfies z.ZodType<TokenHygieneResponse>;

const x402PreflightSchema = z.object({
  verdict: codeList(["ok", "warn", "block"]),
  blockers: z.array(str),
  warnings: z.array(str),
  readiness: z.object(transferReadinessFields),
  meta: metaNullableSlot,
}) satisfies z.ZodType<SolanaX402PreflightResponse>;

const transactionExpirySchema = z.object({
  signature: str,
  blockhash: str,
  last_valid_block_height: int.nullable(),
  blockhash_valid: z.boolean(),
  verdict: codeList(["landed", "failed", "wait", "re_sign"]),
  meta,
}) satisfies z.ZodType<TransactionExpiryResponse>;

const metricsFeeRegimeSchema = z.object({
  nonvote_tps_zscore: strNull,
  slot_rate_zscore: strNull,
  load_regime: codeList(["normal", "elevated", "spike"]).nullable(),
  slot_rate_regime: codeList(["normal", "slow", "stalling"]).nullable(),
  fee_regime: codeList(["normal", "elevated", "spike"]).nullable(),
  coverage: z
    .array(z.object({ figure: codeList(["nonvote_tps", "slot_rate"]), points: int, gaps: int }))
    .nullable(),
  reasons: z.array(codeList(["warming_up", "baseline_unavailable", "sample_unavailable"])),
  meta: metaNullableSlot,
}) satisfies z.ZodType<MetricsFeeRegimeResponse>;

const metricsStablecoinSupplySchema = z.object({
  mint: str,
  net_change: z.object({ value: strNull, value_atomic: str }).nullable(),
  window_range: z.object({ from_time: str, to_time: str, seconds: int }).nullable(),
  reasons: z.array(codeList(["warming_up", "gap", "ui_amount_scaled"])),
  meta,
}) satisfies z.ZodType<MetricsStablecoinSupplyResponse>;

/** Response schema of each Solana route, keyed by its OpenAPI path. */
export const RESPONSE_SCHEMAS = {
  "/v1/solana/slot/latest": slotLatestSchema,
  "/v1/solana/health": healthSchema,
  "/v1/solana/health/history": healthHistorySchema,
  "/v1/solana/token/{mint}": tokenSchema,
  "/v1/solana/transfer-readiness": transferReadinessSchema,
  "/v1/solana/address/{address}/kind": addressKindSchema,
  "/v1/solana/stablecoin/{mint}": stablecoinSchema,
  "/v1/solana/payment/verify": paymentVerifySchema,
  "/v1/solana/account/{address}/fee-readiness": feeReadinessSchema,
  "/v1/solana/account/{address}/token-hygiene": tokenHygieneSchema,
  "/v1/solana/x402/preflight": x402PreflightSchema,
  "/v1/solana/transaction/expiry": transactionExpirySchema,
  "/v1/solana/metrics/fee-regime": metricsFeeRegimeSchema,
  "/v1/solana/metrics/stablecoin-supply": metricsStablecoinSupplySchema,
} satisfies Record<SolanaRoutePath, z.ZodType>;
