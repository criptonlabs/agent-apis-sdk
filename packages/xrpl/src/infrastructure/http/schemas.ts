// Zod response schemas per OpenAPI path (snapshot 0.35.0), typed against the generated api-types
// (kit-api-sync-0-27 design D1, D2; kit-sync-035 design D2).
import { codeList } from "@criptonlabs/agent-apis-core";
import { z } from "zod";
import type {
  AccountCommitmentsResponse,
  AccountLinesResponse,
  AccountOffersResponse,
  AccountSummaryResponse,
  AccountTransactionsResponse,
  AddressKindResponse,
  AmmResponse,
  DomainEligibilityResponse,
  FeeResponse,
  HealthHistoryResponse,
  HealthResponse,
  LedgerLatestResponse,
  MetricsAmmFlowResponse,
  MetricsArbitrageResponse,
  MetricsBookTrendResponse,
  MetricsFxBasisResponse,
  MetricsLiquidityStressResponse,
  MetricsNetworkHistoryResponse,
  MetricsNetworkResponse,
  MetricsPegResponse,
  MetricsPressureResponse,
  MptResponse,
  NetworkHealthResponse,
  OrderbookResponse,
  PathsResponse,
  PaymentVerifyResponse,
  ReadinessResponse,
  SlippageResponse,
  StablecoinResponse,
  TokenResponse,
  X402PreflightResponse,
} from "../../domain/api-types.js";

export const XRPL_ROUTE_PATHS = [
  "/v1/xrpl/fee",
  "/v1/xrpl/health",
  "/v1/xrpl/network/health",
  "/v1/xrpl/health/history",
  "/v1/xrpl/ledger/latest",
  "/v1/xrpl/orderbook",
  "/v1/xrpl/slippage",
  "/v1/xrpl/amm/{a}/{b}",
  "/v1/xrpl/account/{address}/summary",
  "/v1/xrpl/account/{address}/lines",
  "/v1/xrpl/account/{address}/transactions",
  "/v1/xrpl/token/{asset}",
  "/v1/xrpl/payment-readiness",
  "/v1/xrpl/paths",
  "/v1/xrpl/address/{address}/kind",
  "/v1/xrpl/stablecoin/{asset}",
  "/v1/xrpl/mpt/{mpt_issuance_id}",
  "/v1/xrpl/payment/verify",
  "/v1/xrpl/x402/preflight",
  "/v1/xrpl/domain/{domain_id}/eligibility",
  "/v1/xrpl/account/{address}/offers",
  "/v1/xrpl/account/{address}/commitments",
  "/v1/xrpl/metrics/pressure",
  "/v1/xrpl/metrics/peg",
  "/v1/xrpl/metrics/fx-basis",
  "/v1/xrpl/metrics/arbitrage",
  "/v1/xrpl/metrics/liquidity-stress",
  "/v1/xrpl/metrics/network",
  "/v1/xrpl/metrics/network-history",
  "/v1/xrpl/metrics/amm-flow",
  "/v1/xrpl/metrics/book-trend",
] as const;

export type XrplRoutePath = (typeof XRPL_ROUTE_PATHS)[number];

const str = z.string();
const strNull = z.string().nullable();
const int = z.number().int();
const intNull = int.nullable();
const numNull = z.number().nullable();
const bool = z.boolean();
const boolNull = z.boolean().nullable();
const currencyAscii = z.exactOptional(strNull);

const metaFields = {
  ledger_state: codeList(["validated", "open"]),
  as_of: str,
  age_seconds: int,
  cache: codeList(["hit", "miss", "stale"]),
  stale: bool,
};
const meta = z.object({ ledger_index: int, ...metaFields });
const metaNullableLedger = z.object({ ledger_index: intNull, ...metaFields });

const assetAmount = z.object({
  asset: str,
  value: strNull,
  value_atomic: z.exactOptional(str),
  currency_ascii: currencyAscii,
});

const accountFlags = z.object({
  require_dest_tag: bool,
  deposit_auth: bool,
  disallow_xrp: bool,
  disallow_incoming: z.object({
    check: bool,
    nftoken_offer: bool,
    paychan: bool,
    trustline: bool,
  }),
  require_auth: bool,
  default_ripple: bool,
  global_freeze: bool,
  no_freeze: bool,
  allow_clawback: bool,
  disable_master: bool,
  allow_trustline_locking: bool,
});

const lineRole = codeList(["issuer", "holder"]);

