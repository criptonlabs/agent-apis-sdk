---
"@criptonlabs/agent-apis-core": minor
---

Add the signed question catalog loader at `@criptonlabs/agent-apis-core/catalog`. `loadQuestionCatalog` fetches `GET /docs/questions.json`, verifies its ES256 JWS against the two catalog keys pinned in code (`QUESTION_CATALOG_KEYS`), checks the API's catalog schema, expiry and an anti-rollback floor, and keeps only the question types whose tool the caller knows. It never throws for anything read from the network or the cache: it returns the served catalog, a verified cached copy, or a fallback with one of nine fixed reasons. Options are validated up front. The cache is a port the caller supplies and is re-verified on every read.
