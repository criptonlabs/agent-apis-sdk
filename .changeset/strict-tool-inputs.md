---
"@criptonlabs/agent-apis-xrpl": patch
"@criptonlabs/agent-apis-solana": patch
---

Every tool refuses an input with an unknown field and names it. Before, the field was dropped without a word: `xrpl_prepare_payment` and `xrpl_submit_payment` called with `destination_tag` instead of `destinationTag` made a payment with no destination tag. A caller that sends extra fields now gets an input validation error.
