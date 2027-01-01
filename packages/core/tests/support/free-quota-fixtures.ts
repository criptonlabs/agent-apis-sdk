import type { ScriptedResponse } from "./fake-transport.js";
import { problem, xrplOption } from "./x402-fixtures.js";

export const FREE_URL = "https://api.criptonlabs.com/v1/xrpl/fee";
export const RESETS_AT = "2027-01-02T00:00:00.000Z";

/** The `free` member as the API sends it, and as the kit's errors carry it. */
export const apiFree = { requests: 100, per: "day", resets_at: RESETS_AT };
export const expectedFree = { requests: 100, per: "day", resetsAt: RESETS_AT };

const PREPAID = "com.criptonlabs/prepaid-credits";
const prepaidInfo = {
  bundle_version: "v1",
  topup_url: "https://api.criptonlabs.com/v1/pro/credits/{id}",
  bundles: [{ id: "usd-starter", amount: "1.00", credited_units: "1", approx_calls: 1000 }],
};
export const expectedOffer = {
  bundleVersion: "v1",
  topupUrl: "https://api.criptonlabs.com/v1/pro/credits/{id}",
  bundles: [{ id: "usd-starter", amount: "1.00", creditedUnits: "1", approxCalls: 1000 }],
};

/**
 * A 402 on the free address with one option and a prepaid offer in `PAYMENT-REQUIRED`, and `free`
 * only in the body; `{}` leaves `free` out.
 */
export function spentQuota(quota: { free?: unknown } = { free: apiFree }): ScriptedResponse {
  const required = {
    x402Version: 2,
    resource: { url: FREE_URL },
    accepts: [xrplOption()],
    extensions: { [PREPAID]: { info: prepaidInfo, schema: { type: "object" } } },
  };
  const base = problem("payment-required", 402, {
    "PAYMENT-REQUIRED": Buffer.from(JSON.stringify(required)).toString("base64"),
    "Retry-After": "3600",
  });
  return { ...base, body: { ...(base.body as object), ...required, ...quota } };
}
