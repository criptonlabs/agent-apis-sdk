import type { CatalogVerification, CatalogVerifier } from "../../application/ports.js";
import { MAX_RESPONSE_BYTES } from "../http/body.js";
import type { PinnedCatalogKey } from "./pinned-keys.js";

type CatalogRefusal = Extract<CatalogVerification, { kind: "refused" }>["reason"];

/** D3 step 1 bounds, all checked before any decoding. */
const MAX_INPUT_CHARS = MAX_RESPONSE_BYTES;
const MAX_PROTECTED_CHARS = 512;
const MAX_SIGNATURE_CHARS = 256;
/** Raw `r || s` (RFC 7518 3.4), never the DER form. */
const SIGNATURE_BYTES = 64;

const ALG = "ES256";
const TYP = "question-catalog+jws";
const ENVELOPE_MEMBERS: readonly string[] = ["protected", "payload", "signature"];
const HEADER_MEMBERS: readonly string[] = ["alg", "typ", "kid"];
const ECDSA_P256 = { name: "ECDSA", namedCurve: "P-256" } as const;
const ECDSA_SHA256 = { name: "ECDSA", hash: "SHA-256" } as const;
const BASE64URL_TEXT = /^[A-Za-z0-9_-]+$/;

const encoder = new TextEncoder();

interface EnvelopeSegments {
  readonly protected: string;
  readonly payload: string;
  readonly signature: string;
}

interface DecodedEnvelope extends EnvelopeSegments {
  readonly headerBytes: Uint8Array;
  readonly payloadBytes: Uint8Array;
  readonly signatureBytes: Uint8Array<ArrayBuffer>;
}

interface ProtectedHeader {
  readonly alg: typeof ALG;
  readonly typ: typeof TYP;
  readonly kid: string;
}

/** Base64url without padding (RFC 7515 2), written without `Buffer` (engine floor Node 22.18). */
export function encodeBase64url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

/**
 * Strict base64url (RFC 7515 2): non-empty, alphabet `A-Za-z0-9-_` only, no padding, a length
 * that is not `4n + 1`, and canonical (the bytes re-encode to the same text, so non-zero trailing
 * bits are refused). Null when any rule fails.
 */
export function decodeBase64url(text: string): Uint8Array<ArrayBuffer> | null {
  if (!BASE64URL_TEXT.test(text) || text.length % 4 === 1) return null;
  const standard = text.replaceAll("-", "+").replaceAll("_", "/");
  const binary = atob(standard + "=".repeat((4 - (standard.length % 4)) % 4));
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return encodeBase64url(bytes) === text ? bytes : null;
}

/** Imports a fresh `{kty, crv, x, y}` object, so no other member of the caller's key is read. */
export function importVerifyKey(key: PinnedCatalogKey): Promise<CryptoKey> {
  const jwk = { kty: key.kty, crv: key.crv, x: key.x, y: key.y };
  return crypto.subtle.importKey("jwk", jwk, ECDSA_P256, false, ["verify"]);
}

/** RFC 7638 3.2 thumbprint: SHA-256 of `{"crv","kty","x","y"}` in that order, base64url. */
export async function keyThumbprint(key: PinnedCatalogKey): Promise<string> {
  const members = JSON.stringify({ crv: key.crv, kty: key.kty, x: key.x, y: key.y });
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(members));
  return encodeBase64url(new Uint8Array(digest));
}

