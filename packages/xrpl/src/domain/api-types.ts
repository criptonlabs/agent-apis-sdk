// Generated from the API OpenAPI document 0.35.0 (tests/fixtures/openapi.json): one type per 200 body
// of /v1/xrpl/*, with the API's names, JSON types and nullability (kit-api-sync-0-27 design D1,
// kit-sync-035 design D2).
// Code-list fields are open: a known code or any other string (kit-api-sync design D3, D2 of 0-27).
// Refresh together with tests/fixtures/openapi.json.

export type FeeResponse = {
  fee: {
    economy_drops: string;
    standard_drops: string;
    priority_drops: string;
  };
  congestion: {
    score: number;
    band: "low" | "medium" | "high" | (string & {});
    load_factor_assumed: boolean;
    load_factor_multiplier: string | null;
  };
  queue_full: boolean;
  escalation_multiplier: string;
  base_fee_drops: string;
  median_fee_drops: string;
  minimum_fee_drops: string;
  open_ledger_fee_drops: string;
  current_queue_size: number;
  max_queue_size: number | null;
  current_ledger_size: number;
  expected_ledger_size: number;
  ledger_fill_ratio: string | null;
  meta: {
    ledger_index: number;
    ledger_state: "validated" | "open" | (string & {});
    as_of: string;
    age_seconds: number;
    cache: "hit" | "miss" | "stale" | (string & {});
    stale: boolean;
  };
};

export type HealthResponse = {
  status: "ok" | "degraded" | "down" | "unknown" | (string & {});
  nodes: Array<{
    member: string;
    state: "up" | "down" | (string & {});
    latency_ms: number | null;
    ledger_index: number | null;
    ledger_age_seconds: number | null;
    load_factor_multiplier: string | null;
    server_state:
      | "disconnected"
      | "connected"
      | "syncing"
      | "tracking"
      | "full"
      | (string & {})
      | null;
    complete_ledgers: Array<{
      first_ledger_index: number;
      last_ledger_index: number;
    }> | null;
    amendment_blocked: boolean | null;
    error: string | null;
    sampled_at: string;
  }>;
  median_latency_ms: number | null;
  ledger_index: number | null;
  last_probe_at: string | null;
  meta: {
    ledger_index: number | null;
    ledger_state: "validated" | "open" | (string & {});
    as_of: string;
    age_seconds: number;
    cache: "hit" | "miss" | "stale" | (string & {});
    stale: boolean;
  };
};

export type NetworkHealthResponse = {
  status: "ok" | "degraded" | "down" | "unknown" | (string & {});
  nodes: Array<{
    member: string;
    state: "up" | "down" | (string & {});
    latency_ms: number | null;
    ledger_index: number | null;
    ledger_age_seconds: number | null;
    load_factor_multiplier: string | null;
    server_state:
      | "disconnected"
      | "connected"
      | "syncing"
      | "tracking"
      | "full"
      | (string & {})
      | null;
    complete_ledgers: Array<{
      first_ledger_index: number;
      last_ledger_index: number;
    }> | null;
    amendment_blocked: boolean | null;
    error: string | null;
    sampled_at: string;
  }>;
  median_latency_ms: number | null;
  ledger_index: number | null;
  last_probe_at: string | null;
  meta: {
    ledger_index: number | null;
    ledger_state: "validated" | "open" | (string & {});
    as_of: string;
    age_seconds: number;
    cache: "hit" | "miss" | "stale" | (string & {});
    stale: boolean;
  };
};

export type HealthHistoryResponse = {
  window: "1h" | "24h" | "7d";
  bucket_seconds: number;
  buckets: Array<{
    start: string;
    members: Array<{
      member: string;
      samples: number;
      up: number;
      uptime_pct: string;
      avg_latency_ms: number | null;
    }>;
  }>;
  nodes: Array<{
    member: string;
    uptime_pct: string;
    median_latency_ms: number | null;
  }>;
  meta: {
    ledger_index: number | null;
    ledger_state: "validated" | "open" | (string & {});
    as_of: string;
    age_seconds: number;
    cache: "hit" | "miss" | "stale" | (string & {});
    stale: boolean;
  };
};

export type LedgerLatestResponse = {
  ledger_index: number;
  close_time: string | null;
  ledger_hash: string | null;
  close_age_seconds: number | null;
  meta: {
    ledger_index: number;
    ledger_state: "validated" | "open" | (string & {});
    as_of: string;
    age_seconds: number;
    cache: "hit" | "miss" | "stale" | (string & {});
    stale: boolean;
  };
};

