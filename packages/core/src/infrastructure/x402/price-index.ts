import type {
  PriceIndex,
  PriceIndexAsset,
  PriceIndexBundle,
  PriceIndexEntry,
  PriceIndexXrplAsset,
  PriceIndexXrplRail,
} from "../../application/ports.js";
import { assertDecimal } from "../../domain/decimal.js";

type IndexPrice = PriceIndexEntry["prices"][number];
type IndexDenomination = PriceIndexEntry["denominations"][number];
type IndexMembers = Pick<PriceIndex, "assets" | "xrpl" | "bundles">;

const isString = (value: unknown): value is string => typeof value === "string";

const record = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

/** A positive decimal string checked by `decimal.ts`, or `undefined` when unreadable. */
function decimalOf(value: unknown): string | undefined {
  try {
    return assertDecimal("amount", value);
  } catch {
    return undefined;
  }
}

/** The optional string members of a price; any other value is left out. */
function optionalStrings(price: Record<string, unknown>): Omit<IndexPrice, "amount" | "asset"> {
  return {
    ...(typeof price.network === "string" ? { network: price.network } : {}),
    ...(typeof price.mint === "string" ? { mint: price.mint } : {}),
    ...(typeof price.issuer === "string" ? { issuer: price.issuer } : {}),
    ...(typeof price.currency === "string" ? { currency: price.currency } : {}),
  };
}

function priceOf(value: unknown): IndexPrice | undefined {
  const price = record(value);
  const amount = decimalOf(price?.amount);
  if (price === undefined || amount === undefined || typeof price.asset !== "string") {
    return undefined;
  }
  return { amount, asset: price.asset, ...optionalStrings(price) };
}

/** The readable per-call prices; a credits-only route has none. */
function pricesOf(value: unknown): IndexPrice[] {
  if (!Array.isArray(value)) return [];
  return value.map(priceOf).filter((p): p is IndexPrice => p !== undefined);
}

function denominationOf(value: unknown): IndexDenomination | undefined {
  const entry = record(value);
  const debit = decimalOf(entry?.debit);
  if (entry === undefined || debit === undefined || typeof entry.denomination !== "string") {
    return undefined;
  }
  const calls = entry.approx_calls;
  return {
    denomination: entry.denomination,
    debit,
    ...(Number.isInteger(calls) ? { approxCalls: calls as number } : {}),
  };
}

/** The readable denominations in the API's order; none at all gives `[]`. */
function denominationsOf(value: unknown): IndexDenomination[] {
  if (!Array.isArray(value)) return [];
  return value.map(denominationOf).filter((d): d is IndexDenomination => d !== undefined);
}

function entryOf(value: unknown): PriceIndexEntry | undefined {
  const route = record(value);
  if (route === undefined || typeof route.resource !== "string") return undefined;
  if (typeof route.mode !== "string") return undefined;
  return {
    resource: route.resource,
    mode: route.mode,
    denominations: denominationsOf(route.denominations),
    prices: pricesOf(route.prices),
  };
}

/** The readable entries of a list, in order; `undefined` when the value is not a list. */
function listOf<T>(value: unknown, read: (item: unknown) => T | undefined): T[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.map(read).filter((item): item is T => item !== undefined);
}

function assetOf(value: unknown): PriceIndexAsset | undefined {
  const entry = record(value);
  if (entry === undefined || !isString(entry.asset) || !isString(entry.mint)) return undefined;
  return { asset: entry.asset, mint: entry.mint };
}

/** `currency_ascii` is copied when it is a string or `null`, and left out otherwise. */
function currencyAsciiOf(value: unknown): Pick<PriceIndexXrplAsset, "currencyAscii"> {
  return isString(value) || value === null ? { currencyAscii: value } : {};
}

function xrplAssetOf(value: unknown): PriceIndexXrplAsset | undefined {
  const entry = record(value);
  if (entry === undefined || !isString(entry.asset)) return undefined;
  if (!isString(entry.issuer) || !isString(entry.currency)) return undefined;
  return {
    asset: entry.asset,
    issuer: entry.issuer,
    currency: entry.currency,
    ...currencyAsciiOf(entry.currency_ascii),
  };
}

/** The XRPL rail; without a string `network` or an `assets` list it is left out whole. */
function xrplOf(value: unknown): PriceIndexXrplRail | undefined {
  const rail = record(value);
  if (rail === undefined || !isString(rail.network)) return undefined;
  const assets = listOf(rail.assets, xrplAssetOf);
  return assets === undefined ? undefined : { network: rail.network, assets };
}

function topupOf(value: unknown): PriceIndexBundle["topup"] | undefined {
  const topup = record(value);
  if (topup === undefined || !isString(topup.rest) || !isString(topup.mcp)) return undefined;
  return { rest: topup.rest, mcp: topup.mcp };
}

/** `paid` and `credited_units` as positive decimal strings checked by `decimal.ts`. */
function bundleAmountsOf(
  entry: Record<string, unknown>,
): Pick<PriceIndexBundle, "paid" | "creditedUnits"> | undefined {
  const paid = decimalOf(entry.paid);
  const creditedUnits = decimalOf(entry.credited_units);
  if (paid === undefined || creditedUnits === undefined) return undefined;
  return { paid, creditedUnits };
}

function bundleOf(value: unknown): PriceIndexBundle | undefined {
  const entry = record(value);
  if (entry === undefined || !isString(entry.id) || !isString(entry.denomination)) {
    return undefined;
  }
  const amounts = bundleAmountsOf(entry);
  const topup = topupOf(entry.topup);
  if (amounts === undefined || topup === undefined) return undefined;
  return { id: entry.id, denomination: entry.denomination, ...amounts, topup };
}

/** The optional members; one that is absent or of the wrong kind stays absent, never empty. */
function membersOf(index: Record<string, unknown>): IndexMembers {
  const assets = listOf(index.assets, assetOf);
  const xrpl = xrplOf(index.xrpl);
  const bundles = listOf(index.bundles, bundleOf);
  return {
    ...(assets === undefined ? {} : { assets }),
    ...(xrpl === undefined ? {} : { xrpl }),
    ...(bundles === undefined ? {} : { bundles }),
  };
}

/**
 * Maps the body of `GET /v1/pro/requirements` (no `resource`) to the price index.
 * An unreadable route, price, asset or bundle is left out, so one bad entry never fails the whole read.
 */
export function toPriceIndex(body: unknown): PriceIndex {
  const index = record(body) ?? {};
  const mode = index.payments_mode;
  const routes = Array.isArray(index.routes) ? index.routes : [];
  return {
    paymentsMode: typeof mode === "string" ? mode : null,
    routes: routes.map(entryOf).filter((e): e is PriceIndexEntry => e !== undefined),
    ...membersOf(index),
  };
}
