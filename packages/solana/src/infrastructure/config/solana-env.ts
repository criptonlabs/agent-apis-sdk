import {
  assertSecureUrl,
  type CommonEnv,
  CriptonValidationError,
  destinationListOf,
  parseSendLimits,
  readCommonEnv,
} from "@criptonlabs/agent-apis-core";
import { z } from "zod";
import type { SolanaKitConfig } from "../../index.js";
import type { SolanaNetworkName, SolanaPayAsset } from "../../domain/solana-assets.js";
import { assertMint, assertSolanaAddress } from "../../domain/validation.js";
import { parsePayerKey } from "../x402/payer-key.js";

const networkSchema = z.enum(["mainnet", "devnet"]);
const assetSchema = z.enum(["USDC", "EURC"]);
const siwxSchema = z.enum(["on", "off"]);

function present(value: string | undefined): value is string {
  return value !== undefined && value !== "";
}

function parseNetwork(raw: string | undefined): SolanaNetworkName | undefined {
  if (!present(raw)) return undefined;
  const parsed = networkSchema.safeParse(raw);
  if (!parsed.success) {
    throw new CriptonValidationError(
      "CRIPTON_SOLANA_NETWORK",
      "CRIPTON_SOLANA_NETWORK must be either 'mainnet' or 'devnet'",
    );
  }
  return parsed.data;
}

function parseAsset(raw: string | undefined): SolanaPayAsset | undefined {
  if (!present(raw)) return undefined;
  const parsed = assetSchema.safeParse(raw);
  if (!parsed.success) {
    throw new CriptonValidationError(
      "CRIPTON_SOLANA_PAY_ASSET",
      "CRIPTON_SOLANA_PAY_ASSET must be either 'USDC' or 'EURC'",
    );
  }
  return parsed.data;
}

/** An `https:` URL, or `http:` for a local host only; the message never echoes the value. */
function parseRpcUrl(raw: string | undefined): string | undefined {
  if (!present(raw)) return undefined;
  return assertSecureUrl("CRIPTON_SOLANA_RPC_URL", raw, "https:");
}

/** SIWX spending: `on` enables it; `off`, empty or absent leaves it off. */
function parseSiwx(raw: string | undefined): boolean {
  if (!present(raw)) return false;
  const parsed = siwxSchema.safeParse(raw);
  if (!parsed.success) {
    throw new CriptonValidationError(
      "CRIPTON_SOLANA_SIWX",
      "CRIPTON_SOLANA_SIWX must be either 'on' or 'off'",
    );
  }
  return parsed.data === "on";
}

/** SIWX spending signs with the payer key, so `on` needs it. */
function assertSiwxKey(siwx: boolean, key: string | undefined): void {
  if (!siwx || present(key)) return;
  throw new CriptonValidationError(
    "CRIPTON_SOLANA_PAYER_KEY",
    "CRIPTON_SOLANA_PAYER_KEY must be set when CRIPTON_SOLANA_SIWX is 'on'",
  );
}

/**
 * The credit token, the top-up budget and SIWX spending, with or without a wallet; nothing when
 * none is set.
 */
function creditsFrom(common: CommonEnv, siwx: boolean): Pick<SolanaKitConfig, "credits"> {
  const { creditsToken, topupBudget } = common;
  if (creditsToken === undefined && topupBudget === undefined && !siwx) return {};
  return {
    credits: {
      ...(creditsToken !== undefined ? { token: creditsToken } : {}),
      ...(topupBudget !== undefined ? { topupBudget } : {}),
      ...(siwx ? { siwx } : {}),
    },
  };
}

const SEND_MAX = "CRIPTON_SOLANA_SEND_MAX";
const SEND_BUDGET = "CRIPTON_SOLANA_SEND_BUDGET";
const SEND_DESTINATIONS = "CRIPTON_SOLANA_SEND_DESTINATIONS";

type SendSettings = NonNullable<SolanaKitConfig["send"]>;

/** Names the send limit that is missing when only one of the pair is set. */
function assertSendPair(max: string | undefined, budget: string | undefined): void {
  if (present(max) === present(budget)) return;
  const [missing, other] = present(max) ? [SEND_BUDGET, SEND_MAX] : [SEND_MAX, SEND_BUDGET];
  throw new CriptonValidationError(missing, `${missing} must be set together with ${other}`);
}

/** One send limit list keyed by `SOL` or a base58 mint. */
function sendLimits(field: string, text: string): Record<string, string> {
  return { ...parseSendLimits(field, text, (asset) => assertMint(field, asset)) };
}

/** The send limits, read with or without a wallet; nothing when neither variable is set. */
function sendLimitsFrom(env: NodeJS.ProcessEnv): Pick<SendSettings, "max" | "budget"> {
  const max = env[SEND_MAX];
  const budget = env[SEND_BUDGET];
  assertSendPair(max, budget);
  if (!present(max) || !present(budget)) return {};
  return { max: sendLimits(SEND_MAX, max), budget: sendLimits(SEND_BUDGET, budget) };
}

/** The send destinations, comma-separated Solana addresses; nothing when not set. */
function destinationsFrom(env: NodeJS.ProcessEnv): Pick<SendSettings, "destinations"> {
  const raw = env[SEND_DESTINATIONS];
  if (!present(raw)) return {};
  return { destinations: destinationListOf(SEND_DESTINATIONS, raw, assertSolanaAddress) };
}

/** The send settings, read with or without a wallet; nothing when no send variable is set. */
function sendFrom(env: NodeJS.ProcessEnv): Pick<SolanaKitConfig, "send"> {
  const send: SendSettings = { ...sendLimitsFrom(env), ...destinationsFrom(env) };
  return Object.keys(send).length === 0 ? {} : { send };
}

/** The per-call payment settings; nothing without `CRIPTON_MAX_PER_CALL`. */
function paymentFrom(common: CommonEnv): Pick<SolanaKitConfig, "payment"> {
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

export function readSolanaEnv(env: NodeJS.ProcessEnv): SolanaKitConfig {
  const common = readCommonEnv(env);
  const network = parseNetwork(env.CRIPTON_SOLANA_NETWORK);
  const asset = parseAsset(env.CRIPTON_SOLANA_PAY_ASSET);
  const rpcUrl = parseRpcUrl(env.CRIPTON_SOLANA_RPC_URL);
  const siwx = parseSiwx(env.CRIPTON_SOLANA_SIWX);
  const config: SolanaKitConfig = {
    tier: common.tier,
    ...creditsFrom(common, siwx),
    ...sendFrom(env),
  };
  if (common.baseUrl !== undefined) config.baseUrl = common.baseUrl;

  const key = env.CRIPTON_SOLANA_PAYER_KEY;
  assertSiwxKey(siwx, key);
  if (!present(key)) return config;
  // Validates the key shape without ever echoing it.
  parsePayerKey(key, "CRIPTON_SOLANA_PAYER_KEY");
  config.wallet = {
    key,
    ...(network !== undefined ? { network } : {}),
    ...(asset !== undefined ? { asset } : {}),
    ...(rpcUrl !== undefined ? { rpcUrl } : {}),
  };
  // Per-call payment is configured only when the key and the cap are both set.
  return { ...config, ...paymentFrom(common) };
}
