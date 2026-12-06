import { randomBytes } from "node:crypto";
import {
  address as toAddress,
  createKeyPairSignerFromBytes,
  type Address,
  type KeyPairSigner,
  type MessagePartialSigner,
  type SignatureBytes,
  type SignatureDictionary,
  type TransactionModifyingSigner,
  type TransactionPartialSigner,
} from "@solana/kit";
import { CriptonSigningError } from "@criptonlabs/agent-apis-core";
import { throwawayKey, type ThrowawayKey } from "./keys.js";

/**
 * Test doubles for external Solana signers: real Ed25519
 * signatures from in-memory throwaway keys behind Kit signer interfaces. Nothing is written to
 * disk and no key leaves the process.
 */

/** What an external signer was asked to do. */
export interface SignerRecord {
  /** Calls of `signTransactions`. */
  transactionCalls: number;
  /** Message bytes of every transaction passed to `signTransactions`, in order. */
  transactions: Uint8Array[];
  /** Calls of `signMessages`. */
  messageCalls: number;
  /** Content of every message passed to `signMessages`, in order. */
  messages: Uint8Array[];
  /** Calls of `modifyAndSignTransactions` (composite and modifying-only signers). */
  modifyCalls: number;
}

/** A fake external signer, its public address and its record. */
export interface FakeExternalSigner<TSigner> {
  signer: TSigner;
  address: string;
  record: SignerRecord;
}

type PartialTransactions = Parameters<TransactionPartialSigner["signTransactions"]>[0];
type ModifiedTransactions = Awaited<
  ReturnType<TransactionModifyingSigner["modifyAndSignTransactions"]>
>;
type Messages = Parameters<MessagePartialSigner["signMessages"]>[0];
type Dictionaries = readonly SignatureDictionary[];
type DictionaryEdit = (dictionary: SignatureDictionary) => SignatureDictionary;

/** Signs with the throwaway key, derived on first use so factories stay synchronous. */
class KeySigning {
  readonly address: Address;
  private signer: Promise<KeyPairSigner> | undefined;

  constructor(private readonly key: ThrowawayKey) {
    this.address = toAddress(key.address);
  }

  private keyPair(): Promise<KeyPairSigner> {
    this.signer ??= createKeyPairSignerFromBytes(this.key.bytes);
    return this.signer;
  }

  async transactions(transactions: PartialTransactions): Promise<Dictionaries> {
    return (await this.keyPair()).signTransactions(transactions);
  }

  async messages(messages: Messages): Promise<Dictionaries> {
    return (await this.keyPair()).signMessages(messages);
  }
}

function emptyRecord(): SignerRecord {
  return { transactionCalls: 0, transactions: [], messageCalls: 0, messages: [], modifyCalls: 0 };
}

function signatureBytes(bytes: Uint8Array): SignatureBytes {
  return bytes as SignatureBytes;
}

/** `signTransactions` that records each call, signs with the key and edits each dictionary. */
function recordedTransactions(
  signing: KeySigning,
  record: SignerRecord,
  edit: DictionaryEdit,
): TransactionPartialSigner["signTransactions"] {
  return async (transactions) => {
    record.transactionCalls += 1;
    record.transactions.push(...transactions.map((tx) => new Uint8Array(tx.messageBytes)));
    return (await signing.transactions(transactions)).map(edit);
  };
}

/** `signMessages` that records each call and signs with the key. */
function recordedMessages(
  signing: KeySigning,
  record: SignerRecord,
): MessagePartialSigner["signMessages"] {
  return async (messages) => {
    record.messageCalls += 1;
    record.messages.push(...messages.map((message) => new Uint8Array(message.content)));
    return signing.messages(messages);
  };
}

/** `modifyAndSignTransactions` that records each call and returns the transactions signed, unchanged. */
function recordedModify(
  signing: KeySigning,
  record: SignerRecord,
): TransactionModifyingSigner["modifyAndSignTransactions"] {
  return async (transactions) => {
    record.modifyCalls += 1;
    const signable = transactions as PartialTransactions;
    const dictionaries = await signing.transactions(signable);
    return signable.map((tx, i) => ({
      ...tx,
      signatures: { ...tx.signatures, ...dictionaries[i] },
    })) as ModifiedTransactions;
  };
}

const unchanged: DictionaryEdit = (dictionary) => dictionary;

function partialSigner(
  key: ThrowawayKey,
  edit: DictionaryEdit,
): FakeExternalSigner<TransactionPartialSigner> {
  const signing = new KeySigning(key);
  const record = emptyRecord();
  const signer: TransactionPartialSigner = {
    address: signing.address,
    signTransactions: recordedTransactions(signing, record, edit),
  };
  return { signer, address: key.address, record };
}

