import {
  ApiClient,
  CriptonValidationError,
  destinationListOf,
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
  type SharedSessionBudget,
  type SiwxSigner,
  type Sleeper,
  type X402Payer,
} from "@criptonlabs/agent-apis-core";
import type { SolanaDataPort } from "./application/ports.js";
import { prepareTransfer } from "./application/prepare-transfer.js";
import { submitTransfer, type TransferSubmitDeps } from "./application/submit-transfer.js";
import type { PreparedTransfer, TransferIntent } from "./domain/prepared-transfer.js";
import type { SolanaSubmission, TransferSubmitLimits } from "./domain/submission.js";
import { assertMint, assertSolanaAddress } from "./domain/validation.js";
import { SOLANA_DESCRIPTOR } from "./infrastructure/descriptor.js";
import { createSolanaDataClient } from "./infrastructure/http/solana-client.js";
import { messageSignerOf } from "./infrastructure/signer/external-solana-signer.js";
import { createSolanaSiwxSigner } from "./infrastructure/siwx/solana-siwx-signer.js";
import { IN_FLIGHT_TRANSFERS } from "./infrastructure/solana/in-flight-transfers.js";
import { createInstructionBuilder } from "./infrastructure/solana/instruction-builder.js";
import {
  createSolanaLedger,
  SYSTEM_CLOCK,
  SYSTEM_SLEEPER,
  walletSignerOf,
} from "./infrastructure/solana/solana-ledger.js";
import { createSolanaPayer, type SolanaPayerConfig } from "./infrastructure/x402/solana-payer.js";

/**
 * The kit's wallet: a 64-byte secret `key` or an external partial transaction `signer`, never both,
 * plus the network, the payment asset and the RPC URL; only the signer form may
 * restrict its transaction versions.
 */
export type SolanaWalletConfig = SolanaPayerConfig;

export interface SolanaKitConfig extends Omit<KitConfig, "wallet" | "payment" | "credits"> {
  wallet?: SolanaWalletConfig;
  payment?: {
    maxPerCall: string;
    sessionBudget?: string | SharedSessionBudget;
    /** On the free tier, pay a call refused because the daily free quota is spent. Off by default. */
    afterFreeQuota?: boolean;
  };
  credits?: { token?: string; siwx?: boolean; topupBudget?: string };
  send?: {
    max?: Record<string, string>;
    budget?: Record<string, string>;
    /** The only addresses submissions may pay; non-empty when given. */
    destinations?: readonly string[];
  };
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
    /** The send destinations; empty without a list. */
    destinations(): readonly string[];
  };
}

type WalletConfig = NonNullable<SolanaKitConfig["wallet"]>;
type SendConfig = SolanaKitConfig["send"];
type SendField = "send.max" | "send.budget";

/**
 * The kit's send settings checked: the send maxima and send budget as send limit lists (a record
 * not given stays undefined) and the send destinations (undefined when not given).
 */
interface CheckedSend {
  max: SendLimitList | undefined;
  budget: SendLimitList | undefined;
  destinations: readonly string[] | undefined;
}

/** The wallet's address, from its key pair as the payer derives its signer; never echoes the key. */
async function addressOf(key: string): Promise<{ address: string }> {
  return { address: (await walletSignerOf(key)).address };
}

/** The wallet key; `undefined` without a wallet or with an external signer. */
function keyOf(wallet: SolanaKitConfig["wallet"]): string | undefined {
  return wallet?.key;
}

/** A submission from an external signer wallet, refused before any request. */
function keyRequired(): CriptonValidationError {
  return new CriptonValidationError(
    "wallet",
    "Submissions need a wallet key; an external signer pays and signs SIWX only",
  );
}

/**
 * The submitting wallet, derived once per kit; without a wallet a submission is refused first,
 * and with an external signer before any request.
 */
function walletOf(wallet: SolanaKitConfig["wallet"]): () => Promise<TransferSubmitDeps["wallet"]> {
  if (wallet === undefined) return () => Promise.resolve(undefined);
  const key = keyOf(wallet);
  if (key === undefined) return () => Promise.reject(keyRequired());
  let derived: Promise<{ address: string }> | undefined;
  return () => {
    derived ??= addressOf(key);
    return derived;
  };
}

function walletRequired(): never {
  throw new CriptonValidationError("wallet", "A submission needs a configured wallet");
}

function keyWalletRequired(): never {
  throw keyRequired();
}

/**
 * The submission's Solana RPC, one per submission, at the wallet's RPC URL or the
 * network's default, bound by the submission's deadline on the kit's clock; the key
 * stays in the adapter. Without a wallet a submission never reaches it.
 */
function ledgerPortOf(
  wallet: WalletConfig | undefined,
  clock: Clock,
): TransferSubmitDeps["ledgerPort"] {
  if (wallet === undefined) return walletRequired;
  const key = keyOf(wallet);
  if (key === undefined) return keyWalletRequired;
  return (deadlineMs) =>
    createSolanaLedger(
      {
        key,
        network: wallet.network ?? "mainnet",
        ...(wallet.rpcUrl !== undefined ? { rpcUrl: wallet.rpcUrl } : {}),
      },
      { deadlineMs, clock },
    );
}

