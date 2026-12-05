import type { CallOptions, KitResponse } from "@criptonlabs/agent-apis-core";
import type {
  AccountCommitmentsResponse,
  AccountLinesResponse,
  AccountOffersResponse,
  AccountSummaryResponse,
  AccountTransactionsResponse,
  AddressKindResponse,
  AmmResponse,
  DomainEligibilityResponse,
  FeeResponse,
  HealthHistoryResponse,
  HealthResponse,
  LedgerLatestResponse,
  MetricsAmmFlowResponse,
  MetricsArbitrageResponse,
  MetricsBookTrendResponse,
  MetricsFxBasisResponse,
  MetricsLiquidityStressResponse,
  MetricsNetworkHistoryResponse,
  MetricsNetworkResponse,
  MetricsPegResponse,
  MetricsPressureResponse,
  MptResponse,
  NetworkHealthResponse,
  OrderbookResponse,
  PathsResponse,
  PaymentVerifyResponse,
  ReadinessResponse,
  SlippageResponse,
  StablecoinResponse,
  TokenResponse,
  X402PreflightResponse,
} from "../domain/api-types.js";
import type { UnsignedPayment } from "../domain/prepared-payment.js";
import type {
  BOOK_FIGURES,
  METRIC_WINDOWS,
  NETWORK_HISTORY_WINDOWS,
  TREND_WINDOWS,
} from "../domain/validation.js";

export type Depth = number;

type MetricWindow = (typeof METRIC_WINDOWS)[number];
type BookFigure = (typeof BOOK_FIGURES)[number];
type NetworkHistoryWindow = (typeof NETWORK_HISTORY_WINDOWS)[number];
type TrendWindow = (typeof TREND_WINDOWS)[number];

