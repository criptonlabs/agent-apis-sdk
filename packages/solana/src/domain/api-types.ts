// Generated from the API OpenAPI document 0.35.0 (tests/fixtures/openapi.json): one type per 200 body
// of /v1/solana/*, with the API's names, JSON types and nullability (kit-api-sync-0-27 design D1).
// Code-list fields are open: a known code or any other string (kit-api-sync design D3, D2 of 0-27).
// Refresh together with tests/fixtures/openapi.json.

export type SolanaMeta = {
  slot: number | null;
  commitment: "finalized";
  as_of: string;
  age_seconds: number;
  cache: "hit" | "miss" | "stale" | (string & {});
  stale: boolean;
};

export type SlotLatestResponse = {
  slot: number;
  block_time: string | null;
  meta: SolanaMeta & { slot: number };
};

export type SolanaHealthResponse = {
  status: "up" | "down" | "unknown" | "unavailable" | (string & {});
  slot: number | null;
  latency_ms: number | null;
  last_probe_at: string | null;
  meta: SolanaMeta;
};

export type SolanaHealthHistoryResponse = {
  window: "1h" | "24h" | "7d";
  bucket_seconds: number;
  buckets: Array<{
    start: string;
    samples: number;
    up: number;
    uptime_pct: string;
    avg_latency_ms: number | null;
  }>;
  meta: SolanaMeta;
};

export type TokenReason =
  | "permanent_delegate"
  | "transfer_hook"
  | "pausable"
  | "default_account_frozen"
  | "mint_authority_set"
  | "freeze_authority_set"
  | "transfer_fee"
  | "mint_close_authority"
  | "unknown_extension"
  | "scaled_ui_amount"
  | "interest_bearing"
  | "confidential_transfer"
  | "transfer_hook_authority"
  | "permissioned_burn"
  | "non_transferable"
  | (string & {});

export type SolanaTokenResponse = {
  mint: string;
  token_program: string;
  decimals: number;
  supply_atomic: string;
  supply: string;
  mint_authority: string | null;
  freeze_authority: string | null;
  extensions: string[];
  transfer_fee_pct: string | null;
  transfer_fee_max: string | null;
  transfer_fee_next: {
    transfer_fee_pct: string;
    transfer_fee_max: string;
    epoch: number;
  } | null;
  transfer_fee_authority: string | null;
  paused: boolean | null;
  default_account_state: "initialized" | "frozen" | (string & {}) | null;
  interest_rate_pct: string | null;
  ui_multiplier: string | null;
  ui_multiplier_next: string | null;
  ui_multiplier_next_at: string | null;
  permanent_delegate: string | null;
  transfer_hook_program_id: string | null;
  mint_close_authority: string | null;
  metadata_address: string | null;
  verdict: "safe" | "warn" | "danger" | (string & {});
  reasons: TokenReason[];
  meta: SolanaMeta;
};

export type TransferBlocker =
  | "insufficient_balance"
  | "insufficient_sol_for_fees"
  | "source_below_rent_exempt"
  | "destination_below_rent_exempt"
  | "source_frozen"
  | "destination_frozen"
  | "non_transferable"
  | "mint_paused"
  | "destination_ata_occupied"
  | "destination_frozen_on_creation"
  | "destination_not_wallet"
  | "destination_ata_owner_mismatch"
  | "source_not_system_account"
  | "destination_confidential_only"
  | (string & {});

export type TransferWarning =
  | "destination_off_curve"
  | "memo_required"
  | "destination_program_owned"
  | "ui_amount_scaled"
  | "transfer_fee_changing"
  | (string & {});

type TransferReadinessFields = {
  source: string;
  destination: string;
  mint: string;
  amount: string;
  amount_atomic: string;
  source_balance: {
    asset: string;
    value: string;
    value_atomic: string;
  } | null;
  decimals: number;
  token_program: string | null;
  source_token_account: string | null;
  destination_token_account: string | null;
  verdict: "ready" | "not_ready" | "unknown" | (string & {});
  reasons: TransferBlocker[];
  warnings: TransferWarning[];
  checks_failed: Array<"source_token_account" | "destination_token_account" | (string & {})>;
  requires_ata_creation: boolean;
  ata_creation_lamports: string | null;
  transfer_fee_atomic: string | null;
  net_amount_atomic: string;
  destination_kind:
    | "not_found"
    | "wallet"
    | "nonce"
    | "token_account"
    | "mint"
    | "token_multisig"
    | "program"
    | "stake"
    | "vote"
    | "other"
    | (string & {});
  ui_multiplier: string | null;
  interest_rate_pct: string | null;
  transfer_fee_next: {
    transfer_fee_pct: string;
    transfer_fee_max: string;
    epoch: number;
  } | null;
};

export type TransferReadinessResponse = TransferReadinessFields & { meta: SolanaMeta };

