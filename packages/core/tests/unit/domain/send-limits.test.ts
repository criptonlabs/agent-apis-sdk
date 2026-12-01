import { describe, expect, it } from "vite-plus/test";
import { CriptonValidationError } from "../../../src/domain/errors.js";
import * as core from "../../../src/index.js";

const RLUSD = "524C555344000000000000000000000000000000.rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De";

/** The kit's asset grammar is not the core's: the core tests pass assets through unchanged. */
const assetKey = (asset: string): string => asset;

function requireParser(): void {
  expect(typeof core.parseSendLimits, "parseSendLimits is exported by the core").toBe("function");
}

/** Reads `text` for `field` and returns what it raised (undefined when it returned). */
function raisedBy(field: string, text: string): unknown {
  try {
    core.parseSendLimits(field, text, assetKey);
  } catch (error) {
    return error;
  }
  return undefined;
}

function expectInvalid(field: string, text: string): void {
  const error = raisedBy(field, text);
  expect(error).toBeInstanceOf(CriptonValidationError);
  expect(error).toMatchObject({ code: "invalid-input", field });
}

describe("send limit lists", () => {
  it("Limit list read", () => {
    requireParser();
    const list = core.parseSendLimits("CRIPTON_XRPL_SEND_MAX", `XRP=25,${RLUSD}=10`, assetKey);
    expect(list).toEqual({ XRP: "25", [RLUSD]: "10" });
  });

  it("Limit amount that is not a decimal", () => {
    requireParser();
    expectInvalid(
      "CRIPTON_SOLANA_SEND_MAX",
      "SOL=0.5,EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v=1e3",
    );
  });

  it("Limit entry without an amount", () => {
    requireParser();
    expectInvalid("CRIPTON_XRPL_SEND_BUDGET", "XRP");
  });

  it("Asset listed twice", () => {
    requireParser();
    expectInvalid("CRIPTON_SOLANA_SEND_MAX", "SOL=0.5,SOL=1");
  });
});
