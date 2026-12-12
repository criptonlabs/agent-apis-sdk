import type { CatalogFetchResult, CatalogSource, Transport } from "../../application/ports.js";
import { CriptonResponseError } from "../../domain/errors.js";
import { CORE_VERSION } from "../config/version.js";
import { readBodyText } from "../http/body.js";

/** The route of the signed question catalog. */
const CATALOG_ROUTE = "/docs/questions.json";

export interface CatalogSourceConfig {
  /** A checked base URL without trailing slashes, query, fragment or credentials. */
  readonly baseUrl: string;
  readonly transport: Transport;
  /** Covers the answer and the body read. */
  readonly timeoutMs: number;
}

/** Exactly `Accept`, `User-Agent` and, for a conditional request, `If-None-Match`. */
function requestHeaders(ifNoneMatch: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: "application/jose+json",
    "User-Agent": `agent-apis-core/${CORE_VERSION}`,
  };
  if (ifNoneMatch !== null) headers["If-None-Match"] = ifNoneMatch;
  return headers;
}

/** Status mapping: only 200 is read; a 304 counts only when the request was conditional. */
async function resultOf(response: Response, conditional: boolean): Promise<CatalogFetchResult> {
  if (response.status === 200) {
    const body = await readBodyText(response);
    return { kind: "body", etag: response.headers.get("etag"), body };
  }
  // No server text is ever decoded for a refused status.
  await response.body?.cancel().catch(() => undefined);
  if (response.status === 304 && conditional) return { kind: "not-modified" };
  return { kind: "failed", reason: "status" };
}

/** One guarded send-and-read: an oversized body is `too-large`, anything else thrown `network`. */
async function fetchCatalog(
  config: CatalogSourceConfig,
  url: string,
  ifNoneMatch: string | null,
): Promise<CatalogFetchResult> {
  try {
    // Redirects are never followed: a 3xx (or an opaque redirect, status 0) is `status`.
    const response = await config.transport(url, {
      method: "GET",
      redirect: "manual",
      signal: AbortSignal.timeout(config.timeoutMs),
      headers: requestHeaders(ifNoneMatch),
    });
    return await resultOf(response, ifNoneMatch !== null);
  } catch (error) {
    return {
      kind: "failed",
      reason: error instanceof CriptonResponseError ? "too-large" : "network",
    };
  }
}

/** The HTTP source of the question catalog: one request per `fetch`, never rejecting. */
export function createHttpCatalogSource(config: CatalogSourceConfig): CatalogSource {
  const url = `${config.baseUrl}${CATALOG_ROUTE}`;
  return { fetch: (ifNoneMatch) => fetchCatalog(config, url, ifNoneMatch) };
}
