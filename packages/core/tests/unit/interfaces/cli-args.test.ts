import { describe, expect, it } from "vite-plus/test";
import * as cli from "../../../src/cli.js";
import type { CliCommand } from "../../../src/interfaces/cli/runner.js";

type CliArgs = Parameters<CliCommand["run"]>[0];

function argsOf(values: CliArgs["values"]): CliArgs {
  return { values, positionals: [] };
}

function optionText(): (args: CliArgs, name: string) => string | undefined {
  const fn = (cli as Record<string, unknown>).optionText;
  expect(typeof fn, "the core CLI entry exports optionText").toBe("function");
  return fn as (args: CliArgs, name: string) => string | undefined;
}

function optionNumber(): (args: CliArgs, name: string) => number | undefined {
  const fn = (cli as Record<string, unknown>).optionNumber;
  expect(typeof fn, "the core CLI entry exports optionNumber").toBe("function");
  return fn as (args: CliArgs, name: string) => number | undefined;
}

function withoutUndefined(): (value: object) => object {
  const fn = (cli as Record<string, unknown>).withoutUndefined;
  expect(typeof fn, "the core CLI entry exports withoutUndefined").toBe("function");
  return fn as (value: object) => object;
}

describe("CLI argument helpers", () => {
  it("optionText reads only a string option", () => {
    const read = optionText();
    const args = argsOf({ name: "alice", json: true });

    expect(read(args, "name"), "a string value is returned").toBe("alice");
    expect(read(args, "missing"), "an absent option is undefined").toBeUndefined();
    expect(read(args, "json"), "a boolean flag value is not text").toBeUndefined();
  });

  it("optionNumber converts a given option and leaves an absent one undefined", () => {
    const read = optionNumber();
    const args = argsOf({ limit: "25" });

    expect(read(args, "limit"), "a given option is converted with Number").toBe(25);
    expect(read(args, "missing"), "an absent option is undefined").toBeUndefined();
  });

  it.each(["", " ", " 7", "7 ", "0x10", "1e3", "7.0", "-1", "+7", "7,000", "Infinity", "\u0667"])(
    "Other number notations refused: optionNumber gives NaN for %j",
    (text) => {
      expect(optionNumber()(argsOf({ tag: text }), "tag"), "not a number").toBeNaN();
    },
  );

  it.each([
    ["0", 0],
    ["007", 7],
    ["12345", 12345],
  ])("Digits accepted: optionNumber reads %j", (text, number) => {
    expect(optionNumber()(argsOf({ tag: text }), "tag"), "the digits as a number").toBe(number);
  });

  it("withoutUndefined drops only undefined members", () => {
    const clean = withoutUndefined();
    const input = { a: undefined, b: null, c: 0, d: "", e: false, f: "kept" };

    expect(clean(input), "only the undefined member is dropped").toStrictEqual({
      b: null,
      c: 0,
      d: "",
      e: false,
      f: "kept",
    });
  });
});
