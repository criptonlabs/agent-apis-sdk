# @criptonlabs/agent-apis-solana

## 0.8.0

### Minor Changes

- The kits are ready for the API's new answer to a spent daily free quota: a 402 on the free address in place of the 429 `rate-limited`.

  - `CriptonPaymentError` carries `free` (`requests`, `per`, `resetsAt`) and `retryAfterSeconds`; `CriptonProblemError` carries `free` too. Tool and CLI errors show them. If you watch for `rate-limited`, also check `details.free`.
  - New option, off by default: `payment.afterFreeQuota` (`CRIPTON_PAY_AFTER_FREE_QUOTA=on`) pays the calls refused because the quota is spent, within `maxPerCall` and `sessionBudget`. Without it a free-tier kit still pays no data request.

### Patch Changes

- Updated dependencies
  - @criptonlabs/agent-apis-core@0.8.0

## 0.7.4

### Patch Changes

- The Solana kit now refuses payment options that name the paying wallet as `extra.feePayer`: it never picks one, so an x402 payment never spends the wallet's SOL on the network fee. `selectSolanaOption` takes the wallet address as an optional fourth argument for this check.

## 0.7.3

### Patch Changes

- CLI: a numeric option is decimal digits only. An empty `--destination-tag ""` was read as tag 0, `0x10` as 16 and `1e3` as 1000; they are now refused with `invalid-input` before any request.
- Every tool refuses an input with an unknown field and names it. Before, the field was dropped without a word: `xrpl_prepare_payment` and `xrpl_submit_payment` called with `destination_tag` instead of `destinationTag` made a payment with no destination tag. A caller that sends extra fields now gets an input validation error.
- Updated dependencies
  - @criptonlabs/agent-apis-core@0.7.3

## 0.7.2

### Patch Changes

- The `@x402/*` packages move to 2.35. The Solana kit now refuses payment options that split the amount between several recipients (`extra.splits`): it never picks one, so a payment only ever reaches the option's `payTo`.
- Updated dependencies
  - @criptonlabs/agent-apis-core@0.7.2

## 0.7.1

### Patch Changes

- The NOTICE shipped in every package now states that the names "Criptonlabs", "Criptonlabs Agent APIs" and "Orbi", the Criptonlabs logos, the Orbi character and the repository's image files are not licensed under the Apache License. TRADEMARKS.md lists the covered logos and artwork, including the Orbi drawings in the starter, and what forks must remove.
- Updated dependencies
  - @criptonlabs/agent-apis-core@0.7.1

## 0.7.0

### Minor Changes

- Require Node.js 24 or newer: `engines.node` is now `>=24.0.0` (was `>=22.18.0`) in the core and both kits. CI already runs only Node 24, and Node 22 reaches end of life on 2027-04-30. Installs on Node 22 now get an engines warning, or an error with `engine-strict`.

### Patch Changes

- Updated dependencies
  - @criptonlabs/agent-apis-core@0.7.0

## 0.6.3

### Patch Changes

- Add the `bundles` CLI command to both kits: it lists the prepaid credit bundles on sale (id, denomination, paid, creditedUnits) from the API's free price index, needs no secret and never pays. When nothing is on sale it prints `onSale` false with a note and exits 0. The core exports `bundlesCommand` from `@criptonlabs/agent-apis-core/cli`.
- Updated dependencies
  - @criptonlabs/agent-apis-core@0.6.3

## 0.6.2

### Patch Changes

- `kit.prices()` now also returns the optional `assets` (Solana settlement assets with their mint), `xrpl` (the XRPL rail) and `bundles` (top-ups on sale) when the API sends them, and leaves out entries it cannot read. The new types `PriceIndexAsset`, `PriceIndexXrplAsset`, `PriceIndexXrplRail` and `PriceIndexBundle` are exported by the core and both kits, which now also export `PriceIndex` and `PriceIndexEntry`. The core's `ApiClient.priceIndex()` returns the new members.
- Updated dependencies
  - @criptonlabs/agent-apis-core@0.6.2

## 0.6.1

### Patch Changes

- New `xrpl_health_history` tool returns the XRP Ledger network health history over a window of 1h, 24h or 7d. New `createSharedSessionBudget` lets several clients, for example an XRPL kit and a Solana kit, spend from one joint session budget counted in nominal asset units, and `createCriptonXrplTools` and `createCriptonSolanaTools` accept it as `{ sessionBudget }` in their second argument. Both kits re-export `createSharedSessionBudget` and the type `SharedSessionBudget`.
- Updated dependencies
  - @criptonlabs/agent-apis-core@0.6.1

