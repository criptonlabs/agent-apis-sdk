import { parseArgs } from "node:util";
import {
  CriptonProblemError,
  CriptonValidationError,
  type KitErrorJson,
} from "../../domain/errors.js";
import { boundedApiText, optionalText, toErrorJson } from "../tools/error-json.js";
import { exitCodeFor } from "./exit-codes.js";

export interface CliIo {
  stdout(text: string): void;
  stderr(text: string): void;
}

/**
 * A command result that carries a secret the user must see once: `reveal` goes to
 * stdout and `notice` to stderr, so the secret never passes through a redacting `toJSON`.
 */
export interface CliReveal {
  reveal: Record<string, unknown>;
  notice: string;
}

export interface CliCommand {
  name: string;
  description: string;
  /** Printed by `<command> --help`; the description is printed when absent. */
  help?: string;
  options?: Record<string, { type: "string" | "boolean"; short?: string }>;
  positionals?: number;
  run(
    args: { values: Record<string, string | boolean | undefined>; positionals: string[] },
    env: NodeJS.ProcessEnv,
  ): Promise<unknown>;
  /** Exit code for a successful result; absent: 0. */
  exitCodeOf?(result: unknown): number;
  /** The command spends funds: it runs only with `CRIPTON_CLI_ALLOW_SPEND=1`. */
  spends?: true;
}

/** The operator's opt-in for commands that spend. */
export const CLI_SPEND_VARIABLE = "CRIPTON_CLI_ALLOW_SPEND";

const SECRET_FLAGS = [
  "--seed",
  "--secret",
  "--private-key",
  "--key",
  "--payer-key",
  "--token",
  "--credits-token",
];
const CREDIT_TOKEN_PREFIX = "clc_";
const PENDING_TOKEN_NOTICE =
  "The provisional credit token becomes valid only if the payment is reconciled.";

const USAGE_NOTICE =
  "Provided as is, without warranty; not financial advice. See the package README Disclaimer and https://api.criptonlabs.com/terms.";

function usage(commands: readonly CliCommand[]): string {
  const lines = commands.map((c) => `  ${c.name}  ${c.description}`);
  return `Usage: <command> [options]\nCommands:\n${lines.join("\n")}\n${USAGE_NOTICE}\n`;
}

/** A secret flag, or any argument that holds a credit token. */
function isSecretArgument(arg: string): boolean {
  if (arg.includes(CREDIT_TOKEN_PREFIX)) return true;
  return SECRET_FLAGS.some((flag) => arg === flag || arg.startsWith(`${flag}=`));
}

function line(text: string): string {
  return text.endsWith("\n") ? text : `${text}\n`;
}

function formatJson(value: unknown, json: boolean): string {
  return `${json ? JSON.stringify(value) : JSON.stringify(value, null, 2)}\n`;
}

function isCliReveal(result: unknown): result is CliReveal {
  if (typeof result !== "object" || result === null) return false;
  const { reveal, notice } = result as Partial<Record<keyof CliReveal, unknown>>;
  return typeof reveal === "object" && reveal !== null && typeof notice === "string";
}

function printResult(result: unknown, json: boolean, io: CliIo): void {
  if (!isCliReveal(result)) {
    io.stdout(formatJson(result, json));
    return;
  }
  io.stdout(formatJson(result.reveal, json));
  io.stderr(line(result.notice));
}

function successExitCode(command: CliCommand, result: unknown): number {
  return command.exitCodeOf === undefined ? 0 : command.exitCodeOf(result);
}

/** Bounds of the API text in the ambiguous top-up output. */
const AMBIGUOUS_CODE_MAX = 64;
const AMBIGUOUS_EVENT_ID_MAX = 128;

/**
 * The ambiguous top-up output: `code` and `eventId` bounded, the provisional token
 * whole (the user must copy it exactly), marked as untrusted API text.
 */
function ambiguousTopupJson(error: CriptonProblemError, pendingToken: string): unknown {
  return {
    code: boundedApiText(error.code, AMBIGUOUS_CODE_MAX),
    ...optionalText("eventId", error.eventId, AMBIGUOUS_EVENT_ID_MAX),
    pendingToken,
    untrustedApiText: true,
  };
}