export type OrderbookResponse = {
  base: string;
  base_currency_ascii?: string | null;
  quote: string;
  quote_currency_ascii?: string | null;
  domain: string | null;
  depth: number;
  depth_effective: number;
  asks_truncated: boolean;
  bids_truncated: boolean;
  best_bid: string | null;
  best_ask: string | null;
  mid: string | null;
  spread_price: string | null;
  spread_bps: string | null;
  crossed: boolean | null;
  funded_total: {
    ask_depth: string;
    bid_depth: string;
  };
  depth_bands: Array<{
    half_width_bps: string;
    ask_depth: string;
    bid_depth: string;
  }> | null;
  asks: Array<{
    gets: string;
    pays: string;
    price: string;
    owner: string;
    expires_at: string | null;
  }>;
  bids: Array<{
    gets: string;
    pays: string;
    price: string;
    owner: string;
    expires_at: string | null;
  }>;
  meta: {
    ledger_index: number;
    ledger_state: "validated" | "open" | (string & {});
    as_of: string;
    age_seconds: number;
    cache: "hit" | "miss" | "stale" | (string & {});
    stale: boolean;
  };
};

export type SlippageResponse = {
  base: string;
  base_currency_ascii?: string | null;
  quote: string;
  quote_currency_ascii?: string | null;
  domain: string | null;
  side: "buy" | "sell" | (string & {});
  depth: number;
  depth_effective: number;
  amount: string;
  filled: string;
  partial: boolean;
  insufficient_liquidity: boolean;
  book_truncated: boolean;
  best_price: string | null;
  worst_price: string | null;
  avg_price: string | null;
  slippage_pct: string | null;
  transfer_fee_applied: boolean;
  transfer_fee_pct: string | null;
  transfer_fee_issuer: string | null;
  avg_price_after_fees: string | null;
  venues: {
    best: "clob" | "amm" | (string & {}) | null;
    amm_status: "ok" | "stale" | "no_pool" | "frozen" | "unavailable" | (string & {});
    clob: {
      avg_price: string | null;
      cost: string | null;
      slippage_pct: string | null;
      insufficient_liquidity: boolean;
      avg_price_after_fees: string | null;
    };
    amm: {
      avg_price: string | null;
      cost: string | null;
      slippage_pct: string | null;
      insufficient_liquidity: boolean;
      avg_price_after_fees: string | null;
      spot_price: string;
      spot_price_with_fee: string;
      trading_fee_pct: string;
    } | null;
    amm_ledger_index: number | null;
    amm_age_seconds: number | null;
  };
  meta: {
    ledger_index: number;
    ledger_state: "validated" | "open" | (string & {});
    as_of: string;
    age_seconds: number;
    cache: "hit" | "miss" | "stale" | (string & {});
    stale: boolean;
  };
};

export type AmmResponse = {
  asset_a: string;
  asset_a_currency_ascii?: string | null;
  asset_b: string;
  asset_b_currency_ascii?: string | null;
  reserve_a: string;
  reserve_b: string;
  trading_fee_pct: string;
  spot_a_per_b: string | null;
  spot_a_per_b_with_fee: string | null;
  spot_b_per_a: string | null;
  spot_b_per_a_with_fee: string | null;
  lp_token: {
    currency: string;
    currency_ascii: string | null;
    issuer: string;
    supply: string;
  };
  a_per_lp_token: string | null;
  b_per_lp_token: string | null;
  auction_slot: {
    account: string;
    auth_accounts: Array<string>;
    active: boolean;
    discounted_fee_pct: string;
    price: string;
    outbid_price: string | null;
    expires_at: string;
    time_interval: number | null;
  } | null;
  auction_slot_minimum_price: string;
  a_frozen: boolean;
  b_frozen: boolean;
  vote_dispersion: {
    votes: number;
    min_fee_pct: string;
    max_fee_pct: string;
    weighted_sd_pct: string | null;
  } | null;
  vote_slots: Array<{
    account: string;
    trading_fee_pct: string;
    vote_weight_ratio: string;
  }>;
  meta: {
    ledger_index: number;
    ledger_state: "validated" | "open" | (string & {});
    as_of: string;
    age_seconds: number;
    cache: "hit" | "miss" | "stale" | (string & {});
    stale: boolean;
  };
};

