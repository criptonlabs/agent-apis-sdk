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

/** Reads "ASSET=amount,ASSET=amount"; `assetKey` validates and normalizes an asset or throws.
 * Any error is CriptonValidationError with `field` (the variable name), never echoing the text. */
export function parseSendLimits(
  field: string,
  text: string,
  assetKey: (asset: string) => string,
): SendLimitList {
  if (text === "") {
    throw new CriptonValidationError(field, `${field} must list at least one ASSET=amount entry`);
  }
  const limits = new Map<string, string>();
  for (const entry of text.split(",")) {
    const { asset, amount } = splitEntry(field, entry);
    const key = assetKey(asset);
    if (limits.has(key)) {
      throw new CriptonValidationError(field, `${field} lists an asset more than once`);
    }
    limits.set(key, assertDecimal(field, amount));
  }
  return Object.fromEntries(limits);
}
