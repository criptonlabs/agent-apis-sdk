import {
  CriptonValidationError,
  divPow10,
  maxDecimals,
  type Meta,
  type SubmissionStatus,
} from "@criptonlabs/agent-apis-core";
import { parseAsset } from "./asset.js";
import type { PaymentIntent, PreparedPayment, TxAmount } from "./prepared-payment.js";

export interface PaymentSubmitLimits {
  maxAmount: string; // most the destination may receive, delivered asset
  maxSendMax?: string; // most SendMax may be, source asset; required for cross-currency
}

export interface XrplSubmission {
  status: SubmissionStatus;
  hash: string;
  source: string;
  destination: string;
  destinationTag: number | null;
  asset: string;
  amount: string;
  sourceAsset: string | null;
  sendMax: string | null; // decimal, source asset units
  delivered: { asset: string; amount: string } | null;
  code: string | null; // final TransactionResult, or the tem preliminary result
  ledgerIndex: number | null;
  lastLedgerSequence: number;
  feeXrp: string;
  warnings: readonly string[];
  meta: Meta;
}

/** What the node decided about a signed payment (design D5); `feeDrops` null when unknown. */
export interface NodeVerdict {
  status: SubmissionStatus;
  code: string | null;
  ledgerIndex: number | null;
  delivered: { asset: string; amount: string } | null;
  feeDrops: string | null;
}

/** The parts of an outcome fixed once the payment is signed: the intent, the build and its window. */
export interface SignedFacts {
  intent: PaymentIntent;
  prepared: PreparedPayment;
  hash: string;
  lastLedgerSequence: number;
}

/** An XRP amount in drops: digits only. */
const DROPS = /^\d+$/;

/** "XRP" or "CURRENCY.issuer" normalized as parseAsset does; MPT refused (CriptonValidationError, `field`). */
export function sendAssetKey(field: string, asset: string): string {
  const parsed = parseAsset(field, asset);
  if (parsed.kind === "issued") return `${parsed.currency}.${parsed.issuer}`;
  return "XRP";
}

/** The XRP decimals rule as preparation applies it to the delivered amount. */
export function assertXrpDecimals(intent: PaymentIntent): void {
  if (intent.asset !== "XRP" || maxDecimals(intent.amount) <= 6) return;
  throw new CriptonValidationError("amount", "amount allows at most 6 decimals for XRP");
}

/** A transaction amount as a decimal in its asset's units (XRP drops converted to XRP). */
export function decimalOf(amount: TxAmount): string {
  return typeof amount === "string" ? divPow10(amount, 6) : amount.value;
}

/** An issued `delivered_amount` as `CURRENCY.issuer` and its `value` as given; null when unreadable. */
function issuedDelivered(raw: Record<string, unknown>): { asset: string; amount: string } | null {
  const { currency, issuer, value } = raw;
  if (typeof currency !== "string" || typeof issuer !== "string") return null;
  if (typeof value !== "string") return null;
  return { asset: `${currency}.${issuer}`, amount: value };
}

/** `meta.delivered_amount` as a decimal amount in its asset; null when absent or unreadable. */
export function deliveredOf(raw: unknown): { asset: string; amount: string } | null {
  if (typeof raw === "string") {
    return DROPS.test(raw) ? { asset: "XRP", amount: divPow10(raw, 6) } : null;
  }
  if (typeof raw !== "object" || raw === null) return null;
  return issuedDelivered(raw as Record<string, unknown>);
}

/** The outcome of a signed payment from its signed facts and the node's verdict (design D9, Contracts). */
export function submissionOutcome(facts: SignedFacts, verdict: NodeVerdict): XrplSubmission {
  const { intent, prepared } = facts;
  const sendMax = prepared.transaction.SendMax;
  return {
    status: verdict.status,
    hash: facts.hash,
    source: intent.source,
    destination: intent.destination,
    destinationTag: intent.destinationTag ?? null,
    asset: intent.asset,
    amount: intent.amount,
    sourceAsset: sendMax === undefined ? null : (intent.sourceAsset ?? null),
    sendMax: sendMax === undefined ? null : decimalOf(sendMax),
    delivered: verdict.delivered,
    code: verdict.code,
    ledgerIndex: verdict.ledgerIndex,
    lastLedgerSequence: facts.lastLedgerSequence,
    feeXrp: divPow10(verdict.feeDrops ?? prepared.transaction.Fee, 6),
    warnings: prepared.readiness.warnings,
    meta: prepared.meta,
  };
}
