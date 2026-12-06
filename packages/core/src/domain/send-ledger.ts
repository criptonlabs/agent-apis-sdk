import { CriptonPaymentError } from "./errors.js";
import { add, cmp, sub } from "./money.js";
import type { SendLimitList } from "./send-limits.js";

export interface AssetSpend {
  asset: string; // normalized key
  amount: string; // decimal string
  maxAmount: string | undefined; // undefined: asset not listed -> payment-over-cap, reason asset_not_listed
  counted: boolean; // false for the XRPL delivered leg of a cross-currency payment (cap only)
  /** A network fee: also counted when the outcome is `failed`. */
  networkFee?: true;
}

function notListed(): CriptonPaymentError {
  return new CriptonPaymentError("payment-over-cap", [], { reason: "asset_not_listed" });
}

/** Refuses a spend above its per-payment maximum, or without one. */
function checkCap(spend: AssetSpend): void {
  if (spend.maxAmount === undefined) throw notListed();
  if (cmp(spend.amount, spend.maxAmount) > 0) {
    throw new CriptonPaymentError("payment-over-cap", []);
  }
}

/** The counted spends summed per asset. */
function countedTotals(spends: readonly AssetSpend[]): Map<string, string> {
  const totals = new Map<string, string>();
  for (const spend of spends) {
    if (!spend.counted) continue;
    totals.set(spend.asset, add(totals.get(spend.asset) ?? "0", spend.amount));
  }
  return totals;
}

function addTo(amounts: Map<string, string>, asset: string, amount: string): void {
  amounts.set(asset, add(amounts.get(asset) ?? "0", amount));
}

/**
 * The process's send spend per asset, after the `TopupLedger` pattern: each spend is
 * capped by its own maximum and the counted spends share the optional per-asset send budget.
 */
export class SendLedger {
  readonly #budget: ReadonlyMap<string, string> | undefined;
  readonly #spent = new Map<string, string>();
  readonly #reserved = new Map<string, string>();
  readonly #reservations = new Map<string, ReadonlyMap<string, string>>();
  #counter = 0;

  constructor(budget?: SendLimitList) {
    this.#budget = budget === undefined ? undefined : new Map(Object.entries(budget));
  }

  /** Cap, listing and budget room; reserves nothing. */
  check(spends: readonly AssetSpend[]): void {
    for (const spend of spends) checkCap(spend);
    const budget = this.#budget;
    if (budget === undefined) return;
    for (const [asset, amount] of countedTotals(spends)) {
      this.checkRoom(budget.get(asset), asset, amount);
    }
  }

  /** `check`, then reserves the counted spends atomically; returns the reservation id. */
  reserve(spends: readonly AssetSpend[]): string {
    this.check(spends);
    const totals = countedTotals(spends);
    for (const [asset, amount] of totals) addTo(this.#reserved, asset, amount);
    this.#counter += 1;
    const id = `send-${this.#counter}`;
    this.#reservations.set(id, totals);
    return id;
  }

  /** Counts a reservation as spent; an unknown or settled reservation changes nothing. */
  commit(id: string): void {
    const totals = this.take(id);
    if (totals === undefined) return;
    for (const [asset, amount] of totals) addTo(this.#spent, asset, amount);
  }

  /** Frees a reservation; an unknown or settled reservation changes nothing. */
  release(id: string): void {
    this.take(id);
  }

  /** Counted amount per asset (committed only). */
  spent(): SendLimitList {
    return Object.fromEntries(this.#spent);
  }

  private checkRoom(limit: string | undefined, asset: string, amount: string): void {
    if (limit === undefined) throw notListed();
    const used = add(this.#spent.get(asset) ?? "0", this.#reserved.get(asset) ?? "0");
    if (cmp(add(used, amount), limit) > 0) {
      throw new CriptonPaymentError("payment-budget-exhausted", []);
    }
  }

  private take(id: string): ReadonlyMap<string, string> | undefined {
    const totals = this.#reservations.get(id);
    if (totals === undefined) return undefined;
    this.#reservations.delete(id);
    for (const [asset, amount] of totals) {
      this.#reserved.set(asset, sub(this.#reserved.get(asset) ?? "0", amount));
    }
    return totals;
  }
}
