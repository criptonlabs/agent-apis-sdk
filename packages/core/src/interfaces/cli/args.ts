import type { CliCommand } from "./runner.js";

type CliArgs = Parameters<CliCommand["run"]>[0];

/** A string option's value; undefined when absent or not a string. */
export function optionText(args: CliArgs, name: string): string | undefined {
  const value = args.values[name];
  return typeof value === "string" ? value : undefined;
}

/** A string option as `Number(value)`; undefined when absent. */
export function optionNumber(args: CliArgs, name: string): number | undefined {
  const value = optionText(args, name);
  return value === undefined ? undefined : Number(value);
}

/** The object without its undefined members, typed as `R`. */
export function withoutUndefined<R extends object>(value: object): R {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as R;
}
