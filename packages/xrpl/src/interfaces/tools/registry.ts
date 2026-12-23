import {
  CriptonPaymentError,
  CriptonValidationError,
  SIGNING_ANNOTATIONS,
  type KitResponse,
  type ToolDefinition,
} from "@criptonlabs/agent-apis-core";
import { z } from "zod";
import type { XrplAgentKit } from "../../index.js";
import type { PaymentIntent } from "../../domain/prepared-payment.js";
import {
  sendAssetKey,
  type PaymentSubmitLimits,
  type XrplSubmission,
} from "../../domain/submission.js";
import {
  BOOK_FIGURES,
  METRIC_WINDOWS,
  NETWORK_HISTORY_WINDOWS,
  TREND_WINDOWS,
} from "../../domain/validation.js";
import { LINES_LIMIT, OFFERS_LIMIT, TX_LIMIT } from "../../infrastructure/http/xrpl-client.js";

const ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
} as const;

const depth = z
  .number()
  .int()
  .optional()
  .describe(
    "Order book depth: an integer from 1 to 9007199254740991; the API serves it in buckets of 10, 50 or 100 levels per side, reported as depth_effective.",
  );
const ASSET_FORMS =
  '"XRP" or "CODE.issuer", where CODE is a case-sensitive 3-character code ("usd" and "USD" are different tokens) or a 40-hex code and issuer is a classic XRPL address, for example "USD.rvYAfWj5gh67oV6fW32ZzP3Aw4Eubs59B"; a longer code such as RLUSD goes in its 40-hex form, "524C555344000000000000000000000000000000.rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De"';
const ASSET_OR_MPT = `${ASSET_FORMS}; or a 48-hex MPT issuance id, for example "0000012FFD9EE5DA93AC614B4DB94D7E0FCE415CA51BED47", with amount in whole base units`;
const asset = (what: string) => z.string().describe(`${what}: ${ASSET_FORMS}.`);
const domain = (effect: string) =>
  z.string().optional().describe(`PermissionedDomain id (64 hex characters): ${effect}.`);
const address = (what: string) => z.string().describe(`${what}: a classic XRPL address (r...).`);
const amount = (what: string) => z.string().describe(`${what}: a decimal string, never a float.`);
const ranged = (range: { readonly min: number; readonly max: number }, what: string) =>
  z
    .number()
    .int()
    .min(range.min)
    .max(range.max)
    .optional()
    .describe(`Maximum number of ${what} per page, ${range.min} to ${range.max}.`);

/** Drops undefined fields so optional kit parameters stay absent (exactOptionalPropertyTypes). */
function strip<R extends object>(value: object): R {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as R;
}

function unwrap<T>(response: KitResponse<T>): unknown {
  return response.receipt === null
    ? response.data
    : { ...response.data, receipt: response.receipt };
}

function define<S extends z.ZodType>(
  name: string,
  description: string,
  schema: S,
  run: (input: z.infer<S>) => Promise<unknown>,
): ToolDefinition<unknown, unknown> {
  return {
    name,
    description,
    inputSchema: schema,
    annotations: ANNOTATIONS,
    run: (input) => run(schema.parse(input)),
  };
}

/** The inputs of `xrpl_prepare_payment`, which `xrpl_submit_payment` takes unchanged. */
const paymentInput = z.strictObject({
  source: address("Sending account"),
  destination: address("Receiving account"),
  asset: asset("Asset the destination receives"),
  amount: amount("Amount the destination receives"),
  destinationTag: z.number().int().optional().describe("Destination tag, 0 to 4294967295."),
  sourceAsset: asset("Asset to spend for a cross-currency payment").optional(),
  sendMaxTolerancePct: z
    .string()
    .optional()
    .describe("Percent margin over the quoted source amount; required for cross-currency."),
  feeTier: z.enum(["economy", "standard", "priority"]).optional(),
  maxFeeDrops: z.string().optional().describe("Refuse when the fee exceeds these drops."),
});

/**
 * The configured send maximum of `asset`, the asset and the listed keys compared normalized; an
 * asset without one is refused as the core ledger refuses it, before any request.
 */
