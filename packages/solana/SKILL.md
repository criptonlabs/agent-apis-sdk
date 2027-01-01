---
name: agent-apis-solana
description: Check Solana network status, SPL token data and transfer readiness against the Criptonlabs Agent APIs, and prepare unsigned SOL or SPL token transfers, using the 17 tools of @criptonlabs/agent-apis-solana and its opt-in credit purchase and transfer submission tools.
---

# Criptonlabs Agent APIs: Solana

Typed access to the hosted Criptonlabs Agent APIs for Solana. Transfer preparation never signs or sends; of the tools, only `solana_credits_topup` (credit purchases) and `solana_submit_transfer` (transfers) sign, and only when configured. The kit answers pre-transaction questions (network status, token risk signals, transfer readiness) and describes an unsigned transfer, so an agent can spot transfers likely to fail or carrying token risks (best-effort API checks, not guarantees). Install: `pnpm add @criptonlabs/agent-apis-solana`.

## When to use

- Before building a SOL or SPL token transfer: check readiness (balance, token accounts, fees) and prepare the unsigned instructions.
- Before accepting or sending a token: read its mint data and the API's risk verdict (`safe`, `warn` or `danger`; a heuristic, not a guarantee).
- To check network health and the latest slot before relying on fresh data.
- After sending a transaction: whether it landed, can still land or must be signed again.

## Tools

