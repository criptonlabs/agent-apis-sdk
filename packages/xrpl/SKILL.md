---
name: agent-apis-xrpl
description: Check XRP Ledger payments, DEX liquidity and fees against the Criptonlabs Agent APIs before building or submitting a transaction, using the 34 tools of @criptonlabs/agent-apis-xrpl.
---

# Criptonlabs Agent APIs: XRP Ledger

Typed access to the hosted Criptonlabs Agent APIs for the XRP Ledger. Preparation never signs or submits; only `xrpl_submit_payment` signs and submits a payment, and only when a wallet and both send limits are configured. The kit answers pre-transaction questions (fees, readiness, liquidity, paths) to help an agent detect conditions that commonly cause failures such as `tecPATH_DRY`, `tecNO_LINE` or a missing destination tag (best-effort API checks, not guarantees). Install: `pnpm add @criptonlabs/agent-apis-xrpl`.

## When to use

- Before building or submitting a payment: check readiness, find a path, choose a fee.
- Before a DEX or AMM trade: read the funded order book, slippage and the venue with the lower estimated cost.
- To inspect an account, its trust lines and recent transactions, or an issued token.
- To check network health before relying on fresh data.

## Tools

- `xrpl_fee`: current fee tiers in drops and the congestion band.
- `xrpl_network_health`: status (ok, degraded, down or unknown), latest ledger index and per-node probe results.
- `xrpl_health_history`: XRP Ledger network health history over a time window (`window` of `1h`, `24h` or `7d`): time buckets with per-node samples, uptime percent and average latency, and each node's uptime and median latency over the window.
- `xrpl_latest_ledger`: latest validated ledger (index, hash, close time).
- `xrpl_orderbook`: funded order book of a market; optional `domain` reads a permissioned order book.
- `xrpl_slippage`: estimated slippage of buying or selling (`side`, default `buy`) on the order book and the AMM, and the venue with the lower estimated cost; optional `domain`.
- `xrpl_amm`: AMM pool reserves and trading fee (`trading_fee_pct`) for a pair.
- `xrpl_account_summary`: XRP balance, sequence, owner count, transfer fee percent (`transfer_fee_pct`) and trust lines.
- `xrpl_account_lines`: trust lines of an account, paginated with a marker.
- `xrpl_account_transactions`: recent transactions of an account, paginated with a marker.
- `xrpl_token`: issuer, transfer fee, freeze and authorization flags, domain and outstanding obligations of an issued token.
- `xrpl_payment_readiness`: whether a payment can succeed, with reasons; optional `credentials` (credential entry ids) for the `deposit_authorized` check.
- `xrpl_paths`: multi-hop payment paths for a cross-currency payment (can take up to about 25 seconds).
- `xrpl_prepare_payment`: builds an unsigned `Payment` after checking readiness, finding a path and choosing a fee. It never signs and never submits.
- `xrpl_dex_quote`: quote for buying a base amount on the DEX; refuses above a slippage limit.
- `xrpl_credits_status`: whether a credit token is configured, the last known credit balance per denomination (`null` before any credit-paid response or credit summary) and the amount spent on top-ups in this process. It sends no request and never returns the token.
- `xrpl_credits_summary`: top up or not, and when. Reads the credit summary of the credit token: units left per denomination (`pockets`), lots with their expiry (`lots`), the last 14 days of use (`usage`). Free, never pays (see Prepaid credits).
- `xrpl_submit_payment`: signs and submits a payment from the configured wallet, listed only with a wallet and both send limits (see Submitting payments). Not read-only.

Decision tools: each informs one decision and passes the API's answer through unchanged. Verdicts, scores, bands and codes are the API's; a verdict such as `block` or `underpaid` is a result, never an error. These tools return data for the user's own decisions; they recommend no action, and their verdicts, scores and bands are the API's estimates, not financial or investment advice.