const feeSchema = z.object({
  fee: z.object({ economy_drops: str, standard_drops: str, priority_drops: str }),
  congestion: z.object({
    score: int,
    band: codeList(["low", "medium", "high"]),
    load_factor_assumed: bool,
    load_factor_multiplier: strNull,
  }),
  queue_full: bool,
  escalation_multiplier: str,
  base_fee_drops: str,
  median_fee_drops: str,
  minimum_fee_drops: str,
  open_ledger_fee_drops: str,
  current_queue_size: int,
  max_queue_size: intNull,
  current_ledger_size: int,
  expected_ledger_size: int,
  ledger_fill_ratio: strNull,
  meta,
}) satisfies z.ZodType<FeeResponse>;

const node = z.object({
  member: str,
  state: codeList(["up", "down"]),
  latency_ms: numNull,
  ledger_index: intNull,
  ledger_age_seconds: numNull,
  load_factor_multiplier: strNull,
  server_state: codeList(["disconnected", "connected", "syncing", "tracking", "full"]).nullable(),
  complete_ledgers: z
    .array(z.object({ first_ledger_index: int, last_ledger_index: int }))
    .nullable(),
  amendment_blocked: boolNull,
  error: strNull,
  sampled_at: str,
});
const healthFields = {
  status: codeList(["ok", "degraded", "down", "unknown"]),
  nodes: z.array(node),
  median_latency_ms: numNull,
  ledger_index: intNull,
  last_probe_at: strNull,
  meta: metaNullableLedger,
};

const healthSchema = z.object(healthFields) satisfies z.ZodType<HealthResponse>;

const networkHealthSchema = z.object(healthFields) satisfies z.ZodType<NetworkHealthResponse>;

const healthHistorySchema = z.object({
  window: z.enum(["1h", "24h", "7d"]),
  bucket_seconds: int,
  buckets: z.array(
    z.object({
      start: str,
      members: z.array(
        z.object({
          member: str,
          samples: int,
          up: int,
          uptime_pct: str,
          avg_latency_ms: numNull,
        }),
      ),
    }),
  ),
  nodes: z.array(z.object({ member: str, uptime_pct: str, median_latency_ms: numNull })),
  meta: metaNullableLedger,
}) satisfies z.ZodType<HealthHistoryResponse>;

const ledgerLatestSchema = z.object({
  ledger_index: int,
  close_time: strNull,
  ledger_hash: strNull,
  close_age_seconds: intNull,
  meta,
}) satisfies z.ZodType<LedgerLatestResponse>;

const bookLevel = z.object({ gets: str, pays: str, price: str, owner: str, expires_at: strNull });
const orderbookSchema = z.object({
  base: str,
  base_currency_ascii: currencyAscii,
  quote: str,
  quote_currency_ascii: currencyAscii,
  domain: strNull,
  depth: int,
  depth_effective: int,
  asks_truncated: bool,
  bids_truncated: bool,
  best_bid: strNull,
  best_ask: strNull,
  mid: strNull,
  spread_price: strNull,
  spread_bps: strNull,
  crossed: boolNull,
  funded_total: z.object({ ask_depth: str, bid_depth: str }),
  depth_bands: z
    .array(z.object({ half_width_bps: str, ask_depth: str, bid_depth: str }))
    .nullable(),
  asks: z.array(bookLevel),
  bids: z.array(bookLevel),
  meta,
}) satisfies z.ZodType<OrderbookResponse>;

const venueQuote = {
  avg_price: strNull,
  cost: strNull,
  slippage_pct: strNull,
  insufficient_liquidity: bool,
  avg_price_after_fees: strNull,
};
const slippageSchema = z.object({
  base: str,
  base_currency_ascii: currencyAscii,
  quote: str,
  quote_currency_ascii: currencyAscii,
  domain: strNull,
  side: codeList(["buy", "sell"]),
  depth: int,
  depth_effective: int,
  amount: str,
  filled: str,
  partial: bool,
  insufficient_liquidity: bool,
  book_truncated: bool,
  best_price: strNull,
  worst_price: strNull,
  avg_price: strNull,
  slippage_pct: strNull,
  transfer_fee_applied: bool,
  transfer_fee_pct: strNull,
  transfer_fee_issuer: strNull,
  avg_price_after_fees: strNull,
  venues: z.object({
    best: codeList(["clob", "amm"]).nullable(),
    amm_status: codeList(["ok", "stale", "no_pool", "frozen", "unavailable"]),
    clob: z.object(venueQuote),
    amm: z
      .object({ ...venueQuote, spot_price: str, spot_price_with_fee: str, trading_fee_pct: str })
      .nullable(),
    amm_ledger_index: intNull,
    amm_age_seconds: intNull,
  }),
  meta,
}) satisfies z.ZodType<SlippageResponse>;

