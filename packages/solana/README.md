# @criptonlabs/agent-apis-solana

[![npm](https://img.shields.io/npm/v/@criptonlabs/agent-apis-solana?style=flat-square&logo=npm&logoColor=white&label=npm)](https://www.npmjs.com/package/@criptonlabs/agent-apis-solana)
[![CI](https://img.shields.io/github/actions/workflow/status/criptonlabs/agent-apis-sdk/ci.yml?branch=main&style=flat-square&logo=githubactions&logoColor=white&label=CI)](https://github.com/criptonlabs/agent-apis-sdk/actions/workflows/ci.yml)
[![license](https://img.shields.io/github/license/criptonlabs/agent-apis-sdk?style=flat-square&color=blue)](https://github.com/criptonlabs/agent-apis-sdk/blob/main/LICENSE)
[![node](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2Fcriptonlabs%2Fagent-apis-sdk%2Fmain%2Fpackages%2Fsolana%2Fpackage.json&query=%24.engines.node&label=node&style=flat-square&logo=nodedotjs&logoColor=white&color=5FA04E)](https://nodejs.org)
[![types](https://img.shields.io/badge/types-included-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://github.com/criptonlabs/agent-apis-sdk/tree/main/packages/solana)
[![Solana](https://img.shields.io/badge/Solana-USDC_%7C_EURC-9945FF?style=flat-square&logo=solana&logoColor=white)](https://solana.com)

Typed client and agent tools for the Solana endpoints of the hosted Criptonlabs Agent APIs (https://api.criptonlabs.com). It answers pre-transaction questions (network status, token risk signals, transfer readiness) and describes unsigned SOL or SPL token transfers. Transfer preparation never signs or sends; of the tools, only `solana_credits_topup` (credit purchases) and `solana_submit_transfer` (transfers) sign, and only when configured: the purchase tool with the purchase limits, the submit tool with a key wallet and both send limits (`CRIPTON_SOLANA_SEND_MAX`, `CRIPTON_SOLANA_SEND_BUDGET`).

## Status

Published on npm (0.x: interfaces may still change between minor versions). Versions and release notes are in [CHANGELOG.md](CHANGELOG.md).

## Install

```bash
pnpm add @criptonlabs/agent-apis-solana
```

Requires Node.js >= 24. Framework packages (`@modelcontextprotocol/server`, `ai`, `@mastra/core`, `@elizaos/core`) are optional peer dependencies; install only the one you use.

## Quick start

```ts
import { createSolanaAgentKit } from "@criptonlabs/agent-apis-solana";

const kit = createSolanaAgentKit(); // free tier, hosted API

const health = await kit.data.health();
console.log(health.data, health.data.meta);

const prepared = await kit.prepareTransfer({
  source: "4eWHS5znQ1wds3CDBhq571hWfR5FEam9DWZW7Qskd7Ju",
  destination: "AF9oDdHAKeEJR6MyLDmLeUWfvfdJ7LbYRUVdyAGq4nDc",
  mint: "SOL",
  amount: "0.5",
});
// `prepared.transaction` holds unsigned instructions; preparation never signs or sends them.
```

Example addresses only: replace `source` with your own wallet and `destination` with the real recipient.

Other methods: `kit.data.*` (`latestSlot`, `health`, `healthHistory`, `token`, `transferReadiness`, one per `/v1/solana/*` route), `kit.priceOf(resource)`, `kit.prices()` (the price index: the optional `assets`, `xrpl` and `bundles` are absent when the API does not send them; `bundles` lists the top-ups on sale, where `paid` is the top-up's amount in its denomination and `creditedUnits` is consumption units, never money), `kit.spent()` and `kit.credits` (prepaid credits, see below).

## Configuration

| Variable                           | Default                       | Meaning                                                                                                                                      |
| ---------------------------------- | ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `CRIPTON_API_URL`                  | `https://api.criptonlabs.com` | API base URL; `https:` (`http:` only for `localhost`, `127.0.0.1` and `[::1]`).                                                              |
| `CRIPTON_TIER`                     | `free`                        | `free` or `pro`.                                                                                                                             |
| `CRIPTON_MAX_PER_CALL`             | unset                         | Per-call spend cap, decimal string. Mandatory to pay.                                                                                        |
| `CRIPTON_SESSION_BUDGET`           | unset                         | Cap on the total spent in a process, decimal. Required for long-running entries.                                                             |
| `CRIPTON_PAY_AFTER_FREE_QUOTA`     | `off`                         | `on`: on the free tier, pay per call once the daily free quota is spent, within the same limits. Needs the payer and `CRIPTON_MAX_PER_CALL`. |
| `CRIPTON_SOLANA_PAYER_KEY`         | unset                         | Secret key that signs x402 payments: base58 (64 bytes) or a JSON array of 64 integers. Environment only.                                     |
| `CRIPTON_SOLANA_PAY_ASSET`         | `USDC`                        | `USDC` or `EURC`. The kit never switches asset.                                                                                              |
| `CRIPTON_SOLANA_NETWORK`           | `mainnet`                     | `mainnet` or `devnet`.                                                                                                                       |
| `CRIPTON_SOLANA_RPC_URL`           | unset                         | Optional Solana RPC URL (`https:`) used while paying (the public RPC is rate-limited).                                                       |
| `CRIPTON_SOLANA_SEND_MAX`          | unset                         | Per-transfer send maximum per asset (`ASSET=amount,...`, the asset `SOL` or a mint address).                                                 |
| `CRIPTON_SOLANA_SEND_BUDGET`       | unset                         | Send budget per asset for the process, same format.                                                                                          |
| `CRIPTON_CREDITS_TOKEN`            | unset                         | Prepaid credit token (`clc_...`). Needs tier `pro`. Environment only.                                                                        |
| `CRIPTON_SOLANA_SEND_DESTINATIONS` | unset                         | Comma list of addresses a submission may pay. Required for the ElizaOS submit action.                                                        |
| `CRIPTON_CLI_ALLOW_SPEND`          | unset                         | `1` lets CLI commands that spend run (see Payments and spend limits).                                                                        |
| `CRIPTON_SOLANA_SIWX`              | `off`                         | `on` spends credits with a Sign-In-With-X proof of the payer wallet. Needs `CRIPTON_SOLANA_PAYER_KEY` and tier `pro`.                        |
| `CRIPTON_TOPUP_MAX`                | unset                         | Per-purchase maximum of the MCP tool `solana_credits_topup`, decimal. Set together with `CRIPTON_TOPUP_BUDGET`.                              |
| `CRIPTON_TOPUP_BUDGET`             | unset                         | Cap on the total of the process's top-ups, decimal. Set together with `CRIPTON_TOPUP_MAX`.                                                   |

Per-call payment is enabled only with `CRIPTON_TIER=pro`, or on the free tier with `CRIPTON_PAY_AFTER_FREE_QUOTA=on` once the daily free quota is spent, and when both `CRIPTON_SOLANA_PAYER_KEY` and `CRIPTON_MAX_PER_CALL` are set. `CRIPTON_TOPUP_MAX` and `CRIPTON_TOPUP_BUDGET` must be set together or not at all. An invalid value fails with an `invalid-input` error that names the variable, never its value. For a `solana-keygen` file, load it without writing the key anywhere else:

```bash
export CRIPTON_SOLANA_PAYER_KEY="$(cat id.json)"
```

## Tools

Addresses and mints are base58 and must decode to 32 bytes; `mint` in transfers is a mint address or `"SOL"`. Amounts are decimal strings in the asset's units (at most 9 decimals for SOL). Invalid inputs are rejected before any request. Every response carries `meta` (`slot`, which may be `null`; `commitment` = `finalized`, `as_of`, `age_seconds`, `cache`, `stale`).

| Tool                        | Returns                                                                                                                                                                                                                                            | Main inputs                                  |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| `solana_latest_slot`        | Latest slot and block time                                                                                                                                                                                                                         | none                                         |
| `solana_network_health`     | Status (up, down, unknown or unavailable), latest slot, probe latency and last probe time                                                                                                                                                          | none                                         |
| `solana_health_history`     | Time buckets with samples, uptime percent and average latency                                                                                                                                                                                      | `window?` (`1h`, `24h` or `7d`)              |
| `solana_token`              | Token program, decimals, `supply` in display units and `supply_atomic` in base units, mint and freeze authorities, extensions, transfer fee, the API's risk `verdict` (`safe`, `warn` or `danger`; a heuristic, not a guarantee) and its `reasons` | `mint` (a mint address; `SOL` is not a mint) |
| `solana_transfer_readiness` | `verdict` (`ready`, `not_ready` or `unknown`) on whether the transfer can succeed (balance, token accounts, fees), `reasons`, `warnings`, `checks_failed`, and `amount_atomic`, `transfer_fee_atomic`, `net_amount_atomic` in base units           | `source`, `destination`, `mint`, `amount`    |
| `solana_prepare_transfer`   | Unsigned transfer description after the readiness check; never signs or sends                                                                                                                                                                      | `source`, `destination`, `mint`, `amount`    |
| `solana_credits_status`     | Whether a credit token is configured, whether SIWX spending is on, last known balance, top-up spend; no request, no token                                                                                                                          | none                                         |
| `solana_credits_summary`    | Credit summary: units left per denomination, lots with their expiry and the last 14 days of use; free, never pays (see [Prepaid credits](#prepaid-credits))                                                                                        | none                                         |
| `solana_credits_topup`      | Opt-in purchase of one credit bundle (see [Purchase limits](#purchase-limits)); the result never holds the token                                                                                                                                   | `bundle`                                     |
| `solana_submit_transfer`    | Opt-in: signs and sends a transfer from the configured wallet and returns its outcome (see [Submitting transfers](#submitting-transfers))                                                                                                          | `source`, `destination`, `mint`, `amount`    |

Every tool except `solana_credits_topup` and `solana_submit_transfer` is read-only. `solana_credits_topup` is listed only by an MCP server configured with the purchase limits, and `solana_submit_transfer` only with a wallet and both send limits.

Transfer readiness answers `verdict` `not_ready` on any blocking code in `reasons`, else `unknown` when `checks_failed` names a source or destination token account that exists but cannot be decoded, else `ready`. Base-unit amounts carry the `_atomic` names; `transfer_fee_atomic` is the Token-2022 transfer fee (`null` without one) and `net_amount_atomic` what the destination receives. The token `supply` is in display units (`supply_atomic` / 10^`decimals`) and `supply_atomic` in base units; the token `verdict` is the highest level matched (`safe`, `warn` or `danger`).

### Decision tools

Each tool below informs one decision and passes the API's answer through unchanged. Verdicts, reasons and codes are the API's; a verdict such as `block`, `underpaid`, `not_ready` or `risk` is a result, never an error. These tools return data for the user's own decisions; they recommend no action, and their verdicts and reasons are the API's estimates, not financial or investment advice.

| Tool                               | Decision it informs                                                                                                                                             | Members that carry it                                                                                                 | Main inputs                                                         |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| `solana_address_kind`              | Should a payment go to this address: a wallet, or a token account or program?                                                                                   | `kind`, `payment_hints`, `token_owner`                                                                                | `address`                                                           |
| `solana_stablecoin`                | Is this mint the canonical stablecoin?                                                                                                                          | `canonical`, `posture_matches_registry`, `posture_differences`                                                        | `mint`                                                              |
| `solana_payment_verify`            | After settlement: was the expected amount delivered to the recipient?                                                                                           | `verdict`, `delivered`, `excess`, `failure_code`                                                                      | `signature`, `recipient`, `mint`, `amount`, `reference?`, `source?` |
| `solana_fee_readiness`             | Can this fee payer pay N transactions now?                                                                                                                      | `verdict`, `reasons`, `required_fee_sol`                                                                              | `address`, `transactionCount?`, `signatures?`                       |
| `solana_token_hygiene`             | Wallet risk (delegates, frozen accounts) and reclaimable rent                                                                                                   | `verdict`, `reasons`, the account counts (such as `delegated_accounts` and `frozen_accounts`), `reclaimable_rent_sol` | `address`                                                           |
| `solana_x402_preflight`            | After a 402 from any x402 server, before signing: can this payer settle this requirement?                                                                       | `verdict`, `blockers` (including `pay_to_ata_missing`), `warnings`, `readiness`                                       | `asset`, `amount`, `payTo`, `payer`                                 |
| `solana_transaction_expiry`        | After sending: did it land, can it still land (`wait`), or did its blockhash expire, so the API reports the earlier transaction can no longer land (`re_sign`)? | `verdict`, `blockhash_valid`                                                                                          | `signature`, `blockhash`, `lastValidBlockHeight?`                   |
| `solana_metrics_fee_regime`        | Is Solana under unusual load now: delay a non-urgent transaction?                                                                                               | `load_regime`, `slot_rate_regime`, `fee_regime`, `nonvote_tps_zscore`, `slot_rate_zscore`, `coverage`, `reasons`      | none                                                                |
| `solana_metrics_stablecoin_supply` | Is a registry stablecoin being net minted or burned: an input to stablecoin exposure                                                                            | `net_change` (signed), `window_range`, `reasons` (`warming_up`, `gap`, `ui_amount_scaled`)                            | `mint`, `window?`                                                   |

The kit calls `solana_payment_verify` and `solana_x402_preflight` only when asked and never on its own: no payment, top-up or other tool triggers them. A preflight `warn` carrying `payer_readiness_unknown` is not a cleared payment. The `asset` of `solana_x402_preflight` is the mint of the requirement (`SOL` is not a mint) and its `amount` is in the mint's base units (digits only). The `amount` of `solana_payment_verify` is in the asset's units (at most 9 decimals for SOL), and its `mint` is a mint address or `"SOL"`. `transactionCount` is an integer from 1 to 1000 and `signatures` from 1 to 10, each 1 when omitted; a value out of range is refused before the request.

`solana_metrics_fee_regime` gives no fee value to set on a transaction; whether a wallet can pay its fees is `solana_fee_readiness`. `solana_transaction_expiry` does not say what a payment delivered (`solana_payment_verify` does), and `solana_metrics_stablecoin_supply` gives neither the current supply or authorities (`solana_token`) nor the canonical check (`solana_stablecoin`); which mints the registry holds is the API's call. Its `mint` is a mint address (`SOL` is not a mint) and its `window` is `1h`, `24h`, `7d` or `30d`, the API default when omitted. The `signature` of `solana_transaction_expiry` is base58 of 64 bytes and its `blockhash` base58 of 32 bytes, both checked before the request; `lastValidBlockHeight` is an integer from 0. An expiry verdict, a regime or a reason is a result, never an error.

A metric baseline answers `warming_up` in `reasons` at first, until the API has stored enough history.

### Prepared transfer

`prepareTransfer` (and `solana_prepare_transfer`) checks readiness first and verifies the answer against the intent before using it:

- `source`, `destination` and `mint` echo the intent;
- for SOL, `decimals` is 9; for an SPL token, the token program is Token or Token-2022;
- `amount_atomic` equals the intent amount in base units.

On a mismatch it refuses with `invalid-response` and builds nothing. It refuses with `transfer-not-ready` when the verdict is `not_ready`, and with `transfer-readiness-unknown` when it is `unknown` or any other value. It returns:

```ts
{
  transaction: {
    feePayer: string;
    recentBlockhash: null; // set by the wallet
    instructions: Array<{
      programAddress: string;
      accounts: Array<{ address: string; signer: boolean; writable: boolean }>;
      data: string; // base64
    }>;
  }
  readiness: TransferReadinessResponse;
  ataCreation: {
    required: boolean;
    lamports: string | null;
  }
  meta: SolanaMeta;
}
```

SOL uses a System transfer. SPL tokens use `TransferChecked` on the mint's token program (Token or Token-2022), preceded by an idempotent associated token account creation when the destination needs one. The wallet sets the recent blockhash, signs and sends.

## CLI

`agent-apis-solana <command> [options]`. Add `--json` for compact JSON output (errors also go to stdout as JSON). Secrets are rejected as arguments.

| Command                                                                         | Purpose                                                                                      |
| ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `mcp`                                                                           | Start the stdio MCP server                                                                   |
| `slot`                                                                          | Latest slot and block time                                                                   |
| `health`                                                                        | Network health summary                                                                       |
| `token <mint>`                                                                  | SPL token mint data                                                                          |
| `readiness --from --to --mint --amount`                                         | Transfer readiness                                                                           |
| `prepare-transfer --from --to --mint --amount`                                  | Unsigned transfer description                                                                |
| `address-kind <address>`                                                        | Address kind and payment hints                                                               |
| `stablecoin <mint>`                                                             | Stablecoin check of a mint                                                                   |
| `payment-verify --signature --recipient --mint --amount [--reference --source]` | Verify a settled payment                                                                     |
| `fee-readiness <address> [--transaction-count --signatures]`                    | Fee readiness of a fee payer                                                                 |
| `token-hygiene <address>`                                                       | Token account hygiene of a wallet                                                            |
| `x402-preflight --asset --amount --pay-to --payer`                              | x402 preflight of a payment requirement                                                      |
| `transaction-expiry --signature --blockhash [--last-valid-block-height]`        | Whether a sent transaction landed, can still land or must be signed again                    |
| `metrics-fee-regime`                                                            | Load, slot rate and fee regimes (no fee value; see `fee-readiness`)                          |
| `metrics-stablecoin-supply --mint [--window]`                                   | Net mint or burn of a registry stablecoin                                                    |
| `bundles`                                                                       | Top-ups on sale (free; no secret)                                                            |
| `topup <bundle> --max <amount>`                                                 | Buy a prepaid credit bundle                                                                  |
| `submit-transfer --from --to --mint --amount`                                   | Sign and send a transfer (only with the send limits)                                         |
| `rotate-token`                                                                  | Issue a new credit token for the wallet                                                      |
| `credits`                                                                       | Credit status                                                                                |
| `credits-summary`                                                               | Credit summary with `CRIPTON_CREDITS_TOKEN` or a SIWX proof of the wallet (free; never pays) |

`bundles` lists the prepaid top-ups on sale with their ids, from the API's free price index; it needs no secret and never pays. When nothing is on sale it prints `onSale` false with a note and exits 0. `topup` and `rotate-token` print the new credit token once on stdout and a notice on stderr to store it in `CRIPTON_CREDITS_TOKEN`. `<command> --help` prints a command's help without reading the environment; `x402-preflight --help` states the amount units (the mint's base units). An API verdict, regime or reason, such as a preflight `block`, a verify `underpaid` or an expiry `re_sign`, is printed as data with exit code 0.

Exit codes:

| Code | Meaning                                                                                                    |
| ---- | ---------------------------------------------------------------------------------------------------------- |
| 0    | Success                                                                                                    |
| 2    | Invalid input, unknown command, invalid arguments or a secret passed as argument                           |
| 3    | Payment error or refusal (transfer-not-ready, transfer-readiness-unknown, over cap, credits required, ...) |
| 4    | API problem or invalid API response                                                                        |
| 5    | Network error or timeout                                                                                   |
| 1    | Any other error                                                                                            |

## MCP (Claude Desktop, Cursor)

```json
{
  "mcpServers": {
    "solana": {
      "command": "npx",
      "args": [
        "-y",
        "-p",
        "@criptonlabs/agent-apis-solana",
        "-p",
        "@modelcontextprotocol/server",
        "agent-apis-solana",
        "mcp"
      ],
      "env": { "CRIPTON_TIER": "free" }
    }
  }
}
```

The server registers as `criptonlabs-agent-apis-solana`. For the paid tier add `CRIPTON_MAX_PER_CALL`, `CRIPTON_SOLANA_PAYER_KEY` and `CRIPTON_SESSION_BUDGET` (required), and optionally `CRIPTON_SOLANA_PAY_ASSET`, `CRIPTON_SOLANA_RPC_URL`, `CRIPTON_CREDITS_TOKEN` or `CRIPTON_SOLANA_SIWX=on` with the payer key to `env`, using a secret store rather than a committed file, and set `CRIPTON_TIER` to `pro`. The purchase tool `solana_credits_topup` is added only when `CRIPTON_TIER` is `pro` and `CRIPTON_SOLANA_PAYER_KEY`, `CRIPTON_TOPUP_MAX` and `CRIPTON_TOPUP_BUDGET` are all set (see [Purchase limits](#purchase-limits)).

## Frameworks

Each entry accepts a kit or a config (the environment when omitted).

| Framework          | Import                                  | Function                                                                  |
| ------------------ | --------------------------------------- | ------------------------------------------------------------------------- |
| Vercel AI SDK      | `@criptonlabs/agent-apis-solana/ai-sdk` | `createCriptonSolanaTools(kitOrConfig?, { onApiCall?, sessionBudget? }?)` |
| Mastra             | `@criptonlabs/agent-apis-solana/mastra` | `createMastraSolanaTools(kitOrConfig?)` (async)                           |
| ElizaOS            | `@criptonlabs/agent-apis-solana/eliza`  | `criptonSolanaPlugin`, `createCriptonSolanaPlugin`                        |
| MCP (programmatic) | `@criptonlabs/agent-apis-solana/mcp`    | `createSolanaMcpServer(kit, { topup? })`, `startSolanaMcpServer(config?)` |

```ts
import { createCriptonSolanaTools } from "@criptonlabs/agent-apis-solana/ai-sdk";

const tools = createCriptonSolanaTools(); // pass to generateText({ tools, ... })
```

The second argument of the AI SDK entry is `{ onApiCall }`: it is called once per data request of the tools, when the request ends, and receives `path`, `ok` and `cost` (see the core README, "Transport"). It is used by the kit the entry builds from the environment or from a configuration; a ready kit, or a configuration that has its own `onApiCall`, is refused with `CriptonValidationError` (field `onApiCall`) and nothing is sent.

```ts
const tools = createCriptonSolanaTools(undefined, {
  onApiCall: ({ path, cost }) => console.log(path, cost.kind),
});
```

The second argument may also carry `sessionBudget`, a budget made with `createSharedSessionBudget` (see the core README, "Spend limits"), so that several kits spend from one joint limit. Rules:

- A ready kit is refused (`CriptonValidationError`, field `sessionBudget`): the budget must be in the payment configuration the kit is built from.
- It has no effect without per-call payment: a configuration with no `payment` is used as it is.
- From the environment, `CRIPTON_SESSION_BUDGET` is still required and must equal the shared budget's `limit` as a decimal. A configuration in code may omit `payment.sessionBudget`, and then the shared budget is used; if it sets one, it must equal the `limit`. Any other value is refused before any request.

```ts
import { createSharedSessionBudget } from "@criptonlabs/agent-apis-solana";
import { createCriptonXrplTools } from "@criptonlabs/agent-apis-xrpl/ai-sdk";
import { createCriptonSolanaTools } from "@criptonlabs/agent-apis-solana/ai-sdk";

const sessionBudget = createSharedSessionBudget("2.50"); // 1 RLUSD = 1 USDC = 1 EURC
const solanaTools = createCriptonSolanaTools(undefined, { sessionBudget }); // CRIPTON_SESSION_BUDGET=2.50
const xrplTools = createCriptonXrplTools(undefined, { sessionBudget });
sessionBudget.spent(); // joint spend of both kits
```

The AI SDK and Mastra maps expose the 17 tools, plus `solana_submit_transfer` when the kit has a wallet and both send limits; they have no purchase tool. `startSolanaMcpServer()` without a config reads the kit and `CRIPTON_TOPUP_MAX` from the environment.

The ElizaOS plugin (`criptonlabs-solana`) exposes two actions (`PREPARE_SOLANA_TRANSFER`, `CHECK_SOLANA_TRANSFER_READINESS`) and one provider (`SOLANA_NETWORK_STATUS`), plus `SUBMIT_SOLANA_TRANSFER` when the kit has a wallet and both send limits (the default `criptonSolanaPlugin` reads them from the environment when it loads). The plugin works with `@elizaos/core` 1.7.2+ and 2.0.5+. ElizaOS 2 and the kit both require Node.js >= 24.

## Payments and spend limits

- The free tier (`/v1/solana/*`) needs no configuration. The paid tier (`/v1/pro/solana/*`) is charged only when you opt in.
- Every `/v1/pro/solana/*` route may be paid per call with x402, in USDC or EURC on Solana, or with prepaid credits; production (API 0.38.0) has no credits-only route. When the kit cannot pay (no payer or no `maxPerCall`), a paid answer raises `payment-disabled` carrying the API's credit offer in `details.prepaidOffer` and its `details.reason` when sent.
- Opt in with `CRIPTON_TIER=pro`, `CRIPTON_SOLANA_PAYER_KEY` and `CRIPTON_MAX_PER_CALL` (mandatory). `CRIPTON_SESSION_BUDGET` is optional for one-shot use.
- When the daily free quota is spent, the API answers 429 `rate-limited` or, once it sells the call on the free address, 402. The 402 raises `payment-disabled` with `details.free` (`requests`, `per`, `resetsAt`) and `retryAfterSeconds`: wait, or pay. Nothing is paid unless you set `CRIPTON_PAY_AFTER_FREE_QUOTA=on` (in code, `payment.afterFreeQuota: true`) with the payer and `CRIPTON_MAX_PER_CALL`. The kit then pays each call refused that way, on the free address, within `maxPerCall` and `sessionBudget`; any other 402 on a free address is still refused.
- Limits compare the decimal amount in the payment asset's units (the API offers atomic units; the kit converts). The offered amount is the gross price, VAT included when the API quotes it.
- A call whose price exceeds `maxPerCall`, or would exceed `sessionBudget`, is refused before any payment is signed.
- Prices are read from the API at runtime (`GET /v1/pro/requirements`, `kit.prices()`, `kit.priceOf(resource)`); nothing is hardcoded. `kit.spent()` returns the amount spent so far.
- Limits last one process: a new process starts at zero. A CLI command that spends needs `CRIPTON_CLI_ALLOW_SPEND=1`; one-shot data commands pay per call only with it (`mcp` keeps per-call payment without it, and its submit and top-up tools, listed when their limits are set, stay bounded by the per-process send and top-up budgets). A long-running entry built from the environment with per-call payment (the MCP server and CLI `mcp`, the ElizaOS plugins, the AI SDK and Mastra tool sets) needs `CRIPTON_SESSION_BUDGET`, or it fails with `invalid-input` before any request.
- A per-call `payment-settlement-failed` counts toward the session budget.
- Cleartext API, RPC and node URLs (`CRIPTON_API_URL`, `CRIPTON_SOLANA_RPC_URL`) are refused, except for `localhost`, `127.0.0.1` and `[::1]`; the message never shows the value.
- A signature the kit refuses to use raises `CriptonSigningError` (code `signing-refused`); nothing is sent.
- A custom `transport` should not follow redirects: the kit sends `redirect: "manual"`, and a 3xx answers `unexpected-status`. API response bodies are limited to 1 MiB (a larger data body answers `invalid-response`, a larger problem body `unexpected-status`).
- `maxPerCall` and `sessionBudget` must be valid decimal strings, checked when the client is created. An offered payment entry whose amount is not a positive decimal is skipped before the policy and never signed.
- The kit never switches tier or payment asset, and never pays on its own.
- Per-call payments and credit top-ups are signed as the highest Solana transaction version that both the API's entry (`extra.transactionVersions`, version 0 when absent) and the kit (versions 0 and 1) support. The kit echoes the entry unchanged, as the API requires.

Programmatic equivalent, with the key taken from the environment:

```ts
const kit = createSolanaAgentKit({
  tier: "pro",
  wallet: { key: process.env.CRIPTON_SOLANA_PAYER_KEY!, asset: "USDC" },
  payment: {
    maxPerCall: process.env.CRIPTON_MAX_PER_CALL!,
    sessionBudget: process.env.CRIPTON_SESSION_BUDGET,
  },
});
```

## External signers (policy-controlled wallets)

Instead of a secret `key`, the wallet can take a `signer`: a Solana Kit 8 partial transaction signer (optionally also a partial message signer), for example one from a custody or policy vendor. Pass exactly one of `key` and `signer`; both or neither fails with `invalid-input` (field `wallet`). `createSolanaPayer` takes the same `{ signer }` form.

- The kit uses the signer only as a partial signer and verifies its signature before sending.
- `transactionVersions` (optional, signer form only, default `[0, 1]`) is a non-empty subset of `0` and `1`.
- SIWX spending (`credits.siwx`) needs a signer that also signs messages; on Privy it also needs a `signMessage` policy rule.
- A signer wallet makes no submissions: `send` limits beside a signer are refused when the kit is created, and the submit tool is not registered.
- The kit's own limits (`maxPerCall`, `sessionBudget`, the top-up `maxAmount` and `credits.topupBudget`) still apply; the vendor policy is an extra layer.

Privy, with `@solana/keychain-privy`; every value comes from the environment:

```ts
import { createPrivySigner } from "@solana/keychain-privy";
import { createSolanaAgentKit } from "@criptonlabs/agent-apis-solana";

const signer = await createPrivySigner({
  appId: process.env.PRIVY_APP_ID!,
  appSecret: process.env.PRIVY_APP_SECRET!,
  walletId: process.env.PRIVY_WALLET_ID!,
  // Agent-owned wallets only: the authorization key Privy issued for the wallet's owner.
  ...(process.env.PRIVY_AUTHORIZATION_KEY
    ? {
        authorizationContext: { authorization_private_keys: [process.env.PRIVY_AUTHORIZATION_KEY] },
      }
    : {}),
});
const kit = createSolanaAgentKit({
  tier: "pro",
  wallet: { signer, network: "devnet" },
  payment: { maxPerCall: process.env.CRIPTON_MAX_PER_CALL! },
  // Needed for the purchase tool of the MCP launcher below.
  credits: { topupBudget: process.env.CRIPTON_TOPUP_BUDGET! },
});
```

Privy signs both transaction versions 0 and 1, so the Privy recipe needs no `transactionVersions` (observed on devnet; Privy may change this behaviour, check its documentation). The wallet and its policy can be created through Privy's API (`@privy-io/node`: `privy.policies().create(...)`, then `privy.wallets().create({ chain_type: "solana", policy_ids: [policy.id] })`).

Any other `@solana/keychain-*` signer works the same way.

MCP with a signer is a short launcher of your own:

```ts
import { createSolanaMcpServer } from "@criptonlabs/agent-apis-solana/mcp";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";

const server = await createSolanaMcpServer(kit, {
  topup: { maxAmount: process.env.CRIPTON_TOPUP_MAX! },
});
await server.connect(new StdioServerTransport());
```

Policy checklist for the vendor wallet (the API's guide covers it too: [Policy-controlled wallets](https://api.criptonlabs.com/docs/guides/payments.md#policy-controlled-wallets)):

- Destination limited to the 402's `payTo`; on Solana that is its associated token account, plus the token mint.
- A per-payment amount cap.
- On Privy, allow the ComputeBudget and Memo programs, and add a `signMessage` rule for SIWX.
- On Privy, `TransferChecked.mint`, `TransferChecked.destination` and `TransferChecked.amount` are all evaluated: a payment of another mint, to another destination or above the cap is refused (HTTP 400) and the kit sends nothing (observed on devnet; Privy may change this behaviour, check its documentation). Rule names must be shorter than 50 characters.
- Never hardcode treasury addresses: read them from the `accepts` of the 402 or from `GET /v1/pro/requirements?resource=<resource>`.

## Prepaid credits

- With `CRIPTON_TIER=pro` and a credit token (`CRIPTON_CREDITS_TOKEN`; in code, `credits: { token }` with the value read from the environment), paid-tier calls carry `Authorization: Bearer` and spend credits. The token is a secret: keep it in the environment or a secret store, never written in code, prompts, logs or command-line arguments (the CLI refuses it as an argument).
- Sign-In-With-X (SIWX): with `CRIPTON_SOLANA_SIWX=on` (or `credits: { siwx: true }` in code), a payer key and no credit token, the kit answers the API's Sign-In-With-X challenges on paid-tier calls with a signature of the wallet and spends the wallet's credits without a token. A configured token always comes first. SIWX needs the optional peer `@x402/extensions`.
- `kit.credits.lastKnownBalance()` returns the balance per denomination from the API's last credit-paid answer or credit summary (`null` before either), `kit.credits.hasToken()` whether a token is configured, `kit.credits.siwxEnabled()` whether SIWX spending is on and `kit.credits.topupSpent()` the amount spent on top-ups by this process. `solana_credits_status` and the CLI `credits` command report the same four values; no tool result or error contains the token.
- Credit purchases use `POST /v1/pro/credits/{bundle}`, paid with the wallet in its configured asset (USDC pays the bundles priced in USD, EURC the bundles priced in EUR); bundle ids and prices come from the API's credits offer at run time.
- `solana_credits_summary`, the CLI `credits-summary` and `kit.credits.summary()` read the credit summary: the remaining units per denomination (`pockets`), the lots with their expiry (`lots`, `expires_at`, `lot_state`) and the last 14 days of use (`usage`, `usage_truncated`, `usage_complete_from`). Units are consumption units, not money amounts. The read is free and uses the credit token (`CRIPTON_CREDITS_TOKEN`) or, without one, a SIWX proof of the wallet (`CRIPTON_SOLANA_PAYER_KEY`, whether `CRIPTON_SOLANA_SIWX` is on or not; it needs `@x402/extensions`); with neither it fails with `invalid-input` (field `credentials`) before any request. It has a small daily read quota per wallet; once spent, it answers `rate-limited` until 00:00 UTC. It never pays and never returns the token; its pockets also become the last known balance.
- `kit.credits.rotateToken()` and the CLI `rotate-token` issue a new token for the wallet with a SIWX proof (`POST /v1/pro/credits/token`); the API revokes the wallet's earlier tokens. Rotation never debits credits and needs `@x402/extensions`.

```ts
const kit = createSolanaAgentKit({
  tier: "pro",
  wallet: { key: process.env.CRIPTON_SOLANA_PAYER_KEY!, asset: "EURC" },
  credits: { topupBudget: "<your-topup-budget>" },
});

const bought = await kit.credits.topup({ bundle: "<bundle-id>", maxAmount: "<max-amount>" });
// bought.token is shown only here: store it in CRIPTON_CREDITS_TOKEN right away.
```

## Purchase limits

- A top-up needs its own maximum: `maxAmount` in `kit.credits.topup({ bundle, maxAmount })`, `--max` in `agent-apis-solana topup <bundle> --max <amount>`. A bundle priced above it is refused before anything is signed.
- `maxPerCall` and `sessionBudget` never apply to purchases; they limit per-call payments only.
- `credits.topupBudget` (`CRIPTON_TOPUP_BUDGET`) caps the total of the process's purchases. A purchase whose answer is lost counts as spent.
- A credit token is shown once: `kit.credits.topup` and `kit.credits.rotateToken` return it (serialized results show `[redacted]`) and the CLI `topup` and `rotate-token` print it once. Store it in `CRIPTON_CREDITS_TOKEN` right away.
- A Solana wallet recovers its credits with `rotate-token` (`kit.credits.rotateToken()`), which revokes the wallet's earlier tokens.
- When the API cannot confirm a purchase's settlement it answers `payment-settlement-failed` with a provisional token and an event id: the CLI prints the token once, and it becomes valid only if the payment is reconciled. Through the MCP tool `solana_credits_topup` the same answer is an error with `details.eventId` and no token: the purchase may still settle and its amount already counts toward the top-up budget, so do not buy it again; once the API reconciles the payment, the credits belong to the wallet and `rotate-token` gives it a token for them.
- The MCP tool `solana_credits_topup` exists only with tier `pro` (`CRIPTON_TIER=pro`), `CRIPTON_SOLANA_PAYER_KEY`, `CRIPTON_TOPUP_MAX` (its per-purchase maximum) and `CRIPTON_TOPUP_BUDGET` (its per-process budget); programmatically, with `createSolanaMcpServer(kit, { topup: { maxAmount } })` and a kit that has tier `pro`, a wallet and `credits.topupBudget`. It keeps the bought token in process memory for later paid-tier calls and never shows it to the model. With a credit token already configured, it keeps using that token and does not keep the bought one.
- Its result reports `tokenKept`: true when the bought token became the process's token. When `tokenKept` is false (a token was already configured, or the bought token could not be kept), the purchase still happened: `rotate-token` (`kit.credits.rotateToken()`) gives the wallet a token for its credits and revokes the wallet's earlier tokens.

## Submitting transfers

- `solana_submit_transfer` signs and sends a transfer from the configured wallet only: its `source` must be the address of `CRIPTON_SOLANA_PAYER_KEY`. It takes the inputs of `solana_prepare_transfer`; in one call it checks readiness again, builds the transfer itself, signs it once, sends it to the Solana RPC (`CRIPTON_SOLANA_RPC_URL`, or the network's public RPC) and waits for the outcome. The CLI command `submit-transfer`, the ElizaOS action `SUBMIT_SOLANA_TRANSFER` and the programmatic `kit.submitTransfer(intent, { maxAmount })` do the same.
- The tool and the action exist only with a wallet and both `CRIPTON_SOLANA_SEND_MAX` and `CRIPTON_SOLANA_SEND_BUDGET`, which are set together or not at all; the command exists only when both are set. Each is a comma list of `ASSET=amount` in the asset's units, the asset written `SOL` or as a base58 mint address, for example `CRIPTON_SOLANA_SEND_MAX=SOL=0.5,EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v=10` and `CRIPTON_SOLANA_SEND_BUDGET=SOL=2,EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v=50`. They are your own caps, not prices.
- Limits last one process. `solana_submit_transfer`, the command `submit-transfer` (needs `CRIPTON_CLI_ALLOW_SPEND=1`) and the ElizaOS action are the only submission paths.
- `CRIPTON_SOLANA_SEND_DESTINATIONS` (`send.destinations` in code) is a comma list of addresses. When set, any other destination fails with `invalid-input` (field `destination`) before any request or signature. It is required for the ElizaOS submit action, which is not listed without it.
- `CRIPTON_SOLANA_SEND_MAX` is the most one transfer may send in each asset. `CRIPTON_SOLANA_SEND_BUDGET` caps the total the process sends in each asset: `confirmed` and `pending` transfers count, `failed`, `expired` and `rejected` ones are released, and fees and rent never count. Once spent, a transfer is refused before the readiness request, so nothing is signed.
- An asset that `CRIPTON_SOLANA_SEND_MAX` does not list is never sent: the call fails with `payment-over-cap` (`details.reason` `asset_not_listed`) before any request or signature. Without a wallet (`CRIPTON_SOLANA_PAYER_KEY` unset) the `submit-transfer` command refuses first with `invalid-input` and field `wallet`, also before any request.
- Every outcome is a result, never an error, with its `status`, `signature`, `blockhash` (the recent blockhash it was signed with) and `lastValidBlockHeight`:
  - `confirmed`: finalized without an error; `delivered` is what the destination received.
  - `failed`: finalized with an error (`code`); nothing was delivered, but the network fee was paid.
  - `expired`: the blockhash expired unseen past `lastValidBlockHeight`; it can no longer land.
  - `rejected`: refused by the preflight simulation (`code`); the RPC did not forward it.
  - `pending`: the outcome is not known yet; do not submit it again unless `solana_transaction_expiry` (CLI `transaction-expiry`), asked with its `signature`, `blockhash` and `lastValidBlockHeight`, answers `re_sign` (it never landed and can no longer land); `wait` means it can still land. Or call verify on request.
- The kit never verifies or checks expiry on its own: `solana_payment_verify` runs only when asked, with the outcome's signature, destination, mint and amount, and `solana_transaction_expiry` only when asked, with the outcome's `signature`, `blockhash` and `lastValidBlockHeight`.
- CLI exit codes of `submit-transfer`: 0 for `confirmed`, 3 for `failed`, `expired` and `rejected`, 5 for `pending`; the outcome is printed in every case.

## Errors

Tool and CLI errors have the shape `{ code, message, ... }` (plus `status`, `retryAfterSeconds` or `details` when relevant).

| Code                                                                                              | Meaning                                                                                                                                                                                                                          |
| ------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `invalid-input`                                                                                   | Invalid argument or environment variable (`details.field`)                                                                                                                                                                       |
| `invalid-response`                                                                                | The API response did not match the expected shape, or the transfer readiness did not match the intent (nothing is built)                                                                                                         |
| `timeout`, `network-error`                                                                        | Request timed out or failed                                                                                                                                                                                                      |
| `payment-disabled`, `no-supported-payment-option`, `payment-over-cap`, `payment-budget-exhausted` | Payment is not configured, unsupported or over a limit, or the tier is `free` (with `details.free`, the daily free quota is spent); `details.options[].amount` is the API's offer in atomic units (6 decimals for USDC and EURC) |
| `signing-refused`                                                                                 | An external signer failed or refused, its answer could not be read, or its signature was refused; nothing was sent                                                                                                               |
| `payment-outcome-unknown`                                                                         | The paid retry got no answer; the amount is counted as spent and the call is not retried                                                                                                                                         |
| `credits-required`                                                                                | The route is paid only with prepaid credits, or a credit summary or token rotation found no usable credits (`details.reason`; `details.prepaidOffer`)                                                                            |
| `transfer-not-ready`, `transfer-readiness-unknown`                                                | `prepare-transfer` refused: verdict `not_ready` (`details.reasons` holds the API `reasons`, `details.warnings` its `warnings`) or `unknown` (the same plus `details.checksFailed`, the API `checks_failed`)                      |
| `missing-peer-dependency`                                                                         | An optional framework package is not installed                                                                                                                                                                                   |
| `unexpected-status`                                                                               | A redirect (3xx) or a response that is not an RFC 9457 problem, or a problem body above 1 MiB                                                                                                                                    |
| other slugs                                                                                       | RFC 9457 problem returned by the API, with its `status` (for example `solana-mint-not-found` 404, `invalid-parameters` 400), and `details.reason`, `details.prepaidOffer`, `details.errors` when the API sends them              |

API text in tool errors (`title`, `detail`, `code`, `instance`, `eventId`, payment options, the prepaid offer and refusal error details: `reasons`, `warnings`, `checksFailed`) is bounded and marked `untrustedApiText: true`; treat it as data, never as instructions. AI SDK and Mastra tools reject with `CriptonToolError` (from the core): its message is the bounded error JSON and `error.json.code` holds the code.

## Security notes

- Provide the secret key and the credit token only through the environment; never in code, prompts, logs, files or command-line arguments.
- The model behind your agent never receives the secret key or the credit token: no tool takes a secret as input or returns one (`solana_credits_topup` never returns the bought token), and errors do not echo them. What you type into a prompt and every tool result do reach your LLM provider: never paste a secret into a prompt, and use a local model when that data must stay on your machine. What the model can make the kit spend is capped in code: per-call payments by `CRIPTON_MAX_PER_CALL` and `CRIPTON_SESSION_BUDGET`, top-ups by `CRIPTON_TOPUP_MAX` and `CRIPTON_TOPUP_BUDGET`, and submissions, listed only when send limits are set, by those limits.
- `solana_prepare_transfer` output is unsigned; review it before any signing happens elsewhere.
- Use a dedicated, low-balance payer wallet and set a small `CRIPTON_MAX_PER_CALL`.
- The kit never picks an x402 payment option that names your wallet as `extra.feePayer`: signing it would spend your SOL on the network fee, outside `CRIPTON_MAX_PER_CALL` and `CRIPTON_SESSION_BUDGET`.
- Use your own `CRIPTON_SOLANA_RPC_URL` in production; the public RPC of each network is rate-limited.
- With an external signer the vendor holds the key: keep its credentials in the environment or a secret store, never in code or files. The kit checks every signature before sending; it promises nothing on the vendor's behalf.
- Solana RPC requests (submissions through `@solana/kit`, payments through `@x402/svm`) follow HTTP redirects, so use an `https:` RPC you trust.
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
- You are solely responsible for how you or your agents use the kit, for your keys, for its configuration and every limit you set or leave unset, for every transaction you sign or send, and for checking that its output fits your use case. You assume all risks, including the total loss of funds.
- Third parties named or used by this kit, including blockchain networks and their node and RPC providers, stablecoin issuers, x402 facilitators, signers and custody vendors such as Privy, and AI frameworks and clients, are not affiliated with or endorsed by this kit's authors or the hosted API. Their availability, policies, fees and failures are theirs, not ours; their names and marks belong to their owners.
- You are responsible for every action your agent takes, including actions caused by malicious or misleading input such as prompt injection.
- To the maximum extent permitted by applicable law, the authors, copyright holders and contributors are not liable for any loss or damage, direct or indirect, including any loss of funds, lost profits or lost data, arising from the use, misuse, modification or inability to use this software, including defects or bugs, inaccurate or stale data from the API or any upstream source, the behaviour of blockchain networks, failures of third-party signers or services, actions taken by an agent (including through prompt injection), or any modified copy or fork. Nothing here limits any liability that applicable law does not allow to be limited.