export type AccountSummaryResponse = {
  address: string;
  balance_xrp: string;
  sequence: number;
  owner_count: number;
  ticket_count: number;
  sponsored_owner_count: number | null;
  sponsoring_owner_count: number | null;
  sponsoring_account_count: number | null;
  transfer_fee_pct: string;
  flags: {
    require_dest_tag: boolean;
    deposit_auth: boolean;
    disallow_xrp: boolean;
    disallow_incoming: {
      check: boolean;
      nftoken_offer: boolean;
      paychan: boolean;
      trustline: boolean;
    };
    require_auth: boolean;
    default_ripple: boolean;
    global_freeze: boolean;
    no_freeze: boolean;
    allow_clawback: boolean;
    disable_master: boolean;
    allow_trustline_locking: boolean;
  };
  regular_key: string | null;
  signer_list_set: boolean;
  domain: string | null;
  tick_size: number | null;
  amm_id: string | null;
  vault_id: string | null;
  loan_broker_id: string | null;
  trust_lines: Array<{
    peer: string;
    currency: string;
    currency_ascii?: string | null;
    role: "issuer" | "holder" | (string & {});
    balance: string;
    line_limit: string;
  }>;
  lines_truncated: boolean;
  is_issuer: boolean | null;
  meta: {
    ledger_index: number;
    ledger_state: "validated" | "open" | (string & {});
    as_of: string;
    age_seconds: number;
    cache: "hit" | "miss" | "stale" | (string & {});
    stale: boolean;
  };
};

export type AccountLinesResponse = {
  address: string;
  limit: number;
  peer: string | null;
  lines: Array<{
    peer: string;
    currency: string;
    currency_ascii?: string | null;
    balance: string;
    line_limit: string;
    peer_line_limit: string;
    no_ripple: boolean;
    no_ripple_peer: boolean;
    freeze: boolean;
    freeze_peer: boolean;
    authorized: boolean;
    peer_authorized: boolean;
    role: "issuer" | "holder" | (string & {});
    headroom: string | null;
    deep_freeze: boolean;
    deep_freeze_peer: boolean;
    quality_in_multiplier: string;
    quality_out_multiplier: string;
  }>;
  marker: string | null;
  meta: {
    ledger_index: number;
    ledger_state: "validated" | "open" | (string & {});
    as_of: string;
    age_seconds: number;
    cache: "hit" | "miss" | "stale" | (string & {});
    stale: boolean;
  };
};

export type AccountTransactionsResponse = {
  address: string;
  limit: number;
  transactions: Array<{
    hash: string | null;
    ledger_index: number | null;
    close_time: string | null;
    type: string | null;
    result: string | null;
    counterparty: string | null;
    delivered: {
      asset: string;
      value: string | null;
      value_atomic?: string;
      currency_ascii?: string | null;
    } | null;
    delivered_unavailable: boolean;
    direction: "out" | "in" | "other" | (string & {});
    fee_xrp: string | null;
    partial_payment: boolean;
    destination_tag: number | null;
    source_tag: number | null;
    invoice_id: string | null;
    balance_changes: Array<{
      asset: string;
      value: string | null;
      value_atomic?: string;
      currency_ascii?: string | null;
    }>;
  }>;
  marker: string | null;
  meta: {
    ledger_index: number;
    ledger_state: "validated" | "open" | (string & {});
    as_of: string;
    age_seconds: number;
    cache: "hit" | "miss" | "stale" | (string & {});
    stale: boolean;
  };
};

export type TokenResponse = {
  asset: string;
  issuer: string;
  amm_id: string | null;
  vault_id: string | null;
  loan_broker_id: string | null;
  currency: string;
  currency_ascii?: string | null;
  flags: {
    require_dest_tag: boolean;
    deposit_auth: boolean;
    disallow_xrp: boolean;
    disallow_incoming: {
      check: boolean;
      nftoken_offer: boolean;
      paychan: boolean;
      trustline: boolean;
    };
    require_auth: boolean;
    default_ripple: boolean;
    global_freeze: boolean;
    no_freeze: boolean;
    allow_clawback: boolean;
    disable_master: boolean;
    allow_trustline_locking: boolean;
  };
  tick_size: number | null;
  blackholed: boolean;
  domain: string | null;
  transfer_fee_pct: string;
  obligations: string | null;
  frozen_obligations: string | null;
  locked_obligations: string | null;
  obligations_status: "ok" | "unavailable" | (string & {});
  meta: {
    ledger_index: number;
    ledger_state: "validated" | "open" | (string & {});
    as_of: string;
    age_seconds: number;
    cache: "hit" | "miss" | "stale" | (string & {});
    stale: boolean;
  };
};

