import { CriptonSigningError, CriptonValidationError } from "@criptonlabs/agent-apis-core";
import type { ClientXrplSigner } from "@x402/xrpl";
import {
  decode,
  encodeForSigning,
  hashes,
  isValidClassicAddress,
  verifySignature,
  type SubmittableTransaction,
  type Transaction,
} from "xrpl";

/** The facilitator's signing key rule: `02`/`03` + 64 hex (secp256k1) or `ED` + 64 hex. */
const CANONICAL_PUBLIC_KEY = /^(02|03|ED)[0-9A-F]{64}$/i;

/** Hex digits only; the even length is checked apart. */
const HEX_DIGITS = /^[0-9A-F]+$/i;

/**
 * The longest signed blob the guard checks, in hex characters: a 4 KiB transaction. An
 * x402 exact XRPL Payment carries no `Memos`, so a signed one is well under 1 KiB.
 */
const MAX_SIGNED_BLOB_HEX = 8192;

/** The only fields a signed blob may carry beyond the prepared Payment. */
const SIGNATURE_FIELDS: ReadonlySet<string> = new Set(["SigningPubKey", "TxnSignature"]);

/** The wallet's signing sources as given; checked before anything uses them. */
interface WalletSources {
  seed?: unknown;
  signer?: unknown;
}

type DecodedTx = Record<string, unknown>;

/** Whether `value` is a canonical XRPL public key, hex, in either case. */
export function isCanonicalPublicKey(value: unknown): value is string {
  return typeof value === "string" && CANONICAL_PUBLIC_KEY.test(value);
}

/**
 * An external signer and its classic address, the address read once and checked:
 * the guard and the account's payment line use this address, never reading the external object's
 * address again.
 */
export interface CheckedXrplSigner {
  signer: ClientXrplSigner;
  classicAddress: string;
}

/**
 * The signer and its classic address, the address read once, or a
 * `CriptonValidationError` naming `wallet.signer` when it is not a `ClientXrplSigner` with a valid
 * classic address; the address is public and may appear in errors.
 */
export function checkedXrplSigner(signer: unknown): CheckedXrplSigner {
  const candidate = (typeof signer === "object" && signer !== null ? signer : {}) as {
    classicAddress?: unknown;
    sign?: unknown;
  };
  if (typeof candidate.sign !== "function") {
    throw new CriptonValidationError("wallet.signer", "wallet.signer must have a sign function");
  }
  const classicAddress = candidate.classicAddress;
  if (typeof classicAddress !== "string" || !isValidClassicAddress(classicAddress)) {
    throw new CriptonValidationError(
      "wallet.signer",
      "wallet.signer must have a valid XRPL classic address",
    );
  }
  return { signer: signer as ClientXrplSigner, classicAddress };
}

/**
 * Exactly one of `seed` and `signer`; the message never contains the seed. A signer
 * must be a `ClientXrplSigner` with a valid classic address; it is returned checked (its address
 * read once), and nothing is returned for a seed wallet.
 */
export function assertOneWalletSource(wallet: WalletSources): CheckedXrplSigner | undefined {
  const hasSeed = wallet.seed !== undefined;
  const hasSigner = wallet.signer !== undefined;
  if (hasSeed === hasSigner) {
    throw new CriptonValidationError("wallet", "wallet needs exactly one of seed and signer");
  }
  return hasSigner ? checkedXrplSigner(wallet.signer) : undefined;
}

/**
 * A refused blob: names the account and the failed check, never the blob; a kit
 * signing error with kit text only and no `cause`.
 */
function refused(account: string, check: string): CriptonSigningError {
  return new CriptonSigningError(
    account,
    `External signer ${account} returned ${check}; nothing was sent`,
  );
}

/**
 * The external signer's blob, as `unknown` for `checkedBlob`; one try covers the call and the read
 * of `signedTxBlob`, so any throw or rejection, a throwing getter included, becomes a kit signing
 * error whose message drops the vendor's text and which sets no `cause`.
 */