const ammSchema = z.object({
  asset_a: str,
  asset_a_currency_ascii: currencyAscii,
  asset_b: str,
  asset_b_currency_ascii: currencyAscii,
  reserve_a: str,
  reserve_b: str,
  trading_fee_pct: str,
  spot_a_per_b: strNull,
  spot_a_per_b_with_fee: strNull,
  spot_b_per_a: strNull,
  spot_b_per_a_with_fee: strNull,
  lp_token: z.object({ currency: str, currency_ascii: strNull, issuer: str, supply: str }),
  a_per_lp_token: strNull,
  b_per_lp_token: strNull,
  auction_slot: z
    .object({
      account: str,
      auth_accounts: z.array(str),
      active: bool,
      discounted_fee_pct: str,
      price: str,
      outbid_price: strNull,
      expires_at: str,
      time_interval: intNull,
    })
    .nullable(),
  auction_slot_minimum_price: str,
  a_frozen: bool,
  b_frozen: bool,
  vote_dispersion: z
    .object({ votes: int, min_fee_pct: str, max_fee_pct: str, weighted_sd_pct: strNull })
    .nullable(),
  vote_slots: z.array(z.object({ account: str, trading_fee_pct: str, vote_weight_ratio: str })),
  meta,
}) satisfies z.ZodType<AmmResponse>;

const accountSummarySchema = z.object({
  address: str,
  balance_xrp: str,
  sequence: int,
  owner_count: int,
  ticket_count: int,
  sponsored_owner_count: intNull,
  sponsoring_owner_count: intNull,
  sponsoring_account_count: intNull,
  transfer_fee_pct: str,
  flags: accountFlags,
  regular_key: strNull,
  signer_list_set: bool,
  domain: strNull,
  tick_size: intNull,
  amm_id: strNull,
  vault_id: strNull,
  loan_broker_id: strNull,
  trust_lines: z.array(
    z.object({
      peer: str,
      currency: str,
      currency_ascii: currencyAscii,
      role: lineRole,
      balance: str,
      line_limit: str,
    }),
  ),
  lines_truncated: bool,
  is_issuer: boolNull,
  meta,
}) satisfies z.ZodType<AccountSummaryResponse>;

const accountLinesSchema = z.object({
  address: str,
  limit: int,
  peer: strNull,
  lines: z.array(
    z.object({
      peer: str,
      currency: str,
      currency_ascii: currencyAscii,
      balance: str,
      line_limit: str,
      peer_line_limit: str,
      no_ripple: bool,
      no_ripple_peer: bool,
      freeze: bool,
      freeze_peer: bool,
      authorized: bool,
      peer_authorized: bool,
      role: lineRole,
      headroom: strNull,
      deep_freeze: bool,
      deep_freeze_peer: bool,
      quality_in_multiplier: str,
      quality_out_multiplier: str,
    }),
  ),
  marker: strNull,
  meta,
}) satisfies z.ZodType<AccountLinesResponse>;

const accountTransactionsSchema = z.object({
  address: str,
  limit: int,
  transactions: z.array(
    z.object({
      hash: strNull,
      ledger_index: intNull,
      close_time: strNull,
      type: strNull,
      result: strNull,
      counterparty: strNull,
      delivered: assetAmount.nullable(),
      delivered_unavailable: bool,
      direction: codeList(["out", "in", "other"]),
      fee_xrp: strNull,
      partial_payment: bool,
      destination_tag: intNull,
      source_tag: intNull,
      invoice_id: strNull,
      balance_changes: z.array(assetAmount),
    }),
  ),
  marker: strNull,
  meta,
}) satisfies z.ZodType<AccountTransactionsResponse>;

const tokenSchema = z.object({
  asset: str,
  issuer: str,
  amm_id: strNull,
  vault_id: strNull,
  loan_broker_id: strNull,
  currency: str,
  currency_ascii: currencyAscii,
  flags: accountFlags,
  tick_size: intNull,
  blackholed: bool,
  domain: strNull,
  transfer_fee_pct: str,
  obligations: strNull,
  frozen_obligations: strNull,
  locked_obligations: strNull,
  obligations_status: codeList(["ok", "unavailable"]),
  meta,
}) satisfies z.ZodType<TokenResponse>;

