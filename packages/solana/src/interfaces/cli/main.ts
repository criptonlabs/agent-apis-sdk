import { runCli, type CliIo } from "@criptonlabs/agent-apis-core/cli";
import { createSolanaAgentKit } from "../../index.js";
import { readSolanaEnv } from "../../infrastructure/config/solana-env.js";
import { solanaCommands } from "./commands.js";

/**
 * Whether both send variables are present (non-empty): `submit-transfer` exists then (design D12).
 * They are never parsed here, so `--help` works with an invalid environment.
 */
function sendLimitsPresent(env: NodeJS.ProcessEnv): boolean {
  return Boolean(env.CRIPTON_SOLANA_SEND_MAX) && Boolean(env.CRIPTON_SOLANA_SEND_BUDGET);
}

export async function main(
  argv: readonly string[],
  env: NodeJS.ProcessEnv,
  io: CliIo,
): Promise<number> {
  return runCli(
    solanaCommands((processEnv) => createSolanaAgentKit(readSolanaEnv(processEnv)), {
      submit: sendLimitsPresent(env),
    }),
    argv,
    env,
    io,
  );
}