export type SolanaAddressKindResponse = {
  address: string;
  kind:
    | "not_found"
    | "wallet"
    | "nonce"
    | "token_account"
    | "mint"
    | "token_multisig"
    | "program"
    | "stake"
    | "vote"
    | "other"
    | (string & {});
  on_curve: boolean | null;
  token_owner: string | null;
  mint: string | null;
  token_program: string | null;
  is_ata: boolean | null;
  frozen: boolean | null;
  owner_program: string | null;
  payment_hints: Array<
    | "pay_token_owner"
    | "not_a_payment_destination"
    | "program_owned_destination"
    | "pda_wallet"
    | (string & {})
  >;
  meta: SolanaMeta;
};

export type SolanaStablecoinResponse = {
  mint: string;
  canonical: boolean;
  registry_entry: {
    symbol: string;
    peg: "USD" | "EUR" | (string & {});
    issuer_name: string;
    source_url: string;
  } | null;
  posture: {
    token_program: string;
    mint_authority_set: boolean;
    freeze_authority_set: boolean;
    extensions: string[];
  } | null;
  mint_authority: string | null;
  freeze_authority: string | null;
  posture_matches_registry: boolean | null;
  posture_differences: string[];
  snapshot_date: string | null;
  meta: SolanaMeta;
};

export type SolanaPaymentVerifyResponse = {
  verdict:
    | "not_found"
    | "not_final"
    | "failed"
    | "unverifiable"
    | "reference_mismatch"
    | "wrong_sender"
    | "paid"
    | "underpaid"
    | "wrong_asset"
    | "wrong_recipient"
    | (string & {});
  failure_code: string | null;
  expected: { asset: string; value: string; value_atomic: string | null };
  delivered: { asset: string; value: string | null; value_atomic: string } | null;
  excess: { asset: string; value: string; value_atomic: string } | null;
  slot: number | null;
  settled_at: string | null;
  valuation: {
    value_usd: string;
    value_eur: string;
    usd_per_eur: string;
    fx_rate_date: string;
    flag: "assumed_parity" | "eur_parity" | (string & {});
    data_source: string;
    note: string;
  } | null;
  signature: string;
  recipient: string;
  reference: string | null;
  source: string | null;
  meta: SolanaMeta;
};

export type FeeReadinessResponse = {
  verdict: "ready" | "not_ready" | (string & {});
  account_kind: "none" | "system" | "nonce" | "other" | (string & {});
  required_fee_sol: string;
  rent_exempt_minimum_sol: string | null;
  reasons: Array<
    "account_not_found" | "not_fee_payer" | "insufficient_sol_for_fees" | (string & {})
  >;
  warnings: Array<"nonce_account" | (string & {})>;
  address: string;
  transaction_count: number;
  signatures: number;
  meta: SolanaMeta;
};

export type TokenHygieneResponse = {
  address: string;
  token_accounts_scanned: number;
  closable_accounts: number;
  reclaimable_rent_sol: string;
  close_blocked: {
    withheld_transfer_fees: number;
    confidential_balance: number;
    foreign_close_authority: number;
  };
  delegated_accounts: number;
  frozen_accounts: number;
  truncated: boolean;
  verdict: "risk" | "action_available" | "clean" | (string & {});
  reasons: Array<
    | "active_token_delegates"
    | "frozen_token_accounts"
    | "reclaimable_rent"
    | "close_blocked"
    | "scan_truncated"
    | (string & {})
  >;
  meta: SolanaMeta;
};

export type SolanaX402PreflightResponse = {
  verdict: "ok" | "warn" | "block" | (string & {});
  blockers: string[];
  warnings: string[];
  readiness: TransferReadinessFields;
  meta: SolanaMeta;
};

export type TransactionExpiryResponse = {
  signature: string;
  blockhash: string;
  last_valid_block_height: number | null;
  blockhash_valid: boolean;
  verdict: "landed" | "failed" | "wait" | "re_sign" | (string & {});
  meta: SolanaMeta & { slot: number };
};

export type MetricsFeeRegimeResponse = {
  nonvote_tps_zscore: string | null;
  slot_rate_zscore: string | null;
  load_regime: "normal" | "elevated" | "spike" | (string & {}) | null;
  slot_rate_regime: "normal" | "slow" | "stalling" | (string & {}) | null;
  fee_regime: "normal" | "elevated" | "spike" | (string & {}) | null;
  coverage: Array<{
    figure: "nonvote_tps" | "slot_rate" | (string & {});
    points: number;
    gaps: number;
  }> | null;
  reasons: Array<"warming_up" | "baseline_unavailable" | "sample_unavailable" | (string & {})>;
  meta: SolanaMeta;
};

export type MetricsStablecoinSupplyResponse = {
  mint: string;
  net_change: { value: string | null; value_atomic: string } | null;
  window_range: { from_time: string; to_time: string; seconds: number } | null;
  reasons: Array<"warming_up" | "gap" | "ui_amount_scaled" | (string & {})>;
  meta: SolanaMeta & { slot: number };
};
