import type { ClientXrplSigner } from "@x402/xrpl";
import { decode, encode, Wallet, type SubmittableTransaction, type Transaction } from "xrpl";

/**
 * Test doubles for external XRPL signers: `ClientXrplSigner`
 * objects over throwaway `xrpl` wallets made with `Wallet.generate()` in memory. No seed is
 * written to disk and none leaves the process.
 */

/** The `encodeForSigning` prefix (`HashPrefix.transactionSig`). */
export const SIGNING_PREFIX = "53545800";

/** What an external signer was asked to sign. */
export interface XrplSignerRecord {
  /** A copy of every transaction passed to `sign`, in order. */
  transactions: SubmittableTransaction[];
  /** Every blob the signer answered, in order. */
  blobs: string[];
}

/** A fake external signer, the account it answers for and its record. */
export interface FakeExternalXrplSigner {
  signer: ClientXrplSigner;
  /** The classic address the signer declares. */
  classicAddress: string;
  /** The declared account's public key, as `xrpl` derives it. */
  publicKey: string;
  record: XrplSignerRecord;
}

/** Turns the prepared Payment into the blob the signer answers. */
type BlobOf = (prepared: SubmittableTransaction) => string;

function signedBlob(wallet: Wallet, tx: SubmittableTransaction): string {
  return wallet.sign(tx).tx_blob;
}

/** A signer that records each prepared Payment, then answers `blobOf`'s blob. */
function fakeSigner(wallet: Wallet, blobOf: BlobOf): FakeExternalXrplSigner {
  const record: XrplSignerRecord = { transactions: [], blobs: [] };
  const signer: ClientXrplSigner = {
    classicAddress: wallet.classicAddress,
    sign(tx) {
      record.transactions.push(structuredClone(tx));
      const signedTxBlob = blobOf(tx);
      record.blobs.push(signedTxBlob);
      return { signedTxBlob };
    },
  };
  return { signer, classicAddress: wallet.classicAddress, publicKey: wallet.publicKey, record };
}

/** Signs the prepared Payment unchanged with the account's own key. */
export function recordingSigner(wallet: Wallet = Wallet.generate()): FakeExternalXrplSigner {
  return fakeSigner(wallet, (prepared) => signedBlob(wallet, prepared));
}

/** Signs, with the account's own key, the Payment with `Amount.value` changed to `value`. */
export function alteringSigner(
  value = "1",
  wallet: Wallet = Wallet.generate(),
): FakeExternalXrplSigner {
  return fakeSigner(wallet, (prepared) => {
    const amount = prepared.Amount as Record<string, unknown>;
    const altered = { ...prepared, Amount: { ...amount, value } } as SubmittableTransaction;
    return signedBlob(wallet, altered);
  });
}

/**
 * Signs the Payment with another wallet's key, then puts the account's own `SigningPubKey` back,
 * so the blob declares the expected key but carries a `TxnSignature` made by another key.
 */
export function wrongKeySigner(wallet: Wallet = Wallet.generate()): FakeExternalXrplSigner {
  const other = Wallet.generate();
  return fakeSigner(wallet, (prepared) => {
    const decoded = decode(signedBlob(other, prepared));
    return encode({ ...decoded, SigningPubKey: wallet.publicKey } as unknown as Transaction);
  });
}

/** Validly signs the Payment with its `Account` set to another account, with that account's key. */
export function otherAccountSigner(wallet: Wallet = Wallet.generate()): FakeExternalXrplSigner {
  const other = Wallet.generate();
  return fakeSigner(wallet, (prepared) => {
    const moved = { ...prepared, Account: other.classicAddress } as SubmittableTransaction;
    return signedBlob(other, moved);
  });
}

/**
 * Validly signs the Payment with the account's own key, then adds a `Signers` entry by another
 * throwaway account and re-encodes it. `Signers` is not a signing field, so the blob keeps the
 * honest blob's signing bytes and its signature still verifies: only the added field differs.
 */
