---
"@criptonlabs/agent-apis-core": minor
"@criptonlabs/agent-apis-xrpl": minor
"@criptonlabs/agent-apis-solana": minor
---

The kits can now deliver a payment from an intent, opt-in and capped. Core: per-asset send limit lists, a per-asset send budget, a submission guard that signs at most once and turns every outcome after signing into a result (an uncertain one is `pending` with its hash or signature, never re-signed), destructive annotations for signing tools, and CLI exit codes for submission outcomes. XRPL: `submitPayment`, the `xrpl_submit_payment` tool, the `submit-payment` command and the `SUBMIT_XRPL_PAYMENT` action run readiness, build, sign with the payer key, submit and confirm against the node; they exist only when `CRIPTON_XRPL_SEND_MAX` and `CRIPTON_XRPL_SEND_BUDGET` are both set. Solana: `submitTransfer`, the `solana_submit_transfer` tool, the `submit-transfer` command and the `SUBMIT_SOLANA_TRANSFER` action do the same under `CRIPTON_SOLANA_SEND_MAX` and `CRIPTON_SOLANA_SEND_BUDGET`. An asset without a listed maximum is never sent. Existing operations and outputs are unchanged, except that the ElizaOS plugin descriptions of both kits now mention the opt-in submission (and the submit tools ask for approval in the AI SDK and Mastra maps).