type ReadinessFields = {
  verdict: "ready" | "not_ready" | "unknown" | (string & {});
  reasons: Array<
    | "source_not_found"
    | "insufficient_xrp_balance"
    | "source_line_missing"
    | "insufficient_token_balance"
    | "source_line_frozen"
    | "destination_not_found"
    | "amount_below_destination_reserve"
    | "destination_tag_required"
    | "deposit_not_authorized"
    | "credentials_invalid"
    | "destination_line_missing"
    | "destination_line_limit_exceeded"
    | "destination_line_frozen"
    | "destination_line_unauthorized"
    | "issuer_not_found"
    | "issuer_global_freeze"
    | "issuer_rippling_disabled"
    | "destination_is_pseudo_account"
    | "mpt_issuance_not_found"
    | "source_mpt_missing"
    | "destination_mpt_missing"
    | "source_mpt_unauthorized"
    | "destination_mpt_unauthorized"
    | "mpt_locked"
    | "mpt_transfer_disabled"
    | "mpt_max_amount_exceeded"
    | (string & {})
  >;
  warnings: Array<
    | "destination_will_be_created"
    | "transfer_fee"
    | "high_fee"
    | "network_degraded"
    | "credentials_unchecked"
    | (string & {})
  >;
  checks_failed: Array<
    | "source_account"
    | "destination_account"
    | "deposit_authorized"
    | "source_line"
    | "destination_line"
    | "issuer"
    | "mpt_issuance"
    | "source_mpt"
    | "destination_mpt"
    | "fee"
    | "network_health"
    | (string & {})
  >;
  spendable_xrp: string | null;
  reserve_base_xrp: string | null;
  reserve_inc_xrp: string | null;
  source_owner_count: number | null;
  fee_drops: string | null;
  transfer_fee_pct: string | null;
  source_balance: {
    asset: string;
    value: string | null;
    value_atomic?: string;
    currency_ascii?: string | null;
  } | null;
  required_source_balance: {
    asset: string;
    value: string | null;
    value_atomic?: string;
    currency_ascii?: string | null;
  } | null;
  max_sendable: {
    asset: string;
    value: string | null;
    value_atomic?: string;
    currency_ascii?: string | null;
  } | null;
  source: string;
  destination: string;
  asset: string;
  asset_currency_ascii?: string | null;
  amount: string | null;
  destination_tag: number | null;
  credentials: Array<string> | null;
};

export type ReadinessResponse = ReadinessFields & {
  meta: {
    ledger_index: number | null;
    ledger_state: "validated" | "open" | (string & {});
    as_of: string;
    age_seconds: number;
    cache: "hit" | "miss" | "stale" | (string & {});
    stale: boolean;
  };
};

export type PathsResponse = {
  alternatives: Array<{
    source_amount: {
      asset: string;
      value: string | null;
      value_atomic?: string;
      currency_ascii?: string | null;
    };
    source_any_issuer: boolean;
    paths_count: number;
    paths: Array<
      Array<{
        account?: string;
        currency?: string;
        currency_ascii?: string | null;
        issuer?: string;
      }>
    >;
    effective_price: string;
    cheapest: boolean;
    suggested_send_max: string;
  }>;
  paths_may_be_non_optimal: true;
  warnings: Array<"destination_not_found" | (string & {})>;
  source: string;
  destination: string;
  asset: string;
  asset_currency_ascii?: string | null;
  amount: string;
  send_max_asset: string | null;
  send_max_asset_currency_ascii?: string | null;
  send_max: string | null;
  source_assets: Array<string> | null;
  meta: {
    ledger_index: number | null;
    ledger_state: "validated" | "open" | (string & {});
    as_of: string;
    age_seconds: number;
    cache: "hit" | "miss" | "stale" | (string & {});
    stale: boolean;
  };
};

export type AddressKindResponse = {
  address: string;
  kind: "not_found" | "amm" | "vault" | "loan_broker" | "account" | (string & {});
  amm_id: string | null;
  vault_id: string | null;
  loan_broker_id: string | null;
  flags: {
    require_dest_tag: boolean;
    deposit_auth: boolean;
    disallow_xrp: boolean;
    disallow_incoming: {
      check: boolean;
      nftoken_offer: boolean;
      paychan: boolean;
      trustline: boolean;
    };
    require_auth: boolean;
    default_ripple: boolean;
    global_freeze: boolean;
    no_freeze: boolean;
    allow_clawback: boolean;
    disable_master: boolean;
    allow_trustline_locking: boolean;
  } | null;
  regular_key: string | null;
  signer_list_set: boolean | null;
  blackholed: boolean | null;
  payment_hints: Array<
    | "destination_tag_required"
    | "deposit_preauth_required"
    | "xrp_not_wanted"
    | "pseudo_account_rejects_payments"
    | "blackholed_account"
    | (string & {})
  >;
  meta: {
    ledger_index: number;
    ledger_state: "validated" | "open" | (string & {});
    as_of: string;
    age_seconds: number;
    cache: "hit" | "miss" | "stale" | (string & {});
    stale: boolean;
  };
};

