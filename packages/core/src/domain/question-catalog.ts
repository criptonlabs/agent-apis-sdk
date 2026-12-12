/**
 * Why the loader returned no served catalog (or why a refresh failed): a fixed value, never text
 * from the server. Transport reasons first, then the envelope and key checks, the schema, expiry
 * and rollback.
 */
export type CatalogFallbackReason =
  | "network"
  | "status"
  | "too-large"
  | "envelope"
  | "unknown-key"
  | "signature"
  | "schema"
  | "expired"
  | "rollback";

/** A catalog text in English and Spanish. */
export interface LocalizedText {
  readonly en: string;
  readonly es: string;
}
/** A list of catalog texts in English and Spanish; the two lists may differ in length. */
export interface LocalizedList {
  readonly en: readonly string[];
  readonly es: readonly string[];
}
/** The closed list of input kinds of `question-catalog/1`; values are checked by the consumer. */
export type QuestionInputKind =
  | "xrpl-address"
  | "solana-address"
  | "xrpl-asset"
  | "xrpl-asset-or-mpt"
  | "solana-mint"
  | "solana-mint-or-sol"
  | "xrpl-currency"
  | "decimal"
  | "digits"
  | "integer"
  | "boolean"
  | "hex64"
  | "hex48"
  | "base58-signature"
  | "base58-32"
  | "word";
/** The closed list of agent profiles a question type can belong to. */
export type QuestionProfileId =
  | "general"
  | "analyst"
  | "market"
  | "payments"
  | "stablecoins"
  | "operations"
  | "verification";
/** One named input a question type asks for, with its kind and whether it is required. */
export interface QuestionInput {
  readonly name: string;
  readonly kind: QuestionInputKind;
  readonly required: boolean;
  readonly description: LocalizedText;
}
/** Names of declared inputs the consumer converts to numbers, lists, booleans or blockhashes. */
export interface QuestionConversions {
  readonly numbers?: readonly string[];
  readonly lists?: readonly string[];
  readonly booleans?: readonly string[];
  readonly blockhashes?: readonly string[];
}
/** One question type: its texts, topic, profiles and inputs, and the tool that answers it. */
export interface QuestionType {
  readonly id: string;
  readonly network: "xrpl" | "solana";
  readonly topic: string;
  readonly profiles: readonly QuestionProfileId[];
  readonly title: LocalizedText;
  readonly examples: LocalizedList;
  readonly keywords: LocalizedList;
  readonly tool: string;
  readonly inputs: readonly QuestionInput[];
  readonly conversions?: QuestionConversions;
  readonly fields: readonly string[];
}
/** A topic that groups question types. */
export interface QuestionTopic {
  readonly id: string;
  readonly title: LocalizedText;
}
/**
 * A verified `question-catalog/1` document: signed with a pinned key, valid against the API's
 * schema, unexpired and not rolled back.
 */
export interface QuestionCatalog {
  readonly schema: "question-catalog/1";
  readonly version: number;
  readonly issued_at: string;
  readonly expires_at: string;
  readonly topics: readonly QuestionTopic[];
  readonly types: readonly QuestionType[];
}
/**
 * What `loadQuestionCatalog` returns: the catalog served now, the verified cached one (with the
 * reason the refresh failed, or `null` after a 304), or a fallback reason. Catalogs are already
 * filtered to the known tools; `skipped` lists the ids of the dropped types.
 */
export type QuestionCatalogResult =
  | {
      readonly source: "served";
      readonly catalog: QuestionCatalog;
      readonly skipped: readonly string[];
    }
  | {
      readonly source: "cache";
      readonly catalog: QuestionCatalog;
      readonly skipped: readonly string[];
      readonly refreshFailure: CatalogFallbackReason | null;
    }
  | { readonly source: "fallback"; readonly reason: CatalogFallbackReason };
export interface CatalogCandidate {
  readonly catalog: QuestionCatalog;
  readonly payload: Uint8Array;
}
export interface FreshnessPolicy {
  readonly nowMs: number;
  readonly floor: number;
  readonly cached: CatalogCandidate | null;
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function isExpired(candidate: CatalogCandidate, nowMs: number): boolean {
  if (!Number.isFinite(nowMs)) return true;
  const expiresAtMs = Date.parse(candidate.catalog.expires_at);
  // Positive test: a NaN on either side is not fresh (fail closed).
  return !(nowMs < expiresAtMs);
}

function isRollback(candidate: CatalogCandidate, policy: FreshnessPolicy): boolean {
  const { version } = candidate.catalog;
  if (!Number.isFinite(policy.floor)) return true;
  if (!Number.isSafeInteger(version)) return true;
  if (!(version >= policy.floor)) return true;
  const { cached } = policy;
  if (cached === null) return false;
  if (!Number.isSafeInteger(cached.catalog.version)) return true;
  if (!(version >= cached.catalog.version)) return true;
  if (version > cached.catalog.version) return false;
  return !sameBytes(candidate.payload, cached.payload);
}

/** `expired`, `rollback` or null when fresh. Pure; expiry first; `NaN` inputs are never fresh. */
export function freshnessProblem(
  candidate: CatalogCandidate,
  policy: FreshnessPolicy,
): "expired" | "rollback" | null {
  if (isExpired(candidate, policy.nowMs)) return "expired";
  if (isRollback(candidate, policy)) return "rollback";
  return null;
}

/** Types whose tool is not known are dropped, in order; their ids are returned. Pure. */
export function filterByTools(
  catalog: QuestionCatalog,
  knownTools: ReadonlySet<string>,
): { readonly catalog: QuestionCatalog; readonly skipped: readonly string[] } {
  const kept = catalog.types.filter((type) => knownTools.has(type.tool));
  const skipped = catalog.types.filter((type) => !knownTools.has(type.tool)).map((t) => t.id);
  return { catalog: { ...catalog, types: kept }, skipped };
}