/** The kit's own words on a spent free quota for plain output; empty for any other error. */
function freeQuotaNote({ details, retryAfterSeconds }: KitErrorJson): string {
  if (details?.["free"] === undefined) return "";
  const wait = retryAfterSeconds === undefined ? "" : `; free again in ${retryAfterSeconds} s`;
  return ` (free quota spent${wait})`;
}

/** Prints an error and returns its exit code; an ambiguous top-up reveals its provisional token once. */
function printError(error: unknown, json: boolean, io: CliIo): number {
  if (error instanceof CriptonProblemError && error.pendingToken !== undefined) {
    io.stdout(formatJson(ambiguousTopupJson(error, error.pendingToken), json));
    io.stderr(line(PENDING_TOKEN_NOTICE));
    return 4;
  }
  const errorJson = toErrorJson(error);
  if (json) io.stdout(`${JSON.stringify(errorJson)}\n`);
  else io.stderr(`${errorJson.code}: ${errorJson.message}${freeQuotaNote(errorJson)}\n`);
  return exitCodeFor(error);
}

/**
 * Whether commands that spend may run: `true` for `1`, `false` when absent or empty.
 * Any other value raises `CriptonValidationError`, so a typo such as `true` fails loudly.
 */
export function cliSpendAllowed(env: NodeJS.ProcessEnv): boolean {
  const value = env[CLI_SPEND_VARIABLE];
  if (value === undefined || value === "") return false;
  if (value === "1") return true;
  throw new CriptonValidationError(CLI_SPEND_VARIABLE, `${CLI_SPEND_VARIABLE} must be 1 or unset`);
}

/** Refuses a spending command without the opt-in, and any command with an invalid opt-in value. */
function assertSpendAllowed(command: CliCommand, env: NodeJS.ProcessEnv): void {
  if (cliSpendAllowed(env) || command.spends !== true) return;
  throw new CriptonValidationError(
    CLI_SPEND_VARIABLE,
    `${command.name} spends funds; set ${CLI_SPEND_VARIABLE}=1 to allow it`,
  );
}

interface Prepared {
  command: CliCommand;
  rest: string[];
}

/**
 * The checks before option parsing, in order: secret arguments, the command lookup, `--help`, then
 * the spend opt-in, whose refusal reads `--json` from the raw arguments. A number is
 * the exit code to return.
 */
function prepare(
  commands: readonly CliCommand[],
  argv: readonly string[],
  env: NodeJS.ProcessEnv,
  io: CliIo,
): Prepared | number {
  if (argv.some(isSecretArgument)) {
    io.stderr("Secrets must not be passed as arguments; use environment variables.\n");
    return 2;
  }
  const [name, ...rest] = argv;
  const command = commands.find((c) => c.name === name);
  if (command === undefined) {
    io.stderr(usage(commands));
    return 2;
  }
  if (rest.includes("--help")) {
    io.stdout(line(command.help ?? command.description));
    return 0;
  }
  try {
    assertSpendAllowed(command, env);
  } catch (error) {
    return printError(error, rest.includes("--json"), io);
  }
  return { command, rest };
}

function parseOptions(
  command: CliCommand,
  rest: string[],
): ReturnType<typeof parseArgs> | undefined {
  try {
    return parseArgs({
      args: rest,
      options: { ...command.options, json: { type: "boolean" } },
      strict: true,
      allowPositionals: true,
    });
  } catch {
    return undefined;
  }
}

export async function runCli(
  commands: readonly CliCommand[],
  argv: readonly string[],
  env: NodeJS.ProcessEnv,
  io: CliIo,
): Promise<number> {
  const prepared = prepare(commands, argv, env, io);
  if (typeof prepared === "number") return prepared;
  const { command, rest } = prepared;
  const parsed = parseOptions(command, rest);
  if (parsed === undefined) {
    io.stderr(`Invalid arguments for ${command.name}\n${usage(commands)}`);
    return 2;
  }
  const json = parsed.values.json === true;
  try {
    const result = await command.run(
      {
        values: parsed.values as Record<string, string | boolean | undefined>,
        positionals: parsed.positionals,
      },
      env,
    );
    printResult(result, json, io);
    return successExitCode(command, result);
  } catch (error) {
    return printError(error, json, io);
  }
}