export type StablecoinResponse = {
  asset: string;
  asset_currency_ascii?: string | null;
  canonical: boolean;
  registry_entry: {
    symbol: string;
    peg: "USD" | "EUR" | (string & {});
    issuer_name: string;
    source_url: string;
  } | null;
  posture: {
    global_freeze: boolean;
    allow_clawback: boolean;
    require_auth: boolean;
    no_freeze: boolean;
    transfer_fee_pct: string;
  } | null;
  issuer_key_control: {
    disable_master: boolean;
    regular_key: string | null;
    signer_list_set: boolean;
  } | null;
  posture_matches_registry: boolean | null;
  posture_differences: Array<string>;
  snapshot_date: string | null;
  impersonation_risk: boolean;
  canonical_issuer: string | null;
  meta: {
    ledger_index: number;
    ledger_state: "validated" | "open" | (string & {});
    as_of: string;
    age_seconds: number;
    cache: "hit" | "miss" | "stale" | (string & {});
    stale: boolean;
  };
};

export type MptResponse = {
  mpt_issuance_id: string;
  issuer: string;
  asset_scale: number;
  maximum_amount: string | null;
  maximum_amount_atomic: string | null;
  outstanding_amount: string;
  outstanding_amount_atomic: string;
  confidential_outstanding_amount: string;
  confidential_outstanding_amount_atomic: string;
  locked_amount: string | null;
  locked_amount_atomic: string | null;
  transfer_fee_pct: string;
  flags: {
    locked: boolean;
    can_lock: boolean;
    require_auth: boolean;
    can_escrow: boolean;
    can_trade: boolean;
    can_transfer: boolean;
    can_clawback: boolean;
    can_hold_confidential_balance: boolean;
  };
  immutable_flags: {
    can_lock: boolean;
    require_auth: boolean;
    can_escrow: boolean;
    can_trade: boolean;
    can_transfer: boolean;
    can_clawback: boolean;
    can_hold_confidential_balance: boolean;
    metadata: boolean;
    transfer_fee: boolean;
  };
  utilization_ratio: string | null;
  headroom: string;
  headroom_atomic: string;
  transferable: boolean;
  metadata_present: boolean;
  issuer_encryption_key_present: boolean;
  auditor_encryption_key_present: boolean;
  domain_id: string | null;
  meta: {
    ledger_index: number;
    ledger_state: "validated" | "open" | (string & {});
    as_of: string;
    age_seconds: number;
    cache: "hit" | "miss" | "stale" | (string & {});
    stale: boolean;
  };
};

export type PaymentVerifyResponse = {
  verdict:
    | "not_found"
    | "not_found_recent"
    | "beyond_history"
    | "not_final"
    | "not_a_payment"
    | "failed"
    | "wrong_recipient"
    | "wrong_sender"
    | "wrong_destination_tag"
    | "unverifiable"
    | "wrong_asset"
    | "underpaid"
    | "paid"
    | (string & {});
  failure_code: string | null;
  expected: {
    asset: string;
    value: string | null;
    value_atomic?: string;
    currency_ascii?: string | null;
  };
  delivered: {
    asset: string;
    value: string | null;
    value_atomic?: string;
    currency_ascii?: string | null;
  } | null;
  excess: {
    asset: string;
    value: string | null;
    value_atomic?: string;
    currency_ascii?: string | null;
  } | null;
  sender: string | null;
  partial_payment: boolean | null;
  transaction_destination_tag: number | null;
  invoice_id: string | null;
  ledger_index: number | null;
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
  hash: string;
  destination: string;
  destination_tag: number | null;
  source: string | null;
  last_ledger_sequence: number | null;
  meta: {
    ledger_index: number | null;
    ledger_state: "validated" | "open" | (string & {});
    as_of: string;
    age_seconds: number;
    cache: "hit" | "miss" | "stale" | (string & {});
    stale: boolean;
  };
};

export type X402PreflightResponse = {
  verdict: "ok" | "warn" | "block" | (string & {});
  blockers: Array<string>;
  warnings: Array<string>;
  readiness: ReadinessFields;
  meta: {
    ledger_index: number | null;
    ledger_state: "validated" | "open" | (string & {});
    as_of: string;
    age_seconds: number;
    cache: "hit" | "miss" | "stale" | (string & {});
    stale: boolean;
  };
};

