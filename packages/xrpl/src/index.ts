import {
  ApiClient,
  CriptonValidationError,
  destinationListOf,
  SendLedger,
  sendLimitsOf,
  type Clock,
  type CreditsApi,
  type KitConfig,
  type PriceIndex,
  type PriceLookupResult,
  type SendLimitList,
  type SharedSessionBudget,
  type Sleeper,
  type X402Payer,
} from "@criptonlabs/agent-apis-core";
import { Wallet } from "xrpl";
import { dexQuote } from "./application/dex-quote.js";
import { preparePayment } from "./application/prepare-payment.js";
import type { XrplDataPort } from "./application/ports.js";
import { submitPayment, type PaymentSubmitDeps } from "./application/submit-payment.js";
import type { DexQuote, DexQuoteInput } from "./domain/dex-quote.js";
import {
  DEFAULT_MAX_FEE_DROPS,
  type PaymentIntent,
  type PreparedPayment,
} from "./domain/prepared-payment.js";
import { XRPL_CAIP2 } from "./domain/rlusd.js";
import {
  sendAssetKey,
  type PaymentSubmitLimits,
  type XrplSubmission,
} from "./domain/submission.js";
import { assertClassicAddress, assertDrops } from "./domain/validation.js";
import { XRPL_DESCRIPTOR } from "./infrastructure/descriptor.js";
import { createXrplDataClient } from "./infrastructure/http/xrpl-client.js";
import { accountQueue } from "./infrastructure/x402/account-queue.js";
import { createXrplPayer, type XrplPayerConfig } from "./infrastructure/x402/xrpl-payer.js";
import {
  createXrplLedger,
  SYSTEM_CLOCK,
  SYSTEM_SLEEPER,
} from "./infrastructure/xrpl/xrpl-ledger.js";

/** An XRPL family `seed` or an external `signer`, never both, plus the network settings. */
export type XrplWalletConfig = XrplPayerConfig;

export interface XrplKitConfig extends Omit<KitConfig, "wallet" | "payment" | "credits"> {
  pathsTimeoutMs?: number;
  wallet?: XrplWalletConfig;
  payment?: {
    maxPerCall: string;
    sessionBudget?: string | SharedSessionBudget;
    /** On the free tier, pay a call refused because the daily free quota is spent. Off by default. */
    afterFreeQuota?: boolean;
  };
  credits?: { token?: string; topupBudget?: string };
  send?: {
    max?: Record<string, string>;
    budget?: Record<string, string>;
    /** The operator's fee cap, positive integer drops; default `2000000` (2 XRP). */
    maxFeeDrops?: string;
    /** The only classic addresses submissions may pay; non-empty when given. */
    destinations?: readonly string[];
  };
  sleeper?: Sleeper;
}

export interface XrplAgentKit {
  data: XrplDataPort;
  priceOf(resource: string): Promise<PriceLookupResult>;
  preparePayment(intent: PaymentIntent): Promise<PreparedPayment>;
  dexQuote(input: DexQuoteInput): Promise<DexQuote>;
  spent(): string;
  credits: CreditsApi;
  prices(): Promise<PriceIndex>;
  submitPayment(intent: PaymentIntent, limits: PaymentSubmitLimits): Promise<XrplSubmission>;
  send: {
    spent(): Readonly<Record<string, string>>;
    ready(): boolean;
    max(): Readonly<Record<string, string>>;
    /** The send destinations; empty without a list. */
    destinations(): readonly string[];
  };
}

type WalletConfig = NonNullable<XrplKitConfig["wallet"]>;
type SendConfig = XrplKitConfig["send"];
type SendField = "send.max" | "send.budget";

/**
 * The kit's send settings checked: the send maxima and send budget as send limit lists (a record
 * not given stays undefined), the operator's fee cap (the default when not given) and the send
 * destinations (undefined when not given).
 */
interface CheckedSend {
  max: SendLimitList | undefined;
  budget: SendLimitList | undefined;
  maxFeeDrops: string;
  destinations: readonly string[] | undefined;
}

/**
 * The x402 payer of the wallet (the client factory reaches the payer too); the seed or
 * signer is checked here, when the kit is created.
 */
function payerOf(wallet: WalletConfig): X402Payer {
  return createXrplPayer(wallet);
}

type WalletDeps = Pick<PaymentSubmitDeps, "wallet" | "openLedger" | "exclusive">;

function walletRequired(): never {
  throw new CriptonValidationError("wallet", "A submission needs a configured wallet");
}