async function signerBlob(
  signer: ClientXrplSigner,
  account: string,
  prepared: SubmittableTransaction,
): Promise<unknown> {
  try {
    const answer: unknown = await signer.sign(structuredClone(prepared));
    return (answer as { signedTxBlob?: unknown } | null | undefined)?.signedTxBlob;
  } catch {
    throw new CriptonSigningError(
      account,
      `External signer ${account} failed to sign; nothing was sent`,
    );
  }
}

/** A non-empty, even-length hex string; the caller has checked the type and the length. */
function isHexBlob(blob: string): boolean {
  return blob.length % 2 === 0 && HEX_DIGITS.test(blob);
}

/**
 * The decoded blob, checked in this order: a string, at most `MAX_SIGNED_BLOB_HEX`
 * characters (an O(1) check before any regex or decode of a hostile answer), even-length hex, then
 * `decode`. Each failure is a `refused` signing error with kit text only.
 */
function decodedBlob(account: string, blob: unknown): DecodedTx {
  if (typeof blob !== "string") throw refused(account, "a blob that is not hex");
  if (blob.length > MAX_SIGNED_BLOB_HEX) throw refused(account, "a blob that is too long");
  if (!isHexBlob(blob)) throw refused(account, "a blob that is not hex");
  try {
    return decode(blob);
  } catch {
    throw refused(account, "a blob that does not decode");
  }
}

/** The single-signing encoding of `tx`; `undefined` when it cannot be encoded. */
function signingBytes(tx: DecodedTx): string | undefined {
  try {
    return encodeForSigning(tx as unknown as Transaction);
  } catch {
    return undefined;
  }
}

/** Fields of the blob that are neither in the prepared Payment nor a signature field. */
function hasAddedFields(prepared: SubmittableTransaction, decoded: DecodedTx): boolean {
  const own = prepared as unknown as DecodedTx;
  return Object.keys(decoded).some(
    (name) => !SIGNATURE_FIELDS.has(name) && own[name] === undefined,
  );
}

/**
 * The blob is the prepared Payment: its signing bytes, with the blob's `SigningPubKey`,
 * equal the blob's byte for byte, and it adds no field that the signing bytes leave out.
 */
function isSamePayment(prepared: SubmittableTransaction, decoded: DecodedTx): boolean {
  const expected = signingBytes({ ...prepared, SigningPubKey: decoded.SigningPubKey });
  if (expected === undefined || expected !== signingBytes(decoded)) return false;
  return !hasAddedFields(prepared, decoded);
}

function hasValidSignature(blob: string): boolean {
  try {
    return verifySignature(blob);
  } catch {
    return false;
  }
}

/**
 * Checks a returned blob before anything is sent: it is at most `MAX_SIGNED_BLOB_HEX`
 * hex characters, it decodes, its `Account` is the signer's classic address, its
 * `SigningPubKey` is canonical, it is the prepared Payment and its signature verifies with that
 * key. A failed check throws `CriptonSigningError`.
 */
function checkedBlob(account: string, prepared: SubmittableTransaction, blob: unknown): string {
  const decoded = decodedBlob(account, blob);
  if (decoded.Account !== account) throw refused(account, "a blob of another account");
  if (!isCanonicalPublicKey(decoded.SigningPubKey)) {
    throw refused(account, "a blob without a canonical signing key");
  }
  if (!isSamePayment(prepared, decoded)) throw refused(account, "a blob of a different payment");
  const signed = blob as string;
  if (!hasValidSignature(signed)) throw refused(account, "a blob with an invalid signature");
  return signed;
}

/**
 * The external signer behind the guard: every blob it returns is checked against the Payment the
 * scheme asked it to sign before the payment header is built; the hash is computed locally. The
 * external signer gets a deep copy of the prepared Payment, so the check runs against the kit's
 * untouched original. The signer and its classic address come
 * checked, the address read once, at creation.
 */
export function guardedXrplSigner({ signer, classicAddress }: CheckedXrplSigner): ClientXrplSigner {
  return {
    classicAddress,
    async sign(prepared) {
      const blob = await signerBlob(signer, classicAddress, prepared);
      const signedTxBlob = checkedBlob(classicAddress, prepared, blob);
      return { signedTxBlob, hash: hashes.hashSignedTx(signedTxBlob) };
    },
  };
}