export type DomainEligibilityResponse = {
  domain_id: string;
  account: string;
  permissioned_domain: {
    owner: string;
    accepted_credentials: Array<{
      issuer: string;
      credential_type: string;
      credential_type_ascii: string | null;
    }>;
  };
  dex_verdict: "eligible" | "not_eligible" | "unknown" | (string & {});
  dex_membership: "owner" | "credential" | (string & {}) | null;
  credential_verdict: "eligible" | "not_eligible" | "unknown" | (string & {});
  matched_credential: {
    issuer: string;
    credential_type: string;
    credential_type_ascii: string | null;
    credential_id: string;
    expires_at: string | null;
    uri: string | null;
  } | null;
  credentials: Array<{
    issuer: string;
    credential_type: string;
    credential_type_ascii: string | null;
    status: "missing" | "not_accepted" | "expired" | "valid" | "unknown" | (string & {});
    credential_id: string | null;
    expires_at: string | null;
    uri: string | null;
  }>;
  checks_failed: Array<string>;
  meta: {
    ledger_index: number;
    ledger_state: "validated" | "open" | (string & {});
    as_of: string;
    age_seconds: number;
    cache: "hit" | "miss" | "stale" | (string & {});
    stale: boolean;
  };
};

export type AccountOffersResponse = {
  address: string;
  limit: number;
  offers: Array<{
    seq: number;
    sells: {
      asset: string;
      value: string | null;
      value_atomic?: string;
      currency_ascii?: string | null;
    };
    buys: {
      asset: string;
      value: string | null;
      value_atomic?: string;
      currency_ascii?: string | null;
    };
    price: string | null;
    funded_ratio: string | null;
    expires_at: string | null;
    expired: boolean | null;
    passive: boolean;
    sell: boolean;
    hybrid: boolean;
  }>;
  totals: {
    offer_count: number;
    unfunded: number;
  };
  marker: string | null;
  checks_failed: Array<string>;
  meta: {
    ledger_index: number;
    ledger_state: "validated" | "open" | (string & {});
    as_of: string;
    age_seconds: number;
    cache: "hit" | "miss" | "stale" | (string & {});
    stale: boolean;
  };
};

export type AccountCommitmentsResponse = {
  address: string;
  escrows: {
    out: {
      count: number;
      asset_totals: Array<{
        asset: string;
        value: string | null;
        value_atomic?: string;
        currency_ascii?: string | null;
      }>;
      next_release_at: string | null;
      finishable_now: number | null;
      cancelable_now: number | null;
    };
    in: {
      count: number;
      asset_totals: Array<{
        asset: string;
        value: string | null;
        value_atomic?: string;
        currency_ascii?: string | null;
      }>;
      next_release_at: string | null;
      finishable_now: number | null;
      cancelable_now: number | null;
    };
  };
  payment_channels: {
    out: {
      count: number;
      remaining_xrp: string;
      closing_within_24h: number | null;
    };
    in: {
      count: number;
      remaining_xrp: string;
      closing_within_24h: number | null;
    };
  };
  checks: {
    out: {
      count: number;
      asset_totals: Array<{
        asset: string;
        value: string | null;
        value_atomic?: string;
        currency_ascii?: string | null;
      }>;
      expiring_within_24h: number | null;
      expired_count: number | null;
    };
    in: {
      count: number;
      asset_totals: Array<{
        asset: string;
        value: string | null;
        value_atomic?: string;
        currency_ascii?: string | null;
      }>;
      expiring_within_24h: number | null;
      expired_count: number | null;
    };
  };
  deposit_preauths: {
    by_account: number;
    by_credentials: number;
  };
  tickets: number | null;
  owner_reserve_xrp: string | null;
  deletion_blockers: {
    total: number;
    by_type: Record<string, number>;
    lower_bound: boolean;
  };
  truncated: boolean;
  checks_failed: Array<string>;
  meta: {
    ledger_index: number;
    ledger_state: "validated" | "open" | (string & {});
    as_of: string;
    age_seconds: number;
    cache: "hit" | "miss" | "stale" | (string & {});
    stale: boolean;
  };
};

// The 7-day baseline of a metric: its figure list names the figures the route reports.
type MetricsBaselineOf<Figure extends string> = {
  window: "7d" | (string & {});
  figures: Array<{
    figure: Figure | (string & {});
    points: number;
    gaps: number;
    median: string | null;
    mean: string | null;
    stddev: string | null;
    live: string | null;
    zscore: string | null;
    robust_zscore: string | null;
    truncated_points: number | null;
  }>;
};

type MetricsBaseline = MetricsBaselineOf<
  | "spread_bps"
  | "depth_bid_10"
  | "depth_ask_10"
  | "depth_bid_50"
  | "depth_ask_50"
  | "depth_bid_100"
  | "depth_ask_100"
>;

