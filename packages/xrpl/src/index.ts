import {
  ApiClient,
  CriptonValidationError,
  SendLedger,
  sendLimitsOf,
  type Clock,
  type CreditsApi,
  type KitConfig,
  type PriceIndex,
  type PriceLookupResult,
  type SendLimitList,
  type Sleeper,
  type X402Payer,
} from "@criptonlabs/agent-apis-core";
import type { XrplClientFactory } from "@x402/xrpl";
import { Wallet } from "xrpl";
import { dexQuote } from "./application/dex-quote.js";
import { preparePayment } from "./application/prepare-payment.js";
import type { XrplDataPort } from "./application/ports.js";
import { submitPayment, type PaymentSubmitDeps } from "./application/submit-payment.js";
import type { DexQuote, DexQuoteInput } from "./domain/dex-quote.js";
import type { PaymentIntent, PreparedPayment } from "./domain/prepared-payment.js";
import type { XrplNetworkName } from "./domain/rlusd-option.js";
import { XRPL_CAIP2 } from "./domain/rlusd.js";
import {
  sendAssetKey,
  type PaymentSubmitLimits,
  type XrplSubmission,
} from "./domain/submission.js";
import { XRPL_DESCRIPTOR } from "./infrastructure/descriptor.js";
import { createXrplDataClient } from "./infrastructure/http/xrpl-client.js";
import { accountQueue } from "./infrastructure/x402/account-queue.js";
import { createXrplPayer } from "./infrastructure/x402/xrpl-payer.js";
import {
  createXrplLedger,
  SYSTEM_CLOCK,
  SYSTEM_SLEEPER,
} from "./infrastructure/xrpl/xrpl-ledger.js";

export interface XrplKitConfig extends Omit<KitConfig, "wallet" | "payment" | "credits"> {
  pathsTimeoutMs?: number;
  wallet?: {
    seed: string;
    network?: XrplNetworkName;
    wsUrl?: string;
    clientFactory?: XrplClientFactory;
  };
  payment?: { maxPerCall: string; sessionBudget?: string };
  credits?: { token?: string; topupBudget?: string };
  send?: { max?: Record<string, string>; budget?: Record<string, string> };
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
  };
}

type WalletConfig = NonNullable<XrplKitConfig["wallet"]>;
type SendConfig = XrplKitConfig["send"];
type SendField = "send.max" | "send.budget";

/** The kit's send maxima and send budget as checked send limit lists; a record not given stays undefined. */
interface CheckedSend {
  max: SendLimitList | undefined;
  budget: SendLimitList | undefined;
}

/** The x402 payer of the wallet (design D4: the client factory reaches the payer too). */
function payerOf(wallet: WalletConfig): X402Payer {
  return createXrplPayer({
    seed: wallet.seed,
    ...(wallet.network !== undefined ? { network: wallet.network } : {}),
    ...(wallet.wsUrl !== undefined ? { wsUrl: wallet.wsUrl } : {}),
    ...(wallet.clientFactory !== undefined ? { clientFactory: wallet.clientFactory } : {}),
  });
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

/**
 * The submitting wallet's address and network, its node per submission bound by the submission's
 * deadline on the kit's clock (design D4, D10) and the account's payment line shared with the x402
 * payer (design D6); the seed stays in the node adapter.
 */
function walletDepsOf(wallet: WalletConfig | undefined, clock: Clock): WalletDeps {
  if (wallet === undefined) return NO_WALLET;
  const address = Wallet.fromSeed(wallet.seed).classicAddress;
  const network = wallet.network ?? "mainnet";
  return {
    wallet: { address, network },
    openLedger: (deadlineMs) =>
      createXrplLedger(
        {
          seed: wallet.seed,
          network,
          ...(wallet.wsUrl !== undefined ? { wsUrl: wallet.wsUrl } : {}),
          ...(wallet.clientFactory !== undefined ? { clientFactory: wallet.clientFactory } : {}),
        },
        { deadlineMs, clock },
      ),
    exclusive: accountQueue(XRPL_CAIP2[network], address),
  };
}

/** The waits of a submission's confirmation (design D10): the configured ones, else the process's. */
function waitsOf(
  sleeper: Sleeper | undefined,
  clock: KitConfig["clock"],
): Pick<PaymentSubmitDeps, "sleeper" | "clock"> {
  return { sleeper: sleeper ?? SYSTEM_SLEEPER, clock: clock ?? SYSTEM_CLOCK };
}

/** A send limit record given in code, checked as a send limit list naming `field` (design D2). */
function checkedLimits(
  field: SendField,
  record: Readonly<Record<string, string>> | undefined,
): SendLimitList | undefined {
  if (record === undefined) return undefined;
  return sendLimitsOf(field, record, (asset) => sendAssetKey(field, asset));
}

/**
 * `send.max` and `send.budget` checked when the kit is created, before any request (design D2): the
 * checked records, keyed by the normalized asset, replace the given ones.
 */
function checkedSend(send: SendConfig): CheckedSend {
  return {
    max: checkedLimits("send.max", send?.max),
    budget: checkedLimits("send.budget", send?.budget),
  };
}

/** The kit's send view (design D11): counted spend, readiness of the limits and per-asset maxima. */
function sendApi(ledger: SendLedger, hasWallet: boolean, send: CheckedSend): XrplAgentKit["send"] {
  const ready = hasWallet && send.max !== undefined && send.budget !== undefined;
  return {
    spent: () => ledger.spent(),
    ready: () => ready,
    max: () => send.max ?? {},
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

export function createXrplAgentKit(config: XrplKitConfig = {}): XrplAgentKit {
  const { payment, pathsTimeoutMs, wallet, credits, send, sleeper, ...rest } = config;
  const kitConfig: KitConfig = { ...rest, ...coreCredits(credits) };
  if (wallet !== undefined) kitConfig.wallet = payerOf(wallet);
  if (payment !== undefined) {
    kitConfig.payment = {
      maxPerCall: payment.maxPerCall,
      ...(payment.sessionBudget !== undefined ? { sessionBudget: payment.sessionBudget } : {}),
    };
  }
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
  };
  return {
    data,
    priceOf: (resource) => api.priceOf(resource),
    preparePayment: (intent) => preparePayment(data, intent),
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
    submitPayment: (intent, limits) => submitPayment(submitDeps, intent, limits),
    send: sendApi(ledger, wallet !== undefined, sendLimits),
  };
}

export type { CreditsApi } from "@criptonlabs/agent-apis-core";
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
