---
"@criptonlabs/agent-apis-core": minor
"@criptonlabs/agent-apis-xrpl": minor
"@criptonlabs/agent-apis-solana": minor
---

New `onApiCall` option reports every data request when it ends, with its path, whether it returned data and its cost (`none`, `payment` with the receipt, `credits` with the balance left, or `unknown` when the cost is not certain). `createCriptonXrplTools` and `createCriptonSolanaTools` take `{ onApiCall }` as their second argument, and their entries now export the type `AiSdkTool`.