export type MetricsPressureResponse = {
  base: string;
  base_currency_ascii?: string | null;
  quote: string;
  quote_currency_ascii?: string | null;
  best_bid: string | null;
  best_ask: string | null;
  mid: string | null;
  spread_bps: string | null;
  bands: Array<{
    half_width_bps: string;
    bid_depth: string;
    ask_depth: string;
    imbalance_ratio: string | null;
  }> | null;
  score: number | null;
  band: "sell_pressure" | "balanced" | "buy_pressure" | (string & {}) | null;
  baseline: MetricsBaseline | null;
  reasons: Array<
    | "one_sided_book"
    | "no_depth_within_band"
    | "warming_up"
    | "not_tracked"
    | "baseline_unavailable"
    | (string & {})
  >;
  meta: {
    ledger_index: number;
    ledger_state: "validated" | "open" | (string & {});
    as_of: string;
    age_seconds: number;
    cache: "hit" | "miss" | "stale" | (string & {});
    stale: boolean;
  };
};

export type MetricsPegResponse = {
  asset: string;
  asset_currency_ascii?: string | null;
  against: string;
  against_currency_ascii?: string | null;
  expected_price: string | null;
  routes: Array<{
    route: "clob_direct" | "amm_direct" | "via_xrp" | (string & {});
    observed_price: string;
    deviation_bps: string | null;
  }>;
  deviation_bps: string | null;
  status: "on_peg" | "drifting" | "off_peg" | "unknown" | (string & {});
  bid_depth_at_peg_50: string | null;
  ask_depth_at_peg_50: string | null;
  depth_at_peg_50: string | null;
  reference_rate: {
    rate_date: string;
    usd_per_eur: string;
    age_days: number;
    data_source: string;
  } | null;
  baseline: MetricsBaseline | null;
  time_in_band?: {
    window: "7d" | (string & {});
    points: number;
    gaps: number;
    on_peg_ratio: string;
    drifting_ratio: string;
    off_peg_ratio: string;
  } | null;
  reasons: Array<"warming_up" | "not_tracked" | "baseline_unavailable" | (string & {})>;
  meta: {
    ledger_index: number;
    ledger_state: "validated" | "open" | (string & {});
    as_of: string;
    age_seconds: number;
    cache: "hit" | "miss" | "stale" | (string & {});
    stale: boolean;
  };
};

export type MetricsFxBasisResponse = {
  legs: Array<{
    usd_asset: string;
    usd_asset_currency_ascii?: string | null;
    implied_usd_per_eur: string | null;
    routes: Array<{
      route: "clob_direct" | "amm_direct" | "via_xrp" | (string & {});
      observed_price: string;
      deviation_bps: string | null;
    }>;
    basis_bps: string | null;
  }>;
  usd_leg_spread_bps: string | null;
  reference_rate: {
    rate_date: string;
    usd_per_eur: string;
    age_days: number;
    data_source: string;
  } | null;
  warnings: Array<"stale_reference" | (string & {})>;
  reasons: Array<"no_route" | "reference_rate_unavailable" | (string & {})>;
  meta: {
    ledger_index: number;
    ledger_state: "validated" | "open" | (string & {});
    as_of: string;
    age_seconds: number;
    cache: "hit" | "miss" | "stale" | (string & {});
    stale: boolean;
  };
};

export type MetricsArbitrageResponse = {
  base: string;
  base_currency_ascii?: string | null;
  quote: string;
  quote_currency_ascii?: string | null;
  amm_spot_price: string | null;
  trading_fee_pct: string | null;
  amm_to_clob: {
    status: "open" | "no_opportunity" | (string & {});
    best_bid: string | null;
    gap_bps: string | null;
    executable_base: string;
    net_quote_profit: string | null;
  };
  clob_to_amm: {
    status: "open" | "no_opportunity" | (string & {});
    best_ask: string | null;
    gap_bps: string | null;
    executable_base: string;
    net_quote_profit: string | null;
  };
  triangles?: Array<{
    path: Array<string>;
    legs: Array<{
      input_asset: string;
      input_asset_currency_ascii?: string | null;
      output_asset: string;
      output_asset_currency_ascii?: string | null;
      price_after_fees: string | null;
    }>;
    gap_bps: string | null;
    top_size_xrp: string | null;
  }>;
  meta: {
    ledger_index: number;
    ledger_state: "validated" | "open" | (string & {});
    as_of: string;
    age_seconds: number;
    cache: "hit" | "miss" | "stale" | (string & {});
    stale: boolean;
  };
};

export type MetricsLiquidityStressResponse = {
  asset: string;
  asset_currency_ascii?: string | null;
  components: Array<{
    name: "peg" | "spread" | "depth" | "amm_gap" | (string & {});
    input_bps: string | null;
    input_depth: string | null;
    input_missing: boolean;
    value_ratio: string;
    weight: number;
    contribution: string;
  }>;
  score: number | null;
  band: "low" | "elevated" | "high" | "severe" | (string & {}) | null;
  baseline: MetricsBaseline | null;
  reasons: Array<
    | "issuer_global_freeze"
    | "no_route"
    | "warming_up"
    | "not_tracked"
    | "baseline_unavailable"
    | (string & {})
  >;
  meta: {
    ledger_index: number;
    ledger_state: "validated" | "open" | (string & {});
    as_of: string;
    age_seconds: number;
    cache: "hit" | "miss" | "stale" | (string & {});
    stale: boolean;
  };
};

