import type { PaymentOption } from "@criptonlabs/agent-apis-core";
import { describe, expect, it } from "vite-plus/test";
import recorded from "../../../../core/tests/fixtures/challenge-slippage-three-facilitators.json" with { type: "json" };
import { selectSolanaOption } from "../../../src/domain/solana-option.js";

const MAINNET = "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp";
const DEVNET = "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1";
const USDC_MAINNET = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const USDC_DEVNET = "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU";
const EURC = "HzwqbKZw8HxMN6bF2yFZNrht3c2iXXzpKcFu7uBEDKtr";
const PAY_TO = "7YttLkHDoNj9wyDur5pM1ejNaAvT9X4eqaYcHQqtj2G5";
const FEE_PAYER = "2wKupLR9q6wXYppw8Gr2NvWxKBUqm4PPJKkQfoxHDBg4";
const RLUSD_HEX = "524C555344000000000000000000000000000000";
/** The fee payers of the recorded challenge's three facilitators, in the challenge's order. */
const RECORDED_FEE_PAYERS = [
  "CjNFTjvBhbJJd2B5ePPMHRLx1ELZpa8dwQgGL727eKww",
  "BENrLoUbndxoNMUS5JXApGMtNykLjFXXixMtpDwDR9SP",
  "H97jMcyNsouCSe7sWoysD5nL1BcvpP8DHDzENHZV8svo",
];

function solanaOption(network: string, asset: string, amount = "12100"): PaymentOption {
  return {
    scheme: "exact",
    network,
    asset,
    amount,
    payTo: PAY_TO,
    maxTimeoutSeconds: 60,
    extra: { feePayer: FEE_PAYER },
  };
}

/** The `accepts` of the recorded `/v1/pro/xrpl/slippage` challenge, decoded from its `PAYMENT-REQUIRED`. */
function recordedAccepts(): PaymentOption[] {
  const header = recorded.headers["payment-required"];
  return JSON.parse(Buffer.from(header, "base64").toString("utf8")).accepts;
}

/** Network, asset, amount and fee payer of each entry, in the challenge's order. */
function entriesOf(accepts: readonly PaymentOption[]) {
  return accepts.map((option) => ({
    network: option.network,
    asset: option.asset,
    amount: option.amount,
    feePayer: option.extra?.["feePayer"],
  }));
}

/** The GIVEN of the recorded challenge: three USDC entries, three EURC entries, then RLUSD. */
function expectRecordedGiven(accepts: readonly PaymentOption[]): void {
  const facilitators = (asset: string, amount: string) =>
    RECORDED_FEE_PAYERS.map((feePayer) => ({ network: MAINNET, asset, amount, feePayer }));
  expect(entriesOf(accepts)).toEqual([
    ...facilitators(USDC_MAINNET, "29040"),
    ...facilitators(EURC, "24200"),
    { network: "xrpl:0", asset: RLUSD_HEX, amount: "0.02904", feePayer: undefined },
  ]);
}

describe("Solana option policy", () => {
  it("USDC accepted on mainnet", () => {
    const eurc = solanaOption(MAINNET, EURC);
    const usdc = solanaOption(MAINNET, USDC_MAINNET);
    const selected = selectSolanaOption([eurc, usdc], "mainnet", "USDC");
    expect(selected).toBe(usdc);
    expect(selected?.asset).toBe(USDC_MAINNET);
  });

  it("EURC accepted on devnet", () => {
    const usdc = solanaOption(DEVNET, USDC_DEVNET);
    const eurc = solanaOption(DEVNET, EURC);
    expect(selectSolanaOption([usdc, eurc], "devnet", "EURC")).toBe(eurc);
  });

  it("Configured asset not offered", () => {
    const usdc = solanaOption(MAINNET, USDC_MAINNET);
    expect(selectSolanaOption([usdc], "mainnet", "EURC")).toBeNull();
  });

  it("Solana network mismatch", () => {
    const devnetOnly = [solanaOption(DEVNET, USDC_DEVNET), solanaOption(DEVNET, EURC)];
    expect(selectSolanaOption(devnetOnly, "mainnet", "USDC")).toBeNull();
  });

  it("rejects an option of the configured asset on another network", () => {
    const devnetEurc = solanaOption(DEVNET, EURC);
    expect(selectSolanaOption([devnetEurc], "mainnet", "EURC")).toBeNull();
  });

  it("rejects a non-exact scheme", () => {
    const upto = { ...solanaOption(MAINNET, USDC_MAINNET), scheme: "upto" };
    expect(selectSolanaOption([upto], "mainnet", "USDC")).toBeNull();
  });

  it("lowest amount wins among matching options", () => {
    const dearer = solanaOption(MAINNET, USDC_MAINNET, "14520");
    const cheaper = solanaOption(MAINNET, USDC_MAINNET, "12100");
    expect(selectSolanaOption([dearer, cheaper], "mainnet", "USDC")).toBe(cheaper);
  });

  it("Three facilitators per asset", () => {
    const accepts = recordedAccepts();
    expectRecordedGiven(accepts);

    const selected = selectSolanaOption(accepts, "mainnet", "USDC");

    expect(selected, "the first of the three USDC entries").toBe(accepts[0]);
    expect(selected?.extra?.["feePayer"]).toBe("CjNFTjvBhbJJd2B5ePPMHRLx1ELZpa8dwQgGL727eKww");
  });

  it("EURC among three facilitators", () => {
    const accepts = recordedAccepts();
    expectRecordedGiven(accepts);

    const selected = selectSolanaOption(accepts, "mainnet", "EURC");

    expect(selected, "the first of the three EURC entries").toBe(accepts[3]);
    expect(selected?.asset).toBe(EURC);
    expect(selected?.extra?.["feePayer"]).toBe("CjNFTjvBhbJJd2B5ePPMHRLx1ELZpa8dwQgGL727eKww");
  });
});

