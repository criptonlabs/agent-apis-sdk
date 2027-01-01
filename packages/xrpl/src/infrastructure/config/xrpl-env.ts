import {
  assertSecureUrl,
  type CommonEnv,
  CriptonValidationError,
  destinationListOf,
  parseSendLimits,
  readCommonEnv,
} from "@criptonlabs/agent-apis-core";
import { Wallet } from "xrpl";
import { z } from "zod";
import type { XrplKitConfig } from "../../index.js";
import type { XrplNetworkName } from "../../domain/rlusd-option.js";
import { sendAssetKey } from "../../domain/submission.js";
import { assertClassicAddress, assertDrops } from "../../domain/validation.js";

const networkSchema = z.enum(["mainnet", "testnet"]);

function present(value: string | undefined): value is string {
  return value !== undefined && value !== "";
}

function parseNetwork(raw: string | undefined): XrplNetworkName | undefined {
  if (!present(raw)) return undefined;
  const parsed = networkSchema.safeParse(raw);
  if (!parsed.success) {
    throw new CriptonValidationError(
      "CRIPTON_XRPL_NETWORK",
      "CRIPTON_XRPL_NETWORK must be either 'mainnet' or 'testnet'",
    );
  }
  return parsed.data;
}

/** A `wss:` URL, or `ws:` for a local host only; the message never echoes the value. */
function parseWsUrl(raw: string | undefined): string | undefined {
  if (!present(raw)) return undefined;
  return assertSecureUrl("CRIPTON_XRPL_WS_URL", raw, "wss:");
}

/** Validates the seed without ever echoing it. */
function assertSeed(seed: string): void {
  try {
    Wallet.fromSeed(seed);
  } catch {
    throw new CriptonValidationError(
      "CRIPTON_XRPL_PAYER_SEED",
      "CRIPTON_XRPL_PAYER_SEED is not a valid XRPL seed",
    );
  }
}

/**
 * The credit token, with or without a wallet; nothing when it is not set. CRIPTON_TOPUP_MAX and
 * CRIPTON_TOPUP_BUDGET are Solana settings (the per-purchase maximum of solana_credits_topup and
 * the cap on a process's Solana top-ups): the XRPL kit ignores them.
 */
function creditsFrom(common: CommonEnv): Pick<XrplKitConfig, "credits"> {
  const { creditsToken } = common;
  if (creditsToken === undefined) return {};
  return { credits: { token: creditsToken } };
}

const SEND_MAX = "CRIPTON_XRPL_SEND_MAX";
const SEND_BUDGET = "CRIPTON_XRPL_SEND_BUDGET";
const SEND_MAX_FEE_DROPS = "CRIPTON_XRPL_SEND_MAX_FEE_DROPS";
const SEND_DESTINATIONS = "CRIPTON_XRPL_SEND_DESTINATIONS";

type SendSettings = NonNullable<XrplKitConfig["send"]>;

/** Names the send limit that is missing when only one of the pair is set. */
function assertSendPair(max: string | undefined, budget: string | undefined): void {
  if (present(max) === present(budget)) return;
  const [missing, other] = present(max) ? [SEND_BUDGET, SEND_MAX] : [SEND_MAX, SEND_BUDGET];
  throw new CriptonValidationError(missing, `${missing} must be set together with ${other}`);
}

/** One send limit list keyed by the normalized asset (`XRP` or `CODE.issuer`). */
function sendLimits(field: string, text: string): Record<string, string> {
  return { ...parseSendLimits(field, text, (asset) => sendAssetKey(field, asset)) };
}

/** The send limits, read with or without a wallet; nothing when neither variable is set. */
function sendLimitsFrom(env: NodeJS.ProcessEnv): Pick<SendSettings, "max" | "budget"> {
  const max = env[SEND_MAX];
  const budget = env[SEND_BUDGET];
  assertSendPair(max, budget);
  if (!present(max) || !present(budget)) return {};
  return { max: sendLimits(SEND_MAX, max), budget: sendLimits(SEND_BUDGET, budget) };
}

/**
 * The operator's fee cap; nothing when the variable is not set, so the kit's default
 * applies at submission.
 */
function maxFeeDropsFrom(env: NodeJS.ProcessEnv): Pick<SendSettings, "maxFeeDrops"> {
  const raw = env[SEND_MAX_FEE_DROPS];
  if (!present(raw)) return {};
  return { maxFeeDrops: assertDrops(SEND_MAX_FEE_DROPS, raw) };
}

const PAY_MAX_FEE_DROPS = "CRIPTON_XRPL_PAY_MAX_FEE_DROPS";

/**
 * The payment fee cap, parsed whenever set; nothing when the variable is not set, so
 * the payer's default applies.
 */
function payMaxFeeDropsFrom(env: NodeJS.ProcessEnv): { maxFeeDrops?: string } {
  const raw = env[PAY_MAX_FEE_DROPS];
  if (!present(raw)) return {};
  return { maxFeeDrops: assertDrops(PAY_MAX_FEE_DROPS, raw) };
}

/** The send destinations, comma-separated classic addresses; nothing when not set. */
function destinationsFrom(env: NodeJS.ProcessEnv): Pick<SendSettings, "destinations"> {
  const raw = env[SEND_DESTINATIONS];
  if (!present(raw)) return {};
  return { destinations: destinationListOf(SEND_DESTINATIONS, raw, assertClassicAddress) };
}

/** The send settings, read with or without a wallet; nothing when no send variable is set. */
function sendFrom(env: NodeJS.ProcessEnv): Pick<XrplKitConfig, "send"> {
  const send: SendSettings = {
    ...sendLimitsFrom(env),
    ...maxFeeDropsFrom(env),
    ...destinationsFrom(env),
  };
  return Object.keys(send).length === 0 ? {} : { send };
}

/** The per-call payment settings; nothing without `CRIPTON_MAX_PER_CALL`. */
function paymentFrom(common: CommonEnv): Pick<XrplKitConfig, "payment"> {
  const { maxPerCall, sessionBudget, payAfterFreeQuota } = common;
  if (maxPerCall === undefined) return {};
  return {
    payment: {
      maxPerCall,
      ...(sessionBudget !== undefined ? { sessionBudget } : {}),
      ...(payAfterFreeQuota === true ? { afterFreeQuota: true } : {}),
    },
  };
}

export function readXrplEnv(env: NodeJS.ProcessEnv): XrplKitConfig {
  const common = readCommonEnv(env);
  const config: XrplKitConfig = { tier: common.tier, ...creditsFrom(common), ...sendFrom(env) };
  if (common.baseUrl !== undefined) config.baseUrl = common.baseUrl;
  const network = parseNetwork(env.CRIPTON_XRPL_NETWORK);
  const wsUrl = parseWsUrl(env.CRIPTON_XRPL_WS_URL);
  const payFeeCap = payMaxFeeDropsFrom(env);

  const seed = env.CRIPTON_XRPL_PAYER_SEED;
  if (!present(seed)) return config;
  assertSeed(seed);
  config.wallet = {
    seed,
    ...(network !== undefined ? { network } : {}),
    ...(wsUrl !== undefined ? { wsUrl } : {}),
    ...payFeeCap,
  };
  // Per-call payment is configured only when the seed and the cap are both set.
  return { ...config, ...paymentFrom(common) };
}
