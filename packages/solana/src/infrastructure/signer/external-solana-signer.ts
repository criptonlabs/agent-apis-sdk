import { CriptonSigningError, CriptonValidationError } from "@criptonlabs/agent-apis-core";
import {
  getPublicKeyFromAddress,
  isAddress,
  isMessagePartialSigner,
  isTransactionPartialSigner,
  verifySignature,
  type Address,
  type MessagePartialSigner,
  type SignatureBytes,
  type SignatureDictionary,
  type TransactionPartialSigner,
} from "@solana/kit";

/** A transaction version the payment scheme can build. */
export type TransactionVersion = 0 | 1;

/** The default versions: the key wallet's fixed list, and the signer form's when absent. */
export const DEFAULT_TRANSACTION_VERSIONS: readonly TransactionVersion[] = Object.freeze([0, 1]);

/** The wallet's signing sources as given; checked before anything uses them. */
interface WalletSources {
  key?: unknown;
  signer?: unknown;
  transactionVersions?: unknown;
}

/**
 * A partial transaction signer and its address, both checked once, at creation: the
 * guard uses this address, never reading the external object's address again.
 */
export interface CheckedSigner {
  signer: TransactionPartialSigner;
  address: Address;
}

/**
 * A partial message signer and its address, the address read once and checked: the
 * message guard uses this address, never reading the external object's address again.
 */
export interface CheckedMessageSigner {
  signer: MessagePartialSigner;
  address: Address;
}

/** Bytes a signature is verified over, as Kit types them. */
type SignedBytes = Parameters<typeof verifySignature>[2];

function isPartial(signer: object): boolean {
  return isTransactionPartialSigner(signer as { address: Address });
}

/** The address as read, or a `CriptonValidationError` naming `field` when it is not valid. */
function checkedAddress(field: "wallet.signer", address: unknown): Address {
  if (typeof address !== "string" || !isAddress(address)) {
    throw new CriptonValidationError(field, `${field} must have a valid Solana address`);
  }
  return address;
}

/**
 * The signer and its address, the address read once, or a `CriptonValidationError`
 * naming `field` when it is not a Kit partial transaction signer with a valid address: a
 * sending-only or modifying-only signer could leave the payment unsigned or rewrite it.
 */
export function checkedPartialSigner(field: "wallet.signer", signer: unknown): CheckedSigner {
  if (typeof signer !== "object" || signer === null || !isPartial(signer)) {
    throw new CriptonValidationError(
      field,
      `${field} must be a Solana Kit partial transaction signer`,
    );
  }
  const { address } = signer as { address?: unknown };
  return { signer: signer as TransactionPartialSigner, address: checkedAddress(field, address) };
}

/**
 * The message signer and its address, the address read once, or a
 * `CriptonValidationError` naming `field` when that address is not valid.
 */
export function checkedMessageSigner(
  field: "wallet.signer",
  signer: MessagePartialSigner,
): CheckedMessageSigner {
  const { address } = signer as { address?: unknown };
  return { signer, address: checkedAddress(field, address) };
}

/** A key wallet takes no version restriction; the message never contains the key. */
function versionsOnKeyWallet(): CriptonValidationError {
  return new CriptonValidationError(
    "wallet.transactionVersions",
    "wallet.transactionVersions applies only to a wallet with an external signer",
  );
}

/**
 * Exactly one of `key` and `signer`, and no `transactionVersions` beside a key; the messages never
 * contain the key. The signer itself is checked by `checkedPartialSigner`.
 */
export function assertOneWalletSource(wallet: WalletSources): void {
  const hasKey = wallet.key !== undefined;
  if (hasKey === (wallet.signer !== undefined)) {
    throw new CriptonValidationError("wallet", "wallet needs exactly one of key and signer");
  }
  if (hasKey && wallet.transactionVersions !== undefined) throw versionsOnKeyWallet();
}

function isVersion(value: unknown): value is TransactionVersion {
  return value === 0 || value === 1;
}

/**
 * The list as a dense copy (read with `Array.from`, so a hole is `undefined`, not skipped), or
 * `undefined` unless it is a non-empty list of distinct versions 0 and 1.
 */
