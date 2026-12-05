import type { Meta } from "./meta.js";

/** An API code field: one of the known values or any other string (an open code list). */
type Code<K extends string> = K | (string & {});

/** One credit pocket: the unexpired units left in one denomination. */
export interface CreditSummaryPocket {
  denomination: Code<"EUR" | "USD">;
  /** Decimal string of consumption units, counted as `X-Credits-Remaining` counts them. */
  remaining: string;
  oldest_lot_expires_at: string | null;
}

/** One open credit lot, as bought, with the units left in it. */
export interface CreditSummaryLot {
  denomination: Code<"EUR" | "USD">;
  /** Decimal string of consumption units credited when the lot was bought. */
  credited: string;
  /** Decimal string of consumption units left in the lot. */
  remaining: string;
  lot_state: Code<"pending" | "active" | "expired">;
  expires_at: string;
  settlement_ref: string | null;
}

/** The debits of one UTC day, route resource and denomination. */
export interface CreditSummaryUsage {
  day: string;
  resource: string;
  denomination: Code<"EUR" | "USD">;
  /** Decimal string of consumption units debited in this group. */
  units: string;
  calls: number;
}

/**
 * The 200 body of `GET /v1/pro/credits/summary` (API `prepaid-credits` "Credit summary"): the
 * wallet's pockets, open lots and recent usage, member for member as the API sends them.
 */
export interface CreditSummaryResponse {
  pockets: CreditSummaryPocket[];
  lots: CreditSummaryLot[];
  usage: CreditSummaryUsage[];
  usage_truncated: boolean;
  usage_complete_from: string;
  meta: Meta;
}
