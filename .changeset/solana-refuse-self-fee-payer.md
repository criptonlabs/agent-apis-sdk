---
"@criptonlabs/agent-apis-solana": patch
---

The Solana kit now refuses payment options that name the paying wallet as `extra.feePayer`: it never picks one, so an x402 payment never spends the wallet's SOL on the network fee. `selectSolanaOption` takes the wallet address as an optional fourth argument for this check.