function versionListOf(value: unknown): TransactionVersion[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const list: unknown[] = Array.from(value);
  if (list.length === 0 || !list.every(isVersion)) return undefined;
  return new Set(list).size === list.length ? (list as TransactionVersion[]) : undefined;
}

/**
 * The signer form's transaction versions: `[0, 1]` when absent; otherwise a non-empty
 * list of distinct versions 0 and 1, else `CriptonValidationError` naming `wallet.transactionVersions`.
 */
export function checkedTransactionVersions(value: unknown): readonly TransactionVersion[] {
  if (value === undefined) return DEFAULT_TRANSACTION_VERSIONS;
  const list = versionListOf(value);
  if (list === undefined) {
    throw new CriptonValidationError(
      "wallet.transactionVersions",
      "wallet.transactionVersions must be a non-empty list of distinct versions 0 and 1",
    );
  }
  return Object.freeze(list);
}

/** The signer as a Kit partial message signer, or `undefined` when it cannot sign messages. */
export function messageSignerOf(
  signer: TransactionPartialSigner,
): MessagePartialSigner | undefined {
  return isMessagePartialSigner(signer) ? signer : undefined;
}

async function verified(
  address: Address,
  signature: SignatureBytes,
  messageBytes: SignedBytes,
): Promise<boolean> {
  try {
    return await verifySignature(await getPublicKeyFromAddress(address), signature, messageBytes);
  } catch {
    return false;
  }
}

/**
 * A fresh copy of `bytes`, same type: the external signer never holds the kit's own array, and
 * cannot change a kept signature after the check.
 */
function copyOf<T extends SignedBytes | SignatureBytes>(bytes: T): T {
  return new Uint8Array(bytes) as unknown as T;
}

/**
 * The errors `refused` created: the only values the answer guard rethrows unchanged,
 * checked by identity, since `WeakSet.has` runs no Proxy trap and reads nothing from the value.
 */
const ownRefusals = new WeakSet<object>();

/** A failed guard check: kit text only, naming the signer's address. */
function refused(address: Address, check: string): CriptonSigningError {
  const error = new CriptonSigningError(
    address,
    `External signer ${address} returned ${check}; nothing was sent`,
  );
  ownRefusals.add(error);
  return error;
}

/**
 * Whether `value` is an error `refused` created: `typeof` and `WeakSet.has` only, so
 * no property, prototype or Proxy trap of a value the external signer threw is ever read.
 */
function isOwnRefusal(value: unknown): boolean {
  return typeof value === "object" && value !== null && ownRefusals.has(value);
}

/** Bytes in a signature: any other length is refused before a copy is made. */
const SIGNATURE_LENGTH = 64;

/**
 * The external signer's answer; a throw or rejection becomes a kit signing error whose message drops
 * the vendor's text and which sets no `cause`.
 */
async function signerCall(address: Address, sign: () => Promise<unknown>): Promise<unknown> {
  try {
    return await sign();
  } catch {
    throw new CriptonSigningError(
      address,
      `External signer ${address} failed to sign; nothing was sent`,
    );
  }
}

/**
 * The signer's own signature from one dictionary, as a kit-owned copy, or `undefined` when there is
 * none. Its `length` is read once and must be exactly 64 before anything is copied, so
 * an impossible or huge length allocates nothing; signatures of other addresses are never read.
 */
function ownCopyOf(address: Address, dictionary: unknown): SignatureBytes | undefined {
  const returned = (dictionary as SignatureDictionary | undefined)?.[address];
  if (returned === undefined) return undefined;
  if (returned.length !== SIGNATURE_LENGTH) {
    throw refused(address, "a signature of the wrong length");
  }
  return new Uint8Array(SIGNATURE_LENGTH).map((_, i) => Number(returned[i])) as SignatureBytes;
}

/**
 * The signer's own signature for each of `count` entries, as kit-owned copies. Every
 * read of the answer (the list check, each entry, each dictionary, each `length` and the copy) runs
 * inside the try: a throw becomes a kit signing error with no vendor text and no `cause`. Only an
 * error `refused` created passes unchanged, checked by identity (`isOwnRefusal`), never by class or
 * prototype: a `CriptonSigningError` the signer's own code throws is an unreadable answer too.
 */