/** Without a wallet a submission is refused at its first step; nothing reaches a node. */
const NO_WALLET: WalletDeps = {
  wallet: undefined,
  openLedger: walletRequired,
  exclusive: walletRequired,
};

/** A submission from an external signer wallet, refused before any request. */
function seedRequired(): CriptonValidationError {
  return new CriptonValidationError(
    "wallet",
    "Submissions need a wallet seed; an external signer pays only",
  );
}

/**
 * The submitting wallet's address and network, its node per submission bound by the submission's
 * deadline on the kit's clock and the account's payment line shared with the x402
 * payer; the seed stays in the node adapter. Without a seed (no wallet, or an external
 * signer) nothing can reach a node.
 */
function walletDepsOf(wallet: WalletConfig | undefined, clock: Clock): WalletDeps {
  const seed = wallet?.seed;
  if (wallet === undefined || seed === undefined) return NO_WALLET;
  const address = Wallet.fromSeed(seed).classicAddress;
  const network = wallet.network ?? "mainnet";
  return {
    wallet: { address, network },
    openLedger: (deadlineMs) =>
      createXrplLedger(
        {
          seed,
          network,
          ...(wallet.wsUrl !== undefined ? { wsUrl: wallet.wsUrl } : {}),
          ...(wallet.clientFactory !== undefined ? { clientFactory: wallet.clientFactory } : {}),
        },
        { deadlineMs, clock },
      ),
    exclusive: accountQueue(XRPL_CAIP2[network], address),
  };
}

/** The waits of a submission's confirmation: the configured ones, else the process's. */
function waitsOf(
  sleeper: Sleeper | undefined,
  clock: KitConfig["clock"],
): Pick<PaymentSubmitDeps, "sleeper" | "clock"> {
  return { sleeper: sleeper ?? SYSTEM_SLEEPER, clock: clock ?? SYSTEM_CLOCK };
}

/** A send limit record given in code, checked as a send limit list naming `field`. */
function checkedLimits(
  field: SendField,
  record: Readonly<Record<string, string>> | undefined,
): SendLimitList | undefined {
  if (record === undefined) return undefined;
  return sendLimitsOf(field, record, (asset) => sendAssetKey(field, asset));
}

/** The operator's fee cap given in code, checked as positive integer drops. */
function checkedMaxFeeDrops(maxFeeDrops: string | undefined): string {
  if (maxFeeDrops === undefined) return DEFAULT_MAX_FEE_DROPS;
  return assertDrops("send.maxFeeDrops", maxFeeDrops);
}

/** The send destinations given in code, each a classic address. */
function checkedDestinations(
  destinations: readonly string[] | undefined,
): readonly string[] | undefined {
  if (destinations === undefined) return undefined;
  return destinationListOf("send.destinations", destinations, assertClassicAddress);
}

/**
 * `send` checked when the kit is created, before any request: the checked
 * records, keyed by the normalized asset, replace the given ones.
 */
function checkedSend(send: SendConfig): CheckedSend {
  return {
    max: checkedLimits("send.max", send?.max),
    budget: checkedLimits("send.budget", send?.budget),
    maxFeeDrops: checkedMaxFeeDrops(send?.maxFeeDrops),
    destinations: checkedDestinations(send?.destinations),
  };
}

/**
 * The submission's fee cap, destination allowlist and fee counting: the fee
 * counts toward the send budget only when the budget lists `XRP`.
 */
function sendSafetyOf(
  send: CheckedSend,
): Pick<PaymentSubmitDeps, "maxFeeDrops" | "destinations" | "feeCounted"> {
  return {
    maxFeeDrops: send.maxFeeDrops,
    destinations: send.destinations === undefined ? undefined : new Set(send.destinations),
    feeCounted: send.budget?.["XRP"] !== undefined,
  };
}

/**
 * The kit's submission: an external signer wallet submits nothing, so its submission
 * rejects with a refusal message before any request, without calling the signer.
 */
function submitterOf(
  wallet: WalletConfig | undefined,
  deps: PaymentSubmitDeps,
): XrplAgentKit["submitPayment"] {
  if (wallet !== undefined && wallet.seed === undefined) {
    return () => Promise.reject(seedRequired());
  }
  return (intent, limits) => submitPayment(deps, intent, limits);
}

/**
 * A wallet with an external signer never submits: `send` limits beside it are refused
 * at creation, so a configuration that expects submissions fails loudly.
 */
function assertSendable(wallet: WalletConfig | undefined, send: SendConfig): void {
  if (wallet?.signer === undefined || send === undefined) return;
  throw new CriptonValidationError(
    "send",
    "send limits need a wallet seed; an external signer pays only",
  );
}

