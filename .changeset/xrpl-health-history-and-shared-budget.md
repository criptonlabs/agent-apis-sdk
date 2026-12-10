---
"@criptonlabs/agent-apis-core": patch
"@criptonlabs/agent-apis-xrpl": patch
"@criptonlabs/agent-apis-solana": patch
---

New `xrpl_health_history` tool returns the XRP Ledger network health history over a window of 1h, 24h or 7d. New `createSharedSessionBudget` lets several clients, for example an XRPL kit and a Solana kit, spend from one joint session budget counted in nominal asset units, and `createCriptonXrplTools` and `createCriptonSolanaTools` accept it as `{ sessionBudget }` in their second argument. Both kits re-export `createSharedSessionBudget` and the type `SharedSessionBudget`.
