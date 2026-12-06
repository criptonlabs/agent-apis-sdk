import { assertLongRunningBudget } from "@criptonlabs/agent-apis-core";
import { createXrplAgentKit, type XrplAgentKit, type XrplKitConfig } from "../../index.js";
import { readXrplEnv } from "../../infrastructure/config/xrpl-env.js";

export function isKit(value: XrplAgentKit | XrplKitConfig): value is XrplAgentKit {
  return "data" in value;
}

/**
 * The kit of a long-running entry built from the environment: per-call payment needs
 * `CRIPTON_SESSION_BUDGET`, refused before any request.
 */
export function longRunningKitFromEnv(env: NodeJS.ProcessEnv): XrplAgentKit {
  const config = readXrplEnv(env);
  assertLongRunningBudget(config.payment);
  return createXrplAgentKit(config);
}

/** A kit is used as given; a config builds one; without either, the environment. */
export function resolveKit(kitOrConfig?: XrplAgentKit | XrplKitConfig): XrplAgentKit {
  if (kitOrConfig === undefined) return longRunningKitFromEnv(process.env);
  if (isKit(kitOrConfig)) return kitOrConfig;
  return createXrplAgentKit(kitOrConfig);
}
