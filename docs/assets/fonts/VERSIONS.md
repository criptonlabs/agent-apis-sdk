# Brand fonts

Variable `woff2` files byte-identical to the files of those npm tarballs (`npm pack`), with no modification; the SHA-256 column is the proof.
Only `schibsted-grotesk` is preloaded.
Update only deliberately: replace the file, update this table, and run the hash test
(`test/unit/ui/brand-fonts.test.ts`), which recomputes every SHA-256.

| File                                      | Package                                | Version | Source                                                                                                                                            | SHA-256                                                          | License                                     |
| ----------------------------------------- | -------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- | ------------------------------------------- |
| schibsted-grotesk-latin-wght-normal.woff2 | @fontsource-variable/schibsted-grotesk | 5.3.0   | https://registry.npmjs.org/@fontsource-variable/schibsted-grotesk/-/schibsted-grotesk-5.3.0.tgz (files/schibsted-grotesk-latin-wght-normal.woff2) | 4c8b93f431d462c696e12b9d6a033feb3394d36e66e781357c496b95d8a75e05 | SIL OFL 1.1 (LICENSE-schibsted-grotesk.txt) |
| martian-mono-latin-wdth-normal.woff2      | @fontsource-variable/martian-mono      | 5.3.0   | https://registry.npmjs.org/@fontsource-variable/martian-mono/-/martian-mono-5.3.0.tgz (files/martian-mono-latin-wdth-normal.woff2)                | f9c1655c2c9d1ed5bb8b301a57d1169a1123ffef1a588dc50a7a487810f7d732 | SIL OFL 1.1 (LICENSE-martian-mono.txt)      |