// The payment readiness body without `meta`: the x402 preflight embeds it as `readiness`.
const readinessFields = {
  verdict: codeList(["ready", "not_ready", "unknown"]),
  reasons: z.array(
    codeList([
      "source_not_found",
      "insufficient_xrp_balance",
      "source_line_missing",
      "insufficient_token_balance",
      "source_line_frozen",
      "destination_not_found",
      "amount_below_destination_reserve",
      "destination_tag_required",
      "deposit_not_authorized",
      "credentials_invalid",
      "destination_line_missing",
      "destination_line_limit_exceeded",
      "destination_line_frozen",
      "destination_line_unauthorized",
      "issuer_not_found",
      "issuer_global_freeze",
      "issuer_rippling_disabled",
      "destination_is_pseudo_account",
      "mpt_issuance_not_found",
      "source_mpt_missing",
      "destination_mpt_missing",
      "source_mpt_unauthorized",
      "destination_mpt_unauthorized",
      "mpt_locked",
      "mpt_transfer_disabled",
      "mpt_max_amount_exceeded",
    ]),
  ),
  warnings: z.array(
    codeList([
      "destination_will_be_created",
      "transfer_fee",
      "high_fee",
      "network_degraded",
      "credentials_unchecked",
    ]),
  ),
  checks_failed: z.array(
    codeList([
      "source_account",
      "destination_account",
      "deposit_authorized",
      "source_line",
      "destination_line",
      "issuer",
      "mpt_issuance",
      "source_mpt",
      "destination_mpt",
      "fee",
      "network_health",
    ]),
  ),
  spendable_xrp: strNull,
  reserve_base_xrp: strNull,
  reserve_inc_xrp: strNull,
  source_owner_count: intNull,
  fee_drops: strNull,
  transfer_fee_pct: strNull,
  source_balance: assetAmount.nullable(),
  required_source_balance: assetAmount.nullable(),
  max_sendable: assetAmount.nullable(),
  source: str,
  destination: str,
  asset: str,
  asset_currency_ascii: currencyAscii,
  amount: strNull,
  destination_tag: intNull,
  credentials: z.array(str).nullable(),
};

const readinessSchema = z.object({
  ...readinessFields,
  meta: metaNullableLedger,
}) satisfies z.ZodType<ReadinessResponse>;

const pathsSchema = z.object({
  alternatives: z.array(
    z.object({
      source_amount: assetAmount,
      source_any_issuer: bool,
      paths_count: int,
      paths: z.array(
        z.array(
          z.object({
            account: z.exactOptional(str),
            currency: z.exactOptional(str),
            currency_ascii: currencyAscii,
            issuer: z.exactOptional(str),
          }),
        ),
      ),
      effective_price: str,
      cheapest: bool,
      suggested_send_max: str,
    }),
  ),
  paths_may_be_non_optimal: z.literal(true).meta({ enum: [true] }),
  warnings: z.array(codeList(["destination_not_found"])),
  source: str,
  destination: str,
  asset: str,
  asset_currency_ascii: currencyAscii,
  amount: str,
  send_max_asset: strNull,
  send_max_asset_currency_ascii: currencyAscii,
  send_max: strNull,
  source_assets: z.array(str).nullable(),
  meta: metaNullableLedger,
}) satisfies z.ZodType<PathsResponse>;

const addressKindSchema = z.object({
  address: str,
  kind: codeList(["not_found", "amm", "vault", "loan_broker", "account"]),
  amm_id: strNull,
  vault_id: strNull,
  loan_broker_id: strNull,
  flags: accountFlags.nullable(),
  regular_key: strNull,
  signer_list_set: boolNull,
  blackholed: boolNull,
  payment_hints: z.array(
    codeList([
      "destination_tag_required",
      "deposit_preauth_required",
      "xrp_not_wanted",
      "pseudo_account_rejects_payments",
      "blackholed_account",
    ]),
  ),
  meta,
}) satisfies z.ZodType<AddressKindResponse>;

const stablecoinSchema = z.object({
  asset: str,
  asset_currency_ascii: currencyAscii,
  canonical: bool,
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
      global_freeze: bool,
      allow_clawback: bool,
      require_auth: bool,
      no_freeze: bool,
      transfer_fee_pct: str,
    })
    .nullable(),
  issuer_key_control: z
    .object({ disable_master: bool, regular_key: strNull, signer_list_set: bool })
    .nullable(),
  posture_matches_registry: boolNull,
  posture_differences: z.array(str),
  snapshot_date: strNull,
  impersonation_risk: bool,
  canonical_issuer: strNull,
  meta,
}) satisfies z.ZodType<StablecoinResponse>;