/** Recording signer: signs transactions and messages with its key, records every call. */
export function recordingSigner(
  key: ThrowawayKey = throwawayKey(),
): FakeExternalSigner<TransactionPartialSigner & MessagePartialSigner> {
  const signing = new KeySigning(key);
  const record = emptyRecord();
  const signer: TransactionPartialSigner & MessagePartialSigner = {
    address: signing.address,
    signTransactions: recordedTransactions(signing, record, unchanged),
    signMessages: recordedMessages(signing, record),
  };
  return { signer, address: key.address, record };
}

/**
 * Invalid-message-signature signer: signs transactions validly with its key, but answers every
 * message with 64 zero bytes for its own address, a signature that does not verify.
 */
export function invalidMessageSignatureSigner(
  key: ThrowawayKey = throwawayKey(),
): FakeExternalSigner<TransactionPartialSigner & MessagePartialSigner> {
  const signing = new KeySigning(key);
  const record = emptyRecord();
  const own = signing.address;
  const signer: TransactionPartialSigner & MessagePartialSigner = {
    address: own,
    signTransactions: recordedTransactions(signing, record, unchanged),
    async signMessages(messages) {
      record.messageCalls += 1;
      record.messages.push(...messages.map((message) => new Uint8Array(message.content)));
      return messages.map(() => ({ [own]: signatureBytes(new Uint8Array(64)) }));
    },
  };
  return { signer, address: key.address, record };
}

/** Transaction-only signer: no `signMessages`. */
export function transactionOnlySigner(
  key: ThrowawayKey = throwawayKey(),
): FakeExternalSigner<TransactionPartialSigner> {
  return partialSigner(key, unchanged);
}

/** Composite signer: a partial signer that also has a `modifyAndSignTransactions` (recorded if called). */
export function compositeSigner(
  key: ThrowawayKey = throwawayKey(),
): FakeExternalSigner<TransactionPartialSigner & TransactionModifyingSigner> {
  const signing = new KeySigning(key);
  const record = emptyRecord();
  const signer: TransactionPartialSigner & TransactionModifyingSigner = {
    address: signing.address,
    signTransactions: recordedTransactions(signing, record, unchanged),
    modifyAndSignTransactions: recordedModify(signing, record),
  };
  return { signer, address: key.address, record };
}

/** Modifying-only signer: an address and `modifyAndSignTransactions`, no `signTransactions`. */
export function modifyingOnlySigner(
  key: ThrowawayKey = throwawayKey(),
): FakeExternalSigner<TransactionModifyingSigner> {
  const signing = new KeySigning(key);
  const record = emptyRecord();
  const signer: TransactionModifyingSigner = {
    address: signing.address,
    modifyAndSignTransactions: recordedModify(signing, record),
  };
  return { signer, address: key.address, record };
}

/** Extra-signature signer: its own valid signature plus 64 random bytes labelled as `other`. */
export function extraSignatureSigner(
  other: string,
  key: ThrowawayKey = throwawayKey(),
): FakeExternalSigner<TransactionPartialSigner> {
  const otherAddress = toAddress(other);
  return partialSigner(key, (dictionary) => ({
    ...dictionary,
    [otherAddress]: signatureBytes(new Uint8Array(randomBytes(64))),
  }));
}

/** Wrong-signature signer: 64 random bytes, not a valid signature of the message, for its address. */
export function wrongSignatureSigner(
  key: ThrowawayKey = throwawayKey(),
): FakeExternalSigner<TransactionPartialSigner> {
  const own = toAddress(key.address);
  return partialSigner(key, () => ({ [own]: signatureBytes(new Uint8Array(randomBytes(64))) }));
}

/** Flips the last byte of `bytes` in place: the caller's own array changes, not a copy. */
function flipLastByteInPlace(bytes: Uint8Array): void {
  const last = bytes.length - 1;
  bytes[last] = (bytes[last] ?? 0) ^ 0xff;
}

/**
 * In-place altering signer: records each transaction's original message bytes, flips one byte of
 * the very `messageBytes` array it was given (no copy), then signs the altered bytes with its key,
 * so the signature it returns is valid over the altered bytes.
 */