function sendMaxOf(max: Readonly<Record<string, string>>, field: string, asset: string): string {
  const key = sendAssetKey(field, asset);
  const listed = Object.entries(max).find(([entry]) => sendAssetKey("send.max", entry) === key);
  if (listed === undefined) {
    throw new CriptonPaymentError("payment-over-cap", [], { reason: "asset_not_listed" });
  }
  return listed[1];
}

/** The submission limits from `kit.send.max()`: the delivered asset's, and the source asset's when cross-currency. */
function submitLimitsOf(kit: XrplAgentKit, intent: PaymentIntent): PaymentSubmitLimits {
  const max = kit.send.max();
  const maxAmount = sendMaxOf(max, "asset", intent.asset);
  const { sourceAsset } = intent;
  if (sourceAsset === undefined || sourceAsset === intent.asset) return { maxAmount };
  return { maxAmount, maxSendMax: sendMaxOf(max, "sourceAsset", sourceAsset) };
}

/**
 * Submits `intent` with the configured send maxima (the submit tool, command and action): without
 * ready send limits the wallet is refused first, then the listing, then the use case.
 */
export function submitWithSendLimits(
  kit: XrplAgentKit,
  intent: PaymentIntent,
): Promise<XrplSubmission> {
  if (!kit.send.ready()) {
    throw new CriptonValidationError("wallet", "A submission needs a configured wallet");
  }
  return kit.submitPayment(intent, submitLimitsOf(kit, intent));
}

/** `xrpl_submit_payment`, listed only when the kit's send limits are ready. */
function submitTool(kit: XrplAgentKit): ToolDefinition<unknown, unknown>[] {
  if (!kit.send.ready()) return [];
  return [
    {
      name: "xrpl_submit_payment",
      description:
        "Signs and submits an XRPL Payment from the configured wallet (source must be its address): checks readiness, finds a path for cross-currency payments, chooses a fee, signs once and waits for the node. Exists only with a wallet, CRIPTON_XRPL_SEND_MAX and CRIPTON_XRPL_SEND_BUDGET; an asset without a send maximum is never sent. Every outcome (confirmed, failed, expired, rejected, pending) is a result; pending: do not submit it again.",
      inputSchema: paymentInput,
      annotations: SIGNING_ANNOTATIONS,
      run: async (input) => submitWithSendLimits(kit, strip(paymentInput.parse(input))),
    },
  ];
}

const empty = z.strictObject({});
const RUNS_ON_REQUEST = "Runs only when called: the kit never calls it on its own.";

const windowOf = <const W extends readonly [string, ...string[]]>(windows: W, what: string) =>
  z
    .enum(windows)
    .optional()
    .describe(`Window ${what}, one of ${windows.join(", ")}; omit it for the API default.`);

