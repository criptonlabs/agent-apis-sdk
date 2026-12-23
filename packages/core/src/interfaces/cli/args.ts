import type { CliCommand } from "./runner.js";

type CliArgs = Parameters<CliCommand["run"]>[0];

/** A string option's value; undefined when absent or not a string. */
export function optionText(args: CliArgs, name: string): string | undefined {
  const value = args.values[name];
  return typeof value === "string" ? value : undefined;
}

const DIGITS = /^[0-9]+$/;

/**
 * A string option as a number; undefined when absent. A text that is not decimal digits, an empty
 * one included, is `NaN`, which every numeric field refuses: `Number("")` would be 0.
 */
export function optionNumber(args: CliArgs, name: string): number | undefined {
  const value = optionText(args, name);
  if (value === undefined) return undefined;
  return DIGITS.test(value) ? Number(value) : Number.NaN;
}

/** The object without its undefined members, typed as `R`. */
export function withoutUndefined<R extends object>(value: object): R {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as R;
}
