import { cmp, type PaymentOption } from "@criptonlabs/agent-apis-core";
import {
  PAY_ASSET_MINTS,
  SOLANA_CAIP2,
  type SolanaNetworkName,
  type SolanaPayAsset,
} from "./solana-assets.js";

/** Whether the option sends part of its amount to other addresses than `payTo`; malformed counts. */
function asksForSplits(option: PaymentOption): boolean {
  const splits = option.extra?.["splits"] ?? [];
  return !Array.isArray(splits) || splits.length > 0;
}

/**
 * Whether the option could make `wallet` pay the network fee. A fee payer that is not a string
 * counts: signing turns it into text, so a list holding the address would name the wallet.
 */
function mayChargeFeeTo(option: PaymentOption, wallet: string | undefined): boolean {
  const feePayer = option.extra?.["feePayer"];
  if (wallet === undefined || feePayer === undefined) return false;
  return typeof feePayer !== "string" || feePayer === wallet;
}

/**
 * The cheapest `exact` option of the asset on the network, the first among equals, or `null`.
 * Options whose `extra.feePayer` is `wallet`, the paying wallet, or is not a string are skipped:
 * signing one could spend the wallet's SOL outside the spend limits. Without `wallet` that check is
 * not made.
 */
export function selectSolanaOption(
  accepts: readonly PaymentOption[],
  network: SolanaNetworkName,
  asset: SolanaPayAsset,
  wallet?: string,
): PaymentOption | null {
  const caip2 = SOLANA_CAIP2[network];
  const mint = PAY_ASSET_MINTS[asset][network];
  const matching = accepts.filter(
    (option) =>
      option.scheme === "exact" &&
      option.network === caip2 &&
      option.asset === mint &&
      !asksForSplits(option) &&
      !mayChargeFeeTo(option, wallet),
  );
  return matching.reduce<PaymentOption | null>(
    (best, option) => (best === null || cmp(option.amount, best.amount) < 0 ? option : best),
    null,
  );
}
