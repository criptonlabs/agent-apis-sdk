import { CriptonValidationError } from "@criptonlabs/agent-apis-core";

const CLASSIC_ADDRESS = /^r[1-9A-HJ-NP-Za-km-z]{24,34}$/;
/** Positive integer drops, without leading zeros. */
const POSITIVE_DROPS = /^[1-9][0-9]*$/;
const MAX_DESTINATION_TAG = 4294967295;
const MAX_DEPTH = 9007199254740991;
const HEX_64 = /^[0-9A-Fa-f]{64}$/;
const HEX_48 = /^[0-9A-Fa-f]{48}$/;
const MAX_LEDGER_SEQUENCE = 4294967295;
const MAX_CREDENTIALS = 8;
const WINDOWS = ["1h", "24h", "7d"] as const;
export const METRIC_WINDOWS = ["1h", "24h", "7d", "30d"] as const;
export const NETWORK_HISTORY_WINDOWS = ["30d", "1y"] as const;
export const TREND_WINDOWS = ["7d", "30d", "1y"] as const;
export const BOOK_FIGURES = [
  "spread_bps",
  "depth_bid_10",
  "depth_ask_10",
  "depth_bid_50",
  "depth_ask_50",
  "depth_bid_100",
  "depth_ask_100",
] as const;

export function assertClassicAddress(field: string, value: unknown): string {
  if (typeof value !== "string" || !CLASSIC_ADDRESS.test(value)) {
    throw new CriptonValidationError(field, `${field} must be a classic XRPL address`);
  }
  return value;
}

/** A fee cap in drops: a positive integer string, else `CriptonValidationError` for `field`. */
export function assertDrops(field: string, value: unknown): string {
  if (typeof value !== "string" || !POSITIVE_DROPS.test(value)) {
    throw new CriptonValidationError(field, `${field} must be a positive integer of drops`);
  }
  return value;
}

export function assertDestinationTag(field: string, value: unknown): number {
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < 0 ||
    value > MAX_DESTINATION_TAG
  ) {
    throw new CriptonValidationError(field, `${field} must be an integer from 0 to 4294967295`);
  }
  return value;
}

export function assertDepth(field: string, value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) {
    throw new CriptonValidationError(
      field,
      `${field} must be a positive integer no larger than ${MAX_DEPTH}`,
    );
  }
  return value;
}

export function assertDomainId(field: string, value: unknown): string {
  if (typeof value !== "string" || !HEX_64.test(value)) {
    throw new CriptonValidationError(field, `${field} must be 64 hexadecimal characters`);
  }
  return value;
}

export function assertSide(field: string, value: unknown): "buy" | "sell" {
  if (value !== "buy" && value !== "sell") {
    throw new CriptonValidationError(field, `${field} must be buy or sell`);
  }
  return value;
}

export function assertCredentials(field: string, value: unknown): string[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_CREDENTIALS) {
    throw new CriptonValidationError(
      field,
      `${field} must be 1 to ${MAX_CREDENTIALS} credential ids`,
    );
  }
  const ids = value.map((id) => assertDomainId(field, id));
  if (new Set(ids.map((id) => id.toUpperCase())).size !== ids.length) {
    throw new CriptonValidationError(field, `${field} must not repeat a credential id`);
  }
  return ids;
}

export function assertHistoryWindow(field: string, value: unknown): "1h" | "24h" | "7d" {
  const found = WINDOWS.find((window) => window === value);
  if (found === undefined) {
    throw new CriptonValidationError(field, `${field} must be one of 1h, 24h, 7d`);
  }
  return found;
}

function oneOf<const T extends readonly string[]>(
  field: string,
  value: unknown,
  allowed: T,
): T[number] {
  const found = allowed.find((name) => name === value);
  if (found === undefined) {
    throw new CriptonValidationError(field, `${field} must be one of ${allowed.join(", ")}`);
  }
  return found;
}

export function assertMetricWindow(field: string, value: unknown): "1h" | "24h" | "7d" | "30d" {
  return oneOf(field, value, METRIC_WINDOWS);
}

export function assertNetworkHistoryWindow(field: string, value: unknown): "30d" | "1y" {
  return oneOf(field, value, NETWORK_HISTORY_WINDOWS);
}

export function assertTrendWindow(field: string, value: unknown): "7d" | "30d" | "1y" {
  return oneOf(field, value, TREND_WINDOWS);
}

/** A non-empty list of distinct book trend figures, returned comma-joined in the order given. */
export function assertBookFigures(field: string, value: unknown): string {
  if (!Array.isArray(value) || value.length < 1) {
    throw new CriptonValidationError(field, `${field} must be a non-empty list of figure names`);
  }
  const names = value.map((name) => oneOf(field, name, BOOK_FIGURES));
  if (new Set(names).size !== names.length) {
    throw new CriptonValidationError(field, `${field} must not repeat a figure name`);
  }
  return names.join(",");
}

export function assertLimit(field: string, value: unknown, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    throw new CriptonValidationError(field, `${field} must be an integer from ${min} to ${max}`);
  }
  return value;
}

export function assertTxHash(field: string, value: unknown): string {
  if (typeof value !== "string" || !HEX_64.test(value)) {
    throw new CriptonValidationError(field, `${field} must be 64 hexadecimal characters`);
  }
  return value;
}

export function assertMptIssuanceId(field: string, value: unknown): string {
  if (typeof value !== "string" || !HEX_48.test(value)) {
    throw new CriptonValidationError(field, `${field} must be 48 hexadecimal characters`);
  }
  return value;
}

export function assertLedgerSequence(field: string, value: unknown): number {
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < 1 ||
    value > MAX_LEDGER_SEQUENCE
  ) {
    throw new CriptonValidationError(field, `${field} must be an integer from 1 to 4294967295`);
  }
  return value;
}

export function assertBoolean(field: string, value: unknown): boolean {
  if (typeof value !== "boolean") {
    throw new CriptonValidationError(field, `${field} must be true or false`);
  }
  return value;
}
