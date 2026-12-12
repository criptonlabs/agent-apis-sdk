import {
  type CatalogCandidate,
  type CatalogFallbackReason,
  type QuestionCatalogResult,
  filterByTools,
  freshnessProblem,
} from "../domain/question-catalog.js";
import type {
  CatalogCache,
  CatalogCacheEntry,
  CatalogParser,
  CatalogSource,
  CatalogVerifier,
  Clock,
} from "./ports.js";

export interface CatalogLoadDeps {
  readonly source: CatalogSource;
  readonly verifier: CatalogVerifier;
  readonly parser: CatalogParser;
  readonly clock: Clock;
  readonly cache: CatalogCache | null;
}

export interface CatalogLoadPolicy {
  readonly floor: number;
  readonly knownTools: ReadonlySet<string>;
}

/** The longest entity tag the loader sends or stores. */
const MAX_ENTITY_TAG_CHARS = 256;
/** RFC 9110 8.8.3 `entity-tag = [ weak ] opaque-tag`, `etagc` without `obs-text`, non-empty. */
const ENTITY_TAG = /^(?:W\/)?"[\x21\x23-\x7e]+"$/;

/**
 * The value when it is a valid entity tag (at most 256 characters, RFC 9110 8.8.3 without
 * `obs-text`), else null. Used for the cached `etag` and for the answer's `ETag` header alike.
 */
export function entityTagOrNull(value: unknown): string | null {
  if (typeof value !== "string" || value.length > MAX_ENTITY_TAG_CHARS) return null;
  return ENTITY_TAG.test(value) ? value : null;
}

type Acceptance =
  | { readonly kind: "accepted"; readonly candidate: CatalogCandidate }
  | {
      readonly kind: "refused";
      readonly reason: "envelope" | "unknown-key" | "signature" | "schema";
    };

/** A cache entry whose `jws` verified: a high-water mark, and a result only when `usable`. */
interface VerifiedCache {
  readonly candidate: CatalogCandidate;
  readonly etag: string | null;
  readonly usable: boolean;
}

type Refresh =
  | { readonly kind: "accepted"; readonly candidate: CatalogCandidate }
  | { readonly kind: "not-modified" }
  | { readonly kind: "failed"; readonly reason: CatalogFallbackReason };

/** Envelope, pinned key and signature, then the schema: the reason of the first miss. */
async function accept(deps: CatalogLoadDeps, jws: string): Promise<Acceptance> {
  const verification = await deps.verifier.verify(jws);
  if (verification.kind === "refused") return verification;
  const catalog = deps.parser.parse(verification.payload);
  if (catalog === null) return { kind: "refused", reason: "schema" };
  return { kind: "accepted", candidate: { catalog, payload: verification.payload } };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** The members the loader reads, taken inside the guard: a getter of caller code may throw. */
function entryMembers(entry: unknown): { readonly jws: unknown; readonly etag: unknown } | null {
  if (!isRecord(entry)) return null;
  return { jws: entry["jws"], etag: entry["etag"] };
}

/** Reads the entry once; a missing `read`, a throw, a rejection or garbage is no cache. */
function readEntry(
  cache: CatalogCache | null,
): Promise<{ readonly jws: unknown; readonly etag: unknown } | null> {
  if (cache === null) return Promise.resolve(null);
  return Promise.resolve()
    .then(() => cache.read())
    .then(entryMembers)
    .catch(() => null);
}

/** Unexpired and at or above the caller's floor, judged on its own (`cached: null`). */
function isUsable(candidate: CatalogCandidate, nowMs: number, floor: number): boolean {
  return freshnessProblem(candidate, { nowMs, floor, cached: null }) === null;
}

/** The verified cache entry, or null when there is none or it does not verify. */
async function verifiedCache(
  deps: CatalogLoadDeps,
  policy: CatalogLoadPolicy,
): Promise<VerifiedCache | null> {
  const entry = await readEntry(deps.cache);
  if (entry === null || typeof entry.jws !== "string") return null;
  const acceptance = await accept(deps, entry.jws);
  if (acceptance.kind === "refused") return null;
  const { candidate } = acceptance;
  const usable = isUsable(candidate, deps.clock.nowMs(), policy.floor);
  return { candidate, etag: entityTagOrNull(entry.etag), usable };
}

/** Awaited so the next load sees it; its failure is ignored (D6). */
async function writeEntry(cache: CatalogCache | null, entry: CatalogCacheEntry): Promise<void> {
  if (cache === null) return;
  await Promise.resolve()
    .then(() => cache.write(entry))
    .catch(() => undefined);
}

/** Every check of a 200 answer; the cache is written only once the answer is accepted. */
async function judgeBody(
  deps: CatalogLoadDeps,
  policy: CatalogLoadPolicy,
  cached: VerifiedCache | null,
  answer: { readonly etag: string | null; readonly body: string },
): Promise<Refresh> {
  const acceptance = await accept(deps, answer.body);
  if (acceptance.kind === "refused") return { kind: "failed", reason: acceptance.reason };
  const { candidate } = acceptance;
  const problem = freshnessProblem(candidate, {
    nowMs: deps.clock.nowMs(),
    floor: policy.floor,
    cached: cached?.candidate ?? null,
  });
  if (problem !== null) return { kind: "failed", reason: problem };
  await writeEntry(deps.cache, { etag: entityTagOrNull(answer.etag), jws: answer.body });
  return { kind: "accepted", candidate };
}

/** `If-None-Match` is sent only from a usable entry with a valid entity tag. */
function conditionOf(cached: VerifiedCache | null): string | null {
  return cached?.usable === true ? cached.etag : null;
}

async function refresh(
  deps: CatalogLoadDeps,
  policy: CatalogLoadPolicy,
  cached: VerifiedCache | null,
): Promise<Refresh> {
  const fetched = await deps.source.fetch(conditionOf(cached));
  if (fetched.kind === "body") return judgeBody(deps, policy, cached, fetched);
  return fetched;
}

/**
 * The cached catalog after a 304 (`refreshFailure` null) or a failed refresh, re-checked with a
 * new clock reading; when it is no longer fresh, the fallback with the failure reason (or the
 * freshness problem after a 304).
 */
function fromCache(
  deps: CatalogLoadDeps,
  policy: CatalogLoadPolicy,
  cached: VerifiedCache | null,
  refreshFailure: CatalogFallbackReason | null,
): QuestionCatalogResult {
  if (cached?.usable !== true) return { source: "fallback", reason: refreshFailure ?? "status" };
  const problem = freshnessProblem(cached.candidate, {
    nowMs: deps.clock.nowMs(),
    floor: policy.floor,
    cached: null,
  });
  if (problem !== null) return { source: "fallback", reason: refreshFailure ?? problem };
  return {
    source: "cache",
    ...filterByTools(cached.candidate.catalog, policy.knownTools),
    refreshFailure,
  };
}

/**
 * The use case of the question catalog (D5 to D7, D11): the verified cache, one request, every
 * check of the answer, the cache write, the allowlist and the fallback. Never throws for anything
 * read from the cache or the network.
 */
export async function loadVerifiedCatalog(
  deps: CatalogLoadDeps,
  policy: CatalogLoadPolicy,
): Promise<QuestionCatalogResult> {
  const cached = await verifiedCache(deps, policy);
  const outcome = await refresh(deps, policy, cached);
  if (outcome.kind === "accepted") {
    return { source: "served", ...filterByTools(outcome.candidate.catalog, policy.knownTools) };
  }
  return fromCache(deps, policy, cached, outcome.kind === "failed" ? outcome.reason : null);
}
