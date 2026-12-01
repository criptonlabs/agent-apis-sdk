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

const RLUSD_LOWER = "524c555344000000000000000000000000000000.rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De";

/** Upper-cases a 40-hex currency code (`CODE.issuer`); any other asset passes through unchanged. */
const upperHexAssetKey = (asset: string): string => {
  const dot = asset.indexOf(".");
  const code = dot < 0 ? asset : asset.slice(0, dot);
  if (!/^[0-9a-fA-F]{40}$/.test(code)) {
    return asset;
  }
  return `${code.toUpperCase()}${asset.slice(code.length)}`;
};

/** The core entry with `sendLimitsOf`, which task 1.2 adds (design D2, Contracts), typed here for the RED file. */
type RecordReader = (
  field: string,
  record: Readonly<Record<string, string>>,
  assetKey: (asset: string) => string,
) => core.SendLimitList;
const coreWithRecords = core as typeof core & { readonly sendLimitsOf: RecordReader };

function requireRecordReader(): void {
  expect(typeof coreWithRecords.sendLimitsOf, "sendLimitsOf is exported by the core").toBe(
    "function",
  );
}

/** Reads `record` for `field` and returns what it raised (undefined when it returned). */
function raisedByRecord(field: string, record: Readonly<Record<string, string>>): unknown {
  try {
    coreWithRecords.sendLimitsOf(field, record, upperHexAssetKey);
  } catch (error) {
    return error;
  }
  return undefined;
}

function expectInvalidRecord(field: string, record: Readonly<Record<string, string>>): unknown {
  const error = raisedByRecord(field, record);
  expect(error).toBeInstanceOf(CriptonValidationError);
  expect(error).toMatchObject({ code: "invalid-input", field });
  return error;
}

describe("send limit records", () => {
  it("Limit record read", () => {
    requireRecordReader();
    const record = coreWithRecords.sendLimitsOf(
      "send.max",
      { XRP: "25", [RLUSD_LOWER]: "10" },
      upperHexAssetKey,
    );
    expect(record).toEqual({ XRP: "25", [RLUSD]: "10" });
  });

  it("Limit record amount that is not a decimal", () => {
    requireRecordReader();
    const error = expectInvalidRecord("send.max", {
      SOL: "0.5",
      EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: "1e3",
    });
    expect((error as Error).message).not.toContain("1e3");
  });

  it("Asset recorded twice", () => {
    requireRecordReader();
    expectInvalidRecord("send.budget", { [RLUSD_LOWER]: "10", [RLUSD]: "20" });
  });

  it("Empty limit record", () => {
    requireRecordReader();
    expectInvalidRecord("send.budget", {});
  });
});