export function addedFieldSigner(wallet: Wallet = Wallet.generate()): FakeExternalXrplSigner {
  const other = Wallet.generate();
  return fakeSigner(wallet, (prepared) => {
    const decoded = decode(signedBlob(wallet, prepared));
    const entry = {
      Signer: {
        Account: other.classicAddress,
        SigningPubKey: other.publicKey,
        TxnSignature: decoded.TxnSignature,
      },
    };
    return encode({ ...decoded, Signers: [entry] } as unknown as Transaction);
  });
}

/**
 * Sets `Destination` to another account on the very Payment object passed to `sign` (in place, no
 * copy), then validly signs that altered Payment with the account's own key.
 */
export function inPlaceAlteringSigner(wallet: Wallet = Wallet.generate()): FakeExternalXrplSigner {
  const other = Wallet.generate();
  return fakeSigner(wallet, (prepared) => {
    (prepared as { Destination?: string }).Destination = other.classicAddress;
    return signedBlob(wallet, prepared);
  });
}

/** Privy's documented `xrpl_signTransaction` answer. */
export interface PrivyXrplSignAnswer {
  method: "xrpl_signTransaction";
  data: { txn_signature: string; signed_transaction: string; encoding: "hex" };
}

/** A fake Privy wallet and the `signForSigning` function a caller builds over it. */
export interface FakePrivySigning {
  /** Every `params.transaction` hex the fake Privy wallet received, in order. */
  readonly requests: string[];
  /** The fake `xrpl_signTransaction` RPC: strips the prefix, decodes and signs with the wallet. */
  readonly rpc: (transaction: string) => PrivyXrplSignAnswer;
  /** The caller's signing function: the RPC's `data.signed_transaction`. */
  readonly signForSigning: (prefixedHex: string) => Promise<string>;
}

/**
 * A fake Privy `xrpl_signTransaction` over a throwaway wallet: it strips `53545800`, decodes the
 * rest and signs it with the wallet, answering Privy's documented shape.
 */
export function fakePrivySigning(wallet: Wallet): FakePrivySigning {
  const requests: string[] = [];
  const rpc = (transaction: string): PrivyXrplSignAnswer => {
    requests.push(transaction);
    const unsigned = transaction.startsWith(SIGNING_PREFIX)
      ? transaction.slice(SIGNING_PREFIX.length)
      : transaction;
    const signed = wallet.sign(decode(unsigned) as unknown as Transaction).tx_blob;
    const txnSignature = String(decode(signed).TxnSignature);
    return {
      method: "xrpl_signTransaction",
      data: { txn_signature: txnSignature, signed_transaction: signed, encoding: "hex" },
    };
  };
  return {
    requests,
    rpc,
    signForSigning: async (prefixedHex) => rpc(prefixedHex).data.signed_transaction,
  };
}

/**
 * A signer whose answer's `signedTxBlob` getter throws an error carrying `message`: the call
 * resolves, the read of the answer fails. It records
 * each prepared Payment it was asked to sign; it never answers a blob.
 */
export function throwingGetterSigner(
  message: string,
  wallet: Wallet = Wallet.generate(),
): FakeExternalXrplSigner {
  const record: XrplSignerRecord = { transactions: [], blobs: [] };
  const signer: ClientXrplSigner = {
    classicAddress: wallet.classicAddress,
    sign(tx) {
      record.transactions.push(structuredClone(tx));
      return {
        get signedTxBlob(): string {
          throw new Error(message);
        },
      };
    },
  };
  return { signer, classicAddress: wallet.classicAddress, publicKey: wallet.publicKey, record };
}

/**
 * A signer whose answer's `signedTxBlob` is always `blob`, a fixed hex string. It records each
 * prepared Payment and the blob it answered.
 */
export function fixedBlobSigner(
  blob: string,
  wallet: Wallet = Wallet.generate(),
): FakeExternalXrplSigner {
  return fakeSigner(wallet, () => blob);
}
