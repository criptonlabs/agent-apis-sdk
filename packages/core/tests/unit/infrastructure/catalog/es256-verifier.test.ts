import { afterEach, beforeAll, describe, expect, it, vi } from "vite-plus/test";
import type { CatalogVerifier } from "../../../../src/application/ports.js";
import { createEs256CatalogVerifier } from "../../../../src/infrastructure/catalog/es256-verifier.js";
import { QUESTION_CATALOG_KEYS } from "../../../../src/infrastructure/catalog/pinned-keys.js";
import {
  TEST_PAYLOAD_TEXT,
  type TestCatalogKey,
  base64url,
  base64urlText,
  compactHeader,
  decodeBase64url,
  derForm,
  generateCatalogKey,
  flipS,
  isHighS,
  serialize,
  signCatalog,
  withPadding,
  withTrailingBits,
} from "../../../support/catalog-signer.js";

const MAX_INPUT_CHARS = 1_048_576;
const ENVELOPE = { kind: "refused", reason: "envelope" };
const UNKNOWN_KEY = { kind: "refused", reason: "unknown-key" };
const SIGNATURE = { kind: "refused", reason: "signature" };

let pinned: TestCatalogKey;
let other: TestCatalogKey;

beforeAll(async () => {
  pinned = await generateCatalogKey();
  other = await generateCatalogKey();
});

afterEach(() => {
  vi.restoreAllMocks();
});

function verifierFor(...keys: readonly TestCatalogKey[]): Promise<CatalogVerifier> {
  return createEs256CatalogVerifier(keys.map((key) => key.publicJwk));
}

function verified(payloadText: string): { kind: "verified"; payload: Uint8Array } {
  return { kind: "verified", payload: new TextEncoder().encode(payloadText) };
}

/** The test payload, space-padded to a byte length of `3n + remainder` (ASCII text). */
function payloadOfLength(remainder: 0 | 1): string {
  const padding = (3 + remainder - (TEST_PAYLOAD_TEXT.length % 3)) % 3;
  return TEST_PAYLOAD_TEXT + " ".repeat(padding);
}