const mptSchema = z.object({
  mpt_issuance_id: str,
  issuer: str,
  asset_scale: int,
  maximum_amount: strNull,
  maximum_amount_atomic: strNull,
  outstanding_amount: str,
  outstanding_amount_atomic: str,
  confidential_outstanding_amount: str,
  confidential_outstanding_amount_atomic: str,
  locked_amount: strNull,
  locked_amount_atomic: strNull,
  transfer_fee_pct: str,
  flags: z.object({
    locked: bool,
    can_lock: bool,
    require_auth: bool,
    can_escrow: bool,
    can_trade: bool,
    can_transfer: bool,
    can_clawback: bool,
    can_hold_confidential_balance: bool,
  }),
  immutable_flags: z.object({
    can_lock: bool,
    require_auth: bool,
    can_escrow: bool,
    can_trade: bool,
    can_transfer: bool,
    can_clawback: bool,
    can_hold_confidential_balance: bool,
    metadata: bool,
    transfer_fee: bool,
  }),
  utilization_ratio: strNull,
  headroom: str,
  headroom_atomic: str,
  transferable: bool,
  metadata_present: bool,
  issuer_encryption_key_present: bool,
  auditor_encryption_key_present: bool,
  domain_id: strNull,
  meta,
}) satisfies z.ZodType<MptResponse>;

const paymentVerifySchema = z.object({
  verdict: codeList([
    "not_found",
    "not_found_recent",
    "beyond_history",
    "not_final",
    "not_a_payment",
    "failed",
    "wrong_recipient",
    "wrong_sender",
    "wrong_destination_tag",
    "unverifiable",
    "wrong_asset",
    "underpaid",
    "paid",
  ]),
  failure_code: strNull,
  expected: assetAmount,
  delivered: assetAmount.nullable(),
  excess: assetAmount.nullable(),
  sender: strNull,
  partial_payment: boolNull,
  transaction_destination_tag: intNull,
  invoice_id: strNull,
  ledger_index: intNull,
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
  hash: str,
  destination: str,
  destination_tag: intNull,
  source: strNull,
  last_ledger_sequence: intNull,
  meta: metaNullableLedger,
}) satisfies z.ZodType<PaymentVerifyResponse>;

const x402PreflightSchema = z.object({
  verdict: codeList(["ok", "warn", "block"]),
  blockers: z.array(str),
  warnings: z.array(str),
  readiness: z.object(readinessFields),
  meta: metaNullableLedger,
}) satisfies z.ZodType<X402PreflightResponse>;

const credentialFields = { issuer: str, credential_type: str, credential_type_ascii: strNull };
const domainEligibilitySchema = z.object({
  domain_id: str,
  account: str,
  permissioned_domain: z.object({
    owner: str,
    accepted_credentials: z.array(z.object(credentialFields)),
  }),
  dex_verdict: codeList(["eligible", "not_eligible", "unknown"]),
  dex_membership: codeList(["owner", "credential"]).nullable(),
  credential_verdict: codeList(["eligible", "not_eligible", "unknown"]),
  matched_credential: z
    .object({ ...credentialFields, credential_id: str, expires_at: strNull, uri: strNull })
    .nullable(),
  credentials: z.array(
    z.object({
      ...credentialFields,
      status: codeList(["missing", "not_accepted", "expired", "valid", "unknown"]),
      credential_id: strNull,
      expires_at: strNull,
      uri: strNull,
    }),
  ),
  checks_failed: z.array(str),
  meta,
}) satisfies z.ZodType<DomainEligibilityResponse>;

const accountOffersSchema = z.object({
  address: str,
  limit: int,
  offers: z.array(
    z.object({
      seq: int,
      sells: assetAmount,
      buys: assetAmount,
      price: strNull,
      funded_ratio: strNull,
      expires_at: strNull,
      expired: boolNull,
      passive: bool,
      sell: bool,
      hybrid: bool,
    }),
  ),
  totals: z.object({ offer_count: int, unfunded: int }),
  marker: strNull,
  checks_failed: z.array(str),
  meta,
}) satisfies z.ZodType<AccountOffersResponse>;

