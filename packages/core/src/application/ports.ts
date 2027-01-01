import type { CreditSummaryResponse } from "../domain/credit-summary.js";
import type { PaymentOption } from "../domain/payment-option.js";
import type { QuestionCatalog } from "../domain/question-catalog.js";
import type { SharedSessionBudget } from "../domain/shared-session-budget.js";

export type Transport = (url: string, init: RequestInit) => Promise<Response>;

export interface X402Payer {
  selectOption(accepts: readonly PaymentOption[]): PaymentOption | null;
  createPaymentHeaders(
    paymentRequired: unknown,
    option: PaymentOption,
  ): Promise<Record<string, string>>;
  /** Decimal amount of the option in the asset's units; absent means `option.amount` already is. */
  decimalAmount?(option: PaymentOption): string;
  /**
   * Runs `task` (signing and the paid retry) after every earlier task of the same exclusive group
   * has settled, and settles with the task's outcome; may reject before running `task`, in which
   * case nothing was signed. Absent: payments may overlap.
   */
  exclusive?<T>(task: () => Promise<T>): Promise<T>;
}

export interface PaymentReceipt {
  transaction: string;
  network: string;
  asset: string;
  amount: string;
  payer?: string;
}

export interface Clock {
  nowMs(): number;
}

export interface Sleeper {
  sleep(ms: number): Promise<void>;
}

/** Denomination to decimal units. */
export type CreditBalance = Readonly<Record<string, string>>;

export interface CallOptions {
  idempotencyKey?: string;
}

export interface SiwxChallenge {
  domain: string;
  uri: string;
  version: string;
  nonce: string;
  issuedAt: string;
  expirationTime?: string;
  statement?: string;
  chainId: string;
  type: string;
  signatureScheme?: string;
}

export interface SiwxSigner {
  /** CAIP-2 chain the wallet signs for. */
  readonly chainId: string;
  /** The SIGN-IN-WITH-X header value. */
  proofHeader(challenge: SiwxChallenge, requestUrl: string): Promise<string>;
}

export interface KitResponse<T> {
  data: T;
  receipt: PaymentReceipt | null;
  credits: CreditBalance | null;
  replayed: boolean;
}

/** What one data request cost. */
export type ApiCallCost =
  | { readonly kind: "none" }
  | { readonly kind: "payment"; readonly receipt: Readonly<PaymentReceipt> }
  /** Prepaid credits: the balance left per denomination, not the amount of this call. */
  | { readonly kind: "credits"; readonly remaining: CreditBalance }
  /** Something that can cost was sent, and its outcome is not certain. */
  | { readonly kind: "unknown" };

/** One data request, reported when it ends. */
export interface ApiCall {
  /** The URL's path, without origin or query. */
  readonly path: string;
  /** Whether the caller gets data. */
  readonly ok: boolean;
  readonly cost: ApiCallCost;
}

export interface NetworkDescriptor {
  network: string;
  productToken: string;
  /** Default timeouts by route; the client's `timeoutMs` goes before them. */
  routeTimeoutsMs?: Record<string, number>;
}

/**
 * Per-call payment opt-in, used with tier `pro` or with `afterFreeQuota`; the payer is
 * `KitConfig.wallet`.
 */
export interface PaymentConfig {
  maxPerCall: string;
  /** This client's own budget, or one shared with other clients (`createSharedSessionBudget`). */
  sessionBudget?: string | SharedSessionBudget;
  /**
   * On the free tier, pay a call that the API refuses because the daily free quota is spent, within
   * the same limits. Off unless it is exactly `true`; nothing changes with tier `pro`.
   */
  afterFreeQuota?: boolean;
}

export interface CreditsConfig {
  token?: string;
  /** The wallet's SIWX signer: rotation always, spending only with `siwxSpend`. */
  siwxSigner?: SiwxSigner;
  /** Answer sign-in-with-x challenges on data requests. */
  siwxSpend?: boolean;
  topupBudget?: string;
}

export interface TopupRequest {
  bundle: string;
  maxAmount: string;
}

export interface TopupResult {
  bundle: string;
  token: string;
  wallet: string | null;
  denomination: string | null;
  balance: string | null;
  lotExpiresAt: string | null;
  pending: boolean | null;
  receipt: PaymentReceipt | null;
  toJSON(): Omit<TopupResult, "token" | "toJSON"> & { token: "[redacted]" };
}

