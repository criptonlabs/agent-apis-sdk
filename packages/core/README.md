# @criptonlabs/agent-apis-core

[![npm](https://img.shields.io/npm/v/@criptonlabs/agent-apis-core?style=flat-square&logo=npm&logoColor=white&label=npm)](https://www.npmjs.com/package/@criptonlabs/agent-apis-core)
[![CI](https://img.shields.io/github/actions/workflow/status/criptonlabs/agent-apis-sdk/ci.yml?branch=main&style=flat-square&logo=githubactions&logoColor=white&label=CI)](https://github.com/criptonlabs/agent-apis-sdk/actions/workflows/ci.yml)
[![license](https://img.shields.io/github/license/criptonlabs/agent-apis-sdk?style=flat-square&color=blue)](https://github.com/criptonlabs/agent-apis-sdk/blob/main/LICENSE)
[![node](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2Fcriptonlabs%2Fagent-apis-sdk%2Fmain%2Fpackages%2Fcore%2Fpackage.json&query=%24.engines.node&label=node&style=flat-square&logo=nodedotjs&logoColor=white&color=5FA04E)](https://nodejs.org)
[![types](https://img.shields.io/badge/types-included-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://github.com/criptonlabs/agent-apis-sdk/tree/main/packages/core)

Network-independent core for the typed clients of the hosted Criptonlabs Agent APIs (https://api.criptonlabs.com).

## Who it is for

Authors of network kits. End users who want tools for a specific network should install a kit instead: `@criptonlabs/agent-apis-xrpl` (XRP Ledger) or `@criptonlabs/agent-apis-solana` (Solana).

## Status

Published on npm (0.x: interfaces may still change between minor versions). Kit authors install it with `pnpm add @criptonlabs/agent-apis-core`. Versions and release notes are in [CHANGELOG.md](CHANGELOG.md).

## API surface

| Area               | Exports                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| HTTP client        | `ApiClient` (free and pro route namespaces, response validation, `meta`, timeouts, `priceOf`, `spent`); types `RouteCall`, `KitConfig` (with `onApiCall`), `KitResponse`, `ApiCall`, `ApiCallCost`, `Transport`                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Price index        | `PriceIndex` (`paymentsMode`, `routes`, and the optional `assets`, `xrpl` and `bundles`), `PriceIndexEntry`, `PriceIndexAsset`, `PriceIndexXrplAsset`, `PriceIndexXrplRail`, `PriceIndexBundle`; the optional members are absent when the API does not send them, and entries that cannot be read are left out; `assets` lists the Solana settlement assets with their mint, `xrpl` is the XRPL rail (network and assets), `bundles` the top-ups on sale; in a bundle, `paid` is the top-up's amount in its denomination and `creditedUnits` is consumption units, never money; buy a top-up with `credits.topup`, which enforces `maxAmount` (the `topup` URLs are information only) |
| Network descriptor | `NetworkDescriptor` (`network`, `productToken`, `routeTimeoutsMs?`); each kit supplies its own                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| x402 payer         | `X402Payer` contract (`selectOption`, `createPaymentHeaders`, optional `decimalAmount(option)`: the option's amount in decimal asset units; absent means the offered amount already is decimal; optional `exclusive(task)`: runs signing and the paid retry one payment at a time, absent means payments may overlap), `PaymentConfig` (`maxPerCall`, `sessionBudget?`: a decimal string or a shared budget), `PaymentReceipt`, `PaymentOption`; `createSharedSessionBudget(limit)` and the type `SharedSessionBudget` (`limit`, `spent()`): one session budget shared by several clients                                                                                             |
| Errors             | `CriptonKitError` and `CriptonValidationError`, `CriptonProblemError`, `CriptonPaymentError`, `CriptonRefusalError`, `CriptonSigningError` (`signing-refused`), `CriptonNetworkError`, `CriptonResponseError`, `MissingPeerDependencyError`; `KitErrorJson`, `PrepaidSignals`, `ProblemFieldError`, `PrepaidOffer`, `PrepaidBundle`                                                                                                                                                                                                                                                                                                                                                   |
| Money helpers      | `add`, `sub`, `cmp`, `isDecimal`, `assertDecimal`, `maxDecimals`, `mulPow10`, `divPow10`, `addPercentFloor` (decimal strings, never floats)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Environment        | `readCommonEnv`, `buildPaymentConfig`, `assertSecureUrl`, `assertLongRunningBudget`, `destinationListOf`, `boundedApiText`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Tools              | `ToolDefinition`, `ToolAnnotations`, `CriptonToolError` (AI SDK and Mastra rejection); `loadPeer`, `PeerImporter`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Adapters           | `createMcpServer`, `startMcpServer` (`/mcp`); `toAiSdkTools` (`/ai-sdk`); `toMastraTools` (`/mastra`); `toElizaResult`, `extractElizaFields` and the structural `Eliza*Like` types (`/eliza`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| CLI runner         | `runCli`, `exitCodeFor`, `cliSpendAllowed`, `CLI_SPEND_VARIABLE`, `CliCommand` (`spends` marks a command that spends funds), `CliIo` (`/cli`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |

Entry points: `@criptonlabs/agent-apis-core` (also re-exports every symbol above), `/mcp`, `/ai-sdk`, `/mastra`, `/eliza`, `/cli`, `/catalog`.

The framework packages (`@modelcontextprotocol/server`, `ai`, `@mastra/core`, `@elizaos/core`) are optional peer dependencies; install only the one you use. A missing one raises `MissingPeerDependencyError` when its adapter loads it (MCP, Mastra).

## Configuration

Read by `readCommonEnv`:

| Variable                       | Default                       | Meaning                                                                                                                                      |
| ------------------------------ | ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `CRIPTON_API_URL`              | `https://api.criptonlabs.com` | API base URL; `https:` (`http:` only for `localhost`, `127.0.0.1` and `[::1]`).                                                              |
| `CRIPTON_TIER`                 | `free`                        | `free` or `pro`.                                                                                                                             |
| `CRIPTON_MAX_PER_CALL`         | unset                         | Per-call spend cap, decimal string. Mandatory to pay, with tier `pro`.                                                                       |
| `CRIPTON_SESSION_BUDGET`       | unset                         | Total spend cap for the session, decimal string. Required for long-running entries built from the environment with per-call payment.         |
| `CRIPTON_PAY_AFTER_FREE_QUOTA` | `off`                         | `on`: on the free tier, pay per call once the daily free quota is spent, within the same limits. Needs the payer and `CRIPTON_MAX_PER_CALL`. |
| `CRIPTON_CREDITS_TOKEN`        | unset                         | Prepaid credit token (`clc_...`). Needs tier `pro`; an invalid value fails without echoing it.                                               |
| `CRIPTON_TOPUP_MAX`            | unset                         | Per-purchase cap for credit top-ups, decimal string. Set together with `CRIPTON_TOPUP_BUDGET`.                                               |
| `CRIPTON_TOPUP_BUDGET`         | unset                         | Cap on a process's credit top-ups, decimal string. Set together with `CRIPTON_TOPUP_MAX`.                                                    |

Network-specific variables (payer seed and so on) are defined by each kit.

## Transport

Redirects are never followed: a 3xx answers `CriptonProblemError` with code `unexpected-status`. API response bodies are limited to 1 MiB: a larger data body answers `invalid-response`, a larger problem body `unexpected-status`. A custom `Transport` should not follow redirects either.

`KitConfig.onApiCall` reports every data request when it ends, before the caller gets the data or the error: one `ApiCall` with `path` (the URL path, without origin or query), `ok` (whether the caller gets data) and `cost`. A payment challenge and the request that answers it are one call. Price lookups, top-ups, token rotation and credit summaries are not reported. It is not awaited and its failures (a throw or a rejected promise) are ignored; it receives a copy, so changing it changes nothing.

`cost` is one of four kinds:

- `none`: nothing was charged: nothing that can cost was sent, or the API refused it.
- `payment`: a signed payment settled; `receipt` is its receipt, whatever happened to the data.
- `credits`: the request used prepaid credits; `remaining` is the balance left per denomination, not what the call cost. Compare two balances to get the cost.
- `unknown`: something that can cost was sent and its outcome is not certain (no answer, a server error, a missing or malformed receipt or balance). `unknown` does not mean free.

```ts
const client = new ApiClient(descriptor, {
  onApiCall: ({ path, ok, cost }) => console.log(path, ok, cost.kind),
});
```

## Spend limits

Payment is opt-in. Without tier `pro`, a payer and `maxPerCall` the client never pays a data request: on the free tier a 402 raises `payment-disabled` and nothing is signed, unless `payment.afterFreeQuota` is `true` (see [Spent free quota](#spent-free-quota)). Top-ups have their own maximum and work on any tier. It refuses a call whose price exceeds `maxPerCall` or would exceed `sessionBudget`. The price compared is the amount the API offers, which is the gross price (VAT included when the API quotes it). Prices are read from the API at runtime and are never stored in the package. `maxPerCall` and `sessionBudget` (a decimal string or a shared session budget) must be valid, checked when the client is created. An offered payment entry whose amount is not a positive decimal is skipped before the policy (another valid entry may still be chosen) and is never signed.

A session budget can be shared by several clients, for example an XRPL kit and a Solana kit of one agent. `createSharedSessionBudget(limit)` returns a `SharedSessionBudget`; give the same object as `payment.sessionBudget` of each client. Apps that depend on the kits import `createSharedSessionBudget` from a kit (`@criptonlabs/agent-apis-xrpl` or `@criptonlabs/agent-apis-solana`), so there is only one core copy. Before every per-call payment each client checks its own `maxPerCall` first, then the joint spend and reservations of all clients sharing the budget against `limit`. Amounts are compared in nominal asset units: 1 RLUSD = 1 USDC = 1 EURC, with no exchange rate. `budget.spent()` returns what every client sharing it has committed; `kit.spent()` stays the spend of that kit alone.

```ts
import { createSharedSessionBudget } from "@criptonlabs/agent-apis-xrpl"; // or "@criptonlabs/agent-apis-solana"

const budget = createSharedSessionBudget("2.50"); // joint limit, in decimal asset units
// KitConfig of each client: { wallet: payer, payment: { maxPerCall: "0.40", sessionBudget: budget } }
budget.spent(); // joint, e.g. "0.80"; one kit's own spend is kit.spent()
```

The signed retry waits at least 30 seconds, because the API answers only after settlement. If it fails without an answer (timeout or network error), the payment may have settled: the amount counts as spent, the call is never retried, and the client raises `CriptonPaymentError` with code `payment-outcome-unknown`.

If an external signer fails or refuses, its answer cannot be read, or its result fails the kit's checks, the client raises `CriptonSigningError` (code `signing-refused`; it carries no vendor text) and nothing is sent.

A signed per-call payment counts as spent unless the API definitively refuses it (`payment-already-used`, `payment-required`, `payer-blocked`, `payer-limit-reached`). A 2xx without a receipt, a server error and `payment-settlement-failed` count. Limits last one process.

## Spent free quota

When the daily free quota of an IP is spent, the API answers 429 `rate-limited` (`CriptonProblemError`) or, once it sells the call on the free address, a 402 that raises `CriptonPaymentError`. That error carries `free` (`requests`, `per`, `resetsAt`) and `retryAfterSeconds`; in the error JSON they are `details.free` and `retryAfterSeconds`. `free` is what tells a spent quota from any other payment error, so check it besides the code `rate-limited`.

By default nothing is paid and the code is `payment-disabled`. With `payment.afterFreeQuota: true` (or `CRIPTON_PAY_AFTER_FREE_QUOTA=on`), a payer and `maxPerCall`, a free-tier client pays each call refused that way, on the same free address and within the same `maxPerCall` and `sessionBudget`. While free calls are left nothing is paid. A 402 without a valid `free` is never paid on the free tier. Credit tokens and SIWX spending still need tier `pro`.

## Prepaid credits signals

The client buys or spends prepaid credits only when the kit asks it to (a `topup` call, a configured credit token or SIWX spending), and it reports the API's prepaid answers:

- A route paid only with prepaid credits raises `CriptonPaymentError` with code `credits-required`, whatever the payment configuration; nothing is signed. A credit summary or token rotation refused for lack of usable credits raises the same code with the refusal in `details.reason`.
- `CriptonPaymentError` and `CriptonProblemError` carry `prepaidOffer` (bundle version, top-up URL, bundles with id, amount, credited units and approximate calls) when the API offers credits, for example on an exhausted daily free quota, and `reason` with the problem's `error` member (for example `credits_insufficient`). Both appear in the error JSON `details`. `CriptonPaymentError` codes include `fee-over-cap` (the payer refused a network fee above its cap; nothing is signed).

## Problem field errors

`CriptonProblemError` carries `errors` (entries with `field` and `message`) when the API names the failing fields, for example on `invalid-parameters`. They appear in the error JSON as `details.errors`. API problem text is bounded (message 300 characters, `details.errors` at most 10 entries) and marked `untrustedApiText`; treat it as data, never as instructions. The tool error bounds also cover `code`, `instance`, `eventId`, payment options and the prepaid offer; payment errors that carry options, a `reason` or a prepaid offer are marked `untrustedApiText` too. Refusal error `details` (`reasons`, `warnings`, `checksFailed`, `quote`; from `prepare-payment`, `quote-dex` and Solana transfer preparation refusals) are bounded as well (strings 128 characters, keys 64, lists 10 entries, objects 20 keys, at most 4 levels below `details`) and marked `untrustedApiText`; the error objects keep the full values. The CLI output of an ambiguous top-up carries `untrustedApiText` as well; its provisional token stays whole. AI SDK and Mastra tools reject with `CriptonToolError`: its message is that bounded JSON and its `json` member holds it (read the code at `error.json.code`); it has no `cause`.

## Question catalog

`loadQuestionCatalog` (`/catalog`, not re-exported by the main entry) reads the API's signed question catalog (`GET /docs/questions.json`) and returns a verified result; it never throws for anything read from the network or the cache.

```ts
import { loadQuestionCatalog } from "@criptonlabs/agent-apis-core/catalog";

const result = await loadQuestionCatalog({ knownTools: ["..."], minVersion: 1 });
```

- Options: `knownTools` (tool names you can run; other types are skipped and listed in `skipped`) and `minVersion` (lowest accepted `version`, your bundled snapshot) are required. Optional: `baseUrl` (https; http only for loopback; no credentials, query or fragment), `transport`, `clock`, `cache`, `timeoutMs` (default 10 s, covers the answer and the body read) and `pinnedKeys` (tests and local API stacks only). A bad option rejects with `CriptonValidationError` before any request.
- Result: `source: "served"` (a fresh, verified answer), `"cache"` (the verified cache, with `refreshFailure` null after a 304 or the reason the refresh failed) or `"fallback"` with a `reason`: `network`, `status`, `too-large`, `envelope`, `unknown-key`, `signature`, `schema`, `expired` or `rollback`. On a fallback use your bundled snapshot.
- Fail closed: the catalog is a flattened JSON ES256 JWS checked against public keys pinned in the package (`QUESTION_CATALOG_KEYS`, never fetched, never read from the environment), then against its schema, its expiry and the version floor. A version below the cached one, or the same version with other bytes, is a `rollback`. No credential header is sent, redirects are not followed, the body is limited to 1 MiB, and no server text reaches the result.
- Cache: an optional `CatalogCache` (`read`, `write`). Both calls must settle; use one loader at a time per cache. What it returns is never trusted: the stored JWS is verified again on every read, and a cache write failure is ignored.
- A custom `Transport` must honor `init.signal`: the loader's timeout (and the API client's) is applied through it and cannot take effect otherwise.
- Key rotation is the operator's manual decision, with no fixed wait: the package pins the current key and the next one (`kid` `lkJ90lr30PmJwVAMYqZX-0hHpNYTEfX_mRgAqSUDdxQ` and `HFECp1sBM3PmbcAEVppHkPAoE3A4KoEBLZZin1u8BC0`), and a new release is the only way to change them.

## CLI

`runCli` refuses secrets passed as arguments: `--seed`, `--secret`, `--private-key`, `--key` and `--payer-key` (also in the `--flag=value` form) fail with exit code 2. Supply secrets only through the environment. Commands that spend funds need `CRIPTON_CLI_ALLOW_SPEND=1`.

## Building a kit

A kit supplies a network descriptor, the route operations with their response schemas and, optionally, an x402 payer; the core does HTTP, problem errors, payment and limits.

```ts
import { ApiClient, type X402Payer } from "@criptonlabs/agent-apis-core";
import { z } from "zod";

const api = new ApiClient(
  { network: "mynet", productToken: "my-kit/0.1.0" }, // calls /v1/mynet/* (or /v1/pro/mynet/*)
  { tier: "free" },
);
const slot = await api.request({
  route: "slot/latest",
  schema: z.object({ slot: z.number(), meta: z.object({ stale: z.boolean() }) }),
});
```

A payer implements `X402Payer`: `selectOption` picks one of the API's options (or `null`), `createPaymentHeaders` signs it, and `decimalAmount` converts an atomic offer to decimal units so `maxPerCall` and `sessionBudget` compare like for like. A payer whose payments must not overlap defines `exclusive(task)`: the client runs signing and the paid retry of every payment (per call or top-up) inside it, so the next payment starts only after the previous paid retry answers, fails or gets no answer, or its signing fails. If `exclusive` rejects before running the task (for example with `CriptonPaymentError` code `payment-busy`), the call raises that error and nothing is signed or counted. See `packages/xrpl` and `packages/solana` for complete kits.

## Network-specific code

None. The core contains no routes, assets or tool names of any ledger.

## License

Apache License 2.0, see [LICENSE](LICENSE) and [NOTICE](NOTICE). Names, logos and the Orbi character are not licensed under Apache 2.0; see the [trademark policy](https://github.com/criptonlabs/agent-apis-sdk/blob/main/TRADEMARKS.md).

## Disclaimer

This package is free, open-source software released under the Apache License 2.0. It is not a product or service for sale: nobody is charged for downloading, installing or using it, and nobody is required to use it.

- The only charges that exist are made by the hosted Criptonlabs Agent APIs for their paid calls, and only when you configure payment yourself. Any payment is between you and the API, under the conditions the API publishes in its [Terms of Use](https://api.criptonlabs.com/terms); this kit is designed to sign only the payments you authorize, within the limits you set, but it cannot guarantee that it does so in every case.
- The software is experimental and provided "as is" and "as available", without warranty of any kind, as stated in sections 7 and 8 of the `LICENSE`. API data and tool output, including prices, fees, liquidity, slippage, verdicts, scores and readiness checks, are estimates derived from on-chain and third-party data and may be inaccurate, incomplete, stale, delayed or unavailable; check `meta.stale` and verify independently before relying on them.
- Nothing in this kit or its output is financial, investment, legal, tax or accounting advice, a recommendation to buy, sell or hold any asset, or an offer or solicitation to buy or sell any asset. Where a tool description names a decision (for example trading, holding or providing liquidity), it says what the data is about, not what you should do; any decision is yours alone.
- You are solely responsible for how you or your agents use the kit, for your keys and seeds, for its configuration and every limit you set or leave unset, for every transaction you sign or submit, and for checking that its output fits your use case. You assume all risks, including the total loss of funds.
- Third parties named or used by this kit, including blockchain networks and their node and RPC providers, stablecoin issuers, x402 facilitators, signers and custody vendors such as Privy, and AI frameworks and clients, are not affiliated with or endorsed by this kit's authors or the hosted API. Their availability, policies, fees and failures are theirs, not ours; their names and marks belong to their owners.
- You are responsible for every action your agent takes, including actions caused by malicious or misleading input such as prompt injection.
- To the maximum extent permitted by applicable law, the authors, copyright holders and contributors are not liable for any loss or damage, direct or indirect, including any loss of funds, lost profits or lost data, arising from the use, misuse, modification or inability to use this software, including defects or bugs, inaccurate or stale data from the API or any upstream source, the behaviour of blockchain networks, failures of third-party signers or services, actions taken by an agent (including through prompt injection), or any modified copy or fork. Nothing here limits any liability that applicable law does not allow to be limited.
