---
"@criptonlabs/agent-apis-core": patch
"@criptonlabs/agent-apis-xrpl": patch
"@criptonlabs/agent-apis-solana": patch
---

CLI: a numeric option is decimal digits only. An empty `--destination-tag ""` was read as tag 0, `0x10` as 16 and `1e3` as 1000; they are now refused with `invalid-input` before any request.
