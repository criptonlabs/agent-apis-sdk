---
"@criptonlabs/agent-apis-xrpl": minor
"@criptonlabs/agent-apis-solana": minor
---

The kits cover the new API 0.27 routes. XRPL: 13 new operations, tools and CLI commands for address kind, stablecoin, MPT issuance, payment verify, x402 preflight, domain eligibility, account offers and commitments, metrics pressure, peg, FX basis, arbitrage and liquidity stress, with local input checks before any request. Solana: 6 new operations, tools and CLI commands for address kind, stablecoin, payment verify, fee readiness, token hygiene and x402 preflight, with local input checks; transfer readiness and preparation now refuse a `destination` equal to `source` and a SOL amount above the u64 maximum before any request (the API already answered 400). Payment verify and x402 preflight run only when called, never on their own.
