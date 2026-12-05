import {
  ApiClient,
  CriptonValidationError,
  type Clock,
  type CreditsConfig,
  type KitConfig,
  type PriceIndex,
  type PriceLookupResult,
  type RotationResult,
  type CreditsApi,
  SendLedger,
  sendLimitsOf,
  type SendLimitList,
  type Sleeper,
  type X402Payer,
} from "@criptonlabs/agent-apis-core";
import type { SolanaDataPort } from "./application/ports.js";
import { prepareTransfer } from "./application/prepare-transfer.js";
import { submitTransfer, type TransferSubmitDeps } from "./application/submit-transfer.js";
import type { PreparedTransfer, TransferIntent } from "./domain/prepared-transfer.js";
import type { SolanaNetworkName, SolanaPayAsset } from "./domain/solana-assets.js";
import type { SolanaSubmission, TransferSubmitLimits } from "./domain/submission.js";
import { assertMint } from "./domain/validation.js";
import { SOLANA_DESCRIPTOR } from "./infrastructure/descriptor.js";
import { createSolanaDataClient } from "./infrastructure/http/solana-client.js";
import { createSolanaSiwxSigner } from "./infrastructure/siwx/solana-siwx-signer.js";
import { IN_FLIGHT_TRANSFERS } from "./infrastructure/solana/in-flight-transfers.js";
import { createInstructionBuilder } from "./infrastructure/solana/instruction-builder.js";
import {
  createSolanaLedger,
  SYSTEM_CLOCK,
  SYSTEM_SLEEPER,
  walletSignerOf,
} from "./infrastructure/solana/solana-ledger.js";
import { createSolanaPayer } from "./infrastructure/x402/solana-payer.js";

export interface SolanaKitConfig extends Omit<KitConfig, "wallet" | "payment" | "credits"> {
  wallet?: {
    key: string;
    network?: SolanaNetworkName;
    asset?: SolanaPayAsset;
    rpcUrl?: string;
  };
  payment?: { maxPerCall: string; sessionBudget?: string };
  credits?: { token?: string; siwx?: boolean; topupBudget?: string };
  send?: { max?: Record<string, string>; budget?: Record<string, string> };
  sleeper?: Sleeper;
}

export interface SolanaCreditsApi extends CreditsApi {
  rotateToken(): Promise<RotationResult>;
  siwxEnabled(): boolean;
  /**
   * Keeps a bought token in the kit's memory when the tier is pro and none is configured (the
   * opt-in purchase tool).
   */
  adoptToken(token: string): void;
  /** Whether the kit has tier pro, a wallet and `credits.topupBudget` (the purchase tool's preconditions). */
  topupReady(): boolean;
}

export interface SolanaAgentKit {
  data: SolanaDataPort;
  priceOf(resource: string): Promise<PriceLookupResult>;
  prepareTransfer(intent: TransferIntent): Promise<PreparedTransfer>;
  spent(): string;
  credits: SolanaCreditsApi;
  prices(): Promise<PriceIndex>;
  submitTransfer(intent: TransferIntent, limits: TransferSubmitLimits): Promise<SolanaSubmission>;
  send: {
    spent(): Readonly<Record<string, string>>;
    ready(): boolean;
    max(): Readonly<Record<string, string>>;
  };
}

type WalletConfig = NonNullable<SolanaKitConfig["wallet"]>;
type SendConfig = SolanaKitConfig["send"];
type SendField = "send.max" | "send.budget";

/** The kit's send maxima and send budget as checked send limit lists; a record not given stays undefined. */
interface CheckedSend {
  max: SendLimitList | undefined;
  budget: SendLimitList | undefined;
}

/** The wallet's address, from its key pair as the payer derives its signer; never echoes the key. */
async function addressOf(key: string): Promise<{ address: string }> {
  return { address: (await walletSignerOf(key)).address };
}

/** The submitting wallet, derived once per kit; without a wallet a submission is refused at step 1. */
function walletOf(wallet: SolanaKitConfig["wallet"]): () => Promise<TransferSubmitDeps["wallet"]> {
  if (wallet === undefined) return () => Promise.resolve(undefined);
  let derived: Promise<{ address: string }> | undefined;
  return () => {
    derived ??= addressOf(wallet.key);
    return derived;
  };
}

function walletRequired(): never {
  throw new CriptonValidationError("wallet", "A submission needs a configured wallet");
}

/**
 * The submission's Solana RPC (design D7, D8), one per submission, at the wallet's RPC URL or the
 * network's default, bound by the submission's deadline on the kit's clock (design D10); the key
 * stays in the adapter. Without a wallet a submission never reaches it.
 */
function ledgerPortOf(
  wallet: WalletConfig | undefined,
  clock: Clock,
): TransferSubmitDeps["ledgerPort"] {
  if (wallet === undefined) return walletRequired;
  return (deadlineMs) =>
    createSolanaLedger(
      {
        key: wallet.key,
        network: wallet.network ?? "mainnet",
        ...(wallet.rpcUrl !== undefined ? { rpcUrl: wallet.rpcUrl } : {}),
      },
      { deadlineMs, clock },
    );
}

/** A send limit record given in code, checked as a send limit list naming `field` (design D2). */
function checkedLimits(
  field: SendField,
  record: Readonly<Record<string, string>> | undefined,
): SendLimitList | undefined {
  if (record === undefined) return undefined;
  return sendLimitsOf(field, record, (asset) => assertMint(field, asset));
}

/**
 * `send.max` and `send.budget` checked when the kit is created, before any request (design D2): the
 * checked records, keyed by `SOL` or a base58 mint as given, replace the given ones.
 */
function checkedSend(send: SendConfig): CheckedSend {
  return {
    max: checkedLimits("send.max", send?.max),
    budget: checkedLimits("send.budget", send?.budget),
  };
}

