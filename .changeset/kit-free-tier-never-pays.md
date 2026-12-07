---
"@criptonlabs/agent-apis-core": patch
"@criptonlabs/agent-apis-xrpl": patch
"@criptonlabs/agent-apis-solana": patch
---

The free tier never pays a data request. With a payer and `maxPerCall` configured but tier `free` (the default), a 402 on a free route was paid within the limits; it now raises `payment-disabled` and nothing is signed. Per-call payment needs tier `pro`, as documented. Top-ups are unchanged.
