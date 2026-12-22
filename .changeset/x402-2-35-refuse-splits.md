---
"@criptonlabs/agent-apis-core": patch
"@criptonlabs/agent-apis-xrpl": patch
"@criptonlabs/agent-apis-solana": patch
---

The `@x402/*` packages move to 2.35. The Solana kit now refuses payment options that split the amount between several recipients (`extra.splits`): it never picks one, so a payment only ever reaches the option's `payTo`.
