---
"@criptonlabs/agent-apis-core": patch
"@criptonlabs/agent-apis-xrpl": patch
"@criptonlabs/agent-apis-solana": patch
---

Add the `bundles` CLI command to both kits: it lists the prepaid credit bundles on sale (id, denomination, paid, creditedUnits) from the API's free price index, needs no secret and never pays. When nothing is on sale it prints `onSale` false with a note and exits 0. The core exports `bundlesCommand` from `@criptonlabs/agent-apis-core/cli`.
