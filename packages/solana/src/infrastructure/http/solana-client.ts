import { assertDecimal, type ApiClient, type CallOptions } from "@criptonlabs/agent-apis-core";
import type { SolanaDataPort } from "../../application/ports.js";
import { assertSolDecimals, validateIntent } from "../../domain/prepared-transfer.js";
import {
  assertBaseUnits,
  assertBlockHeight,
  assertBlockhash,
  assertCount,
  assertHistoryWindow,
  assertMetricWindow,
  assertMint,
  assertSignature,
  assertSolanaAddress,
} from "../../domain/validation.js";
import { RESPONSE_SCHEMAS } from "./schemas.js";

/** The call options forwarded to the core, which validates and sends them (design D11). */
function call(options: CallOptions | undefined): { idempotencyKey?: string } {
  return options?.idempotencyKey === undefined ? {} : { idempotencyKey: options.idempotencyKey };
}

function opt<T>(value: T | undefined, map: (v: T) => string): string | undefined {
  return value === undefined ? undefined : map(value);
}

/** The verify `amount` is a decimal string in UI units, at most 9 decimals for `SOL`. */
function verifyAmount(mint: string, amount: string): string {
  const checked = assertDecimal("amount", amount);
  assertSolDecimals(mint, checked);
  return checked;
}

export function createSolanaDataClient(api: ApiClient): SolanaDataPort {
  return {
    latestSlot: async (options) =>
      api.request({
        route: "slot/latest",
        schema: RESPONSE_SCHEMAS["/v1/solana/slot/latest"],
        ...call(options),
      }),
    health: async (options) =>
      api.request({
        route: "health",
        schema: RESPONSE_SCHEMAS["/v1/solana/health"],
        ...call(options),
      }),
    healthHistory: async (q, options) => {
      const window = q?.window === undefined ? undefined : assertHistoryWindow("window", q.window);
      return api.request({
        route: "health/history",
        query: { window },
        schema: RESPONSE_SCHEMAS["/v1/solana/health/history"],
        ...call(options),
      });
    },
    token: async (mint, options) =>
      api.request({
        route: `token/${encodeURIComponent(assertSolanaAddress("mint", mint))}`,
        schema: RESPONSE_SCHEMAS["/v1/solana/token/{mint}"],
        ...call(options),
      }),
    transferReadiness: async (q, options) => {
      validateIntent(q);
      const { source, destination, mint, amount } = q;
      return api.request({
        route: "transfer-readiness",
        query: { source, destination, mint, amount },
        schema: RESPONSE_SCHEMAS["/v1/solana/transfer-readiness"],
        ...call(options),
      });
    },
    addressKind: async (address, options) =>
      api.request({
        route: `address/${encodeURIComponent(assertSolanaAddress("address", address))}/kind`,
        schema: RESPONSE_SCHEMAS["/v1/solana/address/{address}/kind"],
        ...call(options),
      }),
    stablecoin: async (mint, options) =>
      api.request({
        route: `stablecoin/${encodeURIComponent(assertSolanaAddress("mint", mint))}`,
        schema: RESPONSE_SCHEMAS["/v1/solana/stablecoin/{mint}"],
        ...call(options),
      }),
    paymentVerify: async (q, options) => {
      const signature = assertSignature("signature", q.signature);
      const recipient = assertSolanaAddress("recipient", q.recipient);
      const mint = assertMint("mint", q.mint);
      const amount = verifyAmount(mint, q.amount);
      const reference = opt(q.reference, (a) => assertSolanaAddress("reference", a));
      const source = opt(q.source, (a) => assertSolanaAddress("source", a));
      return api.request({
        route: "payment/verify",
        query: {
          signature,
          recipient,
          mint,
          amount,
          reference,
          source,
        },
        schema: RESPONSE_SCHEMAS["/v1/solana/payment/verify"],
        ...call(options),
      });
    },
    feeReadiness: async (address, q, options) => {
      const checked = assertSolanaAddress("address", address);
      const transactionCount = opt(q?.transactionCount, (n) =>
        String(assertCount("transactionCount", n, 1, 1000)),
      );
      const signatures = opt(q?.signatures, (n) => String(assertCount("signatures", n, 1, 10)));
      return api.request({
        route: `account/${encodeURIComponent(checked)}/fee-readiness`,
        query: { transaction_count: transactionCount, signatures },
        schema: RESPONSE_SCHEMAS["/v1/solana/account/{address}/fee-readiness"],
        ...call(options),
      });
    },
    tokenHygiene: async (address, options) =>
      api.request({
        route: `account/${encodeURIComponent(assertSolanaAddress("address", address))}/token-hygiene`,
        schema: RESPONSE_SCHEMAS["/v1/solana/account/{address}/token-hygiene"],
        ...call(options),
      }),
    x402Preflight: async (q, options) => {
      const asset = assertSolanaAddress("asset", q.asset);
      const amount = assertBaseUnits("amount", q.amount);
      const payTo = assertSolanaAddress("payTo", q.payTo);
      const payer = assertSolanaAddress("payer", q.payer);
      return api.request({
        route: "x402/preflight",
        query: { asset, amount, pay_to: payTo, payer },
        schema: RESPONSE_SCHEMAS["/v1/solana/x402/preflight"],
        ...call(options),
      });
    },
    transactionExpiry: async (q, options) => {
      const signature = assertSignature("signature", q.signature);
      const blockhash = assertBlockhash("blockhash", q.blockhash);
      const height = opt(q.lastValidBlockHeight, (n) =>
        String(assertBlockHeight("lastValidBlockHeight", n)),
      );
      return api.request({
        route: "transaction/expiry",
        query: { signature, blockhash, last_valid_block_height: height },
        schema: RESPONSE_SCHEMAS["/v1/solana/transaction/expiry"],
        ...call(options),
      });
    },
    metricsFeeRegime: async (options) =>
      api.request({
        route: "metrics/fee-regime",
        schema: RESPONSE_SCHEMAS["/v1/solana/metrics/fee-regime"],
        ...call(options),
      }),
    metricsStablecoinSupply: async (q, options) => {
      // The supply route takes a registry mint, never the native `SOL`; membership is the API's call.
      const mint = assertSolanaAddress("mint", q.mint);
      const window = opt(q.window, (w) => assertMetricWindow("window", w));
      return api.request({
        route: "metrics/stablecoin-supply",
        query: { mint, window },
        schema: RESPONSE_SCHEMAS["/v1/solana/metrics/stablecoin-supply"],
        ...call(options),
      });
    },
  };
}