- `xrpl_address_kind`: pay or list this address? Does it exist, is it a pseudo-account that rejects payments, does it need a tag or preauthorization? Carried by `kind`, `payment_hints`, `flags`, `blackholed`.
- `xrpl_stablecoin`: accept or hold this issued token as the stablecoin it claims to be? Carried by `canonical`, `impersonation_risk`, `canonical_issuer`, `posture_matches_registry`, `posture_differences`.
- `xrpl_mpt`: hold or send this MPT? Carried by `transferable`, `flags`, `immutable_flags`, `headroom`, `transfer_fee_pct`.
- `xrpl_payment_verify`: after settlement, did the expected amount reach the expected account, and is the answer definitive? Carried by `verdict`, `delivered`, `excess`, `failure_code`, `valuation`.
- `xrpl_x402_preflight`: after a 402 from any x402 server, before signing, can this payer settle this requirement? Carried by `verdict`, `blockers`, `warnings`, `readiness`.
- `xrpl_domain_eligibility`: trade in or send to a permissioned domain? Carried by `dex_verdict`, `credential_verdict`, `matched_credential`, `credentials`.
- `xrpl_account_offers`: cancel or replace offers, which can still execute? Carried by `offers[].funded_ratio`, `expired`, `totals`.
- `xrpl_account_commitments`: delete an account, or weigh its open obligations. Carried by `deletion_blockers`, `owner_reserve_xrp`, `escrows`, `payment_channels`, `checks`.
- `xrpl_metrics_pressure`: time a trade on a pair. Carried by `score`, `band`, `bands`, `spread_bps`.
- `xrpl_metrics_peg`: settle in a stablecoin, is it on peg, and has its on-peg time been stable over the week? Carried by `status`, `deviation_bps`, `routes`, `depth_at_peg_50`, `time_in_band`.
- `xrpl_metrics_liquidity_stress`: size exposure to a stablecoin. Carried by `score`, `band`, `components`.
- `xrpl_metrics_arbitrage`: AMM against order book after fees, is there an executable gap? Carried by `amm_to_clob`, `clob_to_amm`, `triangles`.
- `xrpl_metrics_fx_basis`: the EUR/USD rate implied on the DEX against the ECB reference. Carried by `legs`, `basis_bps`, `reference_rate`, `warnings`.
- `xrpl_metrics_network`: is the ledger under unusual fee pressure now, so wait or accept fee escalation before a fee-sensitive submission? How much XRP is the ledger burning? Carried by `fee.escalated`, `fee.open_ledger_fee_multiplier`, `fee.queue_fill_ratio`, `fee.ledger_fill_ratio`, `fee_regime`, `burn.burned_xrp`, `burn.burned_xrp_per_hour`, `baseline`, `reasons`. It gives no fee to set on a transaction: `xrpl_fee` does.
- `xrpl_metrics_network_history`: on which days did fees escalate, and how much XRP was burned per day, for cost planning and timing? Carried by `day_columns`, `days`. Not for live signals (`xrpl_metrics_network`).
- `xrpl_metrics_amm_flow`: provide, keep or withdraw liquidity in a pool; is the pool being drained? Carried by `flows`, `yield.lp_vs_hold_pct`, `yield.impermanent_loss_pct`, `yield.lp_token_growth_pct`, `drain.band`, `reserves`, `lp_supply`, `trading_fee_pct`. Not for the current reserves or price (`xrpl_amm`) or the cost of a trade (`xrpl_slippage`).
- `xrpl_metrics_book_trend`: when (which UTC hours) to trade a pair, with a tighter spread and a deeper book? Carried by `bucket_columns`, `buckets`, `profile_columns`, `hourly_profile`, `reasons` (`not_tracked` for a pair the API does not track). Not for the book now (`xrpl_orderbook`).

A metric `baseline` answers `warming_up` in `reasons` at first, until the API has stored enough history. Each baseline figure carries `zscore`, `robust_zscore` (a modified z-score that resists outliers) and `truncated_points` (for a book depth figure, the stored slots whose book page was truncated, so that depth is a lower bound). The `time_in_band` of `xrpl_metrics_peg` is the share of the week's stored slots in each status band. A drain band, a fee regime or a reason is a result, never an error.