async function ownSignaturesOf(
  address: Address,
  sign: () => Promise<unknown>,
  count: number,
): Promise<readonly (SignatureBytes | undefined)[]> {
  const answer = await signerCall(address, sign);
  try {
    if (!Array.isArray(answer)) throw refused(address, "no signature list");
    return Array.from({ length: count }, (_, i) => ownCopyOf(address, answer[i]));
  } catch (error) {
    if (isOwnRefusal(error)) throw error;
    throw refused(address, "an unreadable answer");
  }
}

/**
 * The signer's own signature, a kit-owned copy, verified over `messageBytes`. A missing
 * or invalid one throws `CriptonSigningError` before anything is sent.
 */
async function ownSignature(
  address: Address,
  signature: SignatureBytes | undefined,
  messageBytes: SignedBytes,
): Promise<SignatureDictionary> {
  if (signature === undefined) {
    throw refused(address, "no signature");
  }
  if (!(await verified(address, signature, messageBytes))) {
    throw refused(address, "an invalid signature");
  }
  return Object.freeze({ [address]: signature });
}

/** The kit's own bytes (the live array) next to a copy taken before the external signer runs. */
interface BytesSnapshot {
  current: SignedBytes;
  before: SignedBytes;
}

function snapshotOf(current: SignedBytes): BytesSnapshot {
  return { current, before: copyOf(current) };
}

function sameBytes(current: SignedBytes, snapshot: SignedBytes): boolean {
  if (current.length !== snapshot.length) return false;
  return current.every((byte, i) => byte === snapshot[i]);
}

/**
 * The signer's own signature over the bytes as they were before signing: the kit's bytes must still
 * equal the snapshot, and the signature is verified over it.
 */
async function ownUnchangedSignature(
  address: Address,
  signature: SignatureBytes | undefined,
  { current, before }: BytesSnapshot,
): Promise<SignatureDictionary> {
  if (!sameBytes(current, before)) {
    throw new CriptonSigningError(
      address,
      `External signer ${address} changed the signed bytes; nothing was sent`,
    );
  }
  return ownSignature(address, signature, before);
}

/**
 * The external signer behind a plain partial signer: it exposes no modifying or sending
 * function, so Kit always uses it as a partial signer, whatever else the external object implements.
 * The external signer gets copies of the message bytes; signatures are checked against a snapshot
 * taken before signing. The signer and its address come checked, at creation.
 */
export function guardedTransactionSigner({
  signer,
  address,
}: CheckedSigner): TransactionPartialSigner {
  return {
    address,
    async signTransactions(transactions, config) {
      const snapshots = transactions.map(({ messageBytes }) => snapshotOf(messageBytes));
      const copies = transactions.map((transaction) => ({
        ...transaction,
        messageBytes: copyOf(transaction.messageBytes),
      }));
      const signatures = await ownSignaturesOf(
        address,
        () => signer.signTransactions(copies, config),
        snapshots.length,
      );
      return Promise.all(
        snapshots.map((snapshot, i) => ownUnchangedSignature(address, signatures[i], snapshot)),
      );
    },
  };
}

/**
 * The external message signer behind a plain partial signer: only the signer's own
 * signature is kept, verified over each message's content before the proof is sent. The external
 * signer gets copies of the content; signatures are checked against a snapshot taken before signing.
 * The signer and its address come checked, the address read once, at creation.
 */
export function guardedMessageSigner({
  signer,
  address,
}: CheckedMessageSigner): MessagePartialSigner {
  return {
    address,
    async signMessages(messages, config) {
      const snapshots = messages.map(({ content }) => snapshotOf(content));
      const copies = messages.map((message) => ({ ...message, content: copyOf(message.content) }));
      const signatures = await ownSignaturesOf(
        address,
        () => signer.signMessages(copies, config),
        snapshots.length,
      );
      return Promise.all(
        snapshots.map((snapshot, i) => ownUnchangedSignature(address, signatures[i], snapshot)),
      );
    },
  };
}
