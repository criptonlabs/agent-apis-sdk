---
"@criptonlabs/agent-apis-core": minor
"@criptonlabs/agent-apis-xrpl": minor
"@criptonlabs/agent-apis-solana": minor
---

The kits are ready for the API's new answer to a spent daily free quota: a 402 on the free address in place of the 429 `rate-limited`.

- `CriptonPaymentError` carries `free` (`requests`, `per`, `resetsAt`) and `retryAfterSeconds`; `CriptonProblemError` carries `free` too. Tool and CLI errors show them. If you watch for `rate-limited`, also check `details.free`.
- New option, off by default: `payment.afterFreeQuota` (`CRIPTON_PAY_AFTER_FREE_QUOTA=on`) pays the calls refused because the quota is spent, within `maxPerCall` and `sessionBudget`. Without it a free-tier kit still pays no data request.
