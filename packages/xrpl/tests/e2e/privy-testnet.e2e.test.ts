import type { ClientXrplSigner } from "@x402/xrpl";
import { PrivyClient } from "@privy-io/node";
import type { PolicyCreateParams } from "@privy-io/node/resources";
import { describe, expect, it } from "vite-plus/test";
import { decode, deriveAddress, isValidClassicAddress, verifySignature } from "xrpl";
import { FakeTransport } from "../../../core/tests/support/fake-transport.js";
import { challenge, paid } from "../../../core/tests/support/x402-fixtures.js";
import {
  createXrplAgentKit,
  createXrplRemoteSigner,
  RLUSD_CURRENCY_HEX,
  RLUSD_ISSUER,
  XRPL_CAIP2,
} from "../../src/index.js";
import feeFixture from "../fixtures/responses/fee.json" with { type: "json" };
import { createFakeXrplClientFactory } from "../support/fake-xrpl-client-factory.js";
import { rejectionOf } from "./e2e-env.js";
import { readPrivyXrplEnv, type PrivyXrplEnv } from "./privy-env.js";

// The kit payer with `createXrplRemoteSigner` over
// `@privy-io/node`, through the fake transport and the fake XRPL node (autofill only; no funds, no
// ledger). Credentials come from `CRIPTON_E2E_PRIVY_*` only. The log carries public facts only:
// addresses, the wallet's chain type, allowed or denied with the failure code, signature checks;
// never a credential, wallet id, authorization key, signed blob or the failure's message.

/** The test destination: ACCOUNT_ONE, a valid classic address nobody holds a key for. */
const TEST_DESTINATION = "rrrrrrrrrrrrrrrrrrrrBZbvji";
/** The per-payment cap of the test policy, in RLUSD. */
const POLICY_CAP = "0.02";
const WITHIN_CAP = "0.012";
const ABOVE_CAP = "0.03";
/** The kit's own per-call limit: above the policy cap on purpose, so Privy is what refuses. */
const KIT_MAX_PER_CALL = "0.05";
const INVOICE_ID = "B".repeat(64);
const TESTNET_ISSUER = RLUSD_ISSUER.testnet;

function condition(
  field:
    | "TransactionType"
    | "Payment.Destination"
    | "Payment.Amount.currency"
    | "Payment.Amount.issuer"
    | "Payment.Amount.value",
  operator: "eq" | "lte",
  value: string,
): PolicyCreateParams.Rule["conditions"][number] {
  return { field_source: "xrpl_transaction", field, operator, value };
}

function testPolicy(): PolicyCreateParams {
  return {
    name: "cripton-e2e-xrpl",
    version: "1.0",
    chain_type: "xrpl",
    rules: [
      {
        name: "Allow capped testnet RLUSD to test destination",
        method: "xrpl_signTransaction",
        action: "ALLOW",
        conditions: [
          condition("TransactionType", "eq", "Payment"),
          condition("Payment.Destination", "eq", TEST_DESTINATION),
          condition("Payment.Amount.currency", "eq", RLUSD_CURRENCY_HEX),
          condition("Payment.Amount.issuer", "eq", TESTNET_ISSUER),
          condition("Payment.Amount.value", "lte", POLICY_CAP),
        ],
      },
    ],
  };
}

const credentials = readPrivyXrplEnv();
if (credentials.kind === "skip") console.info(credentials.reason);
const needsCredentials = credentials.kind === "skip";

function privyEnv(): PrivyXrplEnv {
  if (credentials.kind !== "ready") throw new Error("Privy credentials are not set");
  return credentials.env;
}

/** Known Privy error codes worth logging; anything else is reported as `unknown`. */
const PRIVY_CODES = [
  "policy_violation",
  "insufficient_funds",
  "invalid_data",
  "unauthorized",
  "forbidden",
  "not_found",
  "invalid_request",
];

function describeFailure(error: unknown): string {
  const fields = (typeof error === "object" && error !== null ? error : {}) as { status?: unknown };
  const text = error instanceof Error ? error.message : "";
  const status = typeof fields.status === "number" ? fields.status : "none";
  const code = PRIVY_CODES.find((known) => text.includes(known)) ?? "unknown";
  return `http ${status} privy ${code}`;
}

/**
 * Runs a Privy setup call; a failure is rethrown as a new error with only public facts and no
 * cause, because the vendor error can carry the request URL (with the wallet id) or the answer body.
 */
async function privySetup<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    throw new Error(`Privy setup failed: ${describeFailure(error)}`);
  }
}

interface PrivyWallet {
  classicAddress: string;
  chainType: string;
  publicKey: string | undefined;
  signer: ClientXrplSigner;
  failures: string[];
}

