import { CriptonValidationError } from "@criptonlabs/agent-apis-core";
import type { ClientXrplSigner } from "@x402/xrpl";
import { deriveAddress, encodeForSigning, isValidClassicAddress, type Transaction } from "xrpl";
import { isCanonicalPublicKey } from "./external-xrpl-signer.js";

/** A remote XRPL signer: an account, its master public key and the caller's signing function. */
export interface XrplRemoteSignerConfig {
  /** Classic address of the account; its master key is `publicKey`. */
  classicAddress: string;
  /** Canonical public key, hex: `02`/`03` + 64 hex (secp256k1) or `ED` + 64 hex. */
  publicKey: string;
  /** Signs the `encodeForSigning` hex (prefix `53545800` included); resolves to the signed blob, hex. */
  signForSigning(prefixedHex: string): Promise<string>;
}

function derivedAddress(publicKey: string): string | undefined {
  try {
    return deriveAddress(publicKey);
  } catch {
    return undefined;
  }
}

/** The public key in upper case, canonical and deriving `classicAddress`. */
function checkedPublicKey(value: unknown, classicAddress: string): string {
  if (!isCanonicalPublicKey(value)) {
    throw new CriptonValidationError(
      "publicKey",
      "publicKey must be 02 or 03 and 64 hex (secp256k1), or ED and 64 hex (Ed25519)",
    );
  }
  const publicKey = value.toUpperCase();
  if (derivedAddress(publicKey) !== classicAddress) {
    throw new CriptonValidationError(
      "publicKey",
      "publicKey must be the master key of classicAddress",
    );
  }
  return publicKey;
}

function checkedAddress(value: unknown): string {
  if (typeof value !== "string" || !isValidClassicAddress(value)) {
    throw new CriptonValidationError(
      "classicAddress",
      "classicAddress must be a valid XRPL classic address",
    );
  }
  return value;
}

/**
 * A vendor-neutral `ClientXrplSigner` over a caller's signing function: it sets
 * `SigningPubKey`, passes the transaction's single-signing encoding as hex, `53545800` prefix
 * included, and returns the blob the function answers. The payer's guard checks that blob.
 */
export function createXrplRemoteSigner(cfg: XrplRemoteSignerConfig): ClientXrplSigner {
  const classicAddress = checkedAddress(cfg.classicAddress);
  const publicKey = checkedPublicKey(cfg.publicKey, classicAddress);
  if (typeof cfg.signForSigning !== "function") {
    throw new CriptonValidationError("signForSigning", "signForSigning must be a function");
  }
  const signForSigning = cfg.signForSigning.bind(cfg);
  return {
    classicAddress,
    async sign(tx) {
      const unsigned = { ...tx, SigningPubKey: publicKey } as Transaction;
      const signedTxBlob: unknown = await signForSigning(encodeForSigning(unsigned));
      if (typeof signedTxBlob !== "string") {
        throw new Error(`Remote signer ${classicAddress} answered no hex blob; nothing was sent`);
      }
      return { signedTxBlob };
    },
  };
}
