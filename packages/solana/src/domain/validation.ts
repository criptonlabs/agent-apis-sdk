import { cmp, CriptonValidationError } from "@criptonlabs/agent-apis-core";

const BASE58_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const BASE58_SIGNATURE = /^[1-9A-HJ-NP-Za-km-z]{1,88}$/;
const DIGITS = /^[0-9]+$/;
const BASE58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const PUBLIC_KEY_BYTES = 32;
const SIGNATURE_BYTES = 64;
export const U64_MAX = "18446744073709551615";
const HISTORY_WINDOWS: readonly string[] = ["1h", "24h", "7d"];
export const METRIC_WINDOWS = ["1h", "24h", "7d", "30d"] as const;
const BLOCKHASH_BYTES = 32;
const MAX_BLOCK_HEIGHT = 9007199254740991;

function leadingOnes(value: string): number {
  let count = 0;
  while (count < value.length && value[count] === "1") count += 1;
  return count;
}

function base58ToBigInt(value: string): bigint {
  let total = 0n;
  for (const char of value) {
    total = total * 58n + BigInt(BASE58_ALPHABET.indexOf(char));
  }
  return total;
}

function byteLength(value: bigint): number {
  let bytes = 0;
  for (let rest = value; rest > 0n; rest >>= 8n) bytes += 1;
  return bytes;
}

/** Decoded length of an already alphabet-checked base58 string. */
function decodedLength(value: string): number {
  return leadingOnes(value) + byteLength(base58ToBigInt(value));
}

function isSolanaAddress(value: unknown): value is string {
  return (
    typeof value === "string" &&
    BASE58_ADDRESS.test(value) &&
    decodedLength(value) === PUBLIC_KEY_BYTES
  );
}

export function assertSolanaAddress(field: string, value: unknown): string {
  if (!isSolanaAddress(value)) {
    throw new CriptonValidationError(field, `${field} must be a Solana address`);
  }
  return value;
}

/** A mint is a Solana address or the literal `SOL` (native transfers). */
export function assertMint(field: string, value: unknown): string {
  if (value === "SOL" || isSolanaAddress(value)) return value;
  throw new CriptonValidationError(field, `${field} must be SOL or a Solana mint address`);
}

export function assertHistoryWindow(field: string, value: unknown): "1h" | "24h" | "7d" {
  if (typeof value !== "string" || !HISTORY_WINDOWS.includes(value)) {
    throw new CriptonValidationError(field, `${field} must be one of 1h, 24h, 7d`);
  }
  return value as "1h" | "24h" | "7d";
}

export function assertMetricWindow(field: string, value: unknown): "1h" | "24h" | "7d" | "30d" {
  const found = METRIC_WINDOWS.find((name) => name === value);
  if (found === undefined) {
    throw new CriptonValidationError(field, `${field} must be one of ${METRIC_WINDOWS.join(", ")}`);
  }
  return found;
}

/** A transaction signature: base58 that decodes to 64 bytes. */
export function assertSignature(field: string, value: unknown): string {
  if (
    typeof value !== "string" ||
    !BASE58_SIGNATURE.test(value) ||
    decodedLength(value) !== SIGNATURE_BYTES
  ) {
    throw new CriptonValidationError(field, `${field} must be a Solana transaction signature`);
  }
  return value;
}

/** A blockhash: base58 that decodes to 32 bytes. */
export function assertBlockhash(field: string, value: unknown): string {
  if (
    typeof value !== "string" ||
    !BASE58_ADDRESS.test(value) ||
    decodedLength(value) !== BLOCKHASH_BYTES
  ) {
    throw new CriptonValidationError(field, `${field} must be a Solana blockhash`);
  }
  return value;
}

/** A block height: an integer from 0 to the largest safe integer. */
export function assertBlockHeight(field: string, value: unknown): number {
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < 0 ||
    value > MAX_BLOCK_HEIGHT
  ) {
    throw new CriptonValidationError(
      field,
      `${field} must be an integer from 0 to ${MAX_BLOCK_HEIGHT}`,
    );
  }
  return value;
}

/** An amount in base units: digits only, from 1 to the u64 maximum. */
export function assertBaseUnits(field: string, value: unknown): string {
  if (
    typeof value !== "string" ||
    !DIGITS.test(value) ||
    cmp(value, "1") < 0 ||
    cmp(value, U64_MAX) > 0
  ) {
    throw new CriptonValidationError(
      field,
      `${field} must be an integer in base units from 1 to ${U64_MAX}`,
    );
  }
  return value;
}

export function assertCount(field: string, value: unknown, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    throw new CriptonValidationError(field, `${field} must be an integer from ${min} to ${max}`);
  }
  return value;
}
