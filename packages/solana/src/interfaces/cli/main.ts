import { cliSpendAllowed, runCli, type CliIo } from "@criptonlabs/agent-apis-core/cli";
import { createSolanaAgentKit, type SolanaAgentKit, type SolanaKitConfig } from "../../index.js";
import { readSolanaEnv } from "../../infrastructure/config/solana-env.js";
import { longRunningKitFromEnv } from "../tools/kit.js";
import { solanaCommands } from "./commands.js";

/**
 * Whether both send variables are present (non-empty): `submit-transfer` exists then.
 * They are never parsed here, so `--help` works with an invalid environment.
 */
function sendLimitsPresent(env: NodeJS.ProcessEnv): boolean {
  return Boolean(env.CRIPTON_SOLANA_SEND_MAX) && Boolean(env.CRIPTON_SOLANA_SEND_BUDGET);
}

function withoutPayment(config: SolanaKitConfig): SolanaKitConfig {
  const copy = { ...config };
  delete copy.payment;
  return copy;
}

/**
 * The kit of a one-shot command: per-call payment only with `CRIPTON_CLI_ALLOW_SPEND=1`
 * (read after the runner's opt-in check), so without it a 402 answers `payment-disabled`.
 */
function oneShotKit(env: NodeJS.ProcessEnv): SolanaAgentKit {
  const config = readSolanaEnv(env);
  return createSolanaAgentKit(cliSpendAllowed(env) ? config : withoutPayment(config));
}

export async function main(
  argv: readonly string[],
  env: NodeJS.ProcessEnv,
  io: CliIo,
): Promise<number> {
  // `mcp` is one long-running process: it keeps per-call payment and needs its session budget.
  const kitFactory = argv[0] === "mcp" ? longRunningKitFromEnv : oneShotKit;
  return runCli(solanaCommands(kitFactory, { submit: sendLimitsPresent(env) }), argv, env, io);
}
