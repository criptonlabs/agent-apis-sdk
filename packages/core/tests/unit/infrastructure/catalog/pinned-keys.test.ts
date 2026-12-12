import { describe, expect, it } from "vite-plus/test";
import { CriptonValidationError } from "../../../../src/domain/errors.js";
import {
  QUESTION_CATALOG_KEYS,
  validatePinnedKeys,
} from "../../../../src/infrastructure/catalog/pinned-keys.js";
import {
  base64url,
  decodeBase64url,
  generateCatalogKey,
  thumbprint,
  withTrailingBits,
} from "../../../support/catalog-signer.js";

// Copied from the API design "Question catalog public keys"
// (kryptonianlabs-apis openspec/changes/archive/2026-12-12-question-catalog/design.md).
const API_CURRENT_KEY = {
  kty: "EC",
  crv: "P-256",
  x: "VIMYe2_nDIegK7dus4NxhGSKvh6HDVFhTC5GV7hAqrw",
  y: "DfoBEGxhZ91nDSSq7ZEbhbqi2M-kn52dNBsTDpfDZK0",
};
const CURRENT_CATALOG_THUMBPRINT = "lkJ90lr30PmJwVAMYqZX-0hHpNYTEfX_mRgAqSUDdxQ";
const API_NEXT_KEY = {
  kty: "EC",
  crv: "P-256",
  x: "c5_XEyhLAKivBWwgNUFMP4Wf5g_fTithffHLtxG3dpc",
  y: "5ZPLGq1QP50ESjIyWpitBDlU3-3ZoBHLKxBidqzBv6I",
};
const NEXT_CATALOG_THUMBPRINT = "HFECp1sBM3PmbcAEVppHkPAoE3A4KoEBLZZin1u8BC0";

/** A coordinate whose last byte is flipped: the point is then off the curve. */
function offCurve(coordinate: string): string {
  const bytes = decodeBase64url(coordinate);
  bytes[31] = (bytes[31] ?? 0) ^ 1;
  return base64url(bytes);
}

// The fixed refusal texts of D8 (copied from pinned-keys.ts): no message is built from a key.
const FIXED_MESSAGES: readonly string[] = [
  "pinnedKeys must hold 1 to 4 keys",
  "pinnedKeys must be JWK objects",
  "pinnedKeys must be public keys, without a private member",
  "pinnedKeys must be EC P-256 keys",
  "pinnedKeys coordinates must be canonical 43-character base64url",
  "pinnedKeys must be points on the P-256 curve",
  "pinnedKeys must not repeat a key",
];

async function expectRefused(keys: readonly unknown[], secrets: readonly string[]): Promise<void> {
  const error: unknown = await validatePinnedKeys(keys).then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(CriptonValidationError);
  const validation = error as CriptonValidationError;
  expect(validation.code).toBe("invalid-input");
  expect(validation.field).toBe("pinnedKeys");
  expect(FIXED_MESSAGES).toContain(validation.message);
  for (const secret of secrets) expect(validation.message).not.toContain(secret);
}

describe("pinned catalog keys", () => {
  it("Default pinned keys", async () => {
    expect(QUESTION_CATALOG_KEYS).toStrictEqual([API_CURRENT_KEY, API_NEXT_KEY]);
    expect(Object.isFrozen(QUESTION_CATALOG_KEYS)).toBe(true);
    for (const key of QUESTION_CATALOG_KEYS) expect(key).not.toHaveProperty("d");
    expect(await thumbprint(API_CURRENT_KEY)).toBe(CURRENT_CATALOG_THUMBPRINT);
    expect(await thumbprint(API_NEXT_KEY)).toBe(NEXT_CATALOG_THUMBPRINT);
    expect(await validatePinnedKeys(QUESTION_CATALOG_KEYS)).toStrictEqual([
      API_CURRENT_KEY,
      API_NEXT_KEY,
    ]);
  });

  it("Malformed pinned keys refused", async () => {
    const key = await generateCatalogKey();
    const good = key.publicJwk;
    const { x, y } = good;
    const d = String(key.privateJwk.d);
    const values = [x, y, d];
    const cases: readonly (readonly unknown[])[] = [
      [{ ...good, crv: "P-384" }],
      [{ ...good, kty: "RSA" }],
      [{ ...good, x: x.slice(0, 42) }],
      [{ ...good, x: `${x}A` }],
      [{ ...good, x: `${x.slice(0, 42)}=` }],
      [{ ...good, x: withTrailingBits(x) }],
      [{ ...good, y: offCurve(y) }],
      [{ ...good, d }],
      [good, { ...good, kid: "another-label" }],
    ];
    expect(await validatePinnedKeys([good])).toStrictEqual([good]);
    for (const keys of cases) await expectRefused(keys, values);
  });
});

async function refusalMessage(keys: readonly unknown[]): Promise<string> {
  const error: unknown = await validatePinnedKeys(keys).then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(CriptonValidationError);
  const { message } = error as CriptonValidationError;
  expect(FIXED_MESSAGES).toContain(message);
  return message;
}

describe("pinned catalog keys: mutation guards (task 2.3)", () => {
  it("Malformed pinned keys refused: kty and crv are refused by their own check", async () => {
    const { publicJwk } = await generateCatalogKey();
    for (const key of [
      { ...publicJwk, kty: "RSA" },
      { ...publicJwk, crv: "P-384" },
    ]) {
      expect(await refusalMessage([key])).toBe("pinnedKeys must be EC P-256 keys");
    }
  });

  it("Malformed pinned keys refused: a key that is not an object", async () => {
    for (const key of [null, "key", 7]) await expectRefused([key], []);
  });

  it("Loader options are validated: 1 to 4 pinned keys, in an array", async () => {
    const keys = await Promise.all([1, 2, 3, 4, 5].map(async () => generateCatalogKey()));
    const jwks = keys.map((key) => key.publicJwk);
    expect(await validatePinnedKeys(jwks.slice(0, 4))).toStrictEqual(jwks.slice(0, 4));
    await expectRefused(jwks, []);
    await expectRefused([], []);
    for (const notArray of ["key", { length: 1, 0: jwks[0] }]) {
      await expectRefused(notArray as unknown as readonly unknown[], []);
    }
  });

  it("Loader options are validated: a sparse pinned key list", async () => {
    // `[,]`: one hole and no key; `map` skips holes, so it must be refused before mapping.
    await expectRefused(new Array<unknown>(1), []);
  });
});
