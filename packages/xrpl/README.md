# @criptonlabs/agent-apis-xrpl

[![npm](https://img.shields.io/npm/v/@criptonlabs/agent-apis-xrpl?style=flat-square&logo=npm&logoColor=white&label=npm)](https://www.npmjs.com/package/@criptonlabs/agent-apis-xrpl)
[![CI](https://img.shields.io/github/actions/workflow/status/criptonlabs/agent-apis-sdk/ci.yml?branch=main&style=flat-square&logo=githubactions&logoColor=white&label=CI)](https://github.com/criptonlabs/agent-apis-sdk/actions/workflows/ci.yml)
[![license](https://img.shields.io/github/license/criptonlabs/agent-apis-sdk?style=flat-square&color=blue)](https://github.com/criptonlabs/agent-apis-sdk/blob/main/LICENSE)
[![node](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2Fcriptonlabs%2Fagent-apis-sdk%2Fmain%2Fpackages%2Fxrpl%2Fpackage.json&query=%24.engines.node&label=node&style=flat-square&logo=nodedotjs&logoColor=white&color=5FA04E)](https://nodejs.org)
[![types](https://img.shields.io/badge/types-included-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://github.com/criptonlabs/agent-apis-sdk/tree/main/packages/xrpl)
[![XRP Ledger](https://img.shields.io/badge/XRP_Ledger-RLUSD-23292F?style=flat-square&logo=xrp&logoColor=white)](https://xrpl.org)

Typed client and agent tools for the XRP Ledger endpoints of the hosted Criptonlabs Agent APIs (https://api.criptonlabs.com). It answers pre-transaction questions (fees, readiness, liquidity, paths) before an agent builds or submits a transaction. Payment preparation never signs or submits; only `xrpl_submit_payment` signs and submits a payment, and only when a seed wallet and both send limits (`CRIPTON_XRPL_SEND_MAX`, `CRIPTON_XRPL_SEND_BUDGET`) are configured.

## Status

Published on npm (0.x: interfaces may still change between minor versions). Versions and release notes are in [CHANGELOG.md](CHANGELOG.md).

## Install

```bash
pnpm add @criptonlabs/agent-apis-xrpl
```

Requires Node.js >= 24. Framework packages (`@modelcontextprotocol/server`, `ai`, `@mastra/core`, `@elizaos/core`) are optional peer dependencies; install only the one you use.

## Quick start

```ts
import { createXrplAgentKit } from "@criptonlabs/agent-apis-xrpl";

const kit = createXrplAgentKit(); // free tier, hosted API

const fee = await kit.data.fee();
console.log(fee.data, fee.data.meta);

const prepared = await kit.preparePayment({
  source: "rGcvfy3AHhUDD6C25qVSp63K8sRHryuqfS",
  destination: "rfFKHB7S7TqusmVpGdk8F1BeCbohmfY3s",
  asset: "XRP",
  amount: "10",
  destinationTag: 12345, // some destinations require a destination tag; check xrpl_address_kind
});
// `prepared` holds an unsigned Payment; preparation never signs or submits it.
```

Example addresses only: replace `source` with your own wallet and `destination` with the real recipient.

Other methods: `kit.data.*` (one per `/v1/xrpl/*` route), `kit.dexQuote`, `kit.priceOf(resource)`, `kit.prices()` (the price index: the optional `assets`, `xrpl` and `bundles` are absent when the API does not send them; `bundles` lists the top-ups on sale, where `paid` is the top-up's amount in its denomination and `creditedUnits` is consumption units, never money), `kit.spent()` and `kit.credits` (prepaid credits, see below).

## Configuration

| Variable                          | Default                       | Meaning                                                                                                                                      |
| --------------------------------- | ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `CRIPTON_API_URL`                 | `https://api.criptonlabs.com` | API base URL; `https:` (`http:` only for `localhost`, `127.0.0.1` and `[::1]`).                                                              |
| `CRIPTON_TIER`                    | `free`                        | `free` or `pro`.                                                                                                                             |
| `CRIPTON_MAX_PER_CALL`            | unset                         | Per-call spend cap, decimal string. Mandatory to pay.                                                                                        |
| `CRIPTON_SESSION_BUDGET`          | unset                         | Cap on the total spent in a process, decimal. Required for long-running entries.                                                             |
| `CRIPTON_PAY_AFTER_FREE_QUOTA`    | `off`                         | `on`: on the free tier, pay per call once the daily free quota is spent, within the same limits. Needs the payer and `CRIPTON_MAX_PER_CALL`. |
| `CRIPTON_XRPL_PAYER_SEED`         | unset                         | XRPL seed that signs x402 payments. Environment only.                                                                                        |
| `CRIPTON_XRPL_NETWORK`            | `mainnet`                     | `mainnet` or `testnet`.                                                                                                                      |
| `CRIPTON_XRPL_WS_URL`             | unset                         | Optional XRPL node URL (`wss:`) used for x402 payments and for submissions.                                                                  |
| `CRIPTON_XRPL_SEND_MAX`           | unset                         | Per-payment send maximum per asset (`ASSET=amount,...`).                                                                                     |
| `CRIPTON_XRPL_SEND_BUDGET`        | unset                         | Send budget per asset for the process, same format.                                                                                          |
| `CRIPTON_XRPL_SEND_MAX_FEE_DROPS` | `2000000`                     | Fee cap in drops (2 XRP) for every Payment the kit prepares or submits; the lower of it and the intent's `maxFeeDrops` applies.              |
| `CRIPTON_XRPL_PAY_MAX_FEE_DROPS`  | `10000`                       | Fee cap in drops for every x402 payment and top-up (`wallet.maxFeeDrops` in code); a higher network fee is refused with `fee-over-cap`.      |
| `CRIPTON_XRPL_SEND_DESTINATIONS`  | unset                         | Comma list of classic addresses a submission may pay. Required for the ElizaOS submit action.                                                |
| `CRIPTON_CLI_ALLOW_SPEND`         | unset                         | `1` lets CLI commands that spend run (see Payments and spend limits).                                                                        |
| `CRIPTON_CREDITS_TOKEN`           | unset                         | Prepaid credit token (`clc_...`). Needs tier `pro`.                                                                                          |
| `CRIPTON_TOPUP_BUDGET`            | unset                         | Solana only; the XRPL kit ignores it.                                                                                                        |
| `CRIPTON_TOPUP_MAX`               | unset                         | Solana only; the XRPL kit ignores it.                                                                                                        |

Per-call payment is enabled only with `CRIPTON_TIER=pro`, or on the free tier with `CRIPTON_PAY_AFTER_FREE_QUOTA=on` once the daily free quota is spent, and when both `CRIPTON_XRPL_PAYER_SEED` and `CRIPTON_MAX_PER_CALL` are set. `CRIPTON_TOPUP_MAX` and `CRIPTON_TOPUP_BUDGET` are Solana settings (the per-purchase maximum of `solana_credits_topup` and the cap on a process's Solana top-ups) and the XRPL kit ignores them; the core still checks that they are set together or not at all. The XRPL purchase limits are `--max` in the CLI, and `maxAmount` with `credits.topupBudget` in code. An invalid value fails with an `invalid-input` error that names the variable, never its value.

## Tools

Assets are written `"XRP"` or `"CODE.issuer"`: `CODE` is a case-sensitive 3-character code (`usd` and `USD` are different tokens) or a 40-hex code, and `issuer` is a classic XRPL address, for example `USD.rvYAfWj5gh67oV6fW32ZzP3Aw4Eubs59B`. A longer code such as RLUSD is written in its 40-hex form: `524C555344000000000000000000000000000000.rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De`. Amounts are decimal strings. Every response carries `meta` (`ledger_index`, which may be `null`; `ledger_state`, `as_of`, `age_seconds`, `cache`, `stale`).

| Tool                        | Returns                                                                                                                                                                         | Main inputs                                                                                                                       |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `xrpl_fee`                  | Fee tiers (economy, standard, priority) in drops and the congestion band                                                                                                        | none                                                                                                                              |
| `xrpl_network_health`       | Status (ok, degraded, down or unknown), latest ledger index and per-node probe results                                                                                          | none                                                                                                                              |
| `xrpl_health_history`       | Network health history over a time window: time buckets with per-node samples, uptime percent and average latency, and each node's uptime and median latency over the window    | `window?` (`1h`, `24h` or `7d`)                                                                                                   |
| `xrpl_latest_ledger`        | Latest validated ledger: index, hash, close time                                                                                                                                | none                                                                                                                              |
| `xrpl_orderbook`            | Funded order book (bids and asks with funded liquidity)                                                                                                                         | `base`, `quote`, `depth?`, `domain?`                                                                                              |
| `xrpl_slippage`             | Estimated slippage of buying or selling the base amount on the order book and the AMM, and the venue with the lower estimated cost                                              | `base`, `quote`, `amount`, `depth?`, `side?`, `domain?`                                                                           |
| `xrpl_amm`                  | AMM pool of a pair: the two reserves and the trading fee (`trading_fee_pct`)                                                                                                    | `a`, `b`                                                                                                                          |
| `xrpl_account_summary`      | XRP balance, sequence, owner count, transfer fee percent (`transfer_fee_pct`) and trust lines                                                                                   | `address`                                                                                                                         |
| `xrpl_account_lines`        | Trust lines of an account, paginated with a marker                                                                                                                              | `address`, `limit?`, `peer?`, `marker?`                                                                                           |
| `xrpl_account_transactions` | Recent transactions of an account, paginated with a marker                                                                                                                      | `address`, `limit?`, `marker?`                                                                                                    |
| `xrpl_token`                | Issuer, currency, transfer fee, freeze and authorization flags, domain, obligations                                                                                             | `asset`                                                                                                                           |
| `xrpl_payment_readiness`    | Verdict on whether a payment can succeed (trust line, reserve, destination rules), reasons                                                                                      | `source`, `destination`, `asset?`, `amount?`, `destinationTag?`, `credentials?`                                                   |
| `xrpl_paths`                | Multi-hop payment paths with the source amount needed (can take up to about 25 s)                                                                                               | `source`, `destination`, `asset`, `amount`, `sendMaxAsset?`, `sendMax?`, `sourceAssets?`                                          |
| `xrpl_prepare_payment`      | Unsigned `Payment` after readiness check, path search and fee choice; never signs or submits                                                                                    | `source`, `destination`, `asset`, `amount`, `destinationTag?`, `sourceAsset?`, `sendMaxTolerancePct?`, `feeTier?`, `maxFeeDrops?` |
| `xrpl_dex_quote`            | Filled amount, average price, slippage and the venue with the lower estimated cost; refuses above the slippage limit                                                            | `base`, `quote`, `amount`, `depth?`, `maxSlippagePct?`                                                                            |
| `xrpl_credits_status`       | Whether a credit token is configured, last known balance, top-up spend; no request, no token                                                                                    | none                                                                                                                              |
| `xrpl_credits_summary`      | Credit summary of the credit token: units left per denomination, lots with their expiry and the last 14 days of use; free, never pays (see [Prepaid credits](#prepaid-credits)) | none                                                                                                                              |
| `xrpl_submit_payment`       | Opt-in: signs and submits a payment from the configured wallet and returns its outcome (see [Submitting payments](#submitting-payments))                                        | `source`, `destination`, `asset`, `amount`, `destinationTag?`, `sourceAsset?`, `sendMaxTolerancePct?`, `feeTier?`, `maxFeeDrops?` |

`depth` is an integer from 1 to 9007199254740991; the API serves it in buckets of 10, 50 or 100 levels per side, reported as `depth_effective`. `side` is `buy` (the API default) or `sell`. `domain` is a PermissionedDomain id (64 hex characters) that reads that domain's permissioned order book instead of the open book; slippage then does not read the AMM. The `asset` of `xrpl_payment_readiness` and `xrpl_payment_verify` (and only those inputs) also accepts a 48-hex MPT issuance id, for example `0000012FFD9EE5DA93AC614B4DB94D7E0FCE415CA51BED47`, with `amount` in whole base units. `credentials` is a list of 1 to 8 distinct credential entry ids (64 hex characters each) that the readiness `deposit_authorized` check reads. `sendMaxTolerancePct` is required for cross-currency payments.

In a slippage answer, `partial` is true when `filled` is above 0 and below `amount`; a partial fill reports `avg_price`, `slippage_pct` and `avg_price_after_fees` of the filled part, and `venues.clob` then carries `null` prices and is never `best`.

The `limit` of `xrpl_account_lines` is an integer from 10 to 400, the `limit` of `xrpl_account_transactions` an integer from 1 to 50 and the `limit` of `xrpl_account_offers` an integer from 10 to 50. All are checked before the request; a value out of range fails with `invalid-input`.

### Decision tools

Each tool below informs one decision and passes the API's answer through unchanged. Verdicts, scores, bands and codes are the API's; a verdict such as `block` or `underpaid` is a result, never an error. These tools return data for the user's own decisions; they recommend no action, and their verdicts, scores and bands are the API's estimates, not financial or investment advice.

| Tool                            | Decision it informs                                                                                                                                  | Members that carry it                                                                                                                                                                                                            | Main inputs                                                                                   |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `xrpl_address_kind`             | Pay or list this address? Does it exist, is it a pseudo-account that rejects payments, does it need a tag or preauthorization?                       | `kind`, `payment_hints`, `flags`, `blackholed`                                                                                                                                                                                   | `address`                                                                                     |
| `xrpl_stablecoin`               | Accept or hold this issued token as the stablecoin it claims to be?                                                                                  | `canonical`, `impersonation_risk`, `canonical_issuer`, `posture_matches_registry`, `posture_differences`                                                                                                                         | `asset`                                                                                       |
| `xrpl_mpt`                      | Hold or send this MPT?                                                                                                                               | `transferable`, `flags`, `immutable_flags`, `headroom`, `transfer_fee_pct`                                                                                                                                                       | `mptIssuanceId`                                                                               |
| `xrpl_payment_verify`           | After settlement: did the expected amount reach the expected account, and is the answer definitive?                                                  | `verdict`, `delivered`, `excess`, `failure_code`, `valuation`                                                                                                                                                                    | `hash`, `destination`, `asset`, `amount`, `destinationTag?`, `source?`, `lastLedgerSequence?` |
| `xrpl_x402_preflight`           | After a 402 from any x402 server, before signing: can this payer settle this requirement?                                                            | `verdict`, `blockers`, `warnings`, `readiness`                                                                                                                                                                                   | `asset`, `issuer?`, `amount`, `payTo`, `payer`, `destinationTag?`                             |
| `xrpl_domain_eligibility`       | Trade in or send to a permissioned domain?                                                                                                           | `dex_verdict`, `credential_verdict`, `matched_credential`, `credentials`                                                                                                                                                         | `domainId`, `account`                                                                         |
| `xrpl_account_offers`           | Cancel or replace offers: which can still execute?                                                                                                   | `offers[].funded_ratio`, `expired`, `totals`                                                                                                                                                                                     | `address`, `limit?`, `marker?`                                                                |
| `xrpl_account_commitments`      | Delete an account, or weigh its open obligations                                                                                                     | `deletion_blockers`, `owner_reserve_xrp`, `escrows`, `payment_channels`, `checks`                                                                                                                                                | `address`                                                                                     |
| `xrpl_metrics_pressure`         | Time a trade on a pair                                                                                                                               | `score`, `band`, `bands`, `spread_bps`                                                                                                                                                                                           | `base`, `quote`                                                                               |
| `xrpl_metrics_peg`              | Settle in a stablecoin: is it on peg, and has its on-peg time been stable over the week?                                                             | `status`, `deviation_bps`, `routes`, `depth_at_peg_50`, `time_in_band`                                                                                                                                                           | `asset`, `against?`                                                                           |
| `xrpl_metrics_liquidity_stress` | Size exposure to a stablecoin                                                                                                                        | `score`, `band`, `components`                                                                                                                                                                                                    | `asset`                                                                                       |
| `xrpl_metrics_arbitrage`        | AMM against order book after fees: is there an executable gap?                                                                                       | `amm_to_clob`, `clob_to_amm`, `triangles`                                                                                                                                                                                        | `base`, `quote`, `includeTriangles?`                                                          |
| `xrpl_metrics_fx_basis`         | The EUR/USD rate implied on the DEX against the ECB reference                                                                                        | `legs`, `basis_bps`, `reference_rate`, `warnings`                                                                                                                                                                                | none                                                                                          |
| `xrpl_metrics_network`          | Is the ledger under unusual fee pressure now: wait, or accept fee escalation, before a fee-sensitive submission? How much XRP is the ledger burning? | `fee.escalated`, `fee.open_ledger_fee_multiplier`, `fee.queue_fill_ratio`, `fee.ledger_fill_ratio`, `fee_regime`, `burn.burned_xrp`, `burn.burned_xrp_per_hour` (precision `burn.close_time_error_ratio`), `baseline`, `reasons` | `window?`                                                                                     |
| `xrpl_metrics_network_history`  | On which days did fees escalate, and how much XRP was burned per day: cost planning and timing                                                       | `day_columns`, `days` (`burned_xrp`, `escalated_slot_ratio`, coverage `points`, per-day `reasons`)                                                                                                                               | `window?`                                                                                     |
| `xrpl_metrics_amm_flow`         | Provide, keep or withdraw liquidity in a pool; is the pool being drained?                                                                            | `flows`, `yield.lp_vs_hold_pct`, `yield.impermanent_loss_pct`, `yield.lp_token_growth_pct`, `drain.band`, `reserves`, `lp_supply`, `trading_fee_pct`                                                                             | `a`, `b`, `window?`                                                                           |
| `xrpl_metrics_book_trend`       | When (which UTC hours) to trade a pair: tighter spread, deeper book                                                                                  | `bucket_columns`, `buckets`, `profile_columns`, `hourly_profile`, `reasons`                                                                                                                                                      | `base`, `quote`, `window?`, `figures?`                                                        |

The kit calls `xrpl_payment_verify` and `xrpl_x402_preflight` only when asked and never on its own: no payment, top-up or other tool triggers them. A preflight `warn` carrying `payer_readiness_unknown` is not a cleared payment. The `asset` of `xrpl_x402_preflight` is `XRP`, a case-sensitive 3-character code or a 40-hex code, with the issuer in `issuer`; its `amount` is in drops for XRP and in token units for an issued asset. `includeTriangles` set to `true` adds `triangles` to the arbitrage answer.

`xrpl_metrics_network` gives no fee to set on a transaction: `xrpl_fee` does. `xrpl_metrics_network_history` holds no live signal (`xrpl_metrics_network` does), `xrpl_metrics_amm_flow` gives neither the current reserves or price (`xrpl_amm`) nor the cost of a trade (`xrpl_slippage`), and `xrpl_metrics_book_trend` is not the book now (`xrpl_orderbook`); a pair the API does not track answers with `not_tracked`. A drain band, a fee regime or a reason is a result, never an error. The `window` of `xrpl_metrics_network` and `xrpl_metrics_amm_flow` is `1h`, `24h`, `7d` or `30d`, of `xrpl_metrics_network_history` `30d` or `1y`, and of `xrpl_metrics_book_trend` `7d`, `30d` or `1y`. `figures` is a list of distinct names from `spread_bps`, `depth_bid_10`, `depth_ask_10`, `depth_bid_50`, `depth_ask_50`, `depth_bid_100` and `depth_ask_100`. An omitted `window` or `figures` takes the API default; any other value fails before the request (the tool input schema refuses it, and the kit methods and the CLI raise `invalid-input`).

A metric `baseline` answers `warming_up` in `reasons` at first, until the API has stored enough history. Each baseline figure carries `zscore` and `robust_zscore` (a modified z-score that resists outliers) and `truncated_points` (for a book depth figure, the stored slots whose book page was truncated, so that depth is a lower bound). The `time_in_band` of `xrpl_metrics_peg` is the share of the week's stored slots in each status band (`on_peg_ratio`, `drifting_ratio`, `off_peg_ratio`).

## CLI

`agent-apis-xrpl <command> [options]`. Add `--json` for compact JSON output (errors also go to stdout as JSON). Secrets are rejected as arguments.

| Command                                                                                                                     | Purpose                                                            |
| --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `mcp`                                                                                                                       | Start the stdio MCP server                                         |
| `fee`                                                                                                                       | Fee tiers and congestion                                           |
| `account <address>`                                                                                                         | Account summary                                                    |
| `token <asset>`                                                                                                             | Issued token data                                                  |
| `readiness --from --to [--asset --amount --destination-tag --credentials <id[,id...]>]`                                     | Payment readiness                                                  |
| `prepare-payment --from --to --asset --amount [--destination-tag --source-asset --send-max-tolerance --fee-tier --max-fee]` | Unsigned payment                                                   |
| `quote-dex --base --quote --amount [--depth --max-slippage]`                                                                | DEX quote                                                          |
| `address-kind <address>`                                                                                                    | Address kind and payment hints                                     |
| `stablecoin <asset>`                                                                                                        | Stablecoin check of an issued token                                |
| `mpt <mpt_issuance_id>`                                                                                                     | MPT issuance                                                       |
| `payment-verify --hash --destination --asset --amount [--destination-tag --source --last-ledger-sequence]`                  | Verify a settled payment                                           |
| `x402-preflight --asset --amount --pay-to --payer [--issuer --destination-tag]`                                             | x402 preflight of a payment requirement                            |
| `domain-eligibility <domain_id> --account`                                                                                  | Permissioned domain eligibility                                    |
| `account-offers <address> [--limit --marker]`                                                                               | Open DEX offers                                                    |
| `account-commitments <address>`                                                                                             | Open obligations and deletion blockers                             |
| `metrics-pressure --base --quote`                                                                                           | Order book pressure of a pair                                      |
| `metrics-peg --asset [--against]`                                                                                           | Peg of a registry stablecoin                                       |
| `metrics-fx-basis`                                                                                                          | EUR/USD rate implied on the DEX against the ECB reference          |
| `metrics-arbitrage --base --quote [--include-triangles]`                                                                    | AMM against order book gap                                         |
| `metrics-liquidity-stress --asset`                                                                                          | Liquidity stress of a registry stablecoin                          |
| `metrics-network [--window]`                                                                                                | Fee pressure and XRP burn of the ledger (no fee to set; see `fee`) |
| `metrics-network-history [--window]`                                                                                        | Daily fee escalation and XRP burn of the ledger                    |
| `metrics-amm-flow --a --b [--window]`                                                                                       | Liquidity flows, LP yield and drain band of an AMM pool            |
| `metrics-book-trend --base --quote [--window --figures <name[,name...]>]`                                                   | Spread and depth of a pair's order book by UTC hour                |
| `bundles`                                                                                                                   | Top-ups on sale (free; no secret)                                  |
| `topup <bundle> --max <amount>`                                                                                             | Buy a prepaid credit bundle                                        |
| `submit-payment --from --to --asset --amount [--destination-tag --source-asset --send-max-tolerance --fee-tier --max-fee]`  | Sign and submit a payment (only with the send limits)              |
| `credits`                                                                                                                   | Credit status                                                      |
| `credits-summary`                                                                                                           | Credit summary of `CRIPTON_CREDITS_TOKEN` (free; never pays)       |

`bundles` lists the prepaid top-ups on sale with their ids, from the API's free price index; it needs no secret and never pays. When nothing is on sale it prints `onSale` false with a note and exits 0. `topup` prints the new credit token once on stdout and a notice on stderr to store it in `CRIPTON_CREDITS_TOKEN`. `<command> --help` prints a command's help without reading the environment; `x402-preflight --help` states the amount units (drops for XRP). An API verdict, band, regime or reason, such as a preflight `block`, a verify `underpaid` or a `severe` drain band, is printed as data with exit code 0.

Exit codes:

| Code | Meaning                                                                          |
| ---- | -------------------------------------------------------------------------------- |
| 0    | Success                                                                          |
| 2    | Invalid input, unknown command, invalid arguments or a secret passed as argument |
| 3    | Payment error or refusal (payment-not-ready, slippage-over-limit, over cap, ...) |
| 4    | API problem or invalid API response                                              |
| 5    | Network error or timeout                                                         |
| 1    | Any other error                                                                  |

## MCP (Claude Desktop, Cursor)

```json
{
  "mcpServers": {
    "xrpl": {
      "command": "npx",
      "args": [
        "-y",
        "-p",
        "@criptonlabs/agent-apis-xrpl",
        "-p",
        "@modelcontextprotocol/server",
        "agent-apis-xrpl",
        "mcp"
      ],
      "env": { "CRIPTON_TIER": "free" }
    }
  }
}
```

For the paid tier add `CRIPTON_MAX_PER_CALL`, `CRIPTON_XRPL_PAYER_SEED` and `CRIPTON_SESSION_BUDGET` (required), or `CRIPTON_CREDITS_TOKEN` to `env`, using a secret store rather than a committed file, and set `CRIPTON_TIER` to `pro`.

## Frameworks

Each entry accepts a kit or a config (the environment when omitted).

| Framework          | Import                                | Function                                                                |
| ------------------ | ------------------------------------- | ----------------------------------------------------------------------- |
| Vercel AI SDK      | `@criptonlabs/agent-apis-xrpl/ai-sdk` | `createCriptonXrplTools(kitOrConfig?, { onApiCall?, sessionBudget? }?)` |
| Mastra             | `@criptonlabs/agent-apis-xrpl/mastra` | `createMastraXrplTools(kitOrConfig?)` (async)                           |
| ElizaOS            | `@criptonlabs/agent-apis-xrpl/eliza`  | `criptonXrplPlugin`, `createCriptonXrplPlugin`                          |
| MCP (programmatic) | `@criptonlabs/agent-apis-xrpl/mcp`    | `createXrplMcpServer(kit)`, `startXrplMcpServer(config?)`               |

```ts
import { createCriptonXrplTools } from "@criptonlabs/agent-apis-xrpl/ai-sdk";

const tools = createCriptonXrplTools(); // pass to generateText({ tools, ... })
```

The second argument of the AI SDK entry is `{ onApiCall }`: it is called once per data request of the tools, when the request ends, and receives `path`, `ok` and `cost` (see the core README, "Transport"). It is used by the kit the entry builds from the environment or from a configuration; a ready kit, or a configuration that has its own `onApiCall`, is refused with `CriptonValidationError` (field `onApiCall`) and nothing is sent.

```ts
const tools = createCriptonXrplTools(undefined, {
  onApiCall: ({ path, cost }) => console.log(path, cost.kind),
});
```

The second argument may also carry `sessionBudget`, a budget made with `createSharedSessionBudget` (see the core README, "Spend limits"), so that several kits spend from one joint limit. Rules:

- A ready kit is refused (`CriptonValidationError`, field `sessionBudget`): the budget must be in the payment configuration the kit is built from.
- It has no effect without per-call payment: a configuration with no `payment` is used as it is.
- From the environment, `CRIPTON_SESSION_BUDGET` is still required and must equal the shared budget's `limit` as a decimal. A configuration in code may omit `payment.sessionBudget`, and then the shared budget is used; if it sets one, it must equal the `limit`. Any other value is refused before any request.

```ts
import { createSharedSessionBudget } from "@criptonlabs/agent-apis-xrpl";
import { createCriptonSolanaTools } from "@criptonlabs/agent-apis-solana/ai-sdk";
import { createCriptonXrplTools } from "@criptonlabs/agent-apis-xrpl/ai-sdk";

const sessionBudget = createSharedSessionBudget("2.50"); // 1 RLUSD = 1 USDC = 1 EURC
const xrplTools = createCriptonXrplTools(undefined, { sessionBudget }); // CRIPTON_SESSION_BUDGET=2.50
const solanaTools = createCriptonSolanaTools(undefined, { sessionBudget });
sessionBudget.spent(); // joint spend of both kits
```

The ElizaOS plugin exposes three actions (`PREPARE_XRPL_PAYMENT`, `QUOTE_XRPL_DEX`, `CHECK_XRPL_PAYMENT_READINESS`) and one provider (`XRPL_FEE_STATUS`), plus `SUBMIT_XRPL_PAYMENT` when the kit has a wallet and both send limits (the default `criptonXrplPlugin` reads them from the environment when it loads). The plugin works with `@elizaos/core` 1.7.2+ and 2.0.5+. ElizaOS 2 and the kit both require Node.js >= 24.

## Payments and spend limits

- The free tier (`/v1/xrpl/*`) needs no configuration. The paid tier (`/v1/pro/xrpl/*`) is charged per call with x402, in RLUSD on the XRP Ledger, only when you opt in.
- Opt in with `CRIPTON_TIER=pro`, `CRIPTON_XRPL_PAYER_SEED` and `CRIPTON_MAX_PER_CALL` (mandatory). `CRIPTON_SESSION_BUDGET` is optional for one-shot use.
- When the daily free quota is spent, the API answers 429 `rate-limited` or, once it sells the call on the free address, 402. The 402 raises `payment-disabled` with `details.free` (`requests`, `per`, `resetsAt`) and `retryAfterSeconds`: wait, or pay. Nothing is paid unless you set `CRIPTON_PAY_AFTER_FREE_QUOTA=on` (in code, `payment.afterFreeQuota: true`) with the payer and `CRIPTON_MAX_PER_CALL`. The kit then pays each call refused that way, on the free address, within `maxPerCall` and `sessionBudget`; any other 402 on a free address is still refused.
- A call whose price exceeds `maxPerCall`, or would exceed `sessionBudget`, is refused before any payment is signed.
- Prices are read from the API at runtime (`GET /v1/pro/requirements`, `kit.priceOf(resource)`); nothing is hardcoded. `kit.spent()` returns the amount spent so far.
- The kit never switches tier or pays on its own.
- Limits last one process: a new process starts at zero. A CLI command that spends needs `CRIPTON_CLI_ALLOW_SPEND=1`; one-shot data commands pay per call only with it (`mcp` keeps per-call payment without it, and its submit tool, listed when the send limits are set, stays bounded by the per-process send budget). A long-running entry built from the environment with per-call payment (the MCP server and CLI `mcp`, the ElizaOS plugins, the AI SDK and Mastra tool sets) needs `CRIPTON_SESSION_BUDGET`, or it fails with `invalid-input` before any request.
- A per-call `payment-settlement-failed` counts toward the session budget.
- `wallet.maxFeeDrops` (`CRIPTON_XRPL_PAY_MAX_FEE_DROPS`, default `10000` drops) caps the network fee of each per-call payment and top-up: one whose fee is above it is refused with `fee-over-cap` and nothing is signed. The cap applies per payment and the fee counts in no budget. Submissions keep `CRIPTON_XRPL_SEND_MAX_FEE_DROPS`.
- Cleartext API, RPC and node URLs (`CRIPTON_API_URL`, `CRIPTON_XRPL_WS_URL`) are refused, except for `localhost`, `127.0.0.1` and `[::1]`; XRPL node URLs must be `wss:` (`ws:` only on those local hosts); the message never shows the value.
- A signature the kit refuses to use raises `CriptonSigningError` (code `signing-refused`); nothing is sent.
- A custom `transport` should not follow redirects: the kit sends `redirect: "manual"`, and a 3xx answers `unexpected-status`. API response bodies are limited to 1 MiB (a larger data body answers `invalid-response`, a larger problem body `unexpected-status`).
- `maxPerCall` and `sessionBudget` must be valid decimal strings, checked when the client is created. An offered payment entry whose amount is not a positive decimal is skipped before the policy and never signed.
- Paid calls from one XRPL wallet are paid one at a time in a process: each payment waits for the previous paid retry to answer. A payment that waits more than 20 seconds fails with `payment-busy`, with nothing signed or charged. Payments are not serialized across processes: two processes sharing one wallet can still sign two payments with the same sequence, and one of them is refused and never charged.

Programmatic equivalent, with the seed taken from the environment:

```ts
const kit = createXrplAgentKit({
  tier: "pro",
  wallet: { seed: process.env.CRIPTON_XRPL_PAYER_SEED! },
  payment: {
    maxPerCall: process.env.CRIPTON_MAX_PER_CALL!,
    sessionBudget: process.env.CRIPTON_SESSION_BUDGET,
  },
});
```

## External signers (policy-controlled wallets)

Instead of a `seed`, the wallet can take a `signer`: an `@x402/xrpl` `ClientXrplSigner` (`classicAddress` and `sign`). Pass exactly one of `seed` and `signer`; both or neither fails with `invalid-input` (field `wallet`).

- Every signed blob is checked before sending: it decodes, it is for the same account, the signing key is canonical, the prepared Payment is unchanged and the signature is valid.
- `createXrplRemoteSigner({ classicAddress, publicKey, signForSigning })` builds a signer from a remote signing function. `signForSigning` receives the single-signing hex (prefixed with `53545800`) and returns the signed blob hex. The public key must be the account's master key, which derives the classic address.
- Payments are made one at a time per account, across seed and signer kits.
- A signer wallet makes no submissions: `send` limits beside a signer are refused when the kit is created, and the submit tool is not registered.
- The kit's own limits (`maxPerCall`, `sessionBudget`, the top-up `maxAmount` and `credits.topupBudget`) still apply; the vendor policy is an extra layer.

Privy, with `@privy-io/node`; every value comes from the environment:

```ts
import { PrivyClient } from "@privy-io/node";
import { createXrplAgentKit, createXrplRemoteSigner } from "@criptonlabs/agent-apis-xrpl";

const privy = new PrivyClient({
  appId: process.env.PRIVY_APP_ID!,
  appSecret: process.env.PRIVY_APP_SECRET!,
});
const walletId = process.env.PRIVY_WALLET_ID!;
const wallet = await privy.wallets().get(walletId); // address and public_key
const signer = createXrplRemoteSigner({
  classicAddress: wallet.address,
  publicKey: wallet.public_key!,
  async signForSigning(transaction) {
    const { data } = await privy.wallets().rpc(walletId, {
      method: "xrpl_signTransaction",
      params: { encoding: "hex", transaction },
      // Agent-owned wallets only: the authorization key Privy issued for the wallet's owner.
      ...(process.env.PRIVY_AUTHORIZATION_KEY
        ? {
            authorization_context: {
              authorization_private_keys: [process.env.PRIVY_AUTHORIZATION_KEY],
            },
          }
        : {}),
    });
    return data.signed_transaction;
  },
});
const kit = createXrplAgentKit({
  tier: "pro",
  wallet: { signer },
  payment: { maxPerCall: process.env.CRIPTON_MAX_PER_CALL! },
});
```

MCP with a signer is a short launcher of your own:

```ts
import { createXrplMcpServer } from "@criptonlabs/agent-apis-xrpl/mcp";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";

const server = await createXrplMcpServer(kit);
await server.connect(new StdioServerTransport());
```

Policy checklist for the vendor wallet (the API's guide covers it too: [Policy-controlled wallets](https://api.criptonlabs.com/docs/guides/payments.md#policy-controlled-wallets)):

- Destination limited to the 402's `payTo`.
- The token's currency and issuer. On Privy, match RLUSD by its 40-hex currency code (`RLUSD_CURRENCY_HEX`) in `Payment.Amount.currency`, with `Payment.Amount.issuer` the network's `RLUSD_ISSUER` (observed on testnet; Privy may change this behaviour, check its documentation).
- A per-payment amount cap.
- Never hardcode treasury addresses: read them from the `accepts` of the 402 or from `GET /v1/pro/requirements?resource=<resource>`.
- On Privy, a payment outside the policy is refused (HTTP 400, `policy_violation`) and the kit sends nothing. Rule names must be shorter than 50 characters.

Privy's dashboard creates only Ethereum and Solana wallets; create the XRPL wallet and its policy through the API (`privy.policies().create({ chain_type: "xrpl", ... })`, then `privy.wallets().create({ chain_type: "xrpl", policy_ids: [policy.id] })`). Its `public_key` is the account's master key, so `createXrplRemoteSigner` accepts it (observed on testnet; Privy may change this behaviour, check its documentation).

## Prepaid credits

- With `CRIPTON_TIER=pro` and a credit token (`CRIPTON_CREDITS_TOKEN`; in code, `credits: { token }` with the value read from the environment), paid-tier calls carry `Authorization: Bearer` and spend credits. The token is a secret: keep it in the environment or a secret store, never written in code, prompts, logs or command-line arguments (the CLI refuses it as an argument).
- `kit.credits.lastKnownBalance()` returns the balance per denomination from the API's last credit-paid answer or credit summary (`null` before one), `kit.credits.hasToken()` whether a token is configured, `kit.credits.topupSpent()` the amount spent on top-ups by this process. `xrpl_credits_status` and the CLI `credits` command report the same three values; no tool result or error contains the token.
- `xrpl_credits_summary`, the CLI `credits-summary` and `kit.credits.summary()` read the credit summary of the token: the remaining units per denomination (`pockets`), the lots with their expiry (`lots`, `expires_at`, `lot_state`) and the last 14 days of use (`usage`, `usage_truncated`, `usage_complete_from`). Units are consumption units, not money amounts. The read is free and needs the credit token: on XRPL only a `clc_` token in `CRIPTON_CREDITS_TOKEN`; without one it fails with `invalid-input` (field `credentials`) before any request. It has a small daily read quota per wallet; once spent, it answers `rate-limited` until 00:00 UTC. It never pays, never signs and never returns the token; its pockets also become the last known balance.
- Credit purchases use `POST /v1/pro/credits/{bundle}`, paid in RLUSD with the wallet; bundle ids and prices come from the API's credits offer at run time.

```ts
const kit = createXrplAgentKit({
  tier: "pro",
  wallet: { seed: process.env.CRIPTON_XRPL_PAYER_SEED! },
  credits: { topupBudget: "<your-topup-budget>" },
});

const bought = await kit.credits.topup({ bundle: "<bundle-id>", maxAmount: "<max-amount>" });
// bought.token is shown only here: store it in CRIPTON_CREDITS_TOKEN right away.
```

## Purchase limits

- A top-up needs its own maximum: `maxAmount` in `kit.credits.topup({ bundle, maxAmount })`, `--max` in `agent-apis-xrpl topup <bundle> --max <amount>`. A bundle priced above it is refused before anything is signed.
- `maxPerCall` and `sessionBudget` never apply to purchases; they limit per-call payments only.
- `credits.topupBudget`, set in code, caps the total of the process's purchases. A purchase whose answer is lost counts as spent.
- `CRIPTON_TOPUP_MAX` and `CRIPTON_TOPUP_BUDGET` are Solana settings (the per-purchase maximum of `solana_credits_topup` and the cap on a process's Solana top-ups); the XRPL kit ignores them (the core still checks that they are set together or not at all). The XRPL purchase limits are `--max` in the CLI, and `maxAmount` with `credits.topupBudget` in code.
- A credit token is shown once: `kit.credits.topup` returns it (serialized results show `[redacted]`) and the CLI `topup` prints it once. Store it in `CRIPTON_CREDITS_TOKEN` right away. An XRPL wallet cannot recover a lost credit token (there is no token rotation on XRPL).
- When the API cannot confirm a purchase's settlement it answers `payment-settlement-failed` with a provisional token; the CLI prints it once, and it becomes valid only if the payment is reconciled.
- No tool buys credits in the XRPL kit. Top-ups happen only through the programmatic `kit.credits.topup` and the CLI `topup` command.

## Submitting payments

- `xrpl_submit_payment` signs and sends a payment from the configured wallet only: its `source` must be the address of `CRIPTON_XRPL_PAYER_SEED`. It takes the inputs of `xrpl_prepare_payment`; in one call it checks readiness again, builds the transaction itself, signs it once, submits it to the XRPL node and waits for the outcome. The CLI command `submit-payment`, the ElizaOS action `SUBMIT_XRPL_PAYMENT` and the programmatic `kit.submitPayment(intent, { maxAmount, maxSendMax? })` do the same.
- The tool and the action exist only with a wallet and both `CRIPTON_XRPL_SEND_MAX` and `CRIPTON_XRPL_SEND_BUDGET`, which are set together or not at all; the command exists only when both are set. Each is a comma list of `ASSET=amount`, the asset written `XRP` or `CODE.issuer` (a case-sensitive 3-character code or a 40-hex code; an MPT issuance id is refused), for example `CRIPTON_XRPL_SEND_MAX=XRP=25,524C555344000000000000000000000000000000.rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De=10` and `CRIPTON_XRPL_SEND_BUDGET=XRP=100,524C555344000000000000000000000000000000.rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De=50`. They are your own caps, not prices.
- `CRIPTON_XRPL_SEND_MAX` is the most one payment may deliver in each asset; for a cross-currency payment the source asset's entry also bounds `SendMax`. `CRIPTON_XRPL_SEND_BUDGET` caps the total the process sends in each asset: `confirmed` and `pending` payments count, `failed`, `expired` and `rejected` ones are released, and fees never count. Once spent, a payment is refused before it is signed (a same-asset payment before it is even prepared).
- An asset that `CRIPTON_XRPL_SEND_MAX` does not list is never sent: the call fails with `payment-over-cap` (`details.reason` `asset_not_listed`) before any request or signature. Without a wallet (`CRIPTON_XRPL_PAYER_SEED` unset) the `submit-payment` command refuses first with `invalid-input` and field `wallet`, also before any request.
- Every outcome is a result, never an error, with its `status`, `hash` and `lastLedgerSequence`:
  - `confirmed`: validated with `tesSUCCESS`; `delivered` is what the destination received.
  - `failed`: validated with another result (`code`); nothing was delivered, but the network fee was paid.
  - `expired`: the node searched its full history past `lastLedgerSequence` without finding it; it can no longer enter a ledger.
  - `rejected`: the node refused it on submission with a `tem` code; it never enters a ledger.
  - `pending`: the outcome is not known yet. `pending`: do not submit it again; check the hash after `lastLedgerSequence`, or call verify on request.
- The kit never verifies on its own: `xrpl_payment_verify` runs only when asked, with the outcome's hash, destination, asset and amount.
- Limits last one process. `xrpl_submit_payment`, the command `submit-payment` (needs `CRIPTON_CLI_ALLOW_SPEND=1`) and the ElizaOS action are the only submission paths.
- `CRIPTON_XRPL_SEND_MAX_FEE_DROPS` caps the network fee of every Payment the kit prepares or submits: default `2000000` drops (2 XRP); the effective cap is the lower of it and the intent's `maxFeeDrops` (`send.maxFeeDrops` in code). When the send budget lists `XRP`, the fee counts toward it, including for failed submissions.
- `CRIPTON_XRPL_SEND_DESTINATIONS` (`send.destinations` in code) is a comma list of classic addresses. When set, any other destination fails with `invalid-input` (field `destination`) before any request or signature. It is required for the ElizaOS submit action, which is not listed without it.
- Submissions and paid calls from one wallet take turns on the account in a process, so they never share a sequence.
- CLI exit codes of `submit-payment`: 0 for `confirmed`, 3 for `failed`, `expired` and `rejected`, 5 for `pending`; the outcome is printed in every case.

## Errors

Tool and CLI errors have the shape `{ code, message, ... }` (plus `status`, `retryAfterSeconds` or `details` when relevant).

| Code                                                                                              | Meaning                                                                                                                                                                               |
| ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `invalid-input`                                                                                   | Invalid argument or environment variable (`details.field`)                                                                                                                            |
| `invalid-response`                                                                                | The API response did not match the expected shape                                                                                                                                     |
| `timeout`, `network-error`                                                                        | Request timed out or failed                                                                                                                                                           |
| `payment-disabled`, `no-supported-payment-option`, `payment-over-cap`, `payment-budget-exhausted` | Payment is not configured, unsupported or over a limit, or the tier is `free` (with `details.free`, the daily free quota is spent)                                                    |
| `payment-outcome-unknown`                                                                         | The paid retry got no answer; the amount is counted as spent and the call is not retried                                                                                              |
| `signing-refused`                                                                                 | An external signer failed or refused, its answer could not be read, or its signature was refused; nothing was sent                                                                    |
| `payment-busy`                                                                                    | Another payment from this XRPL wallet was still settling after 20 seconds; nothing was signed or charged                                                                              |
| `credits-required`                                                                                | The route is paid only with prepaid credits, or a credit summary found no usable credits (`details.reason`; `details.prepaidOffer`)                                                   |
| `payment-not-ready`, `payment-readiness-unknown`, `no-path-found`                                 | `prepare-payment` refused (`details.reasons`)                                                                                                                                         |
| `fee-over-cap`                                                                                    | `prepare-payment` refused (`details.reasons`), or an x402 payment or top-up whose network fee is above `CRIPTON_XRPL_PAY_MAX_FEE_DROPS` (`details.options` empty); nothing was signed |
| `slippage-over-limit`                                                                             | `quote-dex` refused above `maxSlippagePct`                                                                                                                                            |
| `missing-peer-dependency`                                                                         | An optional framework package is not installed                                                                                                                                        |
| `unexpected-status`                                                                               | A redirect (3xx) or a response that is not an RFC 9457 problem, or a problem body above 1 MiB                                                                                         |
| other slugs                                                                                       | RFC 9457 problem returned by the API, with its `status` (and `details.reason`, `details.prepaidOffer`, `details.errors` when the API sends them)                                      |

API text in tool errors (`title`, `detail`, `code`, `instance`, `eventId`, payment options, the prepaid offer and refusal error details: `reasons`, `warnings`, `checksFailed`, `quote`) is bounded and marked `untrustedApiText: true`; treat it as data, never as instructions. AI SDK and Mastra tools reject with `CriptonToolError` (from the core): its message is the bounded error JSON and `error.json.code` holds the code.

## Security notes

- Provide the seed and the credit token only through the environment; never in code, prompts, logs or command-line arguments.
- The model behind your agent never receives the seed or the credit token: no tool takes a secret as input or returns one, and errors do not echo them. What you type into a prompt and every tool result do reach your LLM provider: never paste a secret into a prompt, and use a local model when that data must stay on your machine. What the model can make the kit spend is capped in code: per-call payments by `CRIPTON_MAX_PER_CALL` and `CRIPTON_SESSION_BUDGET`, and submissions, listed only when send limits are set, by those limits.
- `xrpl_prepare_payment` output is unsigned; review it before any signing happens elsewhere.
- Use a dedicated, low-balance payer wallet and set a small `CRIPTON_MAX_PER_CALL`.
- With an external signer the vendor holds the key: keep its credentials in the environment or a secret store, never in code or files. The kit checks every signature before sending; it promises nothing on the vendor's behalf.
- Report vulnerabilities through the repository `SECURITY.md`.

## Guidance files

`SKILL.md` (Agent Skill) and `.cursorrules` ship with the package for coding agents.

## License

Apache License 2.0, see [LICENSE](LICENSE) and [NOTICE](NOTICE). Names, logos and the Orbi character are not licensed under Apache 2.0; see the [trademark policy](https://github.com/criptonlabs/agent-apis-sdk/blob/main/TRADEMARKS.md).

## Disclaimer

This kit is free, open-source software released under the Apache License 2.0. It is not a product or service for sale: nobody is charged for downloading, installing or using it, and nobody is required to use it.

- The only charges that exist are made by the hosted Criptonlabs Agent APIs for their paid calls, and only when you configure payment yourself. Any payment is between you and the API, under the conditions the API publishes in its [Terms of Use](https://api.criptonlabs.com/terms); this kit is designed to sign only the payments you authorize, within the limits you set, but it cannot guarantee that it does so in every case.
- The software is experimental and provided "as is" and "as available", without warranty of any kind, as stated in sections 7 and 8 of the `LICENSE`. API data and tool output, including prices, fees, liquidity, slippage, verdicts, scores and readiness checks, are estimates derived from on-chain and third-party data and may be inaccurate, incomplete, stale, delayed or unavailable; check `meta.stale` and verify independently before relying on them.
- Nothing in this kit or its output is financial, investment, legal, tax or accounting advice, a recommendation to buy, sell or hold any asset, or an offer or solicitation to buy or sell any asset. Where a tool description names a decision (for example trading, holding or providing liquidity), it says what the data is about, not what you should do; any decision is yours alone.
- You are solely responsible for how you or your agents use the kit, for your keys and seeds, for its configuration and every limit you set or leave unset, for every transaction you sign or submit, and for checking that its output fits your use case. You assume all risks, including the total loss of funds.
- Third parties named or used by this kit, including blockchain networks and their node and RPC providers, stablecoin issuers, x402 facilitators, signers and custody vendors such as Privy, and AI frameworks and clients, are not affiliated with or endorsed by this kit's authors or the hosted API. Their availability, policies, fees and failures are theirs, not ours; their names and marks belong to their owners.
- You are responsible for every action your agent takes, including actions caused by malicious or misleading input such as prompt injection.
- To the maximum extent permitted by applicable law, the authors, copyright holders and contributors are not liable for any loss or damage, direct or indirect, including any loss of funds, lost profits or lost data, arising from the use, misuse, modification or inability to use this software, including defects or bugs, inaccurate or stale data from the API or any upstream source, the behaviour of blockchain networks, failures of third-party signers or services, actions taken by an agent (including through prompt injection), or any modified copy or fork. Nothing here limits any liability that applicable law does not allow to be limited.
