import { FakeTransport } from "../../../core/tests/support/fake-transport.js";
import { createXrplAgentKit, type XrplAgentKit } from "../../src/index.js";
import feeFixture from "../fixtures/responses/fee.json" with { type: "json" };
import readinessFixture from "../fixtures/responses/payment-readiness.json" with { type: "json" };

export const SOURCE = "rhub8VRN55s94qWKDv6jmDy1pUykJzF3wq";
export const DESTINATION = "rvYAfWj5gh67oV6fW32ZzP3Aw4Eubs59B";

export const TOOL_NAMES = [
  "xrpl_fee",
  "xrpl_network_health",
  "xrpl_latest_ledger",
  "xrpl_orderbook",
  "xrpl_slippage",
  "xrpl_amm",
  "xrpl_account_summary",
  "xrpl_account_lines",
  "xrpl_account_transactions",
  "xrpl_token",
  "xrpl_payment_readiness",
  "xrpl_paths",
  "xrpl_prepare_payment",
  "xrpl_dex_quote",
  "xrpl_credits_status",
  "xrpl_address_kind",
  "xrpl_stablecoin",
  "xrpl_mpt",
  "xrpl_payment_verify",
  "xrpl_x402_preflight",
  "xrpl_domain_eligibility",
  "xrpl_account_offers",
  "xrpl_account_commitments",
  "xrpl_metrics_pressure",
  "xrpl_metrics_peg",
  "xrpl_metrics_fx_basis",
  "xrpl_metrics_arbitrage",
  "xrpl_metrics_liquidity_stress",
].sort();

export function readiness(overrides: Record<string, unknown> = {}): object {
  return { ...readinessFixture, source: SOURCE, destination: DESTINATION, ...overrides };
}

/** Answers readiness and fee routes by URL so call order does not matter. */
export function readinessFake(ready: object): FakeTransport {
  return new FakeTransport().respondWith((request) => {
    if (request.url.includes("/payment-readiness")) return { body: ready };
    if (request.url.includes("/fee")) return { body: feeFixture };
    return { status: 404, body: {} };
  });
}

export function kitOver(fake: FakeTransport): XrplAgentKit {
  return createXrplAgentKit({ transport: fake.transport });
}