/** Hostile bodies of the "Envelope refusals" scenario; each is correctly signed where it can be. */
async function envelopeCases(): Promise<readonly string[]> {
  const valid = await signCatalog(pinned);
  const badPayload = await signCatalog(pinned, { payloadSegment: `${valid.payload}!` });
  const padded = await signCatalog(pinned, { protectedSegment: `${valid.protected}==` });
  const unaligned = base64urlText(payloadOfLength(1));
  const paddedPayload = await signCatalog(pinned, { payloadSegment: withPadding(unaligned) });
  const emptyProtected = await signCatalog(pinned, { protectedSegment: "" });
  const emptyPayload = await signCatalog(pinned, { payloadSegment: "" });
  const trailingBits = await signCatalog(pinned, { payloadSegment: withTrailingBits(unaligned) });
  const aligned = base64urlText(payloadOfLength(0));
  const length4n1 = await signCatalog(pinned, { payloadSegment: `${aligned}A` });
  const plusSignature = `+${valid.signature.slice(1)}`;
  return [
    "not json",
    JSON.stringify([valid.protected, valid.payload, valid.signature]),
    serialize(valid, { header: { kid: pinned.kid } }),
    serialize(valid, { signatures: [] }),
    JSON.stringify({ protected: valid.protected, signature: valid.signature }),
    serialize(badPayload),
    serialize({ ...valid, signature: plusSignature }),
    serialize(padded),
    serialize(paddedPayload),
    serialize(emptyProtected),
    serialize(emptyPayload),
    serialize({ ...valid, signature: "" }),
    serialize(trailingBits),
    serialize({ ...valid, signature: withTrailingBits(valid.signature) }),
    serialize(length4n1),
    serialize(valid, { payload: 123 }),
    serialize(valid).replace(/^\{/, '{"__proto__":{},'),
  ];
}

/** Protected header texts of the "Protected header refusals" scenario. */
function hostileHeaders(kid: string): readonly string[] {
  const base = { alg: "ES256", typ: "question-catalog+jws", kid };
  const jwk = { kty: "EC", crv: "P-256", x: pinned.publicJwk.x, y: pinned.publicJwk.y };
  return [
    JSON.stringify({ ...base, jku: "https://keys.invalid/jwks.json" }),
    JSON.stringify({ ...base, jwk }),
    JSON.stringify({ ...base, x5u: "https://keys.invalid/chain.pem" }),
    JSON.stringify({ ...base, crit: ["exp"] }),
    JSON.stringify({ ...base, b64: false }),
    JSON.stringify({ ...base, alg: "ES384" }),
    JSON.stringify({ ...base, alg: "none" }),
    JSON.stringify({ ...base, typ: "JOSE" }),
    JSON.stringify({ alg: "ES256", typ: "question-catalog+jws" }),
    JSON.stringify({ ...base, kid: 7 }),
    JSON.stringify({ ...base, kid: null }),
    JSON.stringify({ ...base, kid: [kid] }),
    `{"alg":"ES384","alg":"ES256","typ":"question-catalog+jws","kid":"${kid}"}`,
    `{"alg":"ES256", "typ":"question-catalog+jws","kid":"${kid}"}`,
    `{"alg":"ES256","kid":"${kid}","typ":"question-catalog+jws"}`,
    JSON.stringify(["ES256", "question-catalog+jws", kid]),
  ];
}

describe("ES256 catalog verifier", () => {
  it("Envelope refusals", async () => {
    const verifier = await verifierFor(pinned);
    expect(await verifier.verify(serialize(await signCatalog(pinned)))).toStrictEqual(
      verified(TEST_PAYLOAD_TEXT),
    );
    for (const body of await envelopeCases()) {
      expect(await verifier.verify(body)).toStrictEqual(ENVELOPE);
    }
  });

  it("Protected header refusals", async () => {
    const verifier = await verifierFor(pinned);
    for (const headerText of hostileHeaders(pinned.kid)) {
      const body = serialize(await signCatalog(pinned, { headerText }));
      expect(await verifier.verify(body)).toStrictEqual(ENVELOPE);
    }
    const notUtf8 = new Uint8Array([0xff, 0xfe, 0x7b, 0x7d]);
    const body = serialize(await signCatalog(pinned, { headerBytes: notUtf8 }));
    expect(await verifier.verify(body)).toStrictEqual(ENVELOPE);
  });

  it("Oversized envelope", async () => {
    const verifier = await verifierFor(pinned);
    const valid = serialize(await signCatalog(pinned));
    const atLimit = valid + " ".repeat(MAX_INPUT_CHARS - valid.length);
    expect(await verifier.verify(atLimit)).toStrictEqual(verified(TEST_PAYLOAD_TEXT));
    const parse = vi.spyOn(JSON, "parse");
    expect(await verifier.verify(`${atLimit} `)).toStrictEqual(ENVELOPE);
    expect(parse).not.toHaveBeenCalled();
  });

  it("Unpinned kid", async () => {
    const verifier = await createEs256CatalogVerifier(QUESTION_CATALOG_KEYS);
    const body = serialize(await signCatalog(other));
    expect(await verifier.verify(body)).toStrictEqual(UNKNOWN_KEY);
  });

  it("Unpinned kid is only compared as a string", async () => {
    const verifier = await createEs256CatalogVerifier(QUESTION_CATALOG_KEYS);
    for (const kid of ["__proto__", "constructor", "toString"]) {
      const body = serialize(await signCatalog(other, { headerText: compactHeader(kid) }));
      expect(await verifier.verify(body)).toStrictEqual(UNKNOWN_KEY);
    }
  });

  it("Pinned kid, other key", async () => {
    const verifier = await verifierFor(pinned);
    const body = serialize(await signCatalog(other, { headerText: compactHeader(pinned.kid) }));
    expect(await verifier.verify(body)).toStrictEqual(SIGNATURE);
  });

  it("Altered payload", async () => {
    const verifier = await verifierFor(pinned);
    const valid = await signCatalog(pinned);
    const text = new TextDecoder().decode(decodeBase64url(valid.payload));
    const altered = text.replace("What is the fee now?", "What is the fee now!");
    expect(altered).not.toBe(text);
    const body = serialize({ ...valid, payload: base64urlText(altered) });
    expect(await verifier.verify(body)).toStrictEqual(SIGNATURE);
  });

  it("Malformed signature", async () => {
    const verifier = await verifierFor(pinned);
    const valid = await signCatalog(pinned);
    const raw = decodeBase64url(valid.signature);
    const signatures = [
      base64url(raw.subarray(0, 63)),
      base64url(new Uint8Array([...raw, 0])),
      derForm(valid.signature),
      base64url(new Uint8Array(64)),
    ];
    for (const signature of signatures) {
      expect(await verifier.verify(serialize({ ...valid, signature }))).toStrictEqual(SIGNATURE);
    }
  });

  it("High-S signature verifies", async () => {
    const verifier = await verifierFor(pinned);
    const valid = await signCatalog(pinned);
    const flipped = flipS(valid.signature);
    expect(flipped).not.toBe(valid.signature);
    // Exactly one of the two forms has s > n / 2, so the high form is always verified here.
    expect([valid.signature, flipped].filter(isHighS)).toHaveLength(1);
    for (const signature of [valid.signature, flipped]) {
      const body = serialize({ ...valid, signature });
      expect(await verifier.verify(body)).toStrictEqual(verified(TEST_PAYLOAD_TEXT));
    }
  });

  it("Next key verifies", async () => {
    const verifier = await verifierFor(pinned, other);
    const body = serialize(await signCatalog(other));
    expect(await verifier.verify(body)).toStrictEqual(verified(TEST_PAYLOAD_TEXT));
  });
});

/** A correctly signed body whose compact header has an unpinned `kid` of `length` characters. */
async function bodyWithKidOf(length: number): Promise<{ body: string; protectedChars: number }> {
  const segments = await signCatalog(pinned, { headerText: compactHeader("k".repeat(length)) });
  return { body: serialize(segments), protectedChars: segments.protected.length };
}

/** A correctly signed body whose signature is the real one followed by zero bytes. */
async function bodyWithSignatureOf(bytes: number): Promise<{ body: string; chars: number }> {
  const valid = await signCatalog(pinned);
  const raw = new Uint8Array(bytes);
  raw.set(decodeBase64url(valid.signature));
  const signature = base64url(raw);
  return { body: serialize({ ...valid, signature }), chars: signature.length };
}

describe("ES256 catalog verifier: mutation guards (task 2.3)", () => {
  it("Oversized envelope: a protected segment over 512 characters", async () => {
    const verifier = await verifierFor(pinned);
    const atLimit = await bodyWithKidOf(331);
    expect(atLimit.protectedChars).toBe(512);
    expect(await verifier.verify(atLimit.body)).toStrictEqual(UNKNOWN_KEY);
    const over = await bodyWithKidOf(332);
    expect(over.protectedChars).toBe(514);
    expect(await verifier.verify(over.body)).toStrictEqual(ENVELOPE);
  });

  it("Oversized envelope: a signature segment over 256 characters", async () => {
    const verifier = await verifierFor(pinned);
    const atLimit = await bodyWithSignatureOf(192);
    expect(atLimit.chars).toBe(256);
    expect(await verifier.verify(atLimit.body)).toStrictEqual(SIGNATURE);
    const over = await bodyWithSignatureOf(193);
    expect(over.chars).toBe(258);
    expect(await verifier.verify(over.body)).toStrictEqual(ENVELOPE);
  });

  it("Malformed signature: a signature that is not 64 bytes never reaches WebCrypto verify", async () => {
    const verifier = await verifierFor(pinned);
    const valid = await signCatalog(pinned);
    const raw = decodeBase64url(valid.signature);
    const verify = vi.spyOn(crypto.subtle, "verify");
    expect(await verifier.verify(serialize(valid))).toStrictEqual(verified(TEST_PAYLOAD_TEXT));
    expect(verify).toHaveBeenCalledTimes(1);
    verify.mockClear();
    const signatures = [
      base64url(raw.subarray(0, 63)),
      base64url(new Uint8Array([...raw, 0])),
      derForm(valid.signature),
    ];
    for (const signature of signatures) {
      expect(await verifier.verify(serialize({ ...valid, signature }))).toStrictEqual(SIGNATURE);
    }
    expect(verify).not.toHaveBeenCalled();
  });

  it("Protected header refusals: typ is matched exactly, not case-insensitively", async () => {
    const verifier = await verifierFor(pinned);
    const headerText = JSON.stringify({
      alg: "ES256",
      typ: "Question-Catalog+JWS",
      kid: pinned.kid,
    });
    const body = serialize(await signCatalog(pinned, { headerText }));
    expect(await verifier.verify(body)).toStrictEqual(ENVELOPE);
  });

  it("Protected header refusals: a leading byte order mark is not skipped", async () => {
    const verifier = await verifierFor(pinned);
    const header = new TextEncoder().encode(compactHeader(pinned.kid));
    const headerBytes = new Uint8Array([0xef, 0xbb, 0xbf, ...header]);
    const body = serialize(await signCatalog(pinned, { headerBytes }));
    expect(await verifier.verify(body)).toStrictEqual(ENVELOPE);
  });

  it("Protected header refusals: invalid UTF-8 inside the kid", async () => {
    const verifier = await verifierFor(pinned);
    const text = compactHeader("ki");
    const cut = text.lastIndexOf("ki") + 1;
    const encoder = new TextEncoder();
    const headerBytes = new Uint8Array([
      ...encoder.encode(text.slice(0, cut)),
      0xff,
      ...encoder.encode(text.slice(cut)),
    ]);
    const body = serialize(await signCatalog(pinned, { headerBytes }));
    expect(await verifier.verify(body)).toStrictEqual(ENVELOPE);
  });

  it("Envelope refusals: a null segment", async () => {
    const verifier = await verifierFor(pinned);
    const valid = await signCatalog(pinned);
    for (const member of ["protected", "payload", "signature"]) {
      const body = serialize(valid, { [member]: null });
      expect(await verifier.verify(body)).toStrictEqual(ENVELOPE);
    }
  });

  it("Envelope refusals: a non-string input is never coerced to text", async () => {
    const verifier = await verifierFor(pinned);
    const body = serialize(await signCatalog(pinned));
    expect(await verifier.verify(body)).toStrictEqual(verified(TEST_PAYLOAD_TEXT));
    const notText = [body] as unknown as string;
    expect(await verifier.verify(notText)).toStrictEqual(ENVELOPE);
  });

  it("Pinned catalog keys: imported as fresh, non-extractable verify keys", async () => {
    const importKey = vi.spyOn(crypto.subtle, "importKey");
    const { x, y } = pinned.publicJwk;
    const labelled = { ...pinned.publicJwk, kid: "label", alg: "ES256", use: "sig" };
    await createEs256CatalogVerifier([labelled]);
    expect(importKey.mock.calls).toStrictEqual([
      [
        "jwk",
        { kty: "EC", crv: "P-256", x, y },
        { name: "ECDSA", namedCurve: "P-256" },
        false,
        ["verify"],
      ],
    ]);
  });
});
