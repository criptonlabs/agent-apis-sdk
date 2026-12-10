import {
  CriptonValidationError,
  assertDecimal,
  assertLongRunningBudget,
  cmp,
  type SharedSessionBudget,
} from "@criptonlabs/agent-apis-core";
import { createSolanaAgentKit, type SolanaAgentKit, type SolanaKitConfig } from "../../index.js";
import { readSolanaEnv } from "../../infrastructure/config/solana-env.js";

/** What a caller adds to the kit that is built for it. */
export type KitOptions = Pick<SolanaKitConfig, "onApiCall"> & {
  /** A session budget shared with other clients, applied to the kit's per-call payment. */
  sessionBudget?: SharedSessionBudget;
};

type ConfiguredBudget = NonNullable<SolanaKitConfig["payment"]>["sessionBudget"];

export function isKit(value: SolanaAgentKit | SolanaKitConfig): value is SolanaAgentKit {
  return "data" in value;
}

/** An observer is fixed when a kit is created: a second one is refused, never chosen silently. */
function refuseObserver(): never {
  throw new CriptonValidationError(
    "onApiCall",
    "onApiCall cannot be added to a ready kit or to a configuration that has its own onApiCall",
  );
}

function refuseBudget(field: string): never {
  throw new CriptonValidationError(field, `${field} differs from the shared session budget`);
}

function withObserver(config: SolanaKitConfig, options: KitOptions | undefined): SolanaKitConfig {
  const observer = options?.onApiCall;
  if (observer === undefined) return config;
  if (config.onApiCall !== undefined) refuseObserver();
  return { ...config, onApiCall: observer };
}

/**
 * The shared budget stands in for a configured one equal to its limit as a decimal, never another.
 * Its own limit is checked first, so a forged one that is not a decimal is never compared.
 */
function checkedAgainst(
  configured: ConfiguredBudget,
  shared: SharedSessionBudget,
  field: string,
): SharedSessionBudget {
  assertDecimal("sessionBudget", shared.limit);
  if (configured === undefined || configured === shared) return shared;
  if (typeof configured !== "string") return refuseBudget(field);
  if (cmp(assertDecimal(field, configured), shared.limit) !== 0) refuseBudget(field);
  return shared;
}

/** A shared budget applies only to per-call payment; without it, nothing changes. */
function withSharedBudget(
  config: SolanaKitConfig,
  options: KitOptions | undefined,
  field: string,
): SolanaKitConfig {
  const shared = options?.sessionBudget;
  const { payment } = config;
  if (shared === undefined || payment === undefined) return config;
  const sessionBudget = checkedAgainst(payment.sessionBudget, shared, field);
  return { ...config, payment: { ...payment, sessionBudget } };
}

function withOptions(
  config: SolanaKitConfig,
  options: KitOptions | undefined,
  budgetField: string,
): SolanaKitConfig {
  return withObserver(withSharedBudget(config, options, budgetField), options);
}

/** A ready kit is used as given: what is fixed when a kit is created cannot be added to it. */
function assertNothingAdded(options: KitOptions | undefined): void {
  if (options?.onApiCall !== undefined) refuseObserver();
  if (options?.sessionBudget === undefined) return;
  throw new CriptonValidationError(
    "sessionBudget",
    "sessionBudget cannot be added to a ready kit; give it in the kit's payment configuration",
  );
}

/**
 * The kit of a long-running entry built from the environment: per-call payment needs
 * `CRIPTON_SESSION_BUDGET`, refused before any request, even beside a shared budget.
 */
export function longRunningKitFromEnv(
  env: NodeJS.ProcessEnv,
  options?: KitOptions,
): SolanaAgentKit {
  const config = readSolanaEnv(env);
  assertLongRunningBudget(config.payment);
  return createSolanaAgentKit(withOptions(config, options, "CRIPTON_SESSION_BUDGET"));
}

/** A kit is used as given; a config builds one; without either, the environment. */
export function resolveKit(
  kitOrConfig?: SolanaAgentKit | SolanaKitConfig,
  options?: KitOptions,
): SolanaAgentKit {
  if (kitOrConfig === undefined) return longRunningKitFromEnv(process.env, options);
  if (!isKit(kitOrConfig)) {
    return createSolanaAgentKit(withOptions(kitOrConfig, options, "payment.sessionBudget"));
  }
  assertNothingAdded(options);
  return kitOrConfig;
}
