import type { PaymentOption } from "@criptonlabs/agent-apis-core";
import type { ClientXrplSigner } from "@x402/xrpl";
import { describe, expect, it } from "vite-plus/test";
import { decode, encodeForSigning, verifySignature, Wallet, type Transaction } from "xrpl";
import { FakeTransport } from "../../../../core/tests/support/fake-transport.js";
import { challenge, paid } from "../../../../core/tests/support/x402-fixtures.js";
import { createXrplAgentKit, type XrplAgentKit, type XrplKitConfig } from "../../../src/index.js";
import {
  addedFieldSigner,
  alteringSigner,
  inPlaceAlteringSigner,
  otherAccountSigner,
  wrongKeySigner,
  type FakeExternalXrplSigner,
} from "../../support/fake-external-xrpl-signer.js";
import { createFakeXrplClientFactory } from "../../support/fake-xrpl-client-factory.js";
import feeFixture from "../../fixtures/responses/fee.json" with { type: "json" };

const RLUSD_HEX = "524C555344000000000000000000000000000000";
const TESTNET_ISSUER = "rQhWct2fv4Vc4KRjRgMrxa8xPN9Zx9iLKV";

type KitWallet = NonNullable<XrplKitConfig["wallet"]>;

/** A testnet RLUSD entry with an `invoiceId`; its `payTo` is a fresh address nobody keeps. */
function testnetEntry(amount = "0.0121"): PaymentOption {
  return {
    scheme: "exact",
    network: "xrpl:1",
    asset: RLUSD_HEX,
    amount,
    payTo: Wallet.generate().classicAddress,
    maxTimeoutSeconds: 60,
    extra: { issuer: TESTNET_ISSUER, areFeesSponsored: false, invoiceId: "B".repeat(64) },
  };
}

/** A testnet kit wallet with an external `signer` on the fake node. */
function signerWallet(signer: ClientXrplSigner): KitWallet {
  return { signer, network: "testnet", clientFactory: createFakeXrplClientFactory().factory };
}

interface PaidCallOutcome {
  /** What the call rejected with; `undefined` when it resolved. */
  error: unknown;
  /** Requests the kit sent. */
  requests: number;
  /** The kit's session spend; `undefined` when the kit was not created. */
  spent: string | undefined;
}

/** One paid fee call through a testnet pro kit with `maxPerCall` 0.05 over the external signer. */
async function paidCallThrough(signer: ClientXrplSigner): Promise<PaidCallOutcome> {
  const fake = new FakeTransport()
    .respond(challenge(testnetEntry()))
    .respond({ ...paid(), body: feeFixture });
  const state: { kit?: XrplAgentKit } = {};
  const call = async () => {
    state.kit = createXrplAgentKit({
      transport: fake.transport,
      tier: "pro",
      payment: { maxPerCall: "0.05" },
      wallet: signerWallet(signer),
    });
    await state.kit.data.fee();
  };
  const error = await call().then(
    () => undefined,
    (e: unknown) => e,
  );
  return { error, requests: fake.requests.length, spent: state.kit?.spent() };
}

async function expectRefusedBeforeSending(external: FakeExternalXrplSigner): Promise<void> {
  const outcome = await paidCallThrough(external.signer);

  expect(outcome.error, "the call rejects").toBeInstanceOf(Error);
  expect(outcome.requests, "requests sent").toBe(1);
  expect(outcome.spent, "session spend").toBe("0");
  expect(external.record.transactions, "Payments the signer was asked to sign").toHaveLength(1);
}

describe("External XRPL signers are guarded", () => {
  it("Blob of a different payment refused", async () => {
    await expectRefusedBeforeSending(alteringSigner("1"));
  });

  it("Blob with an invalid signature refused", async () => {
    await expectRefusedBeforeSending(wrongKeySigner());
  });

  it("Blob from another account refused", async () => {
    await expectRefusedBeforeSending(otherAccountSigner());
  });

  it("Signer that alters the prepared payment in place refused", async () => {
    await expectRefusedBeforeSending(inPlaceAlteringSigner());
  });

  it("Blob with an added unsigned field refused", async () => {
    const wallet = Wallet.generate();
    const external = addedFieldSigner(wallet);

    await expectRefusedBeforeSending(external);

    // The blob passes every other check, so only the "no added field" check can refuse it.
    const [prepared] = external.record.transactions;
    const [blob] = external.record.blobs;
    const honest = decode(wallet.sign(prepared as Transaction).tx_blob);
    const decoded = decode(blob as string);
    expect(decoded.Signers, "the added field").toHaveLength(1);
    expect(honest.Signers, "the honest blob has no Signers").toBeUndefined();
    expect(decoded.Account, "the blob's account").toBe(wallet.classicAddress);
    expect(decoded.SigningPubKey, "the blob's signing key").toBe(wallet.publicKey);
    expect(verifySignature(blob as string), "the blob's signature is valid").toBe(true);
    expect(encodeForSigning(decoded as unknown as Transaction), "the blob's signing bytes").toBe(
      encodeForSigning(honest as unknown as Transaction),
    );
  });
});
