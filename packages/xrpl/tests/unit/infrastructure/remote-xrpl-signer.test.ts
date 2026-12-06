import { CriptonValidationError, type PaymentOption } from "@criptonlabs/agent-apis-core";
import type { ClientXrplSigner } from "@x402/xrpl";
import { describe, expect, it } from "vite-plus/test";
import { decode, ECDSA, Wallet } from "xrpl";
import { FakeTransport } from "../../../../core/tests/support/fake-transport.js";
import { challenge, paid } from "../../../../core/tests/support/x402-fixtures.js";
import * as xrplKit from "../../../src/index.js";
import { fakePrivySigning, SIGNING_PREFIX } from "../../support/fake-external-xrpl-signer.js";
import { createFakeXrplClientFactory } from "../../support/fake-xrpl-client-factory.js";
import feeFixture from "../../fixtures/responses/fee.json" with { type: "json" };

const RLUSD_HEX = "524C555344000000000000000000000000000000";
const TESTNET_ISSUER = "rQhWct2fv4Vc4KRjRgMrxa8xPN9Zx9iLKV";

type KitWallet = NonNullable<xrplKit.XrplKitConfig["wallet"]>;

/** `XrplRemoteSignerConfig`. */
interface RemoteSignerConfig {
  classicAddress: string;
  publicKey: string;
  signForSigning(prefixedHex: string): Promise<string>;
}

type CreateRemoteSigner = (cfg: RemoteSignerConfig) => ClientXrplSigner;

/**
 * `createXrplRemoteSigner` read from the XRPL entry's namespace. The test asserts it is a function
 * first; the cast is test-only.
 */
function remoteSignerFactory(): CreateRemoteSigner {
  const exported = (xrplKit as unknown as Record<string, unknown>)["createXrplRemoteSigner"];
  expect(typeof exported, "createXrplRemoteSigner is exported as a function").toBe("function");
  return exported as CreateRemoteSigner;
}

/** A testnet RLUSD entry with an `invoiceId`; its `payTo` is a fresh address nobody keeps. */
function testnetEntry(): PaymentOption {
  return {
    scheme: "exact",
    network: "xrpl:1",
    asset: RLUSD_HEX,
    amount: "0.0121",
    payTo: Wallet.generate().classicAddress,
    maxTimeoutSeconds: 60,
    extra: { issuer: TESTNET_ISSUER, areFeesSponsored: false, invoiceId: "B".repeat(64) },
  };
}

/**
 * A testnet kit wallet with `signer` on the fake node, through a cast.
 */
function signerWallet(signer: ClientXrplSigner): KitWallet {
  const fields = {
    signer,
    network: "testnet",
    clientFactory: createFakeXrplClientFactory().factory,
  };
  return fields as unknown as KitWallet;
}

/** What creating a remote signer with `cfg` threw; `undefined` when it did not throw. */
function creationError(create: CreateRemoteSigner, cfg: RemoteSignerConfig): unknown {
  try {
    create(cfg);
  } catch (error) {
    return error;
  }
  return undefined;
}

const neverSigns = async (): Promise<string> => {
  throw new Error("the signing function must not be called");
};

describe("Remote XRPL signer", () => {
  it("Remote signer signs through the signing function", async () => {
    const create = remoteSignerFactory();
    const account = Wallet.generate(ECDSA.secp256k1);
    const privy = fakePrivySigning(account);
    const signer = create({
      classicAddress: account.classicAddress,
      publicKey: account.publicKey.toLowerCase(),
      signForSigning: privy.signForSigning,
    });
    const fake = new FakeTransport()
      .respond(challenge(testnetEntry()))
      .respond({ ...paid(), body: feeFixture });
    const kit = xrplKit.createXrplAgentKit({
      transport: fake.transport,
      tier: "pro",
      payment: { maxPerCall: "0.05" },
      wallet: signerWallet(signer),
    });

    const result = await kit.data.fee();

    expect(privy.requests, "hex strings the signing function received").toHaveLength(1);
    const hex = privy.requests[0] as string;
    expect(hex.startsWith(SIGNING_PREFIX), "the hex starts with 53545800").toBe(true);
    const decoded = decode(hex.slice(SIGNING_PREFIX.length));
    expect(decoded.SigningPubKey).toBe(account.publicKey.toUpperCase());
    expect(result.data.fee.standard_drops).toBe(feeFixture.fee.standard_drops);
  });

  it("Public key of another account", () => {
    const create = remoteSignerFactory();
    const account = Wallet.generate(ECDSA.secp256k1);
    const other = Wallet.generate(ECDSA.secp256k1);

    const error = creationError(create, {
      classicAddress: account.classicAddress,
      publicKey: other.publicKey,
      signForSigning: neverSigns,
    });

    expect(error).toBeInstanceOf(CriptonValidationError);
    expect(error).toMatchObject({ code: "invalid-input", field: "publicKey" });
  });

  it("Non-canonical public key", () => {
    const create = remoteSignerFactory();

    const error = creationError(create, {
      classicAddress: Wallet.generate(ECDSA.secp256k1).classicAddress,
      publicKey: "04ABCDEF",
      signForSigning: neverSigns,
    });

    expect(error).toBeInstanceOf(CriptonValidationError);
    expect(error).toMatchObject({ code: "invalid-input", field: "publicKey" });
  });
});