const escrowSide = z.object({
  count: int,
  asset_totals: z.array(assetAmount),
  next_release_at: strNull,
  finishable_now: intNull,
  cancelable_now: intNull,
});
const channelSide = z.object({
  count: int,
  remaining_xrp: str,
  closing_within_24h: intNull,
});
const checkSide = z.object({
  count: int,
  asset_totals: z.array(assetAmount),
  expiring_within_24h: intNull,
  expired_count: intNull,
});
const accountCommitmentsSchema = z.object({
  address: str,
  escrows: z.object({ out: escrowSide, in: escrowSide }),
  payment_channels: z.object({ out: channelSide, in: channelSide }),
  checks: z.object({ out: checkSide, in: checkSide }),
  deposit_preauths: z.object({ by_account: int, by_credentials: int }),
  tickets: intNull,
  owner_reserve_xrp: strNull,
  deletion_blockers: z.object({
    total: int,
    by_type: z.record(z.string(), int),
    lower_bound: bool,
  }),
  truncated: bool,
  checks_failed: z.array(str),
  meta,
}) satisfies z.ZodType<AccountCommitmentsResponse>;

const BOOK_FIGURES = [
  "spread_bps",
  "depth_bid_10",
  "depth_ask_10",
  "depth_bid_50",
  "depth_ask_50",
  "depth_bid_100",
  "depth_ask_100",
] as const;

// The 7-day baseline of a metric over its own figure list: the book figures serve the pressure, peg
// and liquidity stress metrics, the network metric and AMM flow list theirs.
function baselineOf<const Figures extends readonly [string, ...string[]]>(figures: Figures) {
  return z
    .object({
      window: codeList(["7d"]),
      figures: z.array(
        z.object({
          figure: codeList(figures),
          points: int,
          gaps: int,
          median: strNull,
          mean: strNull,
          stddev: strNull,
          live: strNull,
          zscore: strNull,
          robust_zscore: strNull,
          truncated_points: intNull,
        }),
      ),
    })
    .nullable();
}

const baseline = baselineOf(BOOK_FIGURES);

const priceRoute = z.object({
  route: codeList(["clob_direct", "amm_direct", "via_xrp"]),
  observed_price: str,
  deviation_bps: strNull,
});

const referenceRate = z
  .object({ rate_date: str, usd_per_eur: str, age_days: int, data_source: str })
  .nullable();

const metricsPressureSchema = z.object({
  base: str,
  base_currency_ascii: currencyAscii,
  quote: str,
  quote_currency_ascii: currencyAscii,
  best_bid: strNull,
  best_ask: strNull,
  mid: strNull,
  spread_bps: strNull,
  bands: z
    .array(
      z.object({
        half_width_bps: str,
        bid_depth: str,
        ask_depth: str,
        imbalance_ratio: strNull,
      }),
    )
    .nullable(),
  score: intNull,
  band: codeList(["sell_pressure", "balanced", "buy_pressure"]).nullable(),
  baseline,
  reasons: z.array(
    codeList([
      "one_sided_book",
      "no_depth_within_band",
      "warming_up",
      "not_tracked",
      "baseline_unavailable",
    ]),
  ),
  meta,
}) satisfies z.ZodType<MetricsPressureResponse>;

const metricsPegSchema = z.object({
  asset: str,
  asset_currency_ascii: currencyAscii,
  against: str,
  against_currency_ascii: currencyAscii,
  expected_price: strNull,
  routes: z.array(priceRoute),
  deviation_bps: strNull,
  status: codeList(["on_peg", "drifting", "off_peg", "unknown"]),
  bid_depth_at_peg_50: strNull,
  ask_depth_at_peg_50: strNull,
  depth_at_peg_50: strNull,
  reference_rate: referenceRate,
  baseline,
  time_in_band: z.exactOptional(
    z
      .object({
        window: codeList(["7d"]),
        points: int,
        gaps: int,
        on_peg_ratio: str,
        drifting_ratio: str,
        off_peg_ratio: str,
      })
      .nullable(),
  ),
  reasons: z.array(codeList(["warming_up", "not_tracked", "baseline_unavailable"])),
  meta,
}) satisfies z.ZodType<MetricsPegResponse>;

const metricsFxBasisSchema = z.object({
  legs: z.array(
    z.object({
      usd_asset: str,
      usd_asset_currency_ascii: currencyAscii,
      implied_usd_per_eur: strNull,
      routes: z.array(priceRoute),
      basis_bps: strNull,
    }),
  ),
  usd_leg_spread_bps: strNull,
  reference_rate: referenceRate,
  warnings: z.array(codeList(["stale_reference"])),
  reasons: z.array(codeList(["no_route", "reference_rate_unavailable"])),
  meta,
}) satisfies z.ZodType<MetricsFxBasisResponse>;

