import {
  addPercentFloor,
  CriptonRefusalError,
  CriptonResponseError,
  CriptonValidationError,
  cmp,
  maxDecimals,
  mulPow10,
  type Meta,
} from "@criptonlabs/agent-apis-core";
import type { FeeResponse, PathsResponse, ReadinessResponse } from "./api-types.js";
import { parseAsset } from "./asset.js";
import { assertClassicAddress, assertDestinationTag, assertDrops } from "./validation.js";

export type FeeTier = "economy" | "standard" | "priority";

/** The operator's fee cap when none is configured: 2 XRP, the `xrpl` default `maxFeeXRP`. */
export const DEFAULT_MAX_FEE_DROPS = "2000000";

/** The API's tier drops: an integer string. */
const TIER_DROPS = /^[0-9]+$/;

export interface PaymentIntent {
  source: string;
  destination: string;
  asset: string;
  amount: string;
  destinationTag?: number;
  sourceAsset?: string;
  sendMaxTolerancePct?: string;
  feeTier?: FeeTier;
  maxFeeDrops?: string;
}

export type TxAmount = string | { currency: string; issuer: string; value: string };

export interface UnsignedPayment {
  TransactionType: "Payment";
  Account: string;
  Destination: string;
  Amount: TxAmount;
  SendMax?: TxAmount;
  Paths?: unknown[][];
  DestinationTag?: number;
  Fee: string;
  Flags: 0;
}

export interface PreparedPayment {
  transaction: UnsignedPayment;
  readiness: ReadinessResponse;
  path: PathsResponse["alternatives"][number] | null;
  fee: { tier: FeeTier; drops: string; congestionBand: "low" | "medium" | "high" | (string & {}) };
  meta: Meta;
}

export class PaymentNotReadyError extends CriptonRefusalError {
  constructor(
    readonly code:
      | "payment-not-ready"
      | "payment-readiness-unknown"
      | "no-path-found"
      | "fee-over-cap",
    readonly reasons: readonly string[],
    readonly warnings: readonly string[],
    readonly checksFailed: readonly string[],
  ) {
    super(code);
  }
}

function toTxAmount(assetField: string, field: string, asset: string, value: string): TxAmount {
  const parsed = parseAsset(assetField, asset);
  if (parsed.kind === "issued") {
    return { currency: parsed.currency, issuer: parsed.issuer, value };
  }
  if (maxDecimals(value) > 6) {
    throw new CriptonValidationError(field, `${field} allows at most 6 decimals for XRP`);
  }
  return mulPow10(value, 6);
}

function ledgerOf(meta: Meta): number {
  return meta.ledger_index ?? Number.POSITIVE_INFINITY;
}

function oldestMeta(metas: readonly Meta[]): Meta {
  let oldest = metas[0] as Meta;
  for (const meta of metas) {
    if (ledgerOf(meta) < ledgerOf(oldest)) oldest = meta;
  }
  return oldest;
}

type PathAlternative = PathsResponse["alternatives"][number];

function isCrossCurrency(intent: PaymentIntent): boolean {
  return intent.sourceAsset !== undefined && intent.sourceAsset !== intent.asset;
}

/** Validates the parties and the amount, in the order errors are reported. */
function validatedAmount(intent: PaymentIntent): TxAmount {
  assertClassicAddress("source", intent.source);
  assertClassicAddress("destination", intent.destination);
  if (intent.destinationTag !== undefined) {
    assertDestinationTag("destinationTag", intent.destinationTag);
  }
  return toTxAmount("asset", "amount", intent.asset, intent.amount);
}

/** Refuses, before any request, an agent's maximum fee that is not positive integer drops. */
export function assertMaxFeeDrops(intent: PaymentIntent): void {
  if (intent.maxFeeDrops !== undefined) assertDrops("maxFeeDrops", intent.maxFeeDrops);
}

/** The effective fee cap: the operator's cap, or the agent's maximum fee when lower. */
export function effectiveMaxFeeDrops(intent: PaymentIntent, operatorMaxFeeDrops: string): string {
  const agent = intent.maxFeeDrops;
  return agent !== undefined && cmp(agent, operatorMaxFeeDrops) < 0 ? agent : operatorMaxFeeDrops;
}

function cappedFee(
  intent: PaymentIntent,
  fee: FeeResponse,
  operatorMaxFeeDrops: string,
): { tier: FeeTier; drops: string } {
  const tier: FeeTier = intent.feeTier ?? "standard";
  const drops = fee.fee[`${tier}_drops`];
  if (!TIER_DROPS.test(drops)) {
    throw new CriptonResponseError("The fee route's tier drops are not an integer");
  }
  if (cmp(drops, effectiveMaxFeeDrops(intent, operatorMaxFeeDrops)) > 0) {
    throw new PaymentNotReadyError("fee-over-cap", [], [], []);
  }
  return { tier, drops };
}

/** The path and SendMax of a cross-currency payment; null when source and destination assets match. */
function crossCurrencyLeg(
  intent: PaymentIntent,
  paths: PathsResponse | null,
): { alternative: PathAlternative; sendMax: TxAmount } | null {
  if (!isCrossCurrency(intent)) return null;
  const tolerance = intent.sendMaxTolerancePct;
  if (tolerance === undefined) {
    throw new CriptonValidationError(
      "sendMaxTolerancePct",
      "sendMaxTolerancePct is required for a cross-currency payment",
    );
  }
  const alternative = paths?.alternatives.find(
    (alt) => alt.source_amount.asset === intent.sourceAsset,
  );
  if (alternative === undefined) throw new PaymentNotReadyError("no-path-found", [], [], []);
  const sourceValue = alternative.source_amount.value;
  if (sourceValue === null) throw new CriptonResponseError("Path source amount has no value");
  const value = addPercentFloor(sourceValue, tolerance, 15);
  return {
    alternative,
    sendMax: toTxAmount("sourceAsset", "sourceAsset", intent.sourceAsset as string, value),
  };
}

/** Refuses, before any request, an `asset` or `sourceAsset` outside the payment grammar (no MPT). */
export function assertPaymentAssets(intent: PaymentIntent): void {
  parseAsset("asset", intent.asset);
  if (intent.sourceAsset !== undefined) parseAsset("sourceAsset", intent.sourceAsset);
}

export function buildPreparedPayment(
  intent: PaymentIntent,
  readiness: ReadinessResponse,
  paths: PathsResponse | null,
  fee: FeeResponse,
  operatorMaxFeeDrops: string = DEFAULT_MAX_FEE_DROPS,
): PreparedPayment {
  const amount = validatedAmount(intent);
  const { tier, drops } = cappedFee(intent, fee, operatorMaxFeeDrops);
  const leg = crossCurrencyLeg(intent, paths);

  const transaction: UnsignedPayment = {
    TransactionType: "Payment",
    Account: intent.source,
    Destination: intent.destination,
    Amount: amount,
    ...(leg !== null ? { SendMax: leg.sendMax, Paths: leg.alternative.paths } : {}),
    ...(intent.destinationTag !== undefined ? { DestinationTag: intent.destinationTag } : {}),
    Fee: drops,
    Flags: 0,
  };

  return {
    transaction,
    readiness,
    path: leg?.alternative ?? null,
    fee: { tier, drops, congestionBand: fee.congestion.band },
    meta: oldestMeta([readiness.meta, ...(paths ? [paths.meta] : []), fee.meta]),
  };
}
