---
"@criptonlabs/agent-apis-xrpl": patch
---

`xrpl_payment_verify` now says that `not_found` is definitive only when `lastLedgerSequence` is the `LastLedgerSequence` signed in that transaction. Before, the text promised a definitive answer with any value. The payment verify also waits 15 seconds by default, since the API now searches the full ledger history.