The kit calls `xrpl_payment_verify` and `xrpl_x402_preflight` only when asked and never on its own: no payment, top-up or other tool triggers them. A preflight `warn` carrying `payer_readiness_unknown` is not a cleared payment.

Assets are written `"XRP"` or `"CODE.issuer"`: `CODE` is a case-sensitive 3-character code (`usd` and `USD` are different tokens) or a 40-hex code, and `issuer` is a classic XRPL address, for example `USD.rvYAfWj5gh67oV6fW32ZzP3Aw4Eubs59B`. A longer code such as RLUSD is written in its 40-hex form: `524C555344000000000000000000000000000000.rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De`. Amounts are decimal strings, never floats.

Tool inputs:

- `depth` (`xrpl_orderbook`, `xrpl_slippage`, `xrpl_dex_quote`): an integer from 1 to 9007199254740991; the API serves it in buckets of 10, 50 or 100 levels per side, reported as `depth_effective`.
- `side` (`xrpl_slippage`): `buy` (the API default) or `sell`.
- `domain` (`xrpl_orderbook`, `xrpl_slippage`): a PermissionedDomain id (64 hex characters); slippage then does not read the AMM.
- `credentials` (`xrpl_payment_readiness`): 1 to 8 distinct credential entry ids, 64 hex characters each.
- `asset` (`xrpl_payment_readiness` and `xrpl_payment_verify` only): also a 48-hex MPT issuance id, for example `0000012FFD9EE5DA93AC614B4DB94D7E0FCE415CA51BED47`, with `amount` in whole base units.
- `asset` (`xrpl_x402_preflight`): `XRP`, a case-sensitive 3-character code or a 40-hex code, with the issuer in `issuer`; its `amount` is in drops for XRP and in token units for an issued asset.
- `limit` (`xrpl_account_offers`): an integer from 10 to 50.
- `includeTriangles` (`xrpl_metrics_arbitrage`): `true` adds `triangles`; omitted or `false` leaves them out.
- `window`: `1h`, `24h`, `7d` or `30d` (`xrpl_metrics_network`, `xrpl_metrics_amm_flow`); `30d` or `1y` (`xrpl_metrics_network_history`); `7d`, `30d` or `1y` (`xrpl_metrics_book_trend`). Omitted, the API default applies.
- `figures` (`xrpl_metrics_book_trend`): distinct names from `spread_bps`, `depth_bid_10`, `depth_ask_10`, `depth_bid_50`, `depth_ask_50`, `depth_bid_100`, `depth_ask_100`; omitted, the API default applies.

## Route families

- `/v1/xrpl/*`: free tier, the default.
  When its daily quota is spent, the answer is `rate-limited`, or `payment-disabled` with `details.free` (`requests`, `per`, `resetsAt`). Both carry `retryAfterSeconds`: tell the user that they can wait, or that the operator can enable payment. Do not retry before then.
- `/v1/pro/xrpl/*`: paid tier, same data, paid per call with x402 or with prepaid credits; production (API 0.38.0) has no credits-only route.
- `/v1/pro/credits/*`: prepaid credit purchases (`POST /v1/pro/credits/{bundle}`), used only by an explicit top-up, and the free credit summary (`GET /v1/pro/credits/summary`), read only on request.
- `/v1/pro/requirements`: the price index of the paid routes, free to read.

Prices are never fixed in the kit or in this file: they come from the API at runtime (`GET /v1/pro/requirements`, `kit.prices()` or `kit.priceOf(resource)`).

## Opt-in payment

Payment is off unless configured. The free tier needs no configuration. To use the paid tier set:

- `CRIPTON_TIER=pro`
- `CRIPTON_XRPL_PAYER_SEED`: the payer seed (RLUSD on the XRP Ledger only).
- `CRIPTON_MAX_PER_CALL`: mandatory cap per call, decimal string, compared with the gross amount the API offers.
- `CRIPTON_SESSION_BUDGET`: total budget for the process; optional for one-shot use, required for long-running entries.
- `CRIPTON_PAY_AFTER_FREE_QUOTA`: `off` (default) or `on`. With `on`, the payer and `CRIPTON_MAX_PER_CALL`, and without `CRIPTON_TIER=pro`, calls refused because the daily free quota is spent are paid, within the same limits. Only the operator sets it.
- `CRIPTON_XRPL_NETWORK`: `mainnet` (default) or `testnet`.
- `CRIPTON_XRPL_WS_URL`: optional XRPL WebSocket node used while paying.

The kit never switches to the paid tier on its own and never pays without these variables. Spend limits last one process; a long-running entry (MCP server, plugin) needs `CRIPTON_SESSION_BUDGET`, a CLI command that spends needs `CRIPTON_CLI_ALLOW_SPEND=1`, and `xrpl_submit_payment` sends only to addresses in `CRIPTON_XRPL_SEND_DESTINATIONS` when it is set (required for the ElizaOS action); a refusal by this allowlist is `invalid-input` with field `destination`.

Paid calls from one XRPL wallet are paid one at a time in a process: each payment waits for the previous paid retry to answer. A payment that waits more than 20 seconds fails with `payment-busy`, with nothing signed or charged. Payments are not serialized across processes: two processes sharing one wallet can still sign two payments with the same sequence, and one of them is refused and never charged.

## Prepaid credits

- `CRIPTON_CREDITS_TOKEN`: a prepaid credit token (`clc_...`, needs `CRIPTON_TIER=pro`). Paid-tier calls then carry it as `Authorization: Bearer`; the balance the API reports on credit-paid answers is what `xrpl_credits_status` shows.
- A credit token is a secret, like a seed: supply it only through the environment. No tool result or tool error ever contains it.
- `xrpl_credits_summary` (CLI `credits-summary`) reads the credit summary: remaining units per denomination, lots with their expiry and the last 14 days of use. Units are consumption units, not money amounts. The read is free and needs the credit token: on XRPL only a `clc_` token in `CRIPTON_CREDITS_TOKEN`; without one it fails with `invalid-input` (field `credentials`) before any request. It has a small daily read quota per wallet; once spent, it answers `rate-limited` until 00:00 UTC, so read it when a top-up decision needs it, not on every call. It never pays and never returns the token; its pockets also update what `xrpl_credits_status` shows.

## Purchase limits