type LedgerMeta = {
  ledger_index: number;
  ledger_state: "validated" | "open" | (string & {});
  as_of: string;
  age_seconds: number;
  cache: "hit" | "miss" | "stale" | (string & {});
  stale: boolean;
};

type WindowRange = {
  from_ledger: number;
  to_ledger: number;
  from_close_time: string;
  to_close_time: string;
  seconds: number;
};

export type MetricsNetworkResponse = {
  window_range: WindowRange | null;
  burn: {
    total_coins_start_xrp: string;
    total_coins_end_xrp: string;
    burned_xrp: string;
    burned_xrp_per_hour: string | null;
    close_time_error_ratio: string | null;
  } | null;
  fee: {
    open_ledger_fee_drops: string;
    current_ledger_size: number;
    expected_ledger_size: number;
    ledger_fill_ratio: string | null;
    queue_size: number;
    escalated: boolean;
    open_ledger_fee_multiplier: string;
    queue_fill_ratio: string | null;
  };
  fee_regime: "normal" | "elevated" | "spike" | (string & {}) | null;
  baseline: MetricsBaselineOf<"open_ledger_fee_drops" | "ledger_fill_ratio"> | null;
  reasons: Array<
    | "beyond_history"
    | "close_time_no_consensus"
    | "warming_up"
    | "baseline_unavailable"
    | (string & {})
  >;
  meta: LedgerMeta;
};

export type MetricsNetworkHistoryResponse = {
  window: "30d" | "1y" | (string & {});
  day_columns: Array<string>;
  days: Array<
    Array<
      string | number | null | Array<"warming_up" | "beyond_raw_retention" | "gap" | (string & {})>
    >
  >;
  reasons: Array<"warming_up" | (string & {})>;
  meta: LedgerMeta;
};

type AmmFlowReserve = {
  start: string | null;
  now: string;
  change: string | null;
  per_lp_token_change_pct: string | null;
};

type AmmFlowAmounts = { liquidity: string; trades: string };

export type MetricsAmmFlowResponse = {
  asset_a: string;
  asset_a_currency_ascii?: string | null;
  asset_b: string;
  asset_b_currency_ascii?: string | null;
  window_range: WindowRange | null;
  now_ledger: number;
  reserves: { a: AmmFlowReserve; b: AmmFlowReserve };
  lp_supply: {
    currency: string;
    currency_ascii: string | null;
    start: string | null;
    now: string;
    change: string | null;
    change_pct: string | null;
  };
  flows: { a: AmmFlowAmounts; b: AmmFlowAmounts } | null;
  trading_fee_pct: string;
  start_trading_fee_pct: string | null;
  drain: {
    lp_supply_change_1h_pct: string;
    band: "normal" | "draining" | "severe" | (string & {});
    window_range: WindowRange;
  } | null;
  baseline: MetricsBaselineOf<"reserve_a" | "reserve_b" | "lp_supply" | "trading_fee_pct"> | null;
  yield: {
    lp_token_growth_pct: string | null;
    lp_token_growth_annualized_pct: string | null;
    impermanent_loss_pct: string | null;
    lp_vs_hold_pct: string | null;
    close_time_error_ratio: string | null;
  };
  reasons: Array<
    | "beyond_history"
    | "no_pool_at_window_start"
    | "close_time_no_consensus"
    | "annualization_window_too_short"
    | "warming_up"
    | "not_tracked"
    | "baseline_unavailable"
    | (string & {})
  >;
  meta: LedgerMeta;
};

export type MetricsBookTrendResponse = {
  base: string;
  base_currency_ascii?: string | null;
  quote: string;
  quote_currency_ascii?: string | null;
  window: "7d" | "30d" | "1y" | (string & {});
  figures: Array<
    | "spread_bps"
    | "depth_bid_10"
    | "depth_ask_10"
    | "depth_bid_50"
    | "depth_ask_50"
    | "depth_bid_100"
    | "depth_ask_100"
    | (string & {})
  >;
  bucket_columns: Array<string>;
  buckets: Array<Array<string | number | null>> | null;
  profile_columns: Array<string>;
  hourly_profile: Array<Array<string | number | null>> | null;
  reasons: Array<"not_tracked" | "warming_up" | (string & {})>;
  meta: LedgerMeta;
};
