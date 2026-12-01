import { runCli, type CliIo } from "@criptonlabs/agent-apis-core/cli";
import { createXrplAgentKit } from "../../index.js";
import { readXrplEnv } from "../../infrastructure/config/xrpl-env.js";
import { xrplCommands } from "./commands.js";

/**
 * Whether both send variables are present (non-empty): `submit-payment` exists then (design D12).
 * They are never parsed here, so `--help` works with an invalid environment.
 */
function sendLimitsPresent(env: NodeJS.ProcessEnv): boolean {
  return Boolean(env.CRIPTON_XRPL_SEND_MAX) && Boolean(env.CRIPTON_XRPL_SEND_BUDGET);
}

export async function main(
  argv: readonly string[],
  env: NodeJS.ProcessEnv,
  io: CliIo,
): Promise<number> {
  return runCli(
    xrplCommands((processEnv) => createXrplAgentKit(readXrplEnv(processEnv)), {
      submit: sendLimitsPresent(env),
    }),
    argv,
    env,
    io,
  );
}
