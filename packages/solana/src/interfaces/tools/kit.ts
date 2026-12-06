import { assertLongRunningBudget } from "@criptonlabs/agent-apis-core";
import { createSolanaAgentKit, type SolanaAgentKit, type SolanaKitConfig } from "../../index.js";
import { readSolanaEnv } from "../../infrastructure/config/solana-env.js";

export function isKit(value: SolanaAgentKit | SolanaKitConfig): value is SolanaAgentKit {
  return "data" in value;
}

/**
 * The kit of a long-running entry built from the environment: per-call payment needs
 * `CRIPTON_SESSION_BUDGET`, refused before any request.
 */
export function longRunningKitFromEnv(env: NodeJS.ProcessEnv): SolanaAgentKit {
  const config = readSolanaEnv(env);
  assertLongRunningBudget(config.payment);
  return createSolanaAgentKit(config);
}

/** A kit is used as given; a config builds one; without either, the environment. */
export function resolveKit(kitOrConfig?: SolanaAgentKit | SolanaKitConfig): SolanaAgentKit {
  if (kitOrConfig === undefined) return longRunningKitFromEnv(process.env);
  if (isKit(kitOrConfig)) return kitOrConfig;
  return createSolanaAgentKit(kitOrConfig);
}