const arbitrageStatus = codeList(["open", "no_opportunity"]);
const metricsArbitrageSchema = z.object({
  base: str,
  base_currency_ascii: currencyAscii,
  quote: str,
  quote_currency_ascii: currencyAscii,
  amm_spot_price: strNull,
  trading_fee_pct: strNull,
  amm_to_clob: z.object({
    status: arbitrageStatus,
    best_bid: strNull,
    gap_bps: strNull,
    executable_base: str,
    net_quote_profit: strNull,
  }),
  clob_to_amm: z.object({
    status: arbitrageStatus,
    best_ask: strNull,
    gap_bps: strNull,
    executable_base: str,
    net_quote_profit: strNull,
  }),
  triangles: z.exactOptional(
    z.array(
      z.object({
        path: z.array(str),
        legs: z.array(
          z.object({
            input_asset: str,
            input_asset_currency_ascii: currencyAscii,
            output_asset: str,
            output_asset_currency_ascii: currencyAscii,
            price_after_fees: strNull,
          }),
        ),
        gap_bps: strNull,
        top_size_xrp: strNull,
      }),
    ),
  ),
  meta,
}) satisfies z.ZodType<MetricsArbitrageResponse>;

const metricsLiquidityStressSchema = z.object({
  asset: str,
  asset_currency_ascii: currencyAscii,
  components: z.array(
    z.object({
      name: codeList(["peg", "spread", "depth", "amm_gap"]),
      input_bps: strNull,
      input_depth: strNull,
      input_missing: bool,
      value_ratio: str,
      weight: int,
      contribution: str,
    }),
  ),
  score: intNull,
  band: codeList(["low", "elevated", "high", "severe"]).nullable(),
  baseline,
  reasons: z.array(
    codeList([
      "issuer_global_freeze",
      "no_route",
      "warming_up",
      "not_tracked",
      "baseline_unavailable",
    ]),
  ),
  meta,
}) satisfies z.ZodType<MetricsLiquidityStressResponse>;

const windowRange = z.object({
  from_ledger: int,
  to_ledger: int,
  from_close_time: str,
  to_close_time: str,
  seconds: int,
});

const metricsNetworkSchema = z.object({
  window_range: windowRange.nullable(),
  burn: z
    .object({
      total_coins_start_xrp: str,
      total_coins_end_xrp: str,
      burned_xrp: str,
      burned_xrp_per_hour: strNull,
      close_time_error_ratio: strNull,
    })
    .nullable(),
  fee: z.object({
    open_ledger_fee_drops: str,
    current_ledger_size: int,
    expected_ledger_size: int,
    ledger_fill_ratio: strNull,
    queue_size: int,
    escalated: bool,
    open_ledger_fee_multiplier: str,
    queue_fill_ratio: strNull,
  }),
  fee_regime: codeList(["normal", "elevated", "spike"]).nullable(),
  baseline: baselineOf(["open_ledger_fee_drops", "ledger_fill_ratio"]),
  reasons: z.array(
    codeList(["beyond_history", "close_time_no_consensus", "warming_up", "baseline_unavailable"]),
  ),
  meta,
}) satisfies z.ZodType<MetricsNetworkResponse>;

// A row is a list of cells of the OpenAPI item union; `day_columns` names them, so the kit neither
// names nor reorders them.
const metricsNetworkHistorySchema = z.object({
  window: codeList(["30d", "1y"]),
  day_columns: z.array(str),
  days: z.array(
    z.array(
      z.union([
        str,
        int,
        z.null(),
        z.array(codeList(["warming_up", "beyond_raw_retention", "gap"])),
      ]),
    ),
  ),
  reasons: z.array(codeList(["warming_up"])),
  meta,
}) satisfies z.ZodType<MetricsNetworkHistoryResponse>;

const ammFlowReserve = z.object({
  start: strNull,
  now: str,
  change: strNull,
  per_lp_token_change_pct: strNull,
});
const ammFlowAmounts = z.object({ liquidity: str, trades: str });