export interface RotationResult {
  token: string;
  toJSON(): { token: "[redacted]" };
}

export interface PriceIndexEntry {
  resource: string;
  mode: string;
  denominations: readonly {
    denomination: "EUR" | "USD" | (string & {});
    /** Decimal string of consumption units. */
    debit: string;
    approxCalls?: number;
  }[];
  prices: readonly {
    amount: string;
    asset: string;
    network?: string;
    mint?: string;
    issuer?: string;
    currency?: string;
  }[];
}

/** A Solana settlement asset accepted by the API, with its mint. */
export interface PriceIndexAsset {
  readonly asset: string;
  readonly mint: string;
}

/** An asset of the XRPL rail. */
export interface PriceIndexXrplAsset {
  readonly asset: string;
  readonly issuer: string;
  readonly currency: string;
  /** Readable text of a 40-hex code; `null` when not printable ASCII; absent for XRP and 3-character codes. */
  readonly currencyAscii?: string | null;
}

/** The XRPL rail, present only while it is active. */
export interface PriceIndexXrplRail {
  readonly network: string;
  readonly assets: readonly PriceIndexXrplAsset[];
}

/** A prepaid top-up on sale. */
export interface PriceIndexBundle {
  readonly id: string;
  readonly denomination: "EUR" | "USD" | (string & {});
  /** Decimal string in EUR or USD (its denomination), VAT included. */
  readonly paid: string;
  /** Decimal string of consumption units of its denomination, never an amount of money. */
  readonly creditedUnits: string;
  readonly topup: { readonly rest: string; readonly mcp: string };
}

export interface PriceIndex {
  paymentsMode: string | null;
  routes: readonly PriceIndexEntry[];
  /** Every accepted Solana settlement asset with its mint, in offer order; absent when not sent. */
  assets?: readonly PriceIndexAsset[];
  /** The XRPL rail; absent while it is not active. */
  xrpl?: PriceIndexXrplRail;
  /** Top-ups on sale, in table order; absent while top-ups are not sold. */
  bundles?: readonly PriceIndexBundle[];
}

export interface CreditsApi {
  topup(request: TopupRequest): Promise<TopupResult>;
  lastKnownBalance(): CreditBalance | null;
  topupSpent(): string;
  hasToken(): boolean;
  /** Reads the credit summary on an explicit call; `credits` and `receipt` are null, `replayed` false. */
  summary(): Promise<KitResponse<CreditSummaryResponse>>;
}

export interface KitConfig {
  baseUrl?: string;
  tier?: "free" | "pro";
  timeoutMs?: number;
  transport?: Transport;
  clock?: Clock;
  wallet?: X402Payer;
  payment?: PaymentConfig;
  credits?: CreditsConfig;
  /** Called once per data request, when it ends; not awaited, and its failures are ignored. */
  onApiCall?: (call: ApiCall) => void;
}

/**
 * What the loader writes to a question catalog cache. What it reads is `unknown`: the port is
 * caller code, so every member is checked and the `jws` is verified again before any use.
 */
export interface CatalogCacheEntry {
  readonly etag: string | null;
  readonly jws: string;
}

/** A caller-supplied store for the last accepted catalog; both calls must settle. */
export interface CatalogCache {
  read(): Promise<CatalogCacheEntry | null>;
  write(entry: CatalogCacheEntry): Promise<void>;
}

export type CatalogFetchResult =
  /** `etag` is the raw `ETag` header; the use case validates it (`entityTagOrNull`). */
  | { readonly kind: "body"; readonly etag: string | null; readonly body: string }
  | { readonly kind: "not-modified" }
  | { readonly kind: "failed"; readonly reason: "network" | "status" | "too-large" };

/** One request for the catalog, conditional when `ifNoneMatch` is a string. Never rejects. */
export interface CatalogSource {
  fetch(ifNoneMatch: string | null): Promise<CatalogFetchResult>;
}

export type CatalogVerification =
  | { readonly kind: "verified"; readonly payload: Uint8Array }
  | { readonly kind: "refused"; readonly reason: "envelope" | "unknown-key" | "signature" };

export interface CatalogVerifier {
  verify(jws: string): Promise<CatalogVerification>;
}

export interface CatalogParser {
  parse(payload: Uint8Array): QuestionCatalog | null;
}