- `solana_latest_slot`: latest slot and block time.
- `solana_network_health`: status (up, down, unknown or unavailable), latest slot, probe latency and last probe time.
- `solana_health_history`: health over a window (`1h`, `24h` or `7d`): time buckets with samples, uptime percent and average latency.
- `solana_token`: SPL mint data (token program, decimals, `supply` in display units and `supply_atomic` in base units, mint and freeze authorities, extensions, transfer fee) and the API's risk `verdict` (`safe`, `warn` or `danger`, the highest level matched; a heuristic, not a guarantee) with every matched code in `reasons`. Takes a mint address only; `SOL` is not a mint.
- `solana_transfer_readiness`: whether a SOL or SPL token transfer between two wallets can succeed. Its `verdict` is `ready`, `not_ready` or `unknown`: `not_ready` on any blocking code in `reasons`, else `unknown` when `checks_failed` names a source or destination token account that exists but cannot be decoded, else `ready`. It also returns `warnings` and, in base units, `amount_atomic`, `transfer_fee_atomic` (Token-2022 fee, `null` without one) and `net_amount_atomic` (what the destination receives).
- `solana_prepare_transfer`: builds an unsigned transfer description after checking readiness. It never signs and never sends.
- `solana_credits_status`: whether a credit token is configured, whether SIWX spending is on, the last known credit balance per denomination (`null` before any credit-paid response or credit summary) and the amount spent on top-ups in this process. It sends no request and never returns the token.
- `solana_credits_summary`: top up or not, and when. Reads the credit summary: units left per denomination (`pockets`), lots with their expiry (`lots`), the last 14 days of use (`usage`). Free, never pays (see Prepaid credits).
- `solana_credits_topup` (opt-in, listed only when the operator configured the purchase limits): buys one credit bundle (`bundle`, an id from the API's prepaid credits offer) with the wallet. It is not read-only: each call is a new purchase. It returns the purchase without the token (see Purchase limits).
- `solana_submit_transfer` (opt-in, listed only with a wallet and both send limits): signs and sends a transfer from the configured wallet and returns its outcome (see Submitting transfers). Not read-only.

Decision tools: each informs one decision and passes the API's answer through unchanged. Verdicts, reasons and codes are the API's; a verdict such as `block`, `underpaid`, `not_ready` or `risk` is a result, never an error. These tools return data for the user's own decisions; they recommend no action, and their verdicts and reasons are the API's estimates, not financial or investment advice.

- `solana_address_kind`: should a payment go to this address, a wallet, or a token account or program? Carried by `kind`, `payment_hints`, `token_owner`.
- `solana_stablecoin`: is this mint the canonical stablecoin? Carried by `canonical`, `posture_matches_registry`, `posture_differences`.
- `solana_payment_verify`: after settlement, was the expected amount delivered to the recipient? Carried by `verdict`, `delivered`, `excess`, `failure_code`.
- `solana_fee_readiness`: can this fee payer pay N transactions now? Carried by `verdict`, `reasons`, `required_fee_sol`.
- `solana_token_hygiene`: wallet risk (delegates, frozen accounts) and reclaimable rent. Carried by `verdict`, `reasons`, the account counts (such as `delegated_accounts` and `frozen_accounts`), `reclaimable_rent_sol`.
- `solana_x402_preflight`: after a 402 from any x402 server, before signing, can this payer settle this requirement? Carried by `verdict`, `blockers` (including `pay_to_ata_missing`), `warnings`, `readiness`.
- `solana_transaction_expiry`: after sending a transaction, did it land, can it still land (`wait`), or did its blockhash expire, so the API reports the earlier transaction can no longer land (`re_sign`)? Carried by `verdict`, `blockhash_valid`. Not for what a payment delivered (`solana_payment_verify`).
- `solana_metrics_fee_regime`: is Solana under unusual load now, so delay a non-urgent transaction? Carried by `load_regime`, `slot_rate_regime`, `fee_regime`, `nonvote_tps_zscore`, `slot_rate_zscore`, `coverage`, `reasons`. It gives no fee value to set on a transaction; whether a wallet can pay its fees is `solana_fee_readiness`.
- `solana_metrics_stablecoin_supply`: is a registry stablecoin being net minted or burned over a window, as an input to stablecoin exposure? Carried by `net_change` (signed), `window_range`, `reasons` (`warming_up`, `gap`, `ui_amount_scaled`). Which mints the registry holds is the API's call. Not for the current supply or authorities (`solana_token`) or the canonical check (`solana_stablecoin`).

A metric baseline answers `warming_up` in `reasons` at first, until the API has stored enough history. A verdict of `solana_transaction_expiry`, a regime or a reason is a result, never an error.

The kit calls `solana_payment_verify` and `solana_x402_preflight` only when asked and never on its own: no payment, top-up or other tool triggers them. A preflight `warn` carrying `payer_readiness_unknown` is not a cleared payment.

Transfer inputs are `source`, `destination`, `mint` (a base58 mint address or `"SOL"`) and `amount`. Addresses and mints are base58 and must decode to 32 bytes. Amounts are decimal strings in the asset's units, never floats; SOL amounts have at most 9 decimals. Invalid inputs are rejected before any request.

Decision tool inputs:

- `solana_payment_verify`: `signature` (base58, 64 bytes once decoded), `recipient` (the wallet, not its token account), `mint` (a mint address or `"SOL"`) and `amount` in the asset's units (at most 9 decimals for SOL); optional `reference` (the Solana Pay reference key) and `source`.
- `solana_fee_readiness`: `address`, optional `transactionCount` (1 to 1000) and `signatures` (1 to 10), each 1 when omitted.
- `solana_x402_preflight`: `asset` is the mint of the requirement (`SOL` is not a mint), `amount` is in the mint's base units (digits only), `payTo` and `payer` are wallets.
- `solana_transaction_expiry`: `signature` (base58, 64 bytes once decoded), `blockhash` (the recent blockhash the transaction was signed with, base58, 32 bytes once decoded) and optional `lastValidBlockHeight` (an integer from 0, as returned with that blockhash).
- `solana_metrics_stablecoin_supply`: `mint` (a registry stablecoin mint; `SOL` is not a mint) and optional `window` (`1h`, `24h`, `7d` or `30d`); omitted, the API default applies.

## Prepared transfers

`solana_prepare_transfer` returns `{ transaction, readiness, ataCreation, meta }`:

- `transaction`: `feePayer`, `recentBlockhash` (always `null`) and `instructions`, each with `programAddress`, `accounts` (`address`, `signer`, `writable`) and base64 `data`.
- SOL uses a System transfer. SPL tokens use `TransferChecked` (Token or Token-2022 program), preceded by an idempotent associated token account creation when the destination needs one.
- `ataCreation`: `required` and the `lamports` it costs.

Before building, it verifies the readiness against the intent: `source`, `destination` and `mint` echo the intent, SOL has 9 decimals, an SPL token uses the Token or Token-2022 program, and `amount_atomic` equals the intent amount in base units. On a mismatch it refuses with `invalid-response` and builds nothing. It refuses with `transfer-not-ready` when the verdict is `not_ready`, and with `transfer-readiness-unknown` when it is `unknown` or any other value. The wallet sets the recent blockhash, signs and sends; preparation never does.

## Route families

- `/v1/solana/*`: free tier, the default.
  When its daily quota is spent, the answer is `rate-limited`, or `payment-disabled` with `details.free` (`requests`, `per`, `resetsAt`). Both carry `retryAfterSeconds`: tell the user that they can wait, or that the operator can enable payment. Do not retry before then.
- `/v1/pro/solana/*`: paid tier, same data. Every route is paid per call with x402 (USDC or EURC on Solana) or with prepaid credits; production (API 0.38.0) has no credits-only route. When the kit cannot pay (no payer or no `maxPerCall`), a paid answer raises `payment-disabled` carrying the API's credit offer in `details.prepaidOffer` and its `details.reason` when sent.
- `/v1/pro/credits/*`: prepaid credit purchases (`POST /v1/pro/credits/{bundle}`), token rotation (`POST /v1/pro/credits/token`) and the free credit summary (`GET /v1/pro/credits/summary`), used only on an explicit call.
- `/v1/pro/requirements`: the price index of the paid routes, free to read.

Prices are never fixed in the kit or in this file: they come from the API at runtime (`GET /v1/pro/requirements`, `kit.prices()` or `kit.priceOf(resource)`).

## Opt-in payment

Payment is off unless configured. The free tier needs no configuration. To use the paid tier set:

- `CRIPTON_TIER=pro`
- `CRIPTON_SOLANA_PAYER_KEY`: the payer secret key, base58 (64 bytes) or a JSON array of 64 integers, for example `CRIPTON_SOLANA_PAYER_KEY="$(cat id.json)"` for a `solana-keygen` file.
- `CRIPTON_MAX_PER_CALL`: mandatory cap per call, decimal string in the payment asset's units, compared with the gross amount the API offers (VAT included when the API quotes it).
- `CRIPTON_SESSION_BUDGET`: total budget for the process; optional for one-shot use, required for long-running entries.
- `CRIPTON_PAY_AFTER_FREE_QUOTA`: `off` (default) or `on`. With `on`, the payer and `CRIPTON_MAX_PER_CALL`, and without `CRIPTON_TIER=pro`, calls refused because the daily free quota is spent are paid, within the same limits. Only the operator sets it.
- `CRIPTON_SOLANA_PAY_ASSET`: `USDC` (default) or `EURC`. The kit never switches asset.
- `CRIPTON_SOLANA_NETWORK`: `mainnet` (default) or `devnet`.
- `CRIPTON_SOLANA_RPC_URL`: optional Solana RPC used while paying. The public RPC is rate-limited; use your own in production.

The kit never switches to the paid tier on its own and never pays without these variables. Spend limits last one process; a long-running entry (MCP server, plugin) needs `CRIPTON_SESSION_BUDGET`, a CLI command that spends needs `CRIPTON_CLI_ALLOW_SPEND=1`, and `solana_submit_transfer` sends only to addresses in `CRIPTON_SOLANA_SEND_DESTINATIONS` when it is set (required for the ElizaOS action); a refusal by this allowlist is `invalid-input` with field `destination`.

## Prepaid credits

- `CRIPTON_CREDITS_TOKEN`: a prepaid credit token (`clc_...`, needs `CRIPTON_TIER=pro`). Paid-tier calls then carry it as `Authorization: Bearer`; the balance the API reports on credit-paid answers is what `solana_credits_status` shows.
- `CRIPTON_SOLANA_SIWX=on`: Sign-In-With-X (SIWX) spending. With `CRIPTON_TIER=pro`, `CRIPTON_SOLANA_PAYER_KEY` and no credit token, the kit answers the API's SIWX challenges with a signature of the wallet and spends the wallet's credits without a token. A configured token always comes first. `off` or unset leaves it off.
- A credit token is a secret, like a key: supply it only through the environment. No tool result or tool error ever contains it.
- A lost token is replaced with `agent-apis-solana rotate-token`, which signs a SIWX proof with the wallet and revokes the wallet's earlier tokens.
- `solana_credits_summary` (CLI `credits-summary`) reads the credit summary: remaining units per denomination, lots with their expiry and the last 14 days of use. Units are consumption units, not money amounts. The read is free and uses the credit token (`CRIPTON_CREDITS_TOKEN`) or, without one, a SIWX proof of the wallet (`CRIPTON_SOLANA_PAYER_KEY`, whether `CRIPTON_SOLANA_SIWX` is on or not); with neither it fails with `invalid-input` (field `credentials`) before any request. It has a small daily read quota per wallet; once spent, it answers `rate-limited` until 00:00 UTC, so read it when a top-up decision needs it, not on every call. It never pays and never returns the token; its pockets also become the last known balance that `solana_credits_status` shows.

## Purchase limits

- A top-up needs its own maximum: `maxAmount` in code (`kit.credits.topup({ bundle, maxAmount })`), `--max` in the CLI (`agent-apis-solana topup <bundle> --max <amount>`). A bundle priced above it is refused before anything is signed. `agent-apis-solana bundles` lists the bundle ids on sale (free, no secret).
- `maxPerCall` and `sessionBudget` never apply to purchases; they limit per-call payments only.
- `credits.topupBudget` (`CRIPTON_TOPUP_BUDGET`) caps the total of the process's purchases. A purchase whose answer is lost counts as spent.
- A credit token is shown once, when it is bought or rotated: store it in `CRIPTON_CREDITS_TOKEN` right away. A Solana wallet recovers its credits with `rotate-token`, which revokes the wallet's earlier tokens.
- `solana_credits_topup` exists only with tier `pro` (`CRIPTON_TIER=pro`), `CRIPTON_SOLANA_PAYER_KEY`, `CRIPTON_TOPUP_MAX` (its per-purchase maximum) and `CRIPTON_TOPUP_BUDGET` (its per-process budget). It keeps the bought token in process memory for later paid-tier calls and never shows it to the model. With a credit token already configured, it keeps using that token and does not keep the bought one.
- A `solana_credits_topup` error `payment-settlement-failed` with `details.eventId` means the API could not confirm the purchase: it may still settle and its amount already counts toward the top-up budget, so do not buy it again. Once the API reconciles the payment, the credits belong to the wallet and `agent-apis-solana rotate-token` gives it a token for them.
- Its result reports `tokenKept`: true when the bought token became the process's token. When `tokenKept` is false (a token was already configured, or the bought token could not be kept), the purchase still happened: `rotate-token` gives the wallet a token for its credits and revokes the wallet's earlier tokens.

## Submitting transfers

- `solana_submit_transfer` signs and sends a transfer from the configured wallet only: its `source` must be the address of `CRIPTON_SOLANA_PAYER_KEY`. It takes the inputs of `solana_prepare_transfer`, checks readiness again, builds the transfer itself, signs it once, sends it and waits for the outcome.
- It exists only with a wallet and both `CRIPTON_SOLANA_SEND_MAX` and `CRIPTON_SOLANA_SEND_BUDGET` (set together or not at all). Each is a comma list of `ASSET=amount` in the asset's units, the asset written `SOL` or as a base58 mint address, for example `CRIPTON_SOLANA_SEND_MAX=SOL=0.5,EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v=10`. They are the operator's caps, not prices.
- `CRIPTON_SOLANA_SEND_MAX` is the most one transfer may send in each asset; `CRIPTON_SOLANA_SEND_BUDGET` caps what the process sends in each asset (`confirmed` and `pending` count, fees and rent never count). Once spent, a transfer is refused before the readiness request.
- An asset that `CRIPTON_SOLANA_SEND_MAX` does not list is never sent: the call fails with `payment-over-cap` (`details.reason` `asset_not_listed`) before any request or signature.
- Every outcome is a result, never an error, with `status`, `signature`, `blockhash` (the recent blockhash it was signed with) and `lastValidBlockHeight`:
  - `confirmed`: finalized without an error; `delivered` is what the destination received.
  - `failed`: finalized with an error (`code`); nothing was delivered, but the network fee was paid.
  - `expired`: the blockhash expired unseen past `lastValidBlockHeight`; it can no longer land.
  - `rejected`: refused by the preflight simulation (`code`); the RPC did not forward it.
  - `pending`: the outcome is not known yet; do not submit it again unless `solana_transaction_expiry`, asked with its `signature`, `blockhash` and `lastValidBlockHeight`, answers `re_sign` (it never landed and can no longer land); `wait` means it can still land. Or call verify on request.
- The kit never verifies or checks expiry on its own: `solana_payment_verify` and `solana_transaction_expiry` run only when called; call `solana_payment_verify` only when the user asks.

## Reading results

Every response carries `meta` (`slot`, which may be `null`; `commitment` = `finalized`, `as_of`, `age_seconds`, `cache`, `stale`). If `meta.stale` is true, treat the data as possibly out of date.

## Errors

Tool errors have the shape `{ code, message, ... }` (for example validation, problem, payment, refusal or network errors). Read `code` and `message`; do not retry blindly. `transfer-not-ready` carries the API `reasons` in `details.reasons` and its `warnings` in `details.warnings`; `transfer-readiness-unknown` carries the same plus the API `checks_failed` in `details.checksFailed`. Do not send the transfer in either case. When the API names the failing fields (for example `invalid-parameters`), `details.errors` lists them with `field` and `message`; fix those inputs. `credits-required` means the route is paid only with prepaid credits or, on a credit summary or token rotation, that the token or wallet has no usable credits (`details.reason`, for example `credits_insufficient` or `credits_invalid`); when `details.prepaidOffer` is present (also on a free-tier 429), tell the user about the offer instead of retrying. Credits are bought only through `solana_credits_topup` when the operator configured it, the CLI `topup` command or the programmatic `kit.credits.topup`; never automatically.

## Safety

- Never paste a secret key or a credit token into a prompt, a file, a command-line argument or a log. Supply it only through the environment.
- `solana_prepare_transfer` output is unsigned; review it before any signing happens elsewhere.
- Do not hardcode prices or amounts to pay.

## Disclaimer

Free open-source software (Apache-2.0), experimental and provided as is, without warranty. The kit itself is never charged for; only the hosted API charges its paid calls, and only when payment is configured. Data and tool output (prices, fees, liquidity, slippage, verdicts, scores, readiness) are estimates from upstream and on-chain data and may be inaccurate, incomplete or stale. Nothing here is financial, investment, legal, tax or accounting advice, or a recommendation to buy, sell or hold any asset; any decision a tool names is the user's alone. The user is solely responsible for its use, keys, configuration, limits and transactions, and assumes all risks, including the total loss of funds. To the maximum extent permitted by applicable law, the authors and contributors are not liable for any loss or damage, including any loss of funds, caused by defects, data, networks, third-party signers or services, or agent actions. Third parties (blockchain networks, node and RPC providers, stablecoin issuers, x402 facilitators, signers and custody vendors such as Privy, AI frameworks) are not affiliated; their availability, policies, fees and failures are theirs. The user is responsible for every action of the agent, including actions caused by malicious or misleading input (prompt injection). The hosted API's Terms of Use: https://api.criptonlabs.com/terms. See the package README.