## 0.6.0

### Minor Changes

- New `onApiCall` option reports every data request when it ends, with its path, whether it returned data and its cost (`none`, `payment` with the receipt, `credits` with the balance left, or `unknown` when the cost is not certain). `createCriptonXrplTools` and `createCriptonSolanaTools` take `{ onApiCall }` as their second argument, and their entries now export the type `AiSdkTool`.

### Patch Changes

- Updated dependencies
  - @criptonlabs/agent-apis-core@0.6.0

## 0.5.2

### Patch Changes

- The free tier never pays a data request. With a payer and `maxPerCall` configured but tier `free` (the default), a 402 on a free route was paid within the limits; it now raises `payment-disabled` and nothing is signed. Per-call payment needs tier `pro`, as documented. Top-ups are unchanged.
- Updated dependencies
  - @criptonlabs/agent-apis-core@0.5.2

## 0.5.1

### Patch Changes

- The README's security notes explain what the model behind an agent receives: no seed, key or credit token reaches it, prompts and tool results reach the LLM provider, and what it can make the kit spend stays within the kit's caps.

## 0.5.0

### Minor Changes

- First public release on npm. Typed client and agent tools for the Solana endpoints of the hosted Criptonlabs Agent APIs (https://api.criptonlabs.com), answering pre-transaction questions about transfers, tokens and network state before an agent builds or sends a transaction.

  - **Data tools**: latest slot, network health and health history, token data with the API's risk verdict (a heuristic, not a guarantee), and transfer readiness. Figures are estimates that may be stale or inaccurate; check `meta`.
  - **Decision tools**: address kind, stablecoin check, payment verification, fee readiness, token hygiene, x402 preflight, transaction expiry, and metrics on the fee regime and stablecoin supply. They pass the API's answer through, informing a decision without recommending any action. Verification, preflight and expiry checks run only when asked.
  - **Transfer preparation**: `solana_prepare_transfer` builds an unsigned SOL or SPL (Token and Token-2022) transfer after a readiness check and verifies the answer against your intent. It never signs or sends.
  - **x402 per-call payments**: the paid tier is charged per call in USDC or EURC, only when you opt in with a payer key and a mandatory `CRIPTON_MAX_PER_CALL`. Calls above `maxPerCall` or `sessionBudget` are refused before signing, and limits compare decimal amounts. Prices come from the API at runtime. Payments are signed as the highest Solana transaction version both the API's offer and the kit support (versions 0 and 1).
  - **Prepaid credits and SIWX**: paid-tier calls can spend a credit token (`CRIPTON_CREDITS_TOKEN`) or, with `CRIPTON_SOLANA_SIWX=on`, the wallet's credits through Sign-In-With-X. The kit reads the free credit summary (units, lots with expiry, recent use) and can rotate a wallet's token with `rotate-token`. Top-ups need their own `maxAmount` and budget, the token is shown once, and the opt-in `solana_credits_topup` tool exists only when its purchase limits are set.
  - **Submissions and send limits**: `solana_submit_transfer` signs and sends a transfer from the configured wallet, only when both `CRIPTON_SOLANA_SEND_MAX` and `CRIPTON_SOLANA_SEND_BUDGET` are set. It signs at most once and reports every outcome (`confirmed`, `failed`, `expired`, `rejected`, `pending`) as a result, with the blockhash it was signed with so a pending transfer can be checked with the expiry tool. An optional destination allowlist bounds each submission.
  - **External signers**: instead of a secret key, the wallet can take a Solana Kit partial transaction signer, for example one from a policy vendor such as Privy. The kit verifies its signature before sending. A signer wallet makes no submissions.
  - **Interfaces**: MCP server, Vercel AI SDK, Mastra and ElizaOS adapters, and the `agent-apis-solana` CLI. The framework packages are optional peer dependencies. The ElizaOS plugin works with `@elizaos/core` 1.7.2+ and 2.0.5+.
  - **Safety and limits**: payment is opt-in and never automatic. Keep the secret key and the credit token in the environment, never in code, prompts, logs, files or command-line arguments (the CLI rejects secrets passed as arguments). Redirects are never followed, and cleartext URLs are refused except for localhost. Limits last one process. Use a dedicated low-balance wallet and your own RPC in production. See the package README for the disclaimers.

### Patch Changes

- Updated dependencies
  - @criptonlabs/agent-apis-core@0.5.0