export function createXrplTools(kit: XrplAgentKit): ToolDefinition<unknown, unknown>[] {
  const { data } = kit;
  return [
    define(
      "xrpl_fee",
      "Current XRP Ledger transaction fee tiers (economy, standard, priority) in drops and the network congestion band. Read-only.",
      empty,
      async () => unwrap(await data.fee()),
    ),
    define(
      "xrpl_network_health",
      "XRP Ledger network health summary: status (ok, degraded, down or unknown), latest ledger index and per-node probe results. Read-only.",
      empty,
      async () => unwrap(await data.networkHealth()),
    ),
    define(
      "xrpl_health_history",
      "XRP Ledger network health history over a time window: time buckets with per-node samples, uptime percent and average latency, and each node's uptime and median latency over the window. Read-only.",
      z.strictObject({
        window: z
          .enum(["1h", "24h", "7d"])
          .optional()
          .describe("Time window: 1h, 24h or 7d (API default when omitted)."),
      }),
      async (i) => unwrap(await data.healthHistory(strip(i))),
    ),
    define(
      "xrpl_latest_ledger",
      "Latest validated XRP Ledger: index, hash and close time. Read-only.",
      empty,
      async () => unwrap(await data.latestLedger()),
    ),
    define(
      "xrpl_orderbook",
      "Funded order book of a market on the XRPL decentralized exchange (bids and asks with real, funded liquidity). Read-only.",
      z.strictObject({
        base: asset("Base asset"),
        quote: asset("Quote asset"),
        depth,
        domain: domain("reads the permissioned order book of that domain instead of the open book"),
      }),
      async (i) => unwrap(await data.orderbook(strip(i))),
    ),
    define(
      "xrpl_slippage",
      "Estimated slippage of buying or selling an amount of the base asset on the order book and the AMM pool, and the venue with the lower estimated cost. Read-only.",
      z.strictObject({
        base: asset("Base asset, bought (side buy) or sold (side sell)"),
        quote: asset("Quote asset, paid (side buy) or received (side sell)"),
        amount: amount("Amount of the base asset to buy or sell"),
        depth,
        side: z
          .enum(["buy", "sell"])
          .optional()
          .describe(
            "Trade direction: buy (the API default) walks the asks, paying quote for the amount of base; sell walks the bids, selling the amount of base for quote.",
          ),
        domain: domain(
          "reads the permissioned order book of that domain instead of the open book; the AMM is then not read",
        ),
      }),
      async (i) => unwrap(await data.slippage(strip(i))),
    ),
    define(
      "xrpl_amm",
      "AMM pool of an asset pair: the two reserves and the trading fee. Read-only.",
      z.strictObject({ a: asset("First asset"), b: asset("Second asset") }),
      async (i) => unwrap(await data.amm(i.a, i.b)),
    ),
    define(
      "xrpl_account_summary",
      "Summary of an XRPL account: XRP balance, sequence, owner count, transfer fee percent and trust lines. Read-only.",
      z.strictObject({ address: address("Account") }),
      async (i) => unwrap(await data.accountSummary(i.address)),
    ),
    define(
      "xrpl_account_lines",
      "Trust lines of an XRPL account, paginated with a marker. Read-only.",
      z.strictObject({
        address: address("Account"),
        limit: ranged(LINES_LIMIT, "lines"),
        peer: z.string().optional().describe("Only the lines with this counterparty address."),
        marker: z.string().optional().describe("Opaque page marker from a previous response."),
      }),
      async (i) => {
        const { address: account, ...query } = i;
        return unwrap(await data.accountLines(account, strip(query)));
      },
    ),
    define(
      "xrpl_account_transactions",
      "Recent transactions of an XRPL account, paginated with a marker. Read-only.",
      z.strictObject({
        address: address("Account"),
        limit: ranged(TX_LIMIT, "transactions"),
        marker: z.string().optional().describe("Opaque page marker from a previous response."),
      }),
      async (i) => {
        const { address: account, ...query } = i;
        return unwrap(await data.accountTransactions(account, strip(query)));
      },
    ),
    define(
      "xrpl_token",
      "Issued token data: issuer, currency, transfer fee, freeze and authorization flags, domain and outstanding obligations. Read-only.",
      z.strictObject({ asset: asset("Token") }),
      async (i) => unwrap(await data.token(i.asset)),
    ),
    define(
      "xrpl_payment_readiness",
      "Checks whether a payment between two accounts can succeed (trust line, reserve, destination rules) and returns a verdict with reasons. Read-only.",
      z.strictObject({
        source: address("Sending account"),
        destination: address("Receiving account"),
        asset: z.string().optional().describe(`Asset to send: ${ASSET_OR_MPT}.`),
        amount: amount("Amount to send").optional(),
        destinationTag: z.number().int().optional().describe("Destination tag, 0 to 4294967295."),
        credentials: z
          .array(z.string())
          .optional()
          .describe(
            "Credential entry ids to present, 1 to 8 distinct ids of 64 hex characters; the deposit_authorized check reads them even when the destination does not require deposit authorization.",
          ),
      }),
      async (i) => unwrap(await data.paymentReadiness(strip(i))),
    ),
    define(
      "xrpl_paths",
      "Multi-hop payment paths for a cross-currency payment: alternatives with the source amount needed. Can take up to about 25 seconds. Read-only.",
      z.strictObject({
        source: address("Sending account"),
        destination: address("Receiving account"),
        asset: asset("Asset the destination receives"),
        amount: amount("Amount the destination receives"),
        sendMaxAsset: asset("Asset the source spends at most").optional(),
        sendMax: z
          .string()
          .optional()
          .describe("Maximum amount the source spends, decimal string."),
        sourceAssets: z
          .array(z.string())
          .optional()
          .describe(`Candidate assets to spend, each ${ASSET_FORMS}.`),
      }),
      async (i) => unwrap(await data.paths(strip(i))),
    ),
    define(
      "xrpl_prepare_payment",
      "Builds an unsigned XRPL Payment transaction after checking readiness, finding a path for cross-currency payments and choosing a fee. Never signs or submits. Read-only.",
      paymentInput,
      async (i) => kit.preparePayment(strip(i)),
    ),
    define(
      "xrpl_dex_quote",
      "Quote for buying an amount of the base asset on the XRPL DEX: filled amount, average price, slippage and the venue with the lower estimated cost. Refuses when slippage exceeds the limit. Read-only.",
      z.strictObject({
        base: asset("Base asset"),
        quote: asset("Quote asset"),
        amount: amount("Amount of the base asset to buy"),
        depth,
        maxSlippagePct: z.string().optional().describe("Refuse above this slippage percent."),
      }),
      async (i) => kit.dexQuote(strip(i)),
    ),
    define(
      "xrpl_address_kind",
      "Kind of an XRPL address, to decide whether to pay or list it: does it exist, is it a pseudo-account that rejects payments, does it need a destination tag or preauthorization. Carried by kind, payment_hints, flags and blackholed, as the API sends them. Read-only.",
      z.strictObject({ address: address("Address to classify") }),
      async (i) => unwrap(await data.addressKind(i.address)),
    ),
    define(
      "xrpl_stablecoin",
      "Whether an issued token is the stablecoin it claims to be, to decide whether to accept or hold it. Carried by canonical, impersonation_risk, canonical_issuer, posture_matches_registry and posture_differences, as the API sends them. Read-only.",
      z.strictObject({ asset: asset("Issued token to check (XRP is not an issued asset)") }),
      async (i) => unwrap(await data.stablecoin(i.asset)),
    ),
    define(
      "xrpl_mpt",
      "Multi-Purpose Token (MPT) issuance, to decide whether to hold or send it. Carried by transferable, flags, immutable_flags, headroom and transfer_fee_pct, as the API sends them. Read-only.",
      z.strictObject({
        mptIssuanceId: z
          .string()
          .describe(
            "MPT issuance id: the issuer's sequence followed by its account, 48 hex characters.",
          ),
      }),
      async (i) => unwrap(await data.mpt(i.mptIssuanceId)),
    ),
    define(
      "xrpl_payment_verify",
      `After a payment settles: did the expected amount reach the expected account, and is the answer definitive? Carried by verdict, delivered, excess, failure_code and valuation, as the API sends them; every verdict is a result, never an error. ${RUNS_ON_REQUEST} Read-only.`,
      z.strictObject({
        hash: z.string().describe("Transaction hash of the payment to verify: 64 hex characters."),
        destination: address("Account the payment had to reach"),
        asset: z.string().describe(`Asset the payment had to deliver: ${ASSET_OR_MPT}.`),
        amount: amount("Amount the payment had to deliver, in units of asset"),
        destinationTag: z
          .number()
          .int()
          .optional()
          .describe(
            "Destination tag the payment had to carry, 0 to 4294967295; without it the tag is not compared.",
          ),
        source: address(
          "Account the payment had to come from; without it the sender is not compared",
        ).optional(),
        lastLedgerSequence: z
          .number()
          .int()
          .optional()
          .describe(
            "LastLedgerSequence of the transaction the payer submitted, 1 to 4294967295; pass it to get a definitive answer when the transaction is absent.",
          ),
      }),
      async (i) => unwrap(await data.paymentVerify(strip(i))),
    ),
    define(
      "xrpl_x402_preflight",
      `After a 402 from any x402 server and before signing: can this payer settle this payment requirement? Carried by verdict, blockers, warnings and readiness, as the API sends them; a block verdict is a result, never an error, and a warn carrying payer_readiness_unknown is not a cleared payment. ${RUNS_ON_REQUEST} Read-only.`,
      z.strictObject({
        asset: z
          .string()
          .describe(
            'Currency of the requirement: "XRP", a case-sensitive 3-character code ("usd" and "USD" are different tokens) or a 40-hex code such as "524C555344000000000000000000000000000000" (RLUSD); the issuer goes in issuer, never in this input.',
          ),
        issuer: address(
          "Issuer of the asset (extra.issuer of the requirement), required unless the asset is XRP",
        ).optional(),
        amount: amount(
          "Amount the requirement asks for, in drops for XRP and in token units for an issued asset",
        ),
        payTo: address("Account the requirement pays"),
        payer: address("Wallet that would pay"),
        destinationTag: z
          .number()
          .int()
          .optional()
          .describe(
            "Destination tag the requirement states (extra.destinationTag), 0 to 4294967295.",
          ),
      }),
      async (i) => unwrap(await data.x402Preflight(strip(i))),
    ),
    define(
      "xrpl_domain_eligibility",
      "Eligibility of an account in a permissioned domain, to decide whether to trade in it or send to it. Carried by dex_verdict, credential_verdict, matched_credential and credentials, as the API sends them. Read-only.",
      z.strictObject({
        domainId: z.string().describe("PermissionedDomain id: 64 hex characters."),
        account: address("Account to check, the subject of the credentials the domain accepts"),
      }),
      async (i) => unwrap(await data.domainEligibility(i.domainId, { account: i.account })),
    ),
    define(
      "xrpl_account_offers",
      "Open DEX offers of an XRPL account, to decide which to cancel or replace: which can still execute. Carried by each offer's funded_ratio, expired and the totals, as the API sends them; paginated with a marker. Read-only.",
      z.strictObject({
        address: address("Account whose open offers are read"),
        limit: ranged(OFFERS_LIMIT, "offers"),
        marker: z.string().optional().describe("Opaque page marker from a previous response."),
      }),
      async (i) => {
        const { address: account, ...query } = i;
        return unwrap(await data.accountOffers(account, strip(query)));
      },
    ),
    define(
      "xrpl_account_commitments",
      "Open obligations of an XRPL account, to decide whether it can be deleted or to weigh what it still owes. Carried by deletion_blockers, owner_reserve_xrp, escrows, payment_channels and checks, as the API sends them. Read-only.",
      z.strictObject({ address: address("Account") }),
      async (i) => unwrap(await data.accountCommitments(i.address)),
    ),
    define(
      "xrpl_metrics_pressure",
      "Buy or sell pressure of a pair's funded order book, to time a trade. Carried by score, band, bands and spread_bps; the score and band are the API's, passed through unchanged. Read-only.",
      z.strictObject({
        base: asset("Base asset of the pair"),
        quote: asset("Quote asset of the pair, different from base"),
      }),
      async (i) => unwrap(await data.metricsPressure(i)),
    ),
    define(
      "xrpl_metrics_peg",
      "How far a registry stablecoin trades from its peg on the XRPL DEX, to decide whether to settle in it. Carried by status, deviation_bps, routes and depth_at_peg_50; the status is the API's, passed through unchanged. Read-only.",
      z.strictObject({
        asset: asset("Stablecoin of the API's registry whose peg is measured"),
        against: asset(
          "USD stablecoin of the API's registry the asset is priced in; omit it for the API's peg default",
        ).optional(),
      }),
      async (i) => unwrap(await data.metricsPeg(strip(i))),
    ),
    define(
      "xrpl_metrics_fx_basis",
      "The EUR/USD rate implied on the XRPL DEX against the ECB reference rate. Carried by legs, basis_bps, reference_rate and warnings, as the API sends them. Read-only.",
      empty,
      async () => unwrap(await data.metricsFxBasis()),
    ),
    define(
      "xrpl_metrics_arbitrage",
      "Whether a pair's AMM pool and its order book are apart after fees: is there an executable gap? Carried by amm_to_clob, clob_to_amm and, when requested, triangles, as the API sends them. Read-only.",
      z.strictObject({
        base: asset("Base asset of the pair"),
        quote: asset("Quote asset of the pair, different from base"),
        includeTriangles: z
          .boolean()
          .optional()
          .describe(
            "true adds triangles, the cycles of the API's USD registry stablecoins via XRP; false or omitted leaves them out.",
          ),
      }),
      async (i) => unwrap(await data.metricsArbitrage(strip(i))),
    ),
    define(
      "xrpl_metrics_liquidity_stress",
      "How stressed a registry stablecoin's liquidity is against its peg default, to size exposure to it. Carried by score, band and components; the score and band are the API's, passed through unchanged. Read-only.",
      z.strictObject({
        asset: asset("Stablecoin of the API's registry whose liquidity stress is measured"),
      }),
      async (i) => unwrap(await data.metricsLiquidityStress(i)),
    ),
    define(
      "xrpl_metrics_network",
      "Whether the XRP Ledger is under unusual fee pressure now, to decide whether to wait or accept fee escalation before a fee-sensitive submission, and how much XRP the ledger is destroying. Carried by fee.escalated, fee.open_ledger_fee_multiplier, fee.queue_fill_ratio, fee.ledger_fill_ratio, fee_regime, burn.burned_xrp and burn.burned_xrp_per_hour (burn.close_time_error_ratio is their precision), baseline and reasons; the regime and reasons are the API's, passed through unchanged. It gives no fee to set on a transaction: xrpl_fee does. Read-only.",
      z.strictObject({ window: windowOf(METRIC_WINDOWS, "the figures cover") }),
      async (i) => unwrap(await data.metricsNetwork(strip(i))),
    ),
    define(
      "xrpl_metrics_network_history",
      "On which days XRP Ledger fees escalated and how much XRP was burned per day, for cost planning and timing. Carried by day_columns, which name the cells of each row, and days (burned_xrp, escalated_slot_ratio, coverage points and per-day reasons), as the API sends them. Not for live signals: xrpl_metrics_network gives them. Read-only.",
      z.strictObject({ window: windowOf(NETWORK_HISTORY_WINDOWS, "the daily rows cover") }),
      async (i) => unwrap(await data.metricsNetworkHistory(strip(i))),
    ),
    define(
      "xrpl_metrics_amm_flow",
      "Liquidity flows and LP yield of an AMM pool over a window, to decide whether to provide, keep or withdraw liquidity, and whether the pool is being drained. Carried by flows (liquidity against trades), yield.lp_vs_hold_pct, yield.impermanent_loss_pct, yield.lp_token_growth_pct, drain.band, reserves, lp_supply and trading_fee_pct; the band is the API's, passed through unchanged, and every band is a result, never an error. Not for the current reserves or price (xrpl_amm) or the cost of a trade (xrpl_slippage). Read-only.",
      z.strictObject({
        a: asset("First asset of the pool"),
        b: asset("Second asset of the pool"),
        window: windowOf(METRIC_WINDOWS, "the flows cover"),
      }),
      async (i) => unwrap(await data.metricsAmmFlow(strip(i))),
    ),
    define(
      "xrpl_metrics_book_trend",
      "Spread and depth of a pair's order book by UTC hour over a window, to decide when to trade it: the hours with a tighter spread and a deeper book. Carried by bucket_columns and buckets, profile_columns and hourly_profile, and reasons (not_tracked when the API does not track the pair), as the API sends them. Not for the book now: xrpl_orderbook gives it. Read-only.",
      z.strictObject({
        base: asset("Base asset of the pair"),
        quote: asset("Quote asset of the pair"),
        window: windowOf(TREND_WINDOWS, "the trend covers"),
        figures: z
          .array(z.enum(BOOK_FIGURES))
          .optional()
          .describe(
            `Figures to return: distinct names from ${BOOK_FIGURES.join(", ")}; omit it for the API default.`,
          ),
      }),
      async (i) => unwrap(await data.metricsBookTrend(strip(i))),
    ),
    define(
      "xrpl_credits_status",
      "Prepaid credit status of this process: whether a credit token is configured, the last known balance per denomination (null before any credit-paid response or credit summary) and the amount spent on top-ups. Sends no request and never returns the token. Read-only.",
      empty,
      async () => ({
        hasToken: kit.credits.hasToken(),
        balance: kit.credits.lastKnownBalance(),
        topupSpent: kit.credits.topupSpent(),
      }),
    ),
    define(
      "xrpl_credits_summary",
      "Prepaid credit summary of the configured credit token, to decide whether and when to top up. Carried by pockets (units left per denomination), lots (each with its expires_at and lot_state), usage (units and calls per day and route), usage_truncated and usage_complete_from; units are consumption units, not money amounts. The read is free and needs the credit token (CRIPTON_CREDITS_TOKEN); it has a small daily read quota per wallet; when spent, rate-limited until 00:00 UTC. Never pays and never returns the token; xrpl_credits_status gives the last known balance without a request. Read-only.",
      empty,
      async () => unwrap(await kit.credits.summary()),
    ),
    ...submitTool(kit),
  ];
}
