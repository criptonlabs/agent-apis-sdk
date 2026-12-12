---
"@criptonlabs/agent-apis-core": minor
"@criptonlabs/agent-apis-xrpl": minor
"@criptonlabs/agent-apis-solana": minor
---

Require Node.js 24 or newer: `engines.node` is now `>=24.0.0` (was `>=22.18.0`) in the core and both kits. CI already runs only Node 24, and Node 22 reaches end of life on 2027-04-30. Installs on Node 22 now get an engines warning, or an error with `engine-strict`.