function refused(reason: CatalogRefusal): CatalogVerification {
  return { kind: "refused", reason };
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Own enumerable keys are exactly `members` (so `__proto__` or any extra member counts). */
function hasExactMembers(value: Record<string, unknown>, members: readonly string[]): boolean {
  const keys = Object.keys(value);
  return keys.length === members.length && members.every((member) => keys.includes(member));
}

/** Step 1 (input part): the input is a string of at most `MAX_INPUT_CHARS`, before any parse. */
function isWithinInputBound(jws: unknown): jws is string {
  return typeof jws === "string" && jws.length <= MAX_INPUT_CHARS;
}

/** Step 2: a plain object with exactly the three flattened members (RFC 7515 7.2.2), strings. */
function parseEnvelope(jws: string): EnvelopeSegments | null {
  const value = parseJson(jws);
  if (!isRecord(value) || !hasExactMembers(value, ENVELOPE_MEMBERS)) return null;
  const { protected: header, payload, signature } = value;
  if (typeof header !== "string" || typeof payload !== "string") return null;
  if (typeof signature !== "string") return null;
  return { protected: header, payload, signature };
}

/** Step 1 (segment part): `protected` and `signature` sizes, before decoding. */
function isWithinSegmentBounds(segments: EnvelopeSegments): boolean {
  return (
    segments.protected.length <= MAX_PROTECTED_CHARS &&
    segments.signature.length <= MAX_SIGNATURE_CHARS
  );
}

/** Step 3: every segment is strict base64url. */
function decodeSegments(segments: EnvelopeSegments): DecodedEnvelope | null {
  const headerBytes = decodeBase64url(segments.protected);
  const payloadBytes = decodeBase64url(segments.payload);
  const signatureBytes = decodeBase64url(segments.signature);
  if (headerBytes === null || payloadBytes === null || signatureBytes === null) return null;
  return { ...segments, headerBytes, payloadBytes, signatureBytes };
}

/** Steps 1 to 3, in order; null means `envelope`. */
function readEnvelope(jws: unknown): DecodedEnvelope | null {
  if (!isWithinInputBound(jws)) return null;
  const segments = parseEnvelope(jws);
  if (segments === null || !isWithinSegmentBounds(segments)) return null;
  return decodeSegments(segments);
}

/** UTF-8 with `fatal`; the BOM is kept so it can never be skipped silently. */
function decodeUtf8(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return null;
  }
}

/** Step 4: exactly `{alg, typ, kid}` with `ES256`, the pinned `typ` and a string `kid`. */
function parseHeader(text: string): ProtectedHeader | null {
  const value = parseJson(text);
  if (!isRecord(value) || !hasExactMembers(value, HEADER_MEMBERS)) return null;
  const { alg, typ, kid } = value;
  if (alg !== ALG || typ !== TYP || typeof kid !== "string") return null;
  return { alg, typ, kid };
}

/** Step 5: the decoded text is the compact `alg, typ, kid` form, byte for byte. */
function isCompactHeader(text: string, header: ProtectedHeader): boolean {
  return text === JSON.stringify({ alg: header.alg, typ: header.typ, kid: header.kid });
}

/** Steps 4 and 5; null means `envelope`. */
function readHeader(bytes: Uint8Array): ProtectedHeader | null {
  const text = decodeUtf8(bytes);
  if (text === null) return null;
  const header = parseHeader(text);
  if (header === null || !isCompactHeader(text, header)) return null;
  return header;
}

/** Step 7: exactly 64 bytes, then ECDSA P-256 SHA-256 over the ASCII of `protected.payload`. */
async function hasValidSignature(key: CryptoKey, envelope: DecodedEnvelope): Promise<boolean> {
  if (envelope.signatureBytes.length !== SIGNATURE_BYTES) return false;
  const input = encoder.encode(`${envelope.protected}.${envelope.payload}`);
  try {
    return await crypto.subtle.verify(ECDSA_SHA256, key, envelope.signatureBytes, input);
  } catch {
    return false;
  }
}

/** D3: the first failed step decides the reason; nothing from the input reaches a refusal. */
async function verifyJws(
  keysByKid: ReadonlyMap<string, CryptoKey>,
  jws: unknown,
): Promise<CatalogVerification> {
  const envelope = readEnvelope(jws);
  if (envelope === null) return refused("envelope");
  const header = readHeader(envelope.headerBytes);
  if (header === null) return refused("envelope");
  const key = keysByKid.get(header.kid);
  if (key === undefined) return refused("unknown-key");
  if (!(await hasValidSignature(key, envelope))) return refused("signature");
  return { kind: "verified", payload: envelope.payloadBytes };
}

async function keyEntry(key: PinnedCatalogKey): Promise<readonly [string, CryptoKey]> {
  return [await keyThumbprint(key), await importVerifyKey(key)];
}

/** Thumbprints and CryptoKeys are computed here, once. `keys` come from validatePinnedKeys. */
export async function createEs256CatalogVerifier(
  keys: readonly PinnedCatalogKey[],
): Promise<CatalogVerifier> {
  const keysByKid: ReadonlyMap<string, CryptoKey> = new Map(await Promise.all(keys.map(keyEntry)));
  return { verify: (jws) => verifyJws(keysByKid, jws) };
}