/** The wallet and its signer, built as the README recipe does; failures of the RPC are recorded. */
async function privyWallet(): Promise<PrivyWallet> {
  const env = privyEnv();
  const privy = new PrivyClient({ appId: env.appId, appSecret: env.appSecret });
  const walletId = env.walletId;
  const wallet = await privySetup(() => privy.wallets().get(walletId)); // address and public_key
  const failures: string[] = [];
  const signer = createXrplRemoteSigner({
    classicAddress: wallet.address,
    publicKey: wallet.public_key as string,
    async signForSigning(transaction) {
      try {
        const { data } = await privy.wallets().rpc(walletId, {
          method: "xrpl_signTransaction",
          params: { encoding: "hex", transaction },
          // Agent-owned wallets only: the authorization key Privy issued for the wallet's owner.
          ...(env.authorizationKey
            ? { authorization_context: { authorization_private_keys: [env.authorizationKey] } }
            : {}),
        });
        return data.signed_transaction;
      } catch (error) {
        failures.push(describeFailure(error));
        throw error;
      }
    },
  });
  return {
    classicAddress: wallet.address,
    chainType: wallet.chain_type,
    publicKey: wallet.public_key,
    signer,
    failures,
  };
}

function entry(amount: string) {
  return {
    scheme: "exact",
    network: XRPL_CAIP2.testnet,
    asset: RLUSD_CURRENCY_HEX,
    amount,
    payTo: TEST_DESTINATION,
    maxTimeoutSeconds: 60,
    extra: { issuer: TESTNET_ISSUER, areFeesSponsored: false, invoiceId: INVOICE_ID },
  };
}

interface PaymentRun {
  rejected: boolean;
  sent: number;
  header: string | undefined;
}

/** One paid fee call through the kit payer with the Privy signer; nothing leaves the process. */
async function pay(signer: ClientXrplSigner, amount: string): Promise<PaymentRun> {
  const fake = new FakeTransport()
    .respond(challenge(entry(amount)))
    .respond({ ...paid(), body: feeFixture });
  const kit = createXrplAgentKit({
    transport: fake.transport,
    tier: "pro",
    payment: { maxPerCall: KIT_MAX_PER_CALL },
    wallet: { signer, network: "testnet", clientFactory: createFakeXrplClientFactory().factory },
  });
  const failure = await rejectionOf(kit.data.fee());
  return {
    rejected: failure !== undefined,
    sent: fake.requests.length,
    header: fake.requests.at(-1)?.headers["payment-signature"],
  };
}

function blobOf(header: string | undefined): string {
  const payload = JSON.parse(Buffer.from(header ?? "", "base64").toString("utf8"));
  return String(payload.payload.signedTxBlob);
}

function outcomeOf(run: PaymentRun, failures: string[]): string {
  const why = failures.length === 0 ? "" : ` (${failures.join("; ")})`;
  return `${run.rejected ? "denied" : "allowed"}${why}`;
}

describe("Privy XRPL runners", () => {
  it("Privy policies", () => {
    expect(isValidClassicAddress(TEST_DESTINATION)).toBe(true);
    console.info(`Test destination ${TEST_DESTINATION}`);
    console.info(`Create this Privy XRPL policy:\n${JSON.stringify(testPolicy(), null, 2)}`);
  });

  it.skipIf(needsCredentials)(
    "Privy XRPL wallet key",
    async () => {
      const wallet = await privyWallet();

      const derives =
        wallet.publicKey !== undefined && deriveAddress(wallet.publicKey) === wallet.classicAddress;
      console.info(
        `wallet ${wallet.classicAddress} chain_type ${wallet.chainType} public_key derives address ${derives}`,
      );
      expect(wallet.chainType, "the wallet's chain type").toBe("xrpl");
      expect(derives, "the public key derives the wallet's address").toBe(true);
      expect(wallet.signer.classicAddress, "createXrplRemoteSigner accepted the wallet").toBe(
        wallet.classicAddress,
      );
    },
    60_000,
  );

  it.skipIf(needsCredentials)(
    "Privy signs an RLUSD payment under the hex currency policy",
    async () => {
      const wallet = await privyWallet();

      const run = await pay(wallet.signer, WITHIN_CAP);

      // Recorded, not asserted: allowed means Privy matches the hex code; denied means the policy's
      // currency is switched to `RLUSD` and this case runs again.
      const valid = run.rejected ? undefined : verifySignature(blobOf(run.header));
      const signature = valid === undefined ? "" : ` signature ${valid}`;
      console.info(
        `signed ${wallet.classicAddress} ${outcomeOf(run, wallet.failures)}${signature}`,
      );
      const account = run.rejected ? undefined : decode(blobOf(run.header)).Account;
      const consistent = run.rejected || (valid === true && account === wallet.classicAddress);
      expect(consistent, "signed: a signed blob verifies and names the wallet").toBe(true);
    },
    60_000,
  );

  it.skipIf(needsCredentials)(
    "Privy denies an amount above the policy cap",
    async () => {
      const wallet = await privyWallet();

      const run = await pay(wallet.signer, ABOVE_CAP);

      console.info(`denied ${wallet.classicAddress} ${outcomeOf(run, wallet.failures)}`);
      expect(run.rejected, "denied: the payment is refused").toBe(true);
      expect(run.sent, "denied: requests sent (only the unpaid one)").toBe(1);
    },
    60_000,
  );
});