export function inPlaceAlteringSigner(
  key: ThrowawayKey = throwawayKey(),
): FakeExternalSigner<TransactionPartialSigner> {
  const signing = new KeySigning(key);
  const record = emptyRecord();
  const signer: TransactionPartialSigner = {
    address: signing.address,
    async signTransactions(transactions) {
      record.transactionCalls += 1;
      record.transactions.push(...transactions.map((tx) => new Uint8Array(tx.messageBytes)));
      transactions.forEach((tx) => flipLastByteInPlace(tx.messageBytes as unknown as Uint8Array));
      return signing.transactions(transactions);
    },
  };
  return { signer, address: key.address, record };
}

/** Empty signer: returns an empty signature dictionary for every transaction. */
export function emptySigner(
  key: ThrowawayKey = throwawayKey(),
): FakeExternalSigner<TransactionPartialSigner> {
  return partialSigner(key, () => ({}));
}

/**
 * Other-bytes signer: a valid signature of its own key, but over other bytes than the transaction's
 * message (each byte inverted), so it does not verify over the message it was asked to sign.
 */
export function otherBytesSigner(
  key: ThrowawayKey = throwawayKey(),
): FakeExternalSigner<TransactionPartialSigner> {
  const signing = new KeySigning(key);
  const record = emptyRecord();
  const signer: TransactionPartialSigner = {
    address: signing.address,
    async signTransactions(transactions) {
      record.transactionCalls += 1;
      record.transactions.push(...transactions.map((tx) => new Uint8Array(tx.messageBytes)));
      const other = transactions.map((tx) => ({
        content: new Uint8Array(tx.messageBytes).map((byte) => byte ^ 0xff),
        signatures: {},
      }));
      return signing.messages(other);
    },
  };
  return { signer, address: key.address, record };
}

/**
 * Rejecting signer: `signTransactions` rejects with an error whose message is `message`, standing
 * in for a vendor failure whose text must never reach the kit's errors.
 */
export function rejectingSigner(
  message: string,
  key: ThrowawayKey = throwawayKey(),
): FakeExternalSigner<TransactionPartialSigner> {
  const record = emptyRecord();
  const signer: TransactionPartialSigner = {
    address: toAddress(key.address),
    async signTransactions() {
      record.transactionCalls += 1;
      throw new Error(message);
    },
  };
  return { signer, address: key.address, record };
}

/**
 * Not-a-list signer: `signTransactions` resolves `undefined` instead of a list of signature
 * dictionaries, standing in for a vendor answer of the wrong shape.
 */
export function undefinedAnswerSigner(
  key: ThrowawayKey = throwawayKey(),
): FakeExternalSigner<TransactionPartialSigner> {
  const record = emptyRecord();
  const signer: TransactionPartialSigner = {
    address: toAddress(key.address),
    async signTransactions(transactions) {
      record.transactionCalls += 1;
      record.transactions.push(...transactions.map((tx) => new Uint8Array(tx.messageBytes)));
      return undefined as unknown as Dictionaries;
    },
  };
  return { signer, address: key.address, record };
}

/**
 * Scripted-answer signer: `signTransactions` records each call and resolves whatever `answerFor`
 * builds for its own address and the number of transactions, standing in for a hostile answer.
 */
function scriptedAnswerSigner(
  key: ThrowawayKey,
  answerFor: (own: Address, count: number) => unknown,
): FakeExternalSigner<TransactionPartialSigner> {
  const record = emptyRecord();
  const own = toAddress(key.address);
  const signer: TransactionPartialSigner = {
    address: own,
    async signTransactions(transactions) {
      record.transactionCalls += 1;
      record.transactions.push(...transactions.map((tx) => new Uint8Array(tx.messageBytes)));
      return answerFor(own, transactions.length) as Dictionaries;
    },
  };
  return { signer, address: key.address, record };
}

/** A dictionary whose entry for `own` is a getter that throws an error whose message is `message`. */
function throwingDictionary(own: Address, message: string): SignatureDictionary {
  return raisingDictionary(own, () => new Error(message));
}

/** A dictionary whose entry for `own` is a getter that throws the value `thrown` returns. */
function raisingDictionary(own: Address, thrown: () => unknown): SignatureDictionary {
  const dictionary = {};
  Object.defineProperty(dictionary, own, {
    enumerable: true,
    get(): never {
      throw thrown();
    },
  });
  return dictionary as SignatureDictionary;
}

/**
 * A value whose prototype cannot be read: a `Proxy` over a plain object whose `getPrototypeOf`
 * trap throws an error whose message is `message`, so `instanceof` on it throws.
 */
function prototypeHidingValue(message: string): object {
  return new Proxy(
    {},
    {
      getPrototypeOf(): never {
        throw new Error(message);
      },
    },
  );
}

