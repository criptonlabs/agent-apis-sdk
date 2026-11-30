import { ApiClient, type PaymentOption } from "@criptonlabs/agent-apis-core";
import { describe, expect, it } from "vite-plus/test";
import { Wallet } from "xrpl";
import {
  creditToken,
  decodePaymentRequired,
  encodePaymentRequired,
  loadFixture,
  readinessBody,
  settlementHeader,
  topupCreated,
  type ResponseFixture,
} from "../../../../core/tests/support/credit-fixtures.js";
import { FakeTransport } from "../../../../core/tests/support/fake-transport.js";
import { TX_HASH, paid, problem } from "../../../../core/tests/support/x402-fixtures.js";
import { XRPL_DESCRIPTOR } from "../../../src/infrastructure/descriptor.js";
import { createXrplDataClient } from "../../../src/infrastructure/http/xrpl-client.js";
import { createXrplPayer } from "../../../src/infrastructure/x402/xrpl-payer.js";
import { createFakeXrplClientFactory } from "../../support/fake-xrpl-client-factory.js";

const RLUSD_HEX = "524C555344000000000000000000000000000000";
const TESTNET_ISSUER = "rQhWct2fv4Vc4KRjRgMrxa8xPN9Zx9iLKV";
const GATEHUB = "rhub8VRN55s94qWKDv6jmDy1pUykJzF3wq";
const BITSTAMP = "rvYAfWj5gh67oV6fW32ZzP3Aw4Eubs59B";
const READINESS_PATH = "/v1/pro/xrpl/payment-readiness";
const VERIFY_OR_PREFLIGHT = /\/(payment\/verify|x402\/preflight)$/;

function rlusdTestnetOption(amount: string): PaymentOption {
  return {
    scheme: "exact",
    network: "xrpl:1",
    asset: RLUSD_HEX,
    amount,
    payTo: Wallet.generate().classicAddress,
    maxTimeoutSeconds: 60,
    extra: { issuer: TESTNET_ISSUER, areFeesSponsored: false },
  };
}

/** The 402 of the paid payment readiness route with one RLUSD requirement. */
function readinessChallenge(option: PaymentOption) {
  const required = {
    x402Version: 2,
    resource: { url: `https://api.criptonlabs.com${READINESS_PATH}` },
    accepts: [option],
  };
  const header = Buffer.from(JSON.stringify(required)).toString("base64");
  return problem("payment-required", 402, { "PAYMENT-REQUIRED": header });
}

/** The recorded top-up challenge of `usd-starter`, its offers replaced by `accepts`. */
function usdStarterChallenge(accepts: PaymentOption[]): ResponseFixture {
  const recorded = loadFixture("topup-challenge-usd-starter");
  const required = decodePaymentRequired(recorded.headers["payment-required"] ?? "");
  const path = "/v1/pro/credits/usd-starter";
  const rebound = { ...required, resource: { url: `https://api.criptonlabs.com${path}` }, accepts };
  return {
    ...recorded,
    headers: { ...recorded.headers, "payment-required": encodePaymentRequired(rebound) },
    body: { ...recorded.body, ...rebound, instance: path },
  };
}

function testnetPayer() {
  return createXrplPayer({
    seed: Wallet.generate().seed as string,
    network: "testnet",
    clientFactory: createFakeXrplClientFactory().factory,
  });
}

function verifyOrPreflightRequests(fake: FakeTransport): string[] {
  return fake.requests
    .map((request) => new URL(request.url).pathname)
    .filter((path) => VERIFY_OR_PREFLIGHT.test(path));
}

describe("XRPL payment verification and preflight only on request", () => {
  it("Paid call sends no verification", async () => {
    const fake = new FakeTransport()
      .respond(readinessChallenge(rlusdTestnetOption("0.012")))
      .respond({ ...paid(), body: readinessBody() });
    const api = new ApiClient(XRPL_DESCRIPTOR, {
      tier: "pro",
      transport: fake.transport,
      wallet: testnetPayer(),
      payment: { maxPerCall: "0.05" },
    });
    const data = createXrplDataClient(api);

    await data.paymentReadiness({ source: GATEHUB, destination: BITSTAMP });

    const paths = fake.requests.map((request) => new URL(request.url).pathname);
    expect(paths, "the original request and its paid retry only").toEqual([
      READINESS_PATH,
      READINESS_PATH,
    ]);
    expect(fake.requests[1]?.headers["payment-signature"], "the retry is the paid one").toBeTypeOf(
      "string",
    );
    expect(verifyOrPreflightRequests(fake)).toEqual([]);
  });

  it("Top-up sends no verification", async () => {
    const buyer = Wallet.generate().classicAddress;
    const token = creditToken();
    const created = topupCreated(
      token,
      settlementHeader({ transaction: TX_HASH, network: "xrpl:1", payer: buyer }),
      { wallet: `xrpl:1:${buyer}` },
    );
    const fake = new FakeTransport()
      .respond(usdStarterChallenge([rlusdTestnetOption("1.00")]))
      .respond(created);
    const client = new ApiClient(XRPL_DESCRIPTOR, {
      transport: fake.transport,
      wallet: testnetPayer(),
    });

    const result = await client.topup({ bundle: "usd-starter", maxAmount: "1.00" });

    expect(result.token === token, "the bundle was bought").toBe(true);
    expect(verifyOrPreflightRequests(fake)).toEqual([]);
  });
});