/** The kit's send view (design D11): counted spend, readiness of the limits and per-asset maxima. */
function sendApi(
  ledger: SendLedger,
  hasWallet: boolean,
  send: CheckedSend,
): SolanaAgentKit["send"] {
  const ready = hasWallet && send.max !== undefined && send.budget !== undefined;
  return {
    spent: () => ledger.spent(),
    ready: () => ready,
    max: () => send.max ?? {},
  };
}

/**
 * The wallet's SIWX signer, passed whenever a wallet exists (rotation), and SIWX spending only with
 * `credits.siwx` (design D4, D9); `credits.siwx` without a wallet is refused at creation.
 */
function siwxCredits(
  wallet: SolanaKitConfig["wallet"],
  credits: SolanaKitConfig["credits"],
): Pick<CreditsConfig, "siwxSigner" | "siwxSpend"> {
  const siwxSpend = credits?.siwx === true;
  if (wallet === undefined && siwxSpend) {
    throw new CriptonValidationError("wallet", "SIWX spending needs a wallet");
  }
  if (wallet === undefined) return {};
  const siwxSigner = createSolanaSiwxSigner({
    key: wallet.key,
    ...(wallet.network !== undefined ? { network: wallet.network } : {}),
  });
  return { siwxSigner, siwxSpend };
}

/**
 * The kit's credit settings and the wallet's SIWX signer as the core's `credits` configuration;
 * nothing when neither is set.
 */
function coreCredits(
  credits: SolanaKitConfig["credits"],
  wallet: SolanaKitConfig["wallet"],
): Pick<KitConfig, "credits"> {
  const siwx = siwxCredits(wallet, credits);
  if (credits === undefined && wallet === undefined) return {};
  return {
    credits: {
      ...(credits?.token !== undefined ? { token: credits.token } : {}),
      ...(credits?.topupBudget !== undefined ? { topupBudget: credits.topupBudget } : {}),
      ...siwx,
    },
  };
}

/** The x402 payer of the wallet. */
function payerOf(wallet: WalletConfig): X402Payer {
  return createSolanaPayer({
    key: wallet.key,
    ...(wallet.network !== undefined ? { network: wallet.network } : {}),
    ...(wallet.asset !== undefined ? { asset: wallet.asset } : {}),
    ...(wallet.rpcUrl !== undefined ? { rpcUrl: wallet.rpcUrl } : {}),
  });
}

export function createSolanaAgentKit(config: SolanaKitConfig = {}): SolanaAgentKit {
  // `sleeper` is kept out of the core configuration; the confirmation waits use it (design D10).
  const { payment, wallet, credits, send, sleeper, ...rest } = config;
  const kitConfig: KitConfig = { ...rest, ...coreCredits(credits, wallet) };
  if (wallet !== undefined) kitConfig.wallet = payerOf(wallet);
  if (payment !== undefined) {
    kitConfig.payment = {
      maxPerCall: payment.maxPerCall,
      ...(payment.sessionBudget !== undefined ? { sessionBudget: payment.sessionBudget } : {}),
    };
  }
  const api = new ApiClient(SOLANA_DESCRIPTOR, kitConfig);
  const data = createSolanaDataClient(api);
  const sendLimits = checkedSend(send);
  const ledger = new SendLedger(sendLimits.budget);
  const submittingWallet = walletOf(wallet);
  const clock = rest.clock ?? SYSTEM_CLOCK;
  const submitDeps: Omit<TransferSubmitDeps, "wallet"> = {
    data,
    ledger,
    ledgerPort: ledgerPortOf(wallet, clock),
    inFlight: IN_FLIGHT_TRANSFERS,
    sleeper: sleeper ?? SYSTEM_SLEEPER,
    clock,
  };
  return {
    data,
    priceOf: (resource) => api.priceOf(resource),
    prepareTransfer: (intent) => prepareTransfer(data, createInstructionBuilder(), intent),
    spent: () => api.spent(),
    credits: {
      topup: (request) => api.topup(request),
      lastKnownBalance: () => api.lastKnownBalance(),
      topupSpent: () => api.topupSpent(),
      hasToken: () => api.hasCreditToken(),
      summary: () => api.creditSummary(),
      rotateToken: () => api.rotateToken(),
      siwxEnabled: () => api.siwxEnabled(),
      adoptToken: (token) => api.adoptToken(token),
      topupReady: () =>
        config.tier === "pro" && wallet !== undefined && credits?.topupBudget !== undefined,
    },
    prices: () => api.priceIndex(),
    submitTransfer: async (intent, limits) =>
      submitTransfer({ ...submitDeps, wallet: await submittingWallet() }, intent, limits),
    send: sendApi(ledger, wallet !== undefined, sendLimits),
  };
}

export type { CreditsApi } from "@criptonlabs/agent-apis-core";
export type { SolanaDataPort, TransferInstructionBuilder } from "./application/ports.js";
export type * from "./domain/api-types.js";
export type {
  PreparedAccount,
  PreparedInstruction,
  PreparedTransfer,
  TransferIntent,
  TransferPlan,
} from "./domain/prepared-transfer.js";
export { TransferNotReadyError } from "./domain/prepared-transfer.js";
export type { SolanaNetworkName, SolanaPayAsset } from "./domain/solana-assets.js";
export type { SolanaSubmission, TransferSubmitLimits } from "./domain/submission.js";
export { PAY_ASSET_MINTS, SOLANA_CAIP2 } from "./domain/solana-assets.js";
export { selectSolanaOption } from "./domain/solana-option.js";
export { createSolanaPayer } from "./infrastructure/x402/solana-payer.js";
export type { SolanaPayerConfig } from "./infrastructure/x402/solana-payer.js";
