# Security policy

## Supported versions

Only the latest published version of each package (`@criptonlabs/agent-apis-core`, `@criptonlabs/agent-apis-xrpl`, `@criptonlabs/agent-apis-solana`) and the latest commit on `main` are supported. Every version from the second public release on carries npm provenance; check it with `npm audit signatures`.

## Reporting a vulnerability

Use GitHub private vulnerability reporting: open the repository's **Security** tab and choose **Report a vulnerability**. Do not open a public issue, pull request or discussion for a vulnerability.

Please include:

- The affected package and version or commit.
- A description of the issue and its impact.
- Steps to reproduce, ideally a minimal example.
- Any suggested fix or mitigation.

Never include real seeds, private keys or tokens in a report. Use throwaway testnet keys if a key is needed to reproduce.

## Scope

- This SDK: `@criptonlabs/agent-apis-core`, `@criptonlabs/agent-apis-xrpl` and `@criptonlabs/agent-apis-solana`, including the CLI, the MCP server and the framework adapters.
- Issues in the hosted Criptonlabs Agent APIs may also be reported through this channel.

## What to expect

Reports are reviewed on a best-effort basis; there are no fixed response or fix times. We aim to acknowledge a report, confirm or dismiss it, and tell you when a fix lands. Please allow time to fix an issue before disclosing it publicly.

## Safe harbor

We consider good-faith research on this SDK that follows this policy, avoids harm to others and stays within your own accounts and test funds to be authorized, and we will not pursue action against it. Research on the hosted API must also follow its Terms of Use (https://api.criptonlabs.com/terms): no load or denial-of-service testing, no attempts to bypass rate limits, quotas or payments, and no access to other users' data.

## Key handling for users

- Provide the payer secret only through the environment (`CRIPTON_XRPL_PAYER_SEED` or `CRIPTON_SOLANA_PAYER_KEY`), never in code, prompts, logs or command-line arguments; the CLIs refuse `--seed`, `--secret`, `--private-key`, `--key` and `--payer-key`.
- Use a dedicated payer wallet holding only what you are willing to spend.
- Always set `CRIPTON_MAX_PER_CALL` (mandatory to pay) and consider `CRIPTON_SESSION_BUDGET`.
- Prepared payments and transfers are unsigned; review them before signing elsewhere. The Solana kit refuses a transfer readiness that does not match the intent (`invalid-response`) instead of building from it.
- Limits last one process. A long-running entry built from the environment with per-call payment (MCP server, CLI `mcp`, ElizaOS plugins, AI SDK and Mastra tool sets) needs `CRIPTON_SESSION_BUDGET`; a CLI command that spends needs `CRIPTON_CLI_ALLOW_SPEND=1`.
- With an external signer (Privy or another custody vendor) the vendor holds the key. Keep its credentials in the environment or a secret store, and set its own policy as an extra layer. The kit checks every signature before sending, and a refused signature raises `CriptonSigningError` (`signing-refused`). External signers pay and sign sign-in proofs only; they make no submissions.
- For submissions, set the send limits (`CRIPTON_XRPL_SEND_MAX` and `CRIPTON_XRPL_SEND_BUDGET`, or the Solana pair) and a destination allowlist (`CRIPTON_XRPL_SEND_DESTINATIONS` or `CRIPTON_SOLANA_SEND_DESTINATIONS`; required for the ElizaOS submit action). The XRPL network fee is capped by `CRIPTON_XRPL_SEND_MAX_FEE_DROPS` (default 2 XRP). The XRPL payment fee (per-call payments and top-ups) is capped separately by `wallet.maxFeeDrops` (`CRIPTON_XRPL_PAY_MAX_FEE_DROPS`, default 10000 drops): a payment above it is refused with `fee-over-cap` and nothing is signed.
- Residual risk: Solana RPC requests (submissions through `@solana/kit`, payments through `@x402/svm`) follow HTTP redirects, so use an `https:` RPC you trust.
- Cleartext API, RPC and node URLs are refused, except for `localhost`, `127.0.0.1` and `[::1]`. XRPL node URLs must be `wss:` (`ws:` only on those local hosts). A custom `transport` should not follow redirects: the kit sends `redirect: "manual"`.
- If a seed or key may have leaked, move the funds and stop using that wallet.
