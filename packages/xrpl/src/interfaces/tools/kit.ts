import { CriptonValidationError, assertLongRunningBudget } from "@criptonlabs/agent-apis-core";
import { createXrplAgentKit, type XrplAgentKit, type XrplKitConfig } from "../../index.js";
import { readXrplEnv } from "../../infrastructure/config/xrpl-env.js";

/** What a caller adds to the kit that is built for it. */
export type KitOptions = Pick<XrplKitConfig, "onApiCall">;

export function isKit(value: XrplAgentKit | XrplKitConfig): value is XrplAgentKit {
  return "data" in value;
}

/** An observer is fixed when a kit is created: a second one is refused, never chosen silently. */
function refuseObserver(): never {
  throw new CriptonValidationError(
    "onApiCall",
    "onApiCall cannot be added to a ready kit or to a configuration that has its own onApiCall",
  );
}

function withObserver(config: XrplKitConfig, options: KitOptions | undefined): XrplKitConfig {
  const observer = options?.onApiCall;
  if (observer === undefined) return config;
  if (config.onApiCall !== undefined) refuseObserver();
  return { ...config, onApiCall: observer };
}

/**
 * The kit of a long-running entry built from the environment: per-call payment needs
 * `CRIPTON_SESSION_BUDGET`, refused before any request.
 */
export function longRunningKitFromEnv(env: NodeJS.ProcessEnv, options?: KitOptions): XrplAgentKit {
  const config = readXrplEnv(env);
  assertLongRunningBudget(config.payment);
  return createXrplAgentKit(withObserver(config, options));
}

/** A kit is used as given; a config builds one; without either, the environment. */
export function resolveKit(
  kitOrConfig?: XrplAgentKit | XrplKitConfig,
  options?: KitOptions,
): XrplAgentKit {
  if (kitOrConfig === undefined) return longRunningKitFromEnv(process.env, options);
  if (!isKit(kitOrConfig)) return createXrplAgentKit(withObserver(kitOrConfig, options));
  if (options?.onApiCall !== undefined) refuseObserver();
  return kitOrConfig;
}