const NO_DESTINATIONS: readonly string[] = Object.freeze([]);

/**
 * The kit's send view: counted spend, readiness of the limits, per-asset maxima
 * and the send destinations.
 */
function sendApi(ledger: SendLedger, hasWallet: boolean, send: CheckedSend): XrplAgentKit["send"] {
  const ready = hasWallet && send.max !== undefined && send.budget !== undefined;
  const destinations = send.destinations ?? NO_DESTINATIONS;
  return {
    spent: () => ledger.spent(),
    ready: () => ready,
    max: () => send.max ?? {},
    destinations: () => destinations,
  };
}

/** The kit's credit settings as the core's `credits` configuration; nothing when none is set. */
function coreCredits(credits: XrplKitConfig["credits"]): Pick<KitConfig, "credits"> {
  if (credits === undefined) return {};
  return {
    credits: {
      ...(credits.token !== undefined ? { token: credits.token } : {}),
      ...(credits.topupBudget !== undefined ? { topupBudget: credits.topupBudget } : {}),
    },
  };
}

/** The kit's per-call payment settings as the core's `payment` configuration; nothing when none is set. */
function corePayment(payment: XrplKitConfig["payment"]): Pick<KitConfig, "payment"> {
  if (payment === undefined) return {};
  return {
    payment: {
      maxPerCall: payment.maxPerCall,
      ...(payment.sessionBudget !== undefined ? { sessionBudget: payment.sessionBudget } : {}),
      ...(payment.afterFreeQuota === true ? { afterFreeQuota: true } : {}),
    },
  };
}

export function createXrplAgentKit(config: XrplKitConfig = {}): XrplAgentKit {
  const { payment, pathsTimeoutMs, wallet, credits, send, sleeper, ...rest } = config;
  const kitConfig: KitConfig = { ...rest, ...coreCredits(credits), ...corePayment(payment) };
  if (wallet !== undefined) kitConfig.wallet = payerOf(wallet);
  assertSendable(wallet, send);
  const api = new ApiClient(XRPL_DESCRIPTOR, kitConfig);
  const data = createXrplDataClient(api, { pathsTimeoutMs: pathsTimeoutMs ?? 30000 });
  const sendLimits = checkedSend(send);
  const ledger = new SendLedger(sendLimits.budget);
  const waits = waitsOf(sleeper, rest.clock);
  const submitDeps: PaymentSubmitDeps = {
    data,
    ledger,
    ...walletDepsOf(wallet, waits.clock),
    ...waits,
    ...sendSafetyOf(sendLimits),
  };
  return {
    data,
    priceOf: (resource) => api.priceOf(resource),
    preparePayment: (intent) => preparePayment(data, intent, sendLimits.maxFeeDrops),
    dexQuote: (input) => dexQuote(data, input),
    spent: () => api.spent(),
    credits: {
      topup: (request) => api.topup(request),
      lastKnownBalance: () => api.lastKnownBalance(),
      topupSpent: () => api.topupSpent(),
      hasToken: () => api.hasCreditToken(),
      summary: () => api.creditSummary(),
    },
    prices: () => api.priceIndex(),
    submitPayment: submitterOf(wallet, submitDeps),
    send: sendApi(ledger, wallet?.seed !== undefined, sendLimits),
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
export type { XrplDataPort, Depth } from "./application/ports.js";
export type * from "./domain/api-types.js";
export type { DexQuote, DexQuoteInput } from "./domain/dex-quote.js";
export { SlippageLimitError } from "./domain/dex-quote.js";
export type {
  FeeTier,
  PaymentIntent,
  PreparedPayment,
  TxAmount,
  UnsignedPayment,
} from "./domain/prepared-payment.js";
export { PaymentNotReadyError } from "./domain/prepared-payment.js";
export type { PaymentSubmitLimits, XrplSubmission } from "./domain/submission.js";
export type { XrplNetworkName } from "./domain/rlusd-option.js";
export { selectRlusdOption } from "./domain/rlusd-option.js";
export { RLUSD_CURRENCY_HEX, RLUSD_ISSUER, XRPL_CAIP2 } from "./domain/rlusd.js";
export { createXrplPayer } from "./infrastructure/x402/xrpl-payer.js";
export type { XrplPayerConfig } from "./infrastructure/x402/xrpl-payer.js";
export type { ClientXrplSigner } from "@x402/xrpl";
export { createXrplRemoteSigner } from "./infrastructure/signer/remote-xrpl-signer.js";
export type { XrplRemoteSignerConfig } from "./infrastructure/signer/remote-xrpl-signer.js";
