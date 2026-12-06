import { assertDecimal } from "./decimal.js";
import { CriptonValidationError } from "./errors.js";

/** One decimal-string amount per normalized asset key. */
export type SendLimitList = Readonly<Record<string, string>>;

/** Splits one `ASSET=amount` entry; the messages name the variable, never the text. */
function splitEntry(field: string, entry: string): { asset: string; amount: string } {
  const at = entry.indexOf("=");
  if (at <= 0) {
    throw new CriptonValidationError(field, `${field} entries must be ASSET=amount`);
  }
  return { asset: entry.slice(0, at), amount: entry.slice(at + 1) };
}

/** Refuses a list or record with no entry; `message` names `field`, never an entry. */
function requireEntries(field: string, count: number, message: string): void {
  if (count === 0) {
    throw new CriptonValidationError(field, message);
  }
}

/** The per-entry rules of a send limit list: each asset through `assetKey`, no normalized asset
 * twice, each amount a decimal string. Errors name `field`, never an entry. */
function limitsOf(
  field: string,
  entries: Iterable<{ asset: string; amount: string }>,
  assetKey: (asset: string) => string,
): SendLimitList {
  const limits = new Map<string, string>();
  for (const { asset, amount } of entries) {
    const key = assetKey(asset);
    if (limits.has(key)) {
      throw new CriptonValidationError(field, `${field} lists an asset more than once`);
    }
    limits.set(key, assertDecimal(field, amount));
  }
  return Object.fromEntries(limits);
}

/** Reads "ASSET=amount,ASSET=amount"; `assetKey` validates and normalizes an asset or throws.
 * Any error is CriptonValidationError with `field` (the variable name), never echoing the text. */
export function parseSendLimits(
  field: string,
  text: string,
  assetKey: (asset: string) => string,
): SendLimitList {
  requireEntries(field, text.length, `${field} must list at least one ASSET=amount entry`);
  return limitsOf(field, splitEntries(field, text), assetKey);
}

/** Splits the entries one at a time, so each is split just before its rules run. */
function* splitEntries(field: string, text: string): Generator<{ asset: string; amount: string }> {
  for (const entry of text.split(",")) {
    yield splitEntry(field, entry);
  }
}

/**
 * Checks a send limit record given in code with the rules of a send limit list: not empty, each
 * asset through `assetKey` (validates and normalizes, or throws naming `field`), no normalized asset
 * twice, each amount a decimal string. Any error is CriptonValidationError with `field`, never
 * echoing an entry.
 */
export function sendLimitsOf(
  field: string,
  record: Readonly<Record<string, string>>,
  assetKey: (asset: string) => string,
): SendLimitList {
  const entries = Object.entries(record).map(([asset, amount]) => ({ asset, amount }));
  requireEntries(field, entries.length, `${field} must list at least one asset with its amount`);
  return limitsOf(field, entries, assetKey);
}

/**
 * A send destination list: comma-separated text (environment) or an array (code),
 * with at least one entry, no empty or repeated entry, and each entry passed to `check` (validates
 * the address or throws naming `field`). Any error is CriptonValidationError with `field`, never
 * echoing an entry. The list is returned frozen, in the order given.
 */
export function destinationListOf(
  field: string,
  value: string | readonly string[],
  check: (field: string, address: string) => void,
): readonly string[] {
  const entries = typeof value === "string" ? value.split(",") : [...value];
  requireEntries(field, entries.length, `${field} must list at least one destination`);
  for (const entry of entries) {
    requireEntries(field, entry.length, `${field} must not have an empty entry`);
    check(field, entry);
  }
  if (new Set(entries).size !== entries.length) {
    throw new CriptonValidationError(field, `${field} lists a destination more than once`);
  }
  return Object.freeze(entries);
}