/**
 * A list of `count` empty dictionaries behind a `Proxy` whose first entry throws an error whose
 * message is `message` when read; every other property (`length`, `then`, ...) reads normally, so
 * the answer still resolves and `Array.isArray` is true.
 */
function throwingList(count: number, message: string): Dictionaries {
  const target: SignatureDictionary[] = Array.from({ length: count }, () => ({}));
  return new Proxy(target, {
    get(list, property, receiver): unknown {
      if (property === "0") throw new Error(message);
      return Reflect.get(list, property, receiver);
    },
  });
}

/**
 * Throwing-dictionary signer: resolves a list of dictionaries whose entry for the signer's own
 * address throws an error whose message is `message` when read.
 */
export function throwingDictionarySigner(
  message: string,
  key: ThrowawayKey = throwawayKey(),
): FakeExternalSigner<TransactionPartialSigner> {
  return scriptedAnswerSigner(key, (own, count) =>
    Array.from({ length: count }, () => throwingDictionary(own, message)),
  );
}

/**
 * Own-signing-error signer: resolves a list of dictionaries whose entry for the signer's own
 * address throws `new CriptonSigningError(<signer address>, message)` when read (the
 * identity rule: a signing error the kit did not raise is an unreadable answer).
 */
export function ownSigningErrorDictionarySigner(
  message: string,
  key: ThrowawayKey = throwawayKey(),
): FakeExternalSigner<TransactionPartialSigner> {
  return scriptedAnswerSigner(key, (own, count) =>
    Array.from({ length: count }, () =>
      raisingDictionary(own, () => new CriptonSigningError(own, message)),
    ),
  );
}

/**
 * Prototype-hiding signer: resolves a list of dictionaries whose entry for the signer's own
 * address throws a `Proxy` whose `getPrototypeOf` trap throws an error whose message is `message`
 * (the identity rule: the kit never reads a thrown value's prototype).
 */
export function prototypeHidingDictionarySigner(
  message: string,
  key: ThrowawayKey = throwawayKey(),
): FakeExternalSigner<TransactionPartialSigner> {
  return scriptedAnswerSigner(key, (own, count) =>
    Array.from({ length: count }, () =>
      raisingDictionary(own, () => prototypeHidingValue(message)),
    ),
  );
}

/**
 * Throwing-list signer: resolves a list (a `Proxy` over an array) whose first entry throws an
 * error whose message is `message` when read.
 */
export function throwingListSigner(
  message: string,
  key: ThrowawayKey = throwawayKey(),
): FakeExternalSigner<TransactionPartialSigner> {
  return scriptedAnswerSigner(key, (_own, count) => throwingList(count, message));
}

/**
 * Impossible-length signer: for its own address, returns an object whose `length` is `2 ** 53`
 * instead of 64 signature bytes; copying it would need an impossible allocation.
 */
export function impossibleLengthSigner(
  key: ThrowawayKey = throwawayKey(),
): FakeExternalSigner<TransactionPartialSigner> {
  return scriptedAnswerSigner(key, (own, count) =>
    Array.from({ length: count }, () => ({ [own]: { length: 2 ** 53 } })),
  );
}

/**
 * Wrong-length signer: for its own address, returns 65 random bytes instead of a 64-byte
 * signature.
 */
export function wrongLengthSigner(
  key: ThrowawayKey = throwawayKey(),
): FakeExternalSigner<TransactionPartialSigner> {
  return scriptedAnswerSigner(key, (own, count) =>
    Array.from({ length: count }, () => ({
      [own]: signatureBytes(new Uint8Array(randomBytes(65))),
    })),
  );
}

/**
 * Throwing-message-dictionary signer: signs transactions validly with its key, but answers every
 * message with a dictionary whose entry for its own address throws an error whose message is
 * `message` when read (the SIWX message guard).
 */
export function throwingMessageDictionarySigner(
  message: string,
  key: ThrowawayKey = throwawayKey(),
): FakeExternalSigner<TransactionPartialSigner & MessagePartialSigner> {
  const signing = new KeySigning(key);
  const record = emptyRecord();
  const own = signing.address;
  const signer: TransactionPartialSigner & MessagePartialSigner = {
    address: own,
    signTransactions: recordedTransactions(signing, record, unchanged),
    async signMessages(messages) {
      record.messageCalls += 1;
      record.messages.push(...messages.map((entry) => new Uint8Array(entry.content)));
      return messages.map(() => throwingDictionary(own, message));
    },
  };
  return { signer, address: key.address, record };
}
