import {
  assertSecureUrl,
  cmp,
  CriptonPaymentError,
  CriptonValidationError,
  type PaymentOption,
  type X402Payer,
} from "@criptonlabs/agent-apis-core";
import { x402Client, x402HTTPClient } from "@x402/core/client";
import type { PaymentRequired } from "@x402/core/types";
import { createXrplWalletSigner, type ClientXrplSigner, type XrplClientFactory } from "@x402/xrpl";
import { ExactXrplScheme } from "@x402/xrpl/exact/client";
import { Wallet } from "xrpl";
import { selectRlusdOption, type XrplNetworkName } from "../../domain/rlusd-option.js";
import { XRPL_CAIP2 } from "../../domain/rlusd.js";
import { assertDrops } from "../../domain/validation.js";
import { assertOneWalletSource, guardedXrplSigner } from "../signer/external-xrpl-signer.js";
import { accountQueue } from "./account-queue.js";

/** The wallet settings shared by the seed and signer forms. */
export interface XrplWalletCommon {
  network?: XrplNetworkName;
  wsUrl?: string;
  clientFactory?: XrplClientFactory;
  /**
   * The highest network fee, in positive integer drops, a per-call or top-up payment may carry;
   * `DEFAULT_PAY_MAX_FEE_DROPS` when absent.
   */
  maxFeeDrops?: string;
}

/** The payment fee cap when `wallet.maxFeeDrops` is absent: 0.01 XRP. */
const DEFAULT_PAY_MAX_FEE_DROPS = "10000";

/** Integer drops, checked before any comparison. */
const INTEGER_DROPS = /^[0-9]+$/;

/**
 * An XRPL family `seed` or an external `signer` that signs without submitting, never both.
 */
export type XrplPayerConfig = XrplWalletCommon &
  ({ seed: string; signer?: never } | { signer: ClientXrplSigner; seed?: never });

function seedSigner(seed: string): ClientXrplSigner {
  let wallet: Wallet;
  try {
    wallet = Wallet.fromSeed(seed);
  } catch {
    throw new CriptonValidationError("seed", "Invalid XRPL seed");
  }
  return createXrplWalletSigner(wallet);
}

/**
 * The payment signer: the seed's wallet signs locally; an external signer always
 * signs behind the guard, built from the signer and its classic address read once. That checked
 * address is the guarded signer's, so it also keys the account's payment line.
 */
function paymentSignerOf(cfg: XrplPayerConfig): ClientXrplSigner {
  const checked = assertOneWalletSource(cfg);
  if (checked !== undefined) return guardedXrplSigner(checked);
  return seedSigner(cfg.seed as string);
}

/** The payment fee cap: `wallet.maxFeeDrops` when given, checked, else the default. */
function payFeeCapOf(cfg: XrplPayerConfig): string {
  if (cfg.maxFeeDrops === undefined) return DEFAULT_PAY_MAX_FEE_DROPS;
  return assertDrops("wallet.maxFeeDrops", cfg.maxFeeDrops);
}

function isFeeWithinCap(fee: unknown, maxFeeDrops: string): boolean {
  return typeof fee === "string" && INTEGER_DROPS.test(fee) && cmp(fee, maxFeeDrops) <= 0;
}

/**
 * The payment signer behind the fee cap: a prepared `Fee` that is not integer
 * drops or is above the cap is refused with `fee-over-cap` before the inner signer is called, so
 * nothing is signed. It wraps the seed signer and the guard alike, outermost.
 */
function feeCappedSigner(signer: ClientXrplSigner, maxFeeDrops: string): ClientXrplSigner {
  return {
    classicAddress: signer.classicAddress,
    async sign(prepared) {
      if (!isFeeWithinCap(prepared.Fee, maxFeeDrops)) {
        throw new CriptonPaymentError("fee-over-cap", []);
      }
      return signer.sign(prepared);
    },
  };
}

export function createXrplPayer(cfg: XrplPayerConfig): X402Payer {
  const signer = feeCappedSigner(paymentSignerOf(cfg), payFeeCapOf(cfg));
  // A `wss:` node, or `ws:` for a local host only, checked before anything uses it.
  if (cfg.wsUrl !== undefined) assertSecureUrl("wallet.wsUrl", cfg.wsUrl, "wss:");
  const network = cfg.network ?? "mainnet";
  const caip2 = XRPL_CAIP2[network];
  const scheme = new ExactXrplScheme(signer, {
    ticketCreateCount: 0,
    ...(cfg.wsUrl !== undefined ? { wsUrlByNetwork: { [caip2]: cfg.wsUrl } } : {}),
    ...(cfg.clientFactory !== undefined ? { clientFactory: cfg.clientFactory } : {}),
  });
  // Spend limits belong to the kit core (maxPerCall, sessionBudget): x402Client's own
  // default cap ($1) and asset allow-list are disabled so they cannot alter the selected option.
  const client = new x402Client().register(caip2, scheme).setSpendControls(false);
  const http = new x402HTTPClient(client);
  return {
    selectOption: (accepts) => selectRlusdOption(accepts, network),
    exclusive: accountQueue(caip2, signer.classicAddress),
    async createPaymentHeaders(paymentRequired: unknown, option: PaymentOption) {
      const required = paymentRequired as PaymentRequired;
      const payload = await client.createPaymentPayload({
        ...required,
        accepts: [option as unknown as PaymentRequired["accepts"][number]],
      });
      return http.encodePaymentSignatureHeader(payload);
    },
  };
}
