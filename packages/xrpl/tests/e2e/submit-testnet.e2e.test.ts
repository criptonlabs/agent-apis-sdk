import { CriptonPaymentError } from "@criptonlabs/agent-apis-core";
import type { XrplClientFactory } from "@x402/xrpl";
import { afterEach, beforeAll, describe, expect, it, vi, type MockInstance } from "vite-plus/test";
import { Client, Wallet } from "xrpl";
import { createXrplAgentKit, type XrplSubmission } from "../../src/index.js";
import {
  guardedBaseUrl,
  payerSeed,
  recordingTransport,
  rejectionOf,
  submitDestination,
  type SentRequest,
} from "./e2e-env.js";

// Design D14 of `kit-submit`: a real XRP payment on testnet from the x402 payer's wallet, confirmed
// from the node, then verified on request through the API. The payer and the destination are funded
// from the keyless testnet faucet (decision 9, Open Question 9). The seed stays in memory: only the
// payer's public address, the hash, the status and the delivered amount are printed.

// Confirmation may take up to the kit's 45 s deadline; readiness, fee, signing and the node
// connection come on top, so the submission test allows 90 s.
const SUBMIT_TIMEOUT_MS = 90_000;
const CALL_TIMEOUT_MS = 60_000;

let submitted: XrplSubmission | undefined;

function submittedPayment(): XrplSubmission {
  if (submitted === undefined) throw new Error("the testnet XRP payment did not complete");
  return submitted;
}

/** The node requests of every client a factory created: call-through spies on the real client. */
interface NodeCalls {
  connect: MockInstance[];
  request: MockInstance[];
}

/** The real `xrpl` client factory, with every client's `connect` and `request` recorded. */
function recordingClientFactory(calls: NodeCalls): XrplClientFactory {
  return (wsUrl) => {
    const client = new Client(wsUrl);
    calls.connect.push(vi.spyOn(client, "connect"));
    calls.request.push(vi.spyOn(client, "request"));
    return client;
  };
}

function callCount(spies: MockInstance[]): number {
  return spies.reduce((total, spy) => total + spy.mock.calls.length, 0);
}

function payerAddress(): string {
  return Wallet.fromSeed(payerSeed()).classicAddress;
}

describe("XRPL payment submission on testnet end to end (opt-in)", () => {
  beforeAll(() => {
    guardedBaseUrl();
    console.info(`XRPL testnet payer address: ${payerAddress()}`);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it(
    "XRP payment submitted and confirmed on testnet",
    async () => {
      const kit = createXrplAgentKit({
        baseUrl: guardedBaseUrl(),
        tier: "free",
        wallet: { seed: payerSeed(), network: "testnet" },
      });

      const outcome = await kit.submitPayment(
        { source: payerAddress(), destination: submitDestination(), asset: "XRP", amount: "1" },
        { maxAmount: "2" },
      );
      submitted = outcome;
      console.info(
        `xrpl-submit ${outcome.status} ${outcome.hash} delivered ${JSON.stringify(outcome.delivered)}`,
      );

      expect(outcome.status).toBe("confirmed");
      expect(outcome.delivered).toEqual({ asset: "XRP", amount: "1" });
      expect(outcome.hash).toMatch(/^[0-9A-F]{64}$/);
    },
    SUBMIT_TIMEOUT_MS,
  );

  it(
    "Submitted XRPL payment verified on request",
    async () => {
      const outcome = submittedPayment();
      const kit = createXrplAgentKit({ baseUrl: guardedBaseUrl() });

      const response = await kit.data.paymentVerify({
        hash: outcome.hash,
        destination: outcome.destination,
        asset: outcome.asset,
        amount: outcome.amount,
      });
      console.info(`xrpl-verify ${outcome.hash} ${response.data.verdict}`);

      expect(response.data.verdict).toBe("paid");
    },
    CALL_TIMEOUT_MS,
  );

  it(
    "XRPL submission over its maximum signs nothing",
    async () => {
      const sent: SentRequest[] = [];
      const node: NodeCalls = { connect: [], request: [] };
      const sign = vi.spyOn(Wallet.prototype, "sign");
      const kit = createXrplAgentKit({
        baseUrl: guardedBaseUrl(),
        tier: "free",
        wallet: {
          seed: payerSeed(),
          network: "testnet",
          clientFactory: recordingClientFactory(node),
        },
        transport: recordingTransport(sent),
      });

      const error = await rejectionOf(
        kit.submitPayment(
          { source: payerAddress(), destination: submitDestination(), asset: "XRP", amount: "30" },
          { maxAmount: "25" },
        ),
      );

      expect(error).toBeInstanceOf(CriptonPaymentError);
      expect((error as CriptonPaymentError).code).toBe("payment-over-cap");
      expect(sent).toEqual([]);
      expect(callCount(node.connect)).toBe(0);
      expect(callCount(node.request)).toBe(0);
      expect(sign).not.toHaveBeenCalled();
    },
    CALL_TIMEOUT_MS,
  );
});
