import { add, cmp, divPow10, sub, type SubmissionStatus } from "@criptonlabs/agent-apis-core";
import type { SolanaMeta, TransferReadinessResponse } from "./api-types.js";
import type { TransferIntent } from "./prepared-transfer.js";

export interface TransferSubmitLimits {
  maxAmount: string;
}

export interface SolanaSubmission {
  status: SubmissionStatus;
  signature: string;
  source: string;
  destination: string;
  mint: string;
  amount: string;
  delivered: { mint: string; amount: string } | null;
  code: string | null; // JSON text of the transaction or simulation error
  slot: number | null;
  blockhash: string; // the recent blockhash the transfer was signed with
  lastValidBlockHeight: number;
  feeSol: string | null;
  ataCreated: boolean;
  warnings: readonly string[];
  meta: SolanaMeta;
}

/** One token balance of a transaction: its owner, mint and raw amount (digits). */
export interface TokenBalanceEntry {
  owner: string;
  mint: string;
  amount: string;
}

/**
 * The balances of a finalized transaction that `deliveredOf` reads; the port's `SolanaTxBalances`
 * has this shape (the domain imports no application module).
 */
export interface TransferBalances {
  accountKeys: readonly string[];
  preBalances: readonly string[];
  postBalances: readonly string[];
  preTokenBalances: readonly TokenBalanceEntry[];
  postTokenBalances: readonly TokenBalanceEntry[];
}

/** What the node decided about a signed transfer (design D8); `feeLamports` null when unknown. */
export interface NodeVerdict {
  status: SubmissionStatus;
  code: string | null;
  slot: number | null;
  delivered: { mint: string; amount: string } | null;
  feeLamports: string | null;
}

/**
 * The parts of an outcome fixed once the transfer is signed: the intent, its readiness, and the
 * lifetime it was signed with (recent blockhash and window).
 */
export interface SignedFacts {
  intent: TransferIntent;
  readiness: TransferReadinessResponse;
  signature: string;
  blockhash: string;
  lastValidBlockHeight: number;
}

/** A submission about to sign (8.1 F2): its wallet, the recent blockhash it signs with and its intent. */
export interface InFlightTransfer {
  wallet: string;
  blockhash: string;
  intent: TransferIntent;
}

/**
 * Whether two submissions would sign the same transaction (design D2 step 11, 8.1 F2): the same
 * wallet, recent blockhash, source, destination, mint and amount.
 */
export function sameTransfer(a: InFlightTransfer, b: InFlightTransfer): boolean {
  return (
    a.wallet === b.wallet &&
    a.blockhash === b.blockhash &&
    a.intent.source === b.intent.source &&
    a.intent.destination === b.intent.destination &&
    a.intent.mint === b.intent.mint &&
    cmp(a.intent.amount, b.intent.amount) === 0
  );
}

/** Decimals of a lamport amount in SOL. */
const LAMPORT_DECIMALS = 9;

/** JSON text of an object's members, in their order; undefined members left out as JSON does. */
function objectText(value: object): string {
  const members = Object.entries(value).flatMap(([key, member]) =>
    member === undefined ? [] : [`${JSON.stringify(key)}:${errorCode(member)}`],
  );
  return `{${members.join(",")}}`;
}

/**
 * The JSON text of a transaction or simulation error as the RPC sent it (design D8): its integers,
 * which arrive as `bigint`, written as plain numbers.
 */
export function errorCode(err: unknown): string {
  if (typeof err === "bigint") return err.toString();
  if (Array.isArray(err)) return `[${err.map(errorCode).join(",")}]`;
  if (typeof err === "object" && err !== null) return objectText(err);
  return JSON.stringify(err) ?? "null";
}

/** The destination's lamport change in SOL; null when the destination is not an account of the transaction. */
function lamportDelta(tx: TransferBalances, destination: string): string | null {
  const index = tx.accountKeys.indexOf(destination);
  const pre = tx.preBalances[index];
  const post = tx.postBalances[index];
  if (index < 0 || pre === undefined || post === undefined) return null;
  return divPow10(sub(post, pre), LAMPORT_DECIMALS);
}

/** Sum of the raw amounts of `mint` held by `owner`. */
function heldBy(entries: readonly TokenBalanceEntry[], owner: string, mint: string): string {
  return entries
    .filter((entry) => entry.owner === owner && entry.mint === mint)
    .reduce((sum, entry) => add(sum, entry.amount), "0");
}

/**
 * What reached the destination (design D8): for SOL its lamport change, for a token the change of
 * the raw amounts it owns of that mint, in the asset's units.
 */
export function deliveredOf(
  tx: TransferBalances,
  destination: string,
  mint: string,
  decimals: number,
): { mint: string; amount: string } | null {
  if (mint === "SOL") {
    const amount = lamportDelta(tx, destination);
    return amount === null ? null : { mint, amount };
  }
  const post = heldBy(tx.postTokenBalances, destination, mint);
  const pre = heldBy(tx.preTokenBalances, destination, mint);
  return { mint, amount: divPow10(sub(post, pre), decimals) };
}

/** The outcome of a signed transfer from its signed facts and the node's verdict (design D9, Contracts). */
export function submissionOutcome(facts: SignedFacts, verdict: NodeVerdict): SolanaSubmission {
  const { intent, readiness } = facts;
  return {
    status: verdict.status,
    signature: facts.signature,
    source: intent.source,
    destination: intent.destination,
    mint: intent.mint,
    amount: intent.amount,
    delivered: verdict.delivered,
    code: verdict.code,
    slot: verdict.slot,
    blockhash: facts.blockhash,
    lastValidBlockHeight: facts.lastValidBlockHeight,
    feeSol: verdict.feeLamports === null ? null : divPow10(verdict.feeLamports, LAMPORT_DECIMALS),
    ataCreated: readiness.requires_ata_creation,
    warnings: readiness.warnings,
    meta: readiness.meta,
  };
}
