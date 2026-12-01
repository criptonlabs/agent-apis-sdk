---
"@criptonlabs/agent-apis-core": minor
"@criptonlabs/agent-apis-xrpl": patch
"@criptonlabs/agent-apis-solana": patch
---

Send limits given in code are now checked when the kit is created. Core: new `sendLimitsOf` checks a send limit record given in code with the rules of a send limit list, and the CLI helpers `optionText`, `optionNumber` and `withoutUndefined` are exported from `@criptonlabs/agent-apis-core/cli`. XRPL: an invalid programmatic `send` record (`send.max` or `send.budget`) now fails when the kit is created, naming the field, instead of at the first submission; a budget keyed in another accepted form of the same asset now counts that asset instead of refusing it as `asset_not_listed`, and `kit.send.max()` returns the normalized keys; the submit tool, command and action refuse a missing wallet before looking the asset up in the send maxima; opening and closing the node connection are bounded by the submission deadline. Solana: an invalid programmatic `send` record now fails when the kit is created, naming the field, and the submit tool, command and action refuse a missing wallet first.
