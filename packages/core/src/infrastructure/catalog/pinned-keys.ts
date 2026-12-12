import { CriptonValidationError } from "../../domain/errors.js";
import { decodeBase64url, importVerifyKey, keyThumbprint } from "./es256-verifier.js";

/** A pinned question catalog public key: only these four members are ever read. */
export interface PinnedCatalogKey {
  readonly kty: "EC";
  readonly crv: "P-256";
  readonly x: string;
  readonly y: string;
}

/**
 * The API's question catalog public keys (API design "Question catalog public keys"): the current
 * key, then the next one. Pinned in code only; never fetched and never read from the environment.
 */
export const QUESTION_CATALOG_KEYS: readonly PinnedCatalogKey[] = Object.freeze([
  // kid lkJ90lr30PmJwVAMYqZX-0hHpNYTEfX_mRgAqSUDdxQ
  Object.freeze({
    kty: "EC",
    crv: "P-256",
    x: "VIMYe2_nDIegK7dus4NxhGSKvh6HDVFhTC5GV7hAqrw",
    y: "DfoBEGxhZ91nDSSq7ZEbhbqi2M-kn52dNBsTDpfDZK0",
  } as const),
  // kid HFECp1sBM3PmbcAEVppHkPAoE3A4KoEBLZZin1u8BC0
  Object.freeze({
    kty: "EC",
    crv: "P-256",
    x: "c5_XEyhLAKivBWwgNUFMP4Wf5g_fTithffHLtxG3dpc",
    y: "5ZPLGq1QP50ESjIyWpitBDlU3-3ZoBHLKxBidqzBv6I",
  } as const),
]);

const MIN_KEYS = 1;
const MAX_KEYS = 4;
const COORDINATE_CHARS = 43;
const COORDINATE_BYTES = 32;

/** Raises with a fixed text: no key value ever reaches the message. */
function refuse(message: string): never {
  throw new CriptonValidationError("pinnedKeys", message);
}

/** 1 to 4 entries, none a hole: `map` skips holes, so `[,]` must be refused here. */
function isKeyList(keys: unknown): boolean {
  if (!Array.isArray(keys) || keys.length < MIN_KEYS || keys.length > MAX_KEYS) return false;
  return Object.keys(keys).length === keys.length;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A canonical 43-character base64url coordinate of 32 bytes. */
function isCoordinate(value: unknown): value is string {
  if (typeof value !== "string" || value.length !== COORDINATE_CHARS) return false;
  return decodeBase64url(value)?.length === COORDINATE_BYTES;
}

/**
 * Shape only: an EC P-256 public JWK with canonical coordinates and no `d` anywhere. Each member
 * is read once and the result is a fresh frozen `{kty, crv, x, y}`, so a later change to the
 * caller's object (or a getter answering differently) never reaches the checks or the verifier.
 */
function toPublicKey(key: unknown): PinnedCatalogKey {
  if (!isRecord(key)) refuse("pinnedKeys must be JWK objects");
  if ("d" in key) refuse("pinnedKeys must be public keys, without a private member");
  const { kty, crv, x, y } = key;
  if (kty !== "EC" || crv !== "P-256") refuse("pinnedKeys must be EC P-256 keys");
  if (!isCoordinate(x) || !isCoordinate(y)) {
    refuse("pinnedKeys coordinates must be canonical 43-character base64url");
  }
  return Object.freeze({ kty, crv, x, y });
}

/** The point imports through the verifier's own `importKey` call, so an off-curve point fails. */
async function assertImportable(key: PinnedCatalogKey): Promise<void> {
  try {
    await importVerifyKey(key);
  } catch {
    refuse("pinnedKeys must be points on the P-256 curve");
  }
}

/**
 * Checks 1 to 4 distinct EC P-256 public JWKs (D8). Throws CriptonValidationError("pinnedKeys",
 * fixed text); returns fresh frozen `{kty, crv, x, y}` copies, made synchronously before the first
 * `await`. Members other than `kty`, `crv`, `x` and `y` are ignored (a `kid` is always
 * recomputed), except a private `d`, which is refused.
 */
export async function validatePinnedKeys(
  keys: readonly unknown[],
): Promise<readonly PinnedCatalogKey[]> {
  if (!isKeyList(keys)) refuse("pinnedKeys must hold 1 to 4 keys");
  const publicKeys = keys.map(toPublicKey);
  await Promise.all(publicKeys.map(assertImportable));
  const thumbprints = await Promise.all(publicKeys.map(keyThumbprint));
  if (new Set(thumbprints).size !== thumbprints.length) refuse("pinnedKeys must not repeat a key");
  return publicKeys;
}
