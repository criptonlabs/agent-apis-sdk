---
"@criptonlabs/agent-apis-core": patch
"@criptonlabs/agent-apis-xrpl": patch
"@criptonlabs/agent-apis-solana": patch
---

`kit.prices()` now also returns the optional `assets` (Solana settlement assets with their mint), `xrpl` (the XRPL rail) and `bundles` (top-ups on sale) when the API sends them, and leaves out entries it cannot read. The new types `PriceIndexAsset`, `PriceIndexXrplAsset`, `PriceIndexXrplRail` and `PriceIndexBundle` are exported by the core and both kits, which now also export `PriceIndex` and `PriceIndexEntry`. The core's `ApiClient.priceIndex()` returns the new members.