/** Every data method takes the call options last (design D11). */
export interface XrplDataPort {
  fee(options?: CallOptions): Promise<KitResponse<FeeResponse>>;
  health(options?: CallOptions): Promise<KitResponse<HealthResponse>>;
  networkHealth(options?: CallOptions): Promise<KitResponse<NetworkHealthResponse>>;
  healthHistory(
    q?: { window?: "1h" | "24h" | "7d" },
    options?: CallOptions,
  ): Promise<KitResponse<HealthHistoryResponse>>;
  latestLedger(options?: CallOptions): Promise<KitResponse<LedgerLatestResponse>>;
  orderbook(
    q: {
      base: string;
      quote: string;
      depth?: Depth;
      domain?: string;
    },
    options?: CallOptions,
  ): Promise<KitResponse<OrderbookResponse>>;
  slippage(
    q: {
      base: string;
      quote: string;
      amount: string;
      depth?: Depth;
      side?: "buy" | "sell";
      domain?: string;
    },
    options?: CallOptions,
  ): Promise<KitResponse<SlippageResponse>>;
  amm(a: string, b: string, options?: CallOptions): Promise<KitResponse<AmmResponse>>;
  accountSummary(
    address: string,
    options?: CallOptions,
  ): Promise<KitResponse<AccountSummaryResponse>>;
  accountLines(
    address: string,
    q?: { limit?: number; peer?: string; marker?: string },
    options?: CallOptions,
  ): Promise<KitResponse<AccountLinesResponse>>;
  accountTransactions(
    address: string,
    q?: { limit?: number; marker?: string },
    options?: CallOptions,
  ): Promise<KitResponse<AccountTransactionsResponse>>;
  token(asset: string, options?: CallOptions): Promise<KitResponse<TokenResponse>>;
  paymentReadiness(
    q: {
      source: string;
      destination: string;
      asset?: string;
      amount?: string;
      destinationTag?: number;
      credentials?: string[];
    },
    options?: CallOptions,
  ): Promise<KitResponse<ReadinessResponse>>;
  paths(
    q: {
      source: string;
      destination: string;
      asset: string;
      amount: string;
      sendMaxAsset?: string;
      sendMax?: string;
      sourceAssets?: string[];
    },
    options?: CallOptions,
  ): Promise<KitResponse<PathsResponse>>;
  addressKind(address: string, options?: CallOptions): Promise<KitResponse<AddressKindResponse>>;
  stablecoin(asset: string, options?: CallOptions): Promise<KitResponse<StablecoinResponse>>;
  mpt(mptIssuanceId: string, options?: CallOptions): Promise<KitResponse<MptResponse>>;
  paymentVerify(
    q: {
      hash: string;
      destination: string;
      asset: string;
      amount: string;
      destinationTag?: number;
      source?: string;
      lastLedgerSequence?: number;
    },
    options?: CallOptions,
  ): Promise<KitResponse<PaymentVerifyResponse>>;
  x402Preflight(
    q: {
      asset: string;
      issuer?: string;
      amount: string;
      payTo: string;
      payer: string;
      destinationTag?: number;
    },
    options?: CallOptions,
  ): Promise<KitResponse<X402PreflightResponse>>;
  domainEligibility(
    domainId: string,
    q: { account: string },
    options?: CallOptions,
  ): Promise<KitResponse<DomainEligibilityResponse>>;
  accountOffers(
    address: string,
    q?: { limit?: number; marker?: string },
    options?: CallOptions,
  ): Promise<KitResponse<AccountOffersResponse>>;
  accountCommitments(
    address: string,
    options?: CallOptions,
  ): Promise<KitResponse<AccountCommitmentsResponse>>;
  metricsPressure(
    q: { base: string; quote: string },
    options?: CallOptions,
  ): Promise<KitResponse<MetricsPressureResponse>>;
  metricsPeg(
    q: { asset: string; against?: string },
    options?: CallOptions,
  ): Promise<KitResponse<MetricsPegResponse>>;
  metricsFxBasis(options?: CallOptions): Promise<KitResponse<MetricsFxBasisResponse>>;
  metricsArbitrage(
    q: { base: string; quote: string; includeTriangles?: boolean },
    options?: CallOptions,
  ): Promise<KitResponse<MetricsArbitrageResponse>>;
  metricsLiquidityStress(
    q: { asset: string },
    options?: CallOptions,
  ): Promise<KitResponse<MetricsLiquidityStressResponse>>;
  metricsNetwork(
    q?: { window?: MetricWindow },
    options?: CallOptions,
  ): Promise<KitResponse<MetricsNetworkResponse>>;
  metricsNetworkHistory(
    q?: { window?: NetworkHistoryWindow },
    options?: CallOptions,
  ): Promise<KitResponse<MetricsNetworkHistoryResponse>>;
  metricsAmmFlow(
    q: { a: string; b: string; window?: MetricWindow },
    options?: CallOptions,
  ): Promise<KitResponse<MetricsAmmFlowResponse>>;
  metricsBookTrend(
    q: {
      base: string;
      quote: string;
      window?: TrendWindow;
      figures?: readonly BookFigure[];
    },
    options?: CallOptions,
  ): Promise<KitResponse<MetricsBookTrendResponse>>;
}

export type XrplLookup =
  | {
      kind: "validated";
      result: string;
      ledgerIndex: number;
      deliveredAmount: unknown;
      fee: string;
    }
  | { kind: "not-found"; searchedAll: boolean }
  | { kind: "not-validated" };

export interface XrplLedgerPort {
  /** Current-ledger Sequence of `account` and the latest validated ledger index. */
  accountState(account: string): Promise<{ sequence: number; validatedLedger: number }>;
  validatedLedger(): Promise<number>;
  /** Signs with the wallet; the seed never leaves the adapter. */
  sign(tx: UnsignedPayment & { Sequence: number; LastLedgerSequence: number }): {
    blob: string;
    hash: string;
  };
  submit(blob: string): Promise<{ engineResult: string }>;
  lookup(hash: string, minLedger: number, maxLedger: number): Promise<XrplLookup>;
  close(): Promise<void>;
}
