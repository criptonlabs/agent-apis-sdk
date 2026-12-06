import type { Transport } from "@criptonlabs/agent-apis-core";
import {
  getBase64Encoder,
  getCompiledTransactionMessageDecoder,
  getTransactionDecoder,
} from "@solana/kit";

// Environment, guards and request recording shared by the Solana devnet end-to-end suites
// (CONTRIBUTING.md, "End-to-end checks on the test networks"). Errors name the variable, never its value.

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function requireEnv(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === "") throw new Error(`${name} is required`);
  return value;
}

/** The local API base URL; refuses any host but this machine and any Solana network but devnet. */
export function guardedBaseUrl(): string {
  const baseUrl = requireEnv("CRIPTON_E2E_BASE_URL");
  if (!LOCAL_HOSTS.has(new URL(baseUrl).hostname)) {
    throw new Error("CRIPTON_E2E_BASE_URL must point to localhost, 127.0.0.1 or [::1]");
  }
  if (process.env["CRIPTON_SOLANA_NETWORK"] !== "devnet") {
    throw new Error("CRIPTON_SOLANA_NETWORK must be 'devnet'");
  }
  return baseUrl;
}

/** The devnet payer key, read from the environment only and never printed. */
export function payerKey(): string {
  return requireEnv("CRIPTON_SOLANA_PAYER_KEY");
}

/**
 * The Solana devnet destination of the submission suites; a missing one names the variable only.
 */
export function submitDestination(): string {
  return requireEnv("CRIPTON_E2E_SOLANA_DESTINATION");
}

/** A decimal string the run needs; a missing one fails the test naming only what is missing. */
export function decimalOf(value: string | null | undefined, what: string): string {
  if (typeof value !== "string") throw new Error(`${what} is missing`);
  return value;
}

/** The error a call rejects with, or `undefined` when it resolves. */
export async function rejectionOf(call: Promise<unknown>): Promise<unknown> {
  return call.then(
    () => undefined,
    (error: unknown) => error,
  );
}

/** The version of a signed transaction as Kit decodes it. */
export type SignedVersion = 0 | 1 | "legacy";

/** The public fields of one 402 entry that identify it, plus the versions it declares (`null` when absent). */
export interface ChallengeEntry {
  scheme: string | null;
  network: string | null;
  asset: string | null;
  amount: string | null;
  payTo: string | null;
  feePayer: string | null;
  transactionVersions: readonly number[] | null;
}

/** What a recorded request carried; header values are never kept, only presence, sizes and public facts. */
export interface SentRequest {
  method: string;
  path: string;
  authorization: boolean;
  siwx: boolean;
  /** UTF-8 byte length of the `PAYMENT-SIGNATURE` header, `null` when absent. */
  paymentSignatureBytes: number | null;
  /** The version of the transaction in `PAYMENT-SIGNATURE`, `null` when the header is absent. */
  paymentVersion: SignedVersion | null;
  /** `accepted.extra.transactionVersions` echoed in `PAYMENT-SIGNATURE`; `null` also when the member is absent. */
  acceptedTransactionVersions: readonly number[] | null;
  /** `accepted.extra.feePayer` echoed in `PAYMENT-SIGNATURE`, `null` when absent. */
  acceptedFeePayer: string | null;
  /** The identifying fields of `accepted` in `PAYMENT-SIGNATURE`, `null` when the header is absent. */
  accepted: ChallengeEntry | null;
  /** The entries of the 402 this request received, `null` when the answer was not a decodable 402. */
  challengeEntries: readonly ChallengeEntry[] | null;
}

type Fields = Record<string, unknown>;

function fieldsOf(value: unknown): Fields | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Fields)
    : null;
}

function textOf(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function versionsOf(value: unknown): readonly number[] | null {
  return Array.isArray(value) && value.every((item) => typeof item === "number")
    ? (value as number[])
    : null;
}

function decodeJson(header: string): Fields | null {
  return fieldsOf(JSON.parse(Buffer.from(header, "base64").toString("utf8")));
}

function challengeEntry(raw: unknown): ChallengeEntry {
  const fields = fieldsOf(raw) ?? {};
  const extra = fieldsOf(fields["extra"]) ?? {};
  return {
    scheme: textOf(fields["scheme"]),
    network: textOf(fields["network"]),
    asset: textOf(fields["asset"]),
    amount: textOf(fields["amount"]),
    payTo: textOf(fields["payTo"]),
    feePayer: textOf(extra["feePayer"]),
    transactionVersions: versionsOf(extra["transactionVersions"]),
  };
}

/** The entries of a 402's `PAYMENT-REQUIRED` header, `null` when the answer is not a 402 with one. */
function challengeEntriesOf(response: Response): readonly ChallengeEntry[] | null {
  const header = response.status === 402 ? response.headers.get("payment-required") : null;
  const accepts = header === null ? null : decodeJson(header)?.["accepts"];
  return Array.isArray(accepts) ? accepts.map(challengeEntry) : null;
}

/** The version of the transaction a decoded `PAYMENT-SIGNATURE` payload carries. */
function signedVersionOf(payload: Fields): SignedVersion {
  const encoded = textOf(fieldsOf(payload["payload"])?.["transaction"]);
  if (encoded === null) throw new Error("PAYMENT-SIGNATURE carries no transaction");
  const wire = new Uint8Array(getBase64Encoder().encode(encoded));
  const message = getCompiledTransactionMessageDecoder().decode(
    getTransactionDecoder().decode(wire).messageBytes,
  );
  return message.version;
}

type PaymentFacts = Pick<
  SentRequest,
  "paymentVersion" | "acceptedTransactionVersions" | "acceptedFeePayer" | "accepted"
>;

const NO_PAYMENT: PaymentFacts = {
  paymentVersion: null,
  acceptedTransactionVersions: null,
  acceptedFeePayer: null,
  accepted: null,
};

/** Version, echoed `extra.transactionVersions` and fee payer of a `PAYMENT-SIGNATURE`; the transaction itself is dropped. */
function paymentFactsOf(signature: string | null): PaymentFacts {
  if (signature === null) return NO_PAYMENT;
  const payload = decodeJson(signature);
  if (payload === null) throw new Error("PAYMENT-SIGNATURE is not a JSON object");
  const extra = fieldsOf(fieldsOf(payload["accepted"])?.["extra"]);
  return {
    paymentVersion: signedVersionOf(payload),
    acceptedTransactionVersions: versionsOf(extra?.["transactionVersions"]),
    acceptedFeePayer: textOf(extra?.["feePayer"]),
    accepted: challengeEntry(payload["accepted"]),
  };
}

/** A transport that records each request into `log` and sends it with the global fetch. */
export function recordingTransport(log: SentRequest[]): Transport {
  return async (url, init) => {
    const headers = new Headers(init.headers);
    const signature = headers.get("payment-signature");
    const record: SentRequest = {
      method: init.method ?? "GET",
      path: new URL(url).pathname,
      authorization: headers.has("authorization"),
      siwx: headers.has("sign-in-with-x"),
      paymentSignatureBytes:
        signature === null ? null : new TextEncoder().encode(signature).byteLength,
      ...paymentFactsOf(signature),
      challengeEntries: null,
    };
    log.push(record);
    const response = await fetch(url, init);
    record.challengeEntries = challengeEntriesOf(response);
    return response;
  };
}