- A top-up needs its own maximum: `maxAmount` in code (`kit.credits.topup({ bundle, maxAmount })`), `--max` in the CLI (`agent-apis-xrpl topup <bundle> --max <amount>`). A bundle priced above it is refused before anything is signed. `agent-apis-xrpl bundles` lists the bundle ids on sale (free, no secret).
- `maxPerCall` and `sessionBudget` never apply to purchases; they limit per-call payments only.
- `credits.topupBudget`, set in code, caps the total of the process's purchases.
- `CRIPTON_TOPUP_MAX` and `CRIPTON_TOPUP_BUDGET` are Solana settings (the per-purchase maximum of `solana_credits_topup` and the cap on a process's Solana top-ups); the XRPL kit ignores them (the core still checks that they are set together or not at all). The XRPL purchase limits are `--max` in the CLI, and `maxAmount` with `credits.topupBudget` in code.
- A credit token is shown once, when it is bought: store it in `CRIPTON_CREDITS_TOKEN` right away. An XRPL wallet cannot recover a lost credit token (there is no token rotation on XRPL).
- No tool buys credits in the XRPL kit. Top-ups happen only through the programmatic `kit.credits.topup` and the CLI `topup` command.

## Submitting payments

- `xrpl_submit_payment` signs and sends a payment from the configured wallet only: its `source` must be the address of `CRIPTON_XRPL_PAYER_SEED`. It takes the inputs of `xrpl_prepare_payment`, checks readiness again, builds the transaction itself, signs it once, submits it and waits for the node.
- It exists only with a wallet and both `CRIPTON_XRPL_SEND_MAX` and `CRIPTON_XRPL_SEND_BUDGET` (set together or not at all). Each is a comma list of `ASSET=amount`, the asset written `XRP` or `CODE.issuer` (a case-sensitive 3-character code or a 40-hex code; an MPT issuance id is refused), for example `CRIPTON_XRPL_SEND_MAX=XRP=25,524C555344000000000000000000000000000000.rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De=10`. They are the operator's caps, not prices.
- `CRIPTON_XRPL_SEND_MAX` is the most one payment may deliver in each asset (for a cross-currency payment the source asset's entry also bounds `SendMax`); `CRIPTON_XRPL_SEND_BUDGET` caps what the process sends in each asset (`confirmed` and `pending` count, fees never count).
- An asset that `CRIPTON_XRPL_SEND_MAX` does not list is never sent: the call fails with `payment-over-cap` (`details.reason` `asset_not_listed`) before any request or signature.
- Every outcome is a result, never an error, with `status`, `hash` and `lastLedgerSequence`:
  - `confirmed`: validated with `tesSUCCESS`; `delivered` is what the destination received.
  - `failed`: validated with another result (`code`); nothing was delivered, but the network fee was paid.
  - `expired`: not found with the node's full history searched past `lastLedgerSequence`; it can no longer enter a ledger.
  - `rejected`: refused on submission with a `tem` code; it never enters a ledger.
  - `pending`: the outcome is not known yet. `pending`: do not submit it again; check the hash after `lastLedgerSequence`, or call verify on request.
- The kit never verifies on its own; call `xrpl_payment_verify` only when the user asks.

## Reading results

Every response carries `meta` (`ledger_index`, which may be `null`; `ledger_state`, `as_of`, `age_seconds`, `cache`, `stale`). If `meta.stale` is true, treat the data as possibly out of date.

In a slippage answer, `partial` is true when `filled` is above 0 and below `amount`; a partial fill reports `avg_price`, `slippage_pct` and `avg_price_after_fees` of the filled part, and `venues.clob` then carries `null` prices and is never `best`.

## Errors

Tool errors have the shape `{ code, message, ... }` (for example validation, problem, payment, refusal or network errors). Read `code` and `message`; do not retry blindly. `credits-required` means the route is paid only with prepaid credits or, on a credit summary, that the token has no usable credits (`details.reason`, for example `credits_insufficient` or `credits_invalid`); when `details.prepaidOffer` is present (also on a free-tier 429), tell the user about the offer instead of retrying. No tool buys credits.

## Safety

- A payment refused with `fee-over-cap` signed nothing; the operator can raise `CRIPTON_XRPL_PAY_MAX_FEE_DROPS`.
- Never paste a seed, private key or credit token into a prompt, a file, a command-line argument or a log. Supply it only through the environment.
- `xrpl_prepare_payment` output is unsigned; review it before any signing happens elsewhere.
- Do not hardcode prices or amounts to pay.

## Disclaimer

Free open-source software (Apache-2.0), experimental and provided as is, without warranty. The kit itself is never charged for; only the hosted API charges its paid calls, and only when payment is configured. Data and tool output (prices, fees, liquidity, slippage, verdicts, scores, readiness) are estimates from upstream and on-chain data and may be inaccurate, incomplete or stale. Nothing here is financial, investment, legal, tax or accounting advice, or a recommendation to buy, sell or hold any asset; any decision a tool names is the user's alone. The user is solely responsible for its use, keys, configuration, limits and transactions, and assumes all risks, including the total loss of funds. To the maximum extent permitted by applicable law, the authors and contributors are not liable for any loss or damage, including any loss of funds, caused by defects, data, networks, third-party signers or services, or agent actions. Third parties (blockchain networks, node and RPC providers, stablecoin issuers, x402 facilitators, signers and custody vendors such as Privy, AI frameworks) are not affiliated; their availability, policies, fees and failures are theirs. The user is responsible for every action of the agent, including actions caused by malicious or misleading input (prompt injection). The hosted API's Terms of Use: https://api.criptonlabs.com/terms. See the package README.