const metricsAmmFlowSchema = z.object({
  asset_a: str,
  asset_a_currency_ascii: currencyAscii,
  asset_b: str,
  asset_b_currency_ascii: currencyAscii,
  window_range: windowRange.nullable(),
  now_ledger: int,
  reserves: z.object({ a: ammFlowReserve, b: ammFlowReserve }),
  lp_supply: z.object({
    currency: str,
    currency_ascii: strNull,
    start: strNull,
    now: str,
    change: strNull,
    change_pct: strNull,
  }),
  flows: z.object({ a: ammFlowAmounts, b: ammFlowAmounts }).nullable(),
  trading_fee_pct: str,
  start_trading_fee_pct: strNull,
  drain: z
    .object({
      lp_supply_change_1h_pct: str,
      band: codeList(["normal", "draining", "severe"]),
      window_range: windowRange,
    })
    .nullable(),
  baseline: baselineOf(["reserve_a", "reserve_b", "lp_supply", "trading_fee_pct"]),
  yield: z.object({
    lp_token_growth_pct: strNull,
    lp_token_growth_annualized_pct: strNull,
    impermanent_loss_pct: strNull,
    lp_vs_hold_pct: strNull,
    close_time_error_ratio: strNull,
  }),
  reasons: z.array(
    codeList([
      "beyond_history",
      "no_pool_at_window_start",
      "close_time_no_consensus",
      "annualization_window_too_short",
      "warming_up",
      "not_tracked",
      "baseline_unavailable",
    ]),
  ),
  meta,
}) satisfies z.ZodType<MetricsAmmFlowResponse>;

const bookTrendRows = z.array(z.array(z.union([str, int, z.null()]))).nullable();

const metricsBookTrendSchema = z.object({
  base: str,
  base_currency_ascii: currencyAscii,
  quote: str,
  quote_currency_ascii: currencyAscii,
  window: codeList(["7d", "30d", "1y"]),
  figures: z.array(codeList(BOOK_FIGURES)),
  bucket_columns: z.array(str),
  buckets: bookTrendRows,
  profile_columns: z.array(str),
  hourly_profile: bookTrendRows,
  reasons: z.array(codeList(["not_tracked", "warming_up"])),
  meta,
}) satisfies z.ZodType<MetricsBookTrendResponse>;

/** Response schema of each XRPL route, keyed by its OpenAPI path. */
export const RESPONSE_SCHEMAS = {
  "/v1/xrpl/fee": feeSchema,
  "/v1/xrpl/health": healthSchema,
  "/v1/xrpl/network/health": networkHealthSchema,
  "/v1/xrpl/health/history": healthHistorySchema,
  "/v1/xrpl/ledger/latest": ledgerLatestSchema,
  "/v1/xrpl/orderbook": orderbookSchema,
  "/v1/xrpl/slippage": slippageSchema,
  "/v1/xrpl/amm/{a}/{b}": ammSchema,
  "/v1/xrpl/account/{address}/summary": accountSummarySchema,
  "/v1/xrpl/account/{address}/lines": accountLinesSchema,
  "/v1/xrpl/account/{address}/transactions": accountTransactionsSchema,
  "/v1/xrpl/token/{asset}": tokenSchema,
  "/v1/xrpl/payment-readiness": readinessSchema,
  "/v1/xrpl/paths": pathsSchema,
  "/v1/xrpl/address/{address}/kind": addressKindSchema,
  "/v1/xrpl/stablecoin/{asset}": stablecoinSchema,
  "/v1/xrpl/mpt/{mpt_issuance_id}": mptSchema,
  "/v1/xrpl/payment/verify": paymentVerifySchema,
  "/v1/xrpl/x402/preflight": x402PreflightSchema,
  "/v1/xrpl/domain/{domain_id}/eligibility": domainEligibilitySchema,
  "/v1/xrpl/account/{address}/offers": accountOffersSchema,
  "/v1/xrpl/account/{address}/commitments": accountCommitmentsSchema,
  "/v1/xrpl/metrics/pressure": metricsPressureSchema,
  "/v1/xrpl/metrics/peg": metricsPegSchema,
  "/v1/xrpl/metrics/fx-basis": metricsFxBasisSchema,
  "/v1/xrpl/metrics/arbitrage": metricsArbitrageSchema,
  "/v1/xrpl/metrics/liquidity-stress": metricsLiquidityStressSchema,
  "/v1/xrpl/metrics/network": metricsNetworkSchema,
  "/v1/xrpl/metrics/network-history": metricsNetworkHistorySchema,
  "/v1/xrpl/metrics/amm-flow": metricsAmmFlowSchema,
  "/v1/xrpl/metrics/book-trend": metricsBookTrendSchema,
} satisfies Record<XrplRoutePath, z.ZodType>;
