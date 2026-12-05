# @criptonlabs/agent-apis-xrpl

## 0.2.0

### Minor Changes

- e991566: The ElizaOS plugins now work with `@elizaos/core` 2.x as well as 1.x: the optional peer range is `^1.7.2 || ^2.0.5`. ElizaOS 2 itself requires Node.js >= 24; the kits still require Node.js >= 22.18. Core: `extractElizaFields` (from `/eliza`) asks the runtime model once for the asked fields, with `OBJECT_SMALL` when the runtime registers it (the 1.x call, same prompt) and `TEXT_SMALL` otherwise, with `stream: false` and no composed state; it reads a JSON object answer, given as an object or as JSON text (one Markdown code fence allowed), and keeps only the asked keys. The structural types `ElizaPluginLike`, `ElizaActionLike`, `ElizaProviderLike`, `ElizaActionResultLike` and the rest are exported, so a 2.x TypeScript agent registers the plugins with no cast; `toElizaResult` sets `data` only for an object value. The plugins no longer import `@elizaos/core` at runtime, so a missing `@elizaos/core` never raises `MissingPeerDependencyError`. XRPL and Solana: the plugins use the core extraction and keep their actions, provider, results and input rules (XRPL: any structured field skips the model; Solana: structured fields win over the model's); `SUBMIT_XRPL_PAYMENT` and `SUBMIT_SOLANA_TRANSFER` keep text extraction, still bounded by the send limits and the readiness check.
- 9f0e31f: The kits follow API 0.35.0. Core: `kit.credits.summary()` (`CreditsApi.summary`, `ApiClient.creditSummary`, type `CreditSummaryResponse`) reads the free credit summary (pockets, lots with their expiry, recent use) with the credit token or, without one, a SIWX proof of a Solana wallet; without either it fails with `invalid-input` (field `credentials`) before any request; it never pays, never retries, and its pockets set the last known balance; a refusal for lack of usable credits raises `credits-required` with the reason. XRPL: `metricsNetwork`, `metricsNetworkHistory`, `metricsAmmFlow` and `metricsBookTrend`, with the tools `xrpl_metrics_network`, `xrpl_metrics_network_history`, `xrpl_metrics_amm_flow`, `xrpl_metrics_book_trend` and `xrpl_credits_summary` and their CLI commands; baseline figures of pressure, peg and liquidity stress now pass through `robust_zscore` and `truncated_points`, and peg its optional `time_in_band`. Solana: `transactionExpiry`, `metricsFeeRegime` and `metricsStablecoinSupply`, with the tools `solana_transaction_expiry`, `solana_metrics_fee_regime`, `solana_metrics_stablecoin_supply` and `solana_credits_summary` and their CLI commands; a submission outcome now carries the `blockhash` it was signed with, so a `pending` transfer can be checked with the expiry tool. Payments still keep the challenge's extensions (catalog listing) and pay the first of several facilitators at the same price; tests now pin both. Existing operations are unchanged; the credit status descriptions and the submit tool now mention the summary and the expiry check.

### Patch Changes

- Updated dependencies [e991566]
- Updated dependencies [9f0e31f]
  - @criptonlabs/agent-apis-core@0.3.0

## 0.1.1

### Patch Changes

- 04a8ce4: Send limits given in code are now checked when the kit is created. Core: new `sendLimitsOf` checks a send limit record given in code with the rules of a send limit list, and the CLI helpers `optionText`, `optionNumber` and `withoutUndefined` are exported from `@criptonlabs/agent-apis-core/cli`. XRPL: an invalid programmatic `send` record (`send.max` or `send.budget`) now fails when the kit is created, naming the field, instead of at the first submission; a budget keyed in another accepted form of the same asset now counts that asset instead of refusing it as `asset_not_listed`, and `kit.send.max()` returns the normalized keys; the submit tool, command and action refuse a missing wallet before looking the asset up in the send maxima; opening and closing the node connection are bounded by the submission deadline. Solana: an invalid programmatic `send` record now fails when the kit is created, naming the field, and the submit tool, command and action refuse a missing wallet first.
- Updated dependencies [04a8ce4]
  - @criptonlabs/agent-apis-core@0.2.0

## 0.1.0

### Minor Changes

- 75d804d: The kits cover the new API 0.27 routes. XRPL: 13 new operations, tools and CLI commands for address kind, stablecoin, MPT issuance, payment verify, x402 preflight, domain eligibility, account offers and commitments, metrics pressure, peg, FX basis, arbitrage and liquidity stress, with local input checks before any request. Solana: 6 new operations, tools and CLI commands for address kind, stablecoin, payment verify, fee readiness, token hygiene and x402 preflight, with local input checks; transfer readiness and preparation now refuse a `destination` equal to `source` and a SOL amount above the u64 maximum before any request (the API already answered 400). Payment verify and x402 preflight run only when called, never on their own.
- 37de408: The kits can now deliver a payment from an intent, opt-in and capped. Core: per-asset send limit lists, a per-asset send budget, a submission guard that signs at most once and turns every outcome after signing into a result (an uncertain one is `pending` with its hash or signature, never re-signed), destructive annotations for signing tools, and CLI exit codes for submission outcomes. XRPL: `submitPayment`, the `xrpl_submit_payment` tool, the `submit-payment` command and the `SUBMIT_XRPL_PAYMENT` action run readiness, build, sign with the payer key, submit and confirm against the node; they exist only when `CRIPTON_XRPL_SEND_MAX` and `CRIPTON_XRPL_SEND_BUDGET` are both set. Solana: `submitTransfer`, the `solana_submit_transfer` tool, the `submit-transfer` command and the `SUBMIT_SOLANA_TRANSFER` action do the same under `CRIPTON_SOLANA_SEND_MAX` and `CRIPTON_SOLANA_SEND_BUDGET`. An asset without a listed maximum is never sent. Existing operations and outputs are unchanged, except that the ElizaOS plugin descriptions of both kits now mention the opt-in submission (and the submit tools ask for approval in the AI SDK and Mastra maps).

### Patch Changes

- 95e4e85: Dependencies updated to their latest stable versions: `@x402/*` 2.32.0 and `zod` 4.6. The optional peer floors are now `@mastra/core` ^1.86.0, `ai` ^7.0.185, `@modelcontextprotocol/server` ^2.4.0 and, for the Solana kit, `@x402/extensions` ~2.32.0, the versions the suites run against. `@solana/kit` stays 8.6.0 and `xrpl` 4.7.0, the latest versions `@x402/svm` and `@x402/xrpl` support. Security advisories in the development tooling (`vite-plus`, `cross-spawn`, `hono`) are resolved.
- 5b79c01: Concurrent XRPL payments no longer collide. Core: the `X402Payer` port gains an optional `exclusive` section that the paid flow (per-call payments and top-ups) runs signing and the paid retry inside, and a new payment error code `payment-busy` for a payment that could not start. XRPL: payments of one wallet and network are signed one at a time per process, and a payment that waits more than 20 seconds fails with `payment-busy`, unsigned and not charged.
- Updated dependencies [95e4e85]
- Updated dependencies [37de408]
- Updated dependencies [5b79c01]
  - @criptonlabs/agent-apis-core@0.1.0

## 0.0.2

### Patch Changes

- 49a2019: Follow API contract 0.27.0. BREAKING (pre-release), response fields follow the API 1:1 with no aliases. XRPL: fee fields are `*_drops`; AMM `trading_fee_pct`; account summary `transfer_fee_pct` replaces `transfer_rate`; trust lines use `peer` and `line_limit`; token `flags` is an object; health uses `ledger_age_seconds` and `load_factor_multiplier`, and `uptime_pct` is a decimal string. Solana: transfer readiness returns `verdict`, `reasons` and `checks_failed` instead of `ready` and `blockers`, with `amount_atomic`; the token verdict is lower case and the raw supply moves to `supply_atomic`; `uptime_pct` is a decimal string. Core: the price index reads `denominations[]`, the prepaid offer has no `activation`, and `meta` may carry a null `ledger_index` or `slot`. Solana transfer preparation raises `transfer-readiness-unknown` when the verdict is `unknown`. New inputs: `domain` (orderbook, slippage), `side` (slippage) and `credentials` (payment readiness, tool and CLI). `depth` accepts the API range, and `quote-dex --depth` text is accepted only as decimal digits, as the API. Asset grammar: 3-character codes are case-sensitive, 40-hex codes are accepted, an MPT id is accepted on payment readiness only, and 4-20 character text codes are refused instead of converted.
- Updated dependencies [49a2019]
  - @criptonlabs/agent-apis-core@0.0.2

## 0.0.1

### Patch Changes

- 489f092: Sync with the released API 0.21.0. BREAKING (pre-release): kit configuration is split into `wallet` (signer, network, asset, URLs), `payment` (the per-call opt-in: `maxPerCall`, `sessionBudget`) and `credits` (`token`, `topupBudget`, and `siwx` on Solana); environment variable names stay. Prepaid credits: spend with a token read from `CRIPTON_CREDITS_TOKEN`, last known balance, idempotency keys, and explicit top-ups with their own `maxAmount` (never `maxPerCall`) and an optional top-up budget; a bought token is shown once and never serialized, logged or handed to a tool result. Solana kit: Sign-In-With-X credit spending and token rotation (`@x402/extensions` as an optional peer). New free price index `prices()`, and API-owned code lists (reasons, warnings, statuses) tolerate unknown values instead of failing with `invalid-response`. New tools `xrpl_credits_status` and `solana_credits_status`, plus the opt-in `solana_credits_topup` (tier `pro`, both purchase caps required, reports `tokenKept`); no purchase tool on XRPL. CLI gains `topup`, `credits`, `rotate-token` (Solana) and per-command `--help`. Dependencies: `@solana/kit` 8.6.0 and `@x402/*` 2.30.0.
- a0bf36b: First version of the SDK: the core package (API client with typed errors, opt-in x402 pay-per-call with spend limits, MCP / AI SDK / Mastra / ElizaOS adapters and CLI runner) and the XRPL kit (typed client for every `/v1/xrpl/*` route, RLUSD x402 payer, payment preparation, DEX quote, 14 tools, ElizaOS plugin, `agent-apis-xrpl` CLI and agent guidance files).
- a2a7421: Hardening from the 2026-10-27 audit: Solana transfer preparation verifies the readiness against the intent (echoed source, destination and mint, SOL decimals, Token or Token-2022 program, raw amount equal to the intent amount) and refuses a mismatch with `invalid-response`; API problems carry their field errors in `details.errors`; the XRPL kit checks account lines (10 to 400) and transactions (1 to 50) limits before the request and advertises them in the tool schemas; the CLI also refuses `--key` and `--payer-key`.
- cca342c: Report the API's prepaid credits answers: a credits-only route raises `CriptonPaymentError` code `credits-required`, and payment and problem errors carry `prepaidOffer` and the problem's `error` member as `reason` (for example on an exhausted daily free quota). The kit still never buys credits.
- a2a7421: The XRPL kit is published as `@criptonlabs/agent-apis-xrpl` with the binary `agent-apis-xrpl`, the `User-Agent` product token `agent-apis-xrpl/<version>` and the MCP server name `criptonlabs-agent-apis-xrpl`; the package now has a description and search keywords.
- Updated dependencies [489f092]
- Updated dependencies [a0bf36b]
- Updated dependencies [a2a7421]
- Updated dependencies [cca342c]
- Updated dependencies [cca342c]
- Updated dependencies [a2a7421]
  - @criptonlabs/agent-apis-core@0.0.1
