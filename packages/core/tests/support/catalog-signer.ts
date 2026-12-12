/**
 * Test-only ES256 signer for question catalog JWS bodies.
 *
 * Keys are generated with WebCrypto at run time and live in memory only; no private key is ever
 * written to a file. Every segment can be overridden as raw text, and the signature always covers
 * the exact `protected` and `payload` text served (RFC 7515 5.1), so a hostile envelope differs from
 * a valid one only by the defect under test. The `kid` is computed here, independently of the code
 * under test (RFC 7638 3.2).
 */

import type { webcrypto } from "node:crypto";

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/** The P-256 group order `n` (SEC 2, FIPS 186-4 D.1.2.3). */
const P256_ORDER = BigInt("0xFFFFFFFF00000000FFFFFFFFFFFFFFFFBCE6FAADA7179E84F3B9CAC2FC632551");

export interface PublicCatalogJwk {
  readonly kty: "EC";
  readonly crv: "P-256";
  readonly x: string;
  readonly y: string;
}

export interface TestCatalogKey {
  readonly privateKey: CryptoKey;
  readonly publicJwk: PublicCatalogJwk;
  /** The private JWK, `d` included; only for refusal tests. */
  readonly privateJwk: webcrypto.JsonWebKey;
  readonly kid: string;
}

export interface JwsSegments {
  readonly protected: string;
  readonly payload: string;
  readonly signature: string;
}

export interface SignOptions {
  /** Decoded protected header text; defaults to the compact `{alg, typ, kid}` of the key. */
  readonly headerText?: string;
  /** Decoded protected header bytes (for non-UTF-8 headers); wins over `headerText`. */
  readonly headerBytes?: Uint8Array;
  /** Raw `protected` segment text; wins over the two above. */
  readonly protectedSegment?: string;
  /** Decoded payload text; defaults to `TEST_PAYLOAD_TEXT`. */
  readonly payloadText?: string;
  /** Raw `payload` segment text; wins over `payloadText`. */
  readonly payloadSegment?: string;
}

/** An invented catalog text; the verifier does not read it. */
export const TEST_PAYLOAD_TEXT = JSON.stringify({
  schema: "question-catalog/1",
  version: 7,
  issued_at: "2030-04-05T06:07:08Z",
  expires_at: "2031-04-05T06:07:08Z",
  topics: [{ id: "fees", title: { en: "Fees", es: "Comisiones" } }],
  types: [
    {
      id: "fee-now",
      examples: { en: ["What is the fee now?"], es: ["Cual es la comision ahora?"] },
      tool: "xrpl_fee",
    },
  ],
});

const encoder = new TextEncoder();

export function base64url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64url");
}

export function base64urlText(text: string): string {
  return base64url(encoder.encode(text));
}

export function decodeBase64url(segment: string): Uint8Array {
  return new Uint8Array(Buffer.from(segment, "base64url"));
}

/** RFC 7638 3.2 thumbprint: SHA-256 of the required members in lexicographic order, base64url. */
export async function thumbprint(jwk: { readonly x: string; readonly y: string }): Promise<string> {
  const members = `{"crv":"P-256","kty":"EC","x":"${jwk.x}","y":"${jwk.y}"}`;
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(members));
  return base64url(new Uint8Array(digest));
}

export async function generateCatalogKey(): Promise<TestCatalogKey> {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ]);
  const privateJwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
  const publicJwk: PublicCatalogJwk = {
    kty: "EC",
    crv: "P-256",
    x: String(privateJwk.x),
    y: String(privateJwk.y),
  };
  return { privateKey: pair.privateKey, publicJwk, privateJwk, kid: await thumbprint(publicJwk) };
}

/** The compact protected header the API signer emits: `alg`, `typ`, `kid`, in that order. */
export function compactHeader(kid: string): string {
  return JSON.stringify({ alg: "ES256", typ: "question-catalog+jws", kid });
}

function protectedSegmentOf(key: TestCatalogKey, options: SignOptions): string {
  if (options.protectedSegment !== undefined) return options.protectedSegment;
  if (options.headerBytes !== undefined) return base64url(options.headerBytes);
  return base64urlText(options.headerText ?? compactHeader(key.kid));
}

/** Raw `r || s` signature (64 bytes) over the ASCII of `protected + "." + payload`. */
export async function signSegments(
  privateKey: CryptoKey,
  protectedSegment: string,
  payloadSegment: string,
): Promise<Uint8Array> {
  const input = encoder.encode(`${protectedSegment}.${payloadSegment}`);
  const signature = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, privateKey, input);
  return new Uint8Array(signature);
}

/** Builds the three segments, signed over the exact text of the first two. */
export async function signCatalog(
  key: TestCatalogKey,
  options: SignOptions = {},
): Promise<JwsSegments> {
  const protectedSegment = protectedSegmentOf(key, options);
  const payloadSegment =
    options.payloadSegment ?? base64urlText(options.payloadText ?? TEST_PAYLOAD_TEXT);
  const signature = await signSegments(key.privateKey, protectedSegment, payloadSegment);
  return { protected: protectedSegment, payload: payloadSegment, signature: base64url(signature) };
}

/** The flattened JSON serialization; `extra` adds or replaces top-level members as given. */
export function serialize(segments: JwsSegments, extra: Record<string, unknown> = {}): string {
  return JSON.stringify({ ...segments, ...extra });
}

/** The `s` half of a raw `r || s` signature segment, as an integer. */
function sOf(signatureSegment: string): bigint {
  const bytes = decodeBase64url(signatureSegment);
  return BigInt(`0x${Buffer.from(bytes.subarray(32)).toString("hex")}`);
}

/** True when `s > n / 2` (the high form; `n` is odd, so exactly one of `s` and `n - s` is high). */
export function isHighS(signatureSegment: string): boolean {
  return sOf(signatureSegment) * 2n > P256_ORDER;
}

/**
 * Rewrites `s` to `n - s`: the other valid form of the same ECDSA signature. It gives the high
 * form only when the input is low; use `isHighS` to tell which is which.
 */
export function flipS(signatureSegment: string): string {
  const bytes = decodeBase64url(signatureSegment);
  const flipped = (P256_ORDER - sOf(signatureSegment)).toString(16).padStart(64, "0");
  const out = new Uint8Array(64);
  out.set(bytes.subarray(0, 32), 0);
  out.set(Buffer.from(flipped, "hex"), 32);
  return base64url(out);
}

/** The DER form (72 bytes) of a raw `r || s` signature, both integers with a leading zero. */
export function derForm(signatureSegment: string): string {
  const bytes = decodeBase64url(signatureSegment);
  const integer = (part: Uint8Array): number[] => [0x02, 0x21, 0x00, ...part];
  const body = [...integer(bytes.subarray(0, 32)), ...integer(bytes.subarray(32))];
  return base64url(new Uint8Array([0x30, body.length, ...body]));
}

/** Sets the lowest (always trailing) bit of the last character; needs a length that is not 4n. */
export function withTrailingBits(segment: string): string {
  if (segment.length % 4 === 0) throw new Error("segment has no trailing bits");
  const last = ALPHABET.indexOf(segment.slice(-1));
  return segment.slice(0, -1) + ALPHABET.charAt(last | 1);
}

/** Adds `=` padding; needs a length that is not 4n. */
export function withPadding(segment: string): string {
  if (segment.length % 4 === 0) throw new Error("segment needs no padding");
  return segment + "=".repeat(4 - (segment.length % 4));
}