describe("Split payments are refused", () => {
  const SPLIT = { payTo: FEE_PAYER, amount: "100" };

  function withSplits(splits: unknown, amount = "12100"): PaymentOption {
    const option = solanaOption(MAINNET, USDC_MAINNET, amount);
    return { ...option, extra: { ...option.extra, splits } };
  }

  it("Split option skipped for a dearer one without splits", () => {
    const plain = solanaOption(MAINNET, USDC_MAINNET, "14520");
    expect(selectSolanaOption([withSplits([SPLIT]), plain], "mainnet", "USDC")).toBe(plain);
  });

  it("Only split options offered", () => {
    const options = [withSplits([SPLIT]), withSplits([SPLIT], "14520")];
    expect(selectSolanaOption(options, "mainnet", "USDC")).toBeNull();
  });

  it.each([{ splits: "all" }, { splits: {} }])(
    "Malformed splits refused: $splits",
    ({ splits }) => {
      expect(selectSolanaOption([withSplits(splits)], "mainnet", "USDC")).toBeNull();
    },
  );

  it.each([{ splits: [] }, { splits: null }])("Empty splits accepted: $splits", ({ splits }) => {
    const option = withSplits(splits);
    expect(selectSolanaOption([option], "mainnet", "USDC")).toBe(option);
  });
});

describe("The paying wallet never pays the network fee", () => {
  const WALLET = PAY_TO;

  function selfPaid(amount = "12100", feePayer: unknown = WALLET): PaymentOption {
    const option = solanaOption(MAINNET, USDC_MAINNET, amount);
    return { ...option, extra: { feePayer } };
  }

  it("Self-paid option skipped for a dearer one", () => {
    const other = solanaOption(MAINNET, USDC_MAINNET, "14520");
    expect(selectSolanaOption([selfPaid(), other], "mainnet", "USDC", WALLET)).toBe(other);
  });

  it("Only a self-paid option offered", () => {
    expect(selectSolanaOption([selfPaid()], "mainnet", "USDC", WALLET)).toBeNull();
  });

  it("Option with another fee payer returned when a wallet is given", () => {
    const other = solanaOption(MAINNET, USDC_MAINNET);
    expect(selectSolanaOption([other], "mainnet", "USDC", WALLET)).toBe(other);
  });

  it("Policy without a wallet address", () => {
    const cheaper = selfPaid();
    const dearer = solanaOption(MAINNET, USDC_MAINNET, "14520");
    expect(selectSolanaOption([dearer, cheaper], "mainnet", "USDC")).toBe(cheaper);
  });

  it("Policy without a wallet address: option without a fee payer", () => {
    const { extra: _extra, ...bare } = solanaOption(MAINNET, USDC_MAINNET);
    expect(selectSolanaOption([bare], "mainnet", "USDC")).toBe(bare);
  });

  it.each([
    { name: "a one-item list of the wallet", feePayer: [WALLET] },
    { name: "a nested list of the wallet", feePayer: [[WALLET]] },
    { name: "an object", feePayer: {} },
    { name: "null", feePayer: null },
  ])("Fee payer that is not a string: $name", ({ feePayer }) => {
    const option = selfPaid("12100", feePayer);
    expect(selectSolanaOption([option], "mainnet", "USDC", WALLET)).toBeNull();
  });

  it("Option without a fee payer returned when a wallet is given", () => {
    const { extra: _extra, ...bare } = solanaOption(MAINNET, USDC_MAINNET);
    expect(selectSolanaOption([bare], "mainnet", "USDC", WALLET)).toBe(bare);
  });

  it("Policy without a wallet address: fee payer that is not a string", () => {
    const option = selfPaid("12100", [WALLET]);
    expect(selectSolanaOption([option], "mainnet", "USDC")).toBe(option);
  });
});