/** A send limit record given in code, checked as a send limit list naming `field`. */
function checkedLimits(
  field: SendField,
  record: Readonly<Record<string, string>> | undefined,
): SendLimitList | undefined {
  if (record === undefined) return undefined;
  return sendLimitsOf(field, record, (asset) => assertMint(field, asset));
}

/** The send destinations given in code, each a Solana address. */
function checkedDestinations(
  destinations: readonly string[] | undefined,
): readonly string[] | undefined {
  if (destinations === undefined) return undefined;
  return destinationListOf("send.destinations", destinations, assertSolanaAddress);
}

/**
 * `send` checked when the kit is created, before any request: the checked records,
 * keyed by `SOL` or a base58 mint as given, replace the given ones.
 */
function checkedSend(send: SendConfig): CheckedSend {
  return {
    max: checkedLimits("send.max", send?.max),
    budget: checkedLimits("send.budget", send?.budget),
    destinations: checkedDestinations(send?.destinations),
  };
}

/** The submission's destination allowlist; undefined: any destination. */
function destinationSetOf(send: CheckedSend): ReadonlySet<string> | undefined {
  return send.destinations === undefined ? undefined : new Set(send.destinations);
}

/**
 * A wallet with an external signer never submits: `send` limits beside it are refused
 * at creation, so a configuration that expects submissions fails loudly.
 */
function assertSendable(wallet: SolanaKitConfig["wallet"], send: SendConfig): void {
  if (wallet?.signer === undefined || send === undefined) return;
  throw new CriptonValidationError(
    "send",
    "send limits need a wallet key; an external signer pays and signs SIWX only",
  );
}

const NO_DESTINATIONS: readonly string[] = Object.freeze([]);

/**
 * The kit's send view: counted spend, readiness of the limits, per-asset maxima
 * and the send destinations.
 */
function sendApi(
  ledger: SendLedger,
  hasWallet: boolean,
  send: CheckedSend,
): SolanaAgentKit["send"] {
  const ready = hasWallet && send.max !== undefined && send.budget !== undefined;
  const destinations = send.destinations ?? NO_DESTINATIONS;
  return {
    spent: () => ledger.spent(),
    ready: () => ready,
    max: () => send.max ?? {},
    destinations: () => destinations,
  };
}

/**
 * The wallet's SIWX signer: from its key, or from its external signer when that signer can sign
 * messages; `undefined` for a transaction-only signer.
 */
function walletSiwxSigner(wallet: WalletConfig): SiwxSigner | undefined {
  const network = wallet.network !== undefined ? { network: wallet.network } : {};
  if (wallet.key !== undefined) return createSolanaSiwxSigner({ key: wallet.key, ...network });
  const signer = messageSignerOf(wallet.signer);
  if (signer === undefined) return undefined;
  return createSolanaSiwxSigner({ signer, ...network });
}

/**
 * The wallet's SIWX signer, passed whenever the wallet can sign messages (rotation), and SIWX
 * spending only with `credits.siwx`. `credits.siwx` is refused at creation without
 * a wallet, or with a signer that cannot sign messages; rotation without a SIWX signer keeps the
 * core's refusal.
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
  const siwxSigner = walletSiwxSigner(wallet);
  if (siwxSigner === undefined && siwxSpend) {
    throw new CriptonValidationError(
      "wallet.signer",
      "SIWX spending needs a wallet signer that can sign messages",
    );
  }
  if (siwxSigner === undefined) return {};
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

/**
 * The x402 payer of the wallet, from its key or its guarded external signer; the wallet is checked
 * here, at creation.
 */
function payerOf(wallet: WalletConfig | undefined): X402Payer | undefined {
  if (wallet === undefined) return undefined;
  return createSolanaPayer(wallet);
}

/** The kit's per-call payment settings as the core's `payment` configuration; nothing when none is set. */
function corePayment(payment: SolanaKitConfig["payment"]): Pick<KitConfig, "payment"> {
  if (payment === undefined) return {};
  return {
    payment: {
      maxPerCall: payment.maxPerCall,
      ...(payment.sessionBudget !== undefined ? { sessionBudget: payment.sessionBudget } : {}),
      ...(payment.afterFreeQuota === true ? { afterFreeQuota: true } : {}),
    },
  };
}

export function createSolanaAgentKit(config: SolanaKitConfig = {}): SolanaAgentKit {
  // `sleeper` is kept out of the core configuration; the confirmation waits use it.
  const { payment, wallet, credits, send, sleeper, ...rest } = config;
  const payer = payerOf(wallet);
  assertSendable(wallet, send);
  const kitConfig: KitConfig = {
    ...rest,
    ...coreCredits(credits, wallet),
    ...corePayment(payment),
  };
  if (payer !== undefined) kitConfig.wallet = payer;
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
    destinations: destinationSetOf(sendLimits),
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
    send: sendApi(ledger, keyOf(wallet) !== undefined, sendLimits),
  };
}

export type { CreditsApi, SharedSessionBudget } from "@criptonlabs/agent-apis-core";
export type {
  PriceIndex,
  PriceIndexAsset,
  PriceIndexBundle,
  PriceIndexEntry,
  PriceIndexXrplAsset,
  PriceIndexXrplRail,
} from "@criptonlabs/agent-apis-core";
export { createSharedSessionBudget } from "@criptonlabs/agent-apis-core";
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
export type {
  SolanaExternalSigner,
  SolanaPayerConfig,
} from "./infrastructure/x402/solana-payer.js";
