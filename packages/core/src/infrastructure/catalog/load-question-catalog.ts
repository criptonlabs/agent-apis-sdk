import type { CatalogCache, Clock, Transport } from "../../application/ports.js";
import { loadVerifiedCatalog } from "../../application/question-catalog.js";
import { CriptonValidationError } from "../../domain/errors.js";
import type { QuestionCatalogResult } from "../../domain/question-catalog.js";
import { assertSecureUrl } from "../config/secure-url.js";
import { defaultTransport } from "../http/transport.js";
import { createCatalogParser } from "./catalog-schema.js";
import { createHttpCatalogSource } from "./catalog-source.js";
import { createEs256CatalogVerifier } from "./es256-verifier.js";
import { type PinnedCatalogKey, QUESTION_CATALOG_KEYS, validatePinnedKeys } from "./pinned-keys.js";

/** Options of `loadQuestionCatalog`; only `knownTools` and `minVersion` are required. */
export interface LoadQuestionCatalogOptions {
  readonly baseUrl?: string;
  readonly transport?: Transport;
  readonly clock?: Clock;
  readonly cache?: CatalogCache;
  /** Integer from 1 to 2,147,483,647; default 10,000. Covers the answer and the body read. */
  readonly timeoutMs?: number;
  /** Names of the tools the caller can run; other types are skipped. */
  readonly knownTools: readonly string[];
  /** Lowest accepted `version`, inclusive: the caller's bundled snapshot version. */
  readonly minVersion: number;
  /** Tests and local API stacks only; defaults to QUESTION_CATALOG_KEYS. */
  readonly pinnedKeys?: readonly PinnedCatalogKey[];
}

const DEFAULT_BASE_URL = "https://api.criptonlabs.com";
/** Same value as the `ApiClient` default, which is not exported. */
const DEFAULT_TIMEOUT_MS = 10_000;
/** `AbortSignal.timeout` fires after 1 ms above this value. */
const MAX_TIMEOUT_MS = 2_147_483_647;
const SYSTEM_CLOCK: Clock = { nowMs: () => Date.now() };

function withoutTrailingSlashes(path: string): string {
  let end = path.length;
  while (end > 0 && path[end - 1] === "/") end -= 1;
  return path.slice(0, end);
}

/**
 * The secure base URL without trailing slashes. A user name, password, query or fragment is
 * refused: the route is appended to it. The message never echoes the value.
 */
function baseUrlOf(value: unknown): string {
  if (value === undefined) return DEFAULT_BASE_URL;
  const url = new URL(assertSecureUrl("baseUrl", value, "https:"));
  if (url.username !== "" || url.password !== "" || url.search !== "" || url.hash !== "") {
    throw new CriptonValidationError(
      "baseUrl",
      "baseUrl must not hold credentials, a query or a fragment",
    );
  }
  return `${url.origin}${withoutTrailingSlashes(url.pathname)}`;
}

/** A safe integer of at least 1, the type of the catalog's `version`. */
function minVersionOf(value: unknown): number {
  if (!Number.isSafeInteger(value) || (value as number) < 1) {
    throw new CriptonValidationError(
      "minVersion",
      "minVersion must be a safe integer of at least 1",
    );
  }
  return value as number;
}

/** An array of strings, every index present (`for...of` visits holes); copied into a set. */
function knownToolsOf(value: unknown): ReadonlySet<string> {
  if (!Array.isArray(value)) refuseKnownTools();
  const tools = new Set<string>();
  for (const tool of value as readonly unknown[]) {
    if (typeof tool !== "string") refuseKnownTools();
    tools.add(tool);
  }
  return tools;
}

function refuseKnownTools(): never {
  throw new CriptonValidationError("knownTools", "knownTools must be an array of strings");
}

function timeoutOf(value: unknown): number {
  if (value === undefined) return DEFAULT_TIMEOUT_MS;
  if (!Number.isInteger(value) || (value as number) < 1 || (value as number) > MAX_TIMEOUT_MS) {
    throw new CriptonValidationError(
      "timeoutMs",
      "timeoutMs must be an integer from 1 to 2147483647",
    );
  }
  return value as number;
}

/** Keys given in code are checked; the default pinned keys are covered by a test. */
function pinnedKeysOf(value: unknown): Promise<readonly PinnedCatalogKey[]> {
  if (value === undefined) return Promise.resolve(QUESTION_CATALOG_KEYS);
  return validatePinnedKeys(value as readonly unknown[]);
}

/**
 * Loads the API's signed question catalog (D1, D12): options are checked first, in the order
 * `baseUrl`, `minVersion`, `knownTools`, `timeoutMs`, `pinnedKeys` (a `CriptonValidationError`
 * rejection, before any request or cache read); then one request, verified against the pinned
 * keys, the schema, the floor, the cache and the expiry. A bad catalog never throws: the result is
 * a fixed fallback reason.
 */
export async function loadQuestionCatalog(
  options: LoadQuestionCatalogOptions,
): Promise<QuestionCatalogResult> {
  const baseUrl = baseUrlOf(options.baseUrl);
  const floor = minVersionOf(options.minVersion);
  const knownTools = knownToolsOf(options.knownTools);
  const timeoutMs = timeoutOf(options.timeoutMs);
  const verifier = await createEs256CatalogVerifier(await pinnedKeysOf(options.pinnedKeys));
  const source = createHttpCatalogSource({
    baseUrl,
    transport: options.transport ?? defaultTransport,
    timeoutMs,
  });
  return loadVerifiedCatalog(
    {
      source,
      verifier,
      parser: createCatalogParser(),
      clock: options.clock ?? SYSTEM_CLOCK,
      cache: options.cache ?? null,
    },
    { floor, knownTools },
  );
}
