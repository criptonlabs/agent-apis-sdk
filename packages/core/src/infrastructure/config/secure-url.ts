import { CriptonValidationError } from "../../domain/errors.js";

/** Hosts allowed over cleartext: the local API stack and local test nodes. */
const LOCAL_HOSTS: ReadonlySet<string> = new Set(["localhost", "127.0.0.1", "[::1]"]);
const CLEARTEXT: Readonly<Record<"https:" | "wss:", string>> = { "https:": "http:", "wss:": "ws:" };
const SCHEME_NAMES: Readonly<Record<"https:" | "wss:", string>> = {
  "https:": "an https",
  "wss:": "a wss",
};

function urlOf(value: unknown): URL | undefined {
  return typeof value === "string" && URL.canParse(value) ? new URL(value) : undefined;
}

function isSecure(url: URL, scheme: "https:" | "wss:"): boolean {
  if (url.protocol === scheme) return true;
  return url.protocol === CLEARTEXT[scheme] && LOCAL_HOSTS.has(url.hostname);
}

/**
 * The value when it is a `scheme` URL, or a cleartext one (`http:`, `ws:`) for localhost,
 * 127.0.0.1 or [::1]; returned unchanged. Otherwise `CriptonValidationError` for
 * `field`, whose message never echoes the value: a paid RPC URL may carry an API key.
 */
export function assertSecureUrl(field: string, value: unknown, scheme: "https:" | "wss:"): string {
  const url = urlOf(value);
  if (url === undefined || !isSecure(url, scheme)) {
    throw new CriptonValidationError(field, `${field} must be ${SCHEME_NAMES[scheme]} URL`);
  }
  return value as string;
}
