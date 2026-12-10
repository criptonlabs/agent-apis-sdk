import { vi } from "vite-plus/test";
import { hashes, Wallet } from "xrpl";
import { FakeClock } from "../../../core/tests/support/fake-clock.js";
import { FakeSleeper } from "../../../core/tests/support/fake-sleeper.js";
import { FakeTransport } from "../../../core/tests/support/fake-transport.js";
import { createXrplAgentKit, type XrplAgentKit, type XrplKitConfig } from "../../src/index.js";
import { readXrplEnv } from "../../src/infrastructure/config/xrpl-env.js";
import {
  createFakeXrplClientFactory,
  type FakeNodeOptions,
  type FakeXrplClientFactory,
} from "./fake-xrpl-client-factory.js";
import feeFixture from "../fixtures/responses/fee.json" with { type: "json" };
import readinessFixture from "../fixtures/responses/payment-readiness.json" with { type: "json" };

export const SOURCE = "rhub8VRN55s94qWKDv6jmDy1pUykJzF3wq";
export const DESTINATION = "rvYAfWj5gh67oV6fW32ZzP3Aw4Eubs59B";

export const TOOL_NAMES = [
  "xrpl_fee",
  "xrpl_network_health",
  "xrpl_health_history",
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
  "xrpl_metrics_network",
  "xrpl_metrics_network_history",
  "xrpl_metrics_amm_flow",
  "xrpl_metrics_book_trend",
  "xrpl_credits_summary",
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

/** The RLUSD asset in its 40-hex form, as the send limits and the calls state it. */
export const RLUSD = "524C555344000000000000000000000000000000.rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De";

/** The values of `CRIPTON_XRPL_SEND_MAX` and `CRIPTON_XRPL_SEND_BUDGET`. */
export interface SendVariables {
  max: string;
  budget: string;
}

/** The send limits of the submit scenarios: 25 XRP per payment, 100 XRP per process. */
export const XRP_SEND_LIMITS: SendVariables = { max: "XRP=25", budget: "XRP=100" };

export interface SubmitKitOptions {
  /** The scripted node; default: every payment is validated `tesSUCCESS` in ledger 14000002. */
  node?: FakeNodeOptions;
  /** The send variables; `null` sets neither. Default: `XRP_SEND_LIMITS`. */
  send?: SendVariables | null;
  /** The destination tag the readiness answer carries; default: none. */
  destinationTag?: number;
  /** `CRIPTON_XRPL_SEND_DESTINATIONS`; default: not set. */
  destinations?: string;
}

export interface SubmitKit {
  /** The kit read from `env` over the fakes. */
  kit: XrplAgentKit;
  /** The API; it records every request and answers readiness `ready` for the wallet and the fee. */
  fake: FakeTransport;
  /** The XRPL node the wallet submits to; it records every blob. */
  node: FakeXrplClientFactory;
  /** The generated testnet wallet. */
  address: string;
  seed: string;
  /** `CRIPTON_XRPL_PAYER_SEED` and the send variables. */
  env: NodeJS.ProcessEnv;
  /** The configuration read from the environment, over the fake API, node and clock. */
  configure: (config: XrplKitConfig) => XrplKitConfig;
}

function sendEnv(send: SendVariables | null): NodeJS.ProcessEnv {
  if (send === null) return {};
  return { CRIPTON_XRPL_SEND_MAX: send.max, CRIPTON_XRPL_SEND_BUDGET: send.budget };
}

/**
 * A kit with a `Wallet.generate()` testnet wallet read from the environment over the
 * fake API, the fake XRPL node and a fake sleeper on a fake clock: polling never waits.
 */
export function submitKit(options: SubmitKitOptions = {}): SubmitKit {
  const wallet = Wallet.generate();
  const seed = wallet.seed as string;
  const address = wallet.classicAddress;
  const fake = readinessFake(
    readiness({
      source: address,
      verdict: "ready",
      reasons: [],
      warnings: [],
      checks_failed: [],
      asset: "XRP",
      amount: "10",
      destination_tag: options.destinationTag ?? null,
    }),
  );
  const node = createFakeXrplClientFactory(options.node);
  const clock = new FakeClock();
  const sleeper = new FakeSleeper(clock);
  const env = {
    CRIPTON_XRPL_PAYER_SEED: seed,
    ...sendEnv(options.send === undefined ? XRP_SEND_LIMITS : options.send),
    ...(options.destinations === undefined
      ? {}
      : { CRIPTON_XRPL_SEND_DESTINATIONS: options.destinations }),
  };
  const configure = (config: XrplKitConfig): XrplKitConfig => ({
    ...config,
    transport: fake.transport,
    clock,
    sleeper,
    wallet: { ...(config.wallet ?? { seed }), network: "testnet", clientFactory: node.factory },
  });
  const kit = createXrplAgentKit(configure(readXrplEnv(env)));
  return { kit, fake, node, address, seed, env, configure };
}

/** The hash of the one blob the node received; a marker text when none was submitted. */
export function submittedHash(node: FakeXrplClientFactory): string {
  const blob = node.blobs[0];
  return blob === undefined ? "no submitted blob" : hashes.hashSignedTx(blob);
}

/** Call-through spy on signing; the test file restores it after each test. */
export function signSpy() {
  return vi.spyOn(Wallet.prototype, "sign");
}
