# @criptonlabs/agent-apis-core

## 0.8.0

### Minor Changes

- The kits are ready for the API's new answer to a spent daily free quota: a 402 on the free address in place of the 429 `rate-limited`.

  - `CriptonPaymentError` carries `free` (`requests`, `per`, `resetsAt`) and `retryAfterSeconds`; `CriptonProblemError` carries `free` too. Tool and CLI errors show them. If you watch for `rate-limited`, also check `details.free`.
  - New option, off by default: `payment.afterFreeQuota` (`CRIPTON_PAY_AFTER_FREE_QUOTA=on`) pays the calls refused because the quota is spent, within `maxPerCall` and `sessionBudget`. Without it a free-tier kit still pays no data request.

## 0.7.4

### Patch Changes

- The `timeoutMs` of the client now goes before a kit's own timeout for a route.

## 0.7.3

### Patch Changes

- CLI: a numeric option is decimal digits only. An empty `--destination-tag ""` was read as tag 0, `0x10` as 16 and `1e3` as 1000; they are now refused with `invalid-input` before any request.

## 0.7.2

### Patch Changes

- The `@x402/*` packages move to 2.35. The Solana kit now refuses payment options that split the amount between several recipients (`extra.splits`): it never picks one, so a payment only ever reaches the option's `payTo`.

## 0.7.1

### Patch Changes

- The NOTICE shipped in every package now states that the names "Criptonlabs", "Criptonlabs Agent APIs" and "Orbi", the Criptonlabs logos, the Orbi character and the repository's image files are not licensed under the Apache License. TRADEMARKS.md lists the covered logos and artwork, including the Orbi drawings in the starter, and what forks must remove.

## 0.7.0

### Minor Changes

- Require Node.js 24 or newer: `engines.node` is now `>=24.0.0` (was `>=22.18.0`) in the core and both kits. CI already runs only Node 24, and Node 22 reaches end of life on 2027-04-30. Installs on Node 22 now get an engines warning, or an error with `engine-strict`.
- Add the signed question catalog loader at `@criptonlabs/agent-apis-core/catalog`. `loadQuestionCatalog` fetches `GET /docs/questions.json`, verifies its ES256 JWS against the two catalog keys pinned in code (`QUESTION_CATALOG_KEYS`), checks the API's catalog schema, expiry and an anti-rollback floor, and keeps only the question types whose tool the caller knows. It never throws for anything read from the network or the cache: it returns the served catalog, a verified cached copy, or a fallback with one of nine fixed reasons. Options are validated up front. The cache is a port the caller supplies and is re-verified on every read.

## 0.6.3

### Patch Changes

- Add the `bundles` CLI command to both kits: it lists the prepaid credit bundles on sale (id, denomination, paid, creditedUnits) from the API's free price index, needs no secret and never pays. When nothing is on sale it prints `onSale` false with a note and exits 0. The core exports `bundlesCommand` from `@criptonlabs/agent-apis-core/cli`.

## 0.6.2

### Patch Changes

- `kit.prices()` now also returns the optional `assets` (Solana settlement assets with their mint), `xrpl` (the XRPL rail) and `bundles` (top-ups on sale) when the API sends them, and leaves out entries it cannot read. The new types `PriceIndexAsset`, `PriceIndexXrplAsset`, `PriceIndexXrplRail` and `PriceIndexBundle` are exported by the core and both kits, which now also export `PriceIndex` and `PriceIndexEntry`. The core's `ApiClient.priceIndex()` returns the new members.

## 0.6.1

### Patch Changes

- New `xrpl_health_history` tool returns the XRP Ledger network health history over a window of 1h, 24h or 7d. New `createSharedSessionBudget` lets several clients, for example an XRPL kit and a Solana kit, spend from one joint session budget counted in nominal asset units, and `createCriptonXrplTools` and `createCriptonSolanaTools` accept it as `{ sessionBudget }` in their second argument. Both kits re-export `createSharedSessionBudget` and the type `SharedSessionBudget`.

## 0.6.0

### Minor Changes

- New `onApiCall` option reports every data request when it ends, with its path, whether it returned data and its cost (`none`, `payment` with the receipt, `credits` with the balance left, or `unknown` when the cost is not certain). `createCriptonXrplTools` and `createCriptonSolanaTools` take `{ onApiCall }` as their second argument, and their entries now export the type `AiSdkTool`.

## 0.5.2

### Patch Changes

- The free tier never pays a data request. With a payer and `maxPerCall` configured but tier `free` (the default), a 402 on a free route was paid within the limits; it now raises `payment-disabled` and nothing is signed. Per-call payment needs tier `pro`, as documented. Top-ups are unchanged.

## 0.5.1

### Patch Changes

- The README's configuration table lists every variable `readCommonEnv` reads: `CRIPTON_CREDITS_TOKEN`, `CRIPTON_TOPUP_MAX` and `CRIPTON_TOPUP_BUDGET` were missing.

## 0.5.0

### Minor Changes

- First public release on npm. Network-independent core for the typed clients of the hosted Criptonlabs Agent APIs (https://api.criptonlabs.com), shared by the XRP Ledger and Solana kits and meant for authors of network kits.

  - **HTTP client**: `ApiClient` calls the free and pro route namespaces of a network, validates responses against the schemas a kit supplies, exposes the response `meta`, applies timeouts and reports `priceOf` and `spent`. Redirects are never followed, and API response bodies are limited to 1 MiB.
  - **x402 per-call payments**: payment is opt-in. The client never pays without a payer and a mandatory `maxPerCall`, and it refuses a call whose price exceeds `maxPerCall` or would exceed `sessionBudget`, before anything is signed. Prices are read from the API at runtime, and limits last one process. A paid retry that gets no answer counts as spent, is never retried and raises `payment-outcome-unknown`.
  - **Payer contract**: `X402Payer` lets a network supply its own payer, with optional decimal amount conversion so limits compare like for like and an optional `exclusive` section so payments of one wallet are signed one at a time.
  - **Prepaid credits**: paid calls spend credits only with a configured credit token or, when it is on, Sign-In-With-X; a bundle is bought only through `topup`, within its own `maxAmount` and the top-up budget. The client also reads the credit summary, rotates a wallet's tokens and reports the API's prepaid answers (`credits-required`, and the credit offer on errors such as an exhausted free quota).
  - **Submissions and send limits**: per-asset send maximum and budget lists, destination allowlists and a submission guard that signs at most once and reports every outcome after signing as a result; an uncertain outcome is `pending`, never signed again.
  - **External signers**: `CriptonSigningError` (`signing-refused`) reports a signer that failed or refused, whose answer could not be read, or whose result failed the kit's checks. Nothing is sent, and the error carries no vendor text.
  - **Errors**: typed errors for problems (RFC 9457), payments, refusals, signing, network and response failures. Problem field errors are carried in `details.errors`.
  - **Money helpers**: decimal-string arithmetic and checks, never floats.
  - **Interfaces**: adapters for MCP servers, the Vercel AI SDK, Mastra and ElizaOS, plus a CLI runner. The framework packages are optional peer dependencies, so you install only the one you use. Environment helpers read the common settings and require `CRIPTON_SESSION_BUDGET` for long-running entries that pay per call.
  - **Safety and limits**: secrets passed as CLI arguments are refused, commands that spend need `CRIPTON_CLI_ALLOW_SPEND=1`, and cleartext API URLs are refused except for localhost. API text in tool errors is bounded and marked `untrustedApiText`, so treat it as data, never as instructions. The core contains no routes, assets or tool names of any ledger. See the package README for the disclaimer.
