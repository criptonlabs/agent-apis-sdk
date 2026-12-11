import { type CliReveal, CriptonValidationError } from "@criptonlabs/agent-apis-core";
import {
  bundlesCommand,
  optionNumber,
  optionText,
  submissionExitCode,
  withoutUndefined,
  type CliCommand,
} from "@criptonlabs/agent-apis-core/cli";
import type { XrplAgentKit } from "../../index.js";
import type { XrplSubmission } from "../../domain/submission.js";
import { startXrplMcpServerWithKit } from "../mcp/server.js";
import { submitWithSendLimits } from "../tools/registry.js";

type Args = Parameters<CliCommand["run"]>[0];

function required(args: Args, name: string): string {
  const value = optionText(args, name);
  if (value === undefined) {
    throw new CriptonValidationError(name, `--${name} is required`);
  }
  return value;
}

function positional(args: Args, field: string): string {
  const value = args.positionals[0];
  if (value === undefined) {
    throw new CriptonValidationError(field, `${field} is required`);
  }
  return value;
}

/** A boolean flag: `true` when given, absent otherwise so the API default applies. */
function flag(args: Args, name: string): true | undefined {
  return args.values[name] === true ? true : undefined;
}

function depthNum(args: Args): number | undefined {
  const value = optionText(args, "depth");
  if (value !== undefined && !/^[0-9]+$/.test(value)) {
    throw new CriptonValidationError(
      "depth",
      "depth must be a positive integer no larger than 9007199254740991",
    );
  }
  return value === undefined ? undefined : Number(value);
}

const str = { type: "string" } as const;

const TOKEN_NOTICE = "Store this credit token in CRIPTON_CREDITS_TOKEN now: it is not shown again.";

/** The spend opt-in and the per-process limits, in every spending command's help. */
const SPEND_NOTE = `Spending opt-in:
  - Runs only with CRIPTON_CLI_ALLOW_SPEND=1 in the environment; otherwise it is
    refused before anything is sent or signed.
  - Spend limits and budgets last per process: separate runs do not share them.
`;

const TOPUP_HELP = `Usage: agent-apis-xrpl topup <bundle> --max <amount> [--json]

Buys one prepaid credit bundle with the XRPL wallet (RLUSD) and prints the new
credit token once. Needs CRIPTON_XRPL_PAYER_SEED. Bundle ids and prices come
from the API's credits offer at run time; none is fixed in the kit.
List the bundle ids on sale with: agent-apis-xrpl bundles
RLUSD pays the bundles priced in USD.

Purchase limits:
  - --max <amount> is mandatory: the most this purchase may pay, decimal string.
    A bundle priced above it is refused before anything is signed.
  - maxPerCall (CRIPTON_MAX_PER_CALL) and sessionBudget (CRIPTON_SESSION_BUDGET)
    never apply to purchases; they limit per-call payments only.
  - CRIPTON_TOPUP_MAX and CRIPTON_TOPUP_BUDGET configure only the Solana purchase
    tool; the XRPL kit ignores them (they must still be set together or not at all).
  - The credit token is shown once: store it in CRIPTON_CREDITS_TOKEN right away.
    An XRPL wallet cannot recover a lost credit token (no rotation on XRPL).
  - No tool buys credits in the XRPL kit; top-ups happen only through this
    command and the programmatic kit.credits.topup.

${SPEND_NOTE}`;

const CREDITS_HELP = `Usage: agent-apis-xrpl credits [--json]

Prints whether a credit token is configured (CRIPTON_CREDITS_TOKEN), the last
known balance per denomination and the amount spent on top-ups by this process.
Sends no request and never prints the token. A fresh process has balance null.
`;

const QUOTE_DEX_HELP = `Usage: agent-apis-xrpl quote-dex --base <asset> --quote <asset> --amount <amount> [--depth <n>] [--max-slippage <pct>] [--json]

Quotes buying --amount of the base asset on the XRPL DEX: filled amount,
average price, slippage and the venue with the lower estimated cost. Refuses above --max-slippage percent.

Assets: XRP or CODE.issuer, where CODE is a case-sensitive 3-character code or
a 40-hex code (RLUSD: 524C555344000000000000000000000000000000.rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De).
--depth is an integer from 1 to 9007199254740991; the API serves it in buckets
of 10, 50 or 100 levels per side, reported as depth_effective.
`;

const X402_PREFLIGHT_HELP = `Usage: agent-apis-xrpl x402-preflight --asset <currency> --amount <amount> --pay-to <address> --payer <address> [--issuer <address>] [--destination-tag <n>] [--json]

After a 402 from any x402 server and before signing: can --payer settle this
payment requirement to --pay-to? Prints the API's verdict (ok, warn or block),
blockers, warnings and readiness; a block verdict is data, with exit code 0.
A warn carrying payer_readiness_unknown is not a cleared payment. Runs only
when called: the kit never calls it on its own.

--asset: XRP, a case-sensitive 3-character code or a 40-hex code; the issuer
goes in --issuer (required unless the asset is XRP).
--amount: in drops for XRP, in token units for an issued asset.
`;

/** The options of `prepare-payment`, which `submit-payment` takes unchanged. */
const PAYMENT_OPTIONS = {
  from: str,
  to: str,
  asset: str,
  amount: str,
  "destination-tag": str,
  "source-asset": str,
  "send-max-tolerance": str,
  "fee-tier": str,
  "max-fee": str,
};

const PAYMENT_FLAGS =
  "--from --to --asset --amount [--destination-tag --source-asset --send-max-tolerance --fee-tier --max-fee]";

/** The payment intent of `prepare-payment` and `submit-payment`. */
function paymentIntent(args: Args): Parameters<XrplAgentKit["preparePayment"]>[0] {
  return withoutUndefined<Parameters<XrplAgentKit["preparePayment"]>[0]>({
    source: required(args, "from"),
    destination: required(args, "to"),
    asset: required(args, "asset"),
    amount: required(args, "amount"),
    destinationTag: optionNumber(args, "destination-tag"),
    sourceAsset: optionText(args, "source-asset"),
    sendMaxTolerancePct: optionText(args, "send-max-tolerance"),
    feeTier: optionText(args, "fee-tier"),
    maxFeeDrops: optionText(args, "max-fee"),
  });
}

const SUBMIT_HELP = `Usage: agent-apis-xrpl submit-payment ${PAYMENT_FLAGS} [--json]

Signs and submits a payment from the wallet (CRIPTON_XRPL_PAYER_SEED) within the
send limits CRIPTON_XRPL_SEND_MAX and CRIPTON_XRPL_SEND_BUDGET. The fee is capped
by CRIPTON_XRPL_SEND_MAX_FEE_DROPS, and CRIPTON_XRPL_SEND_DESTINATIONS, when set,
lists the only destinations allowed.

${SPEND_NOTE}`;

/** `submit-payment`, only when both send variables are present; limits are read when it runs. */
function submitCommand(
  kitFactory: (env: NodeJS.ProcessEnv) => XrplAgentKit,
  submit: boolean,
): CliCommand[] {
  if (!submit) return [];
  return [
    {
      name: "submit-payment",
      description: `Sign and submit a payment from the wallet within the send limits: ${PAYMENT_FLAGS}`,
      help: SUBMIT_HELP,
      spends: true,
      options: PAYMENT_OPTIONS,
      exitCodeOf: (result) => submissionExitCode((result as XrplSubmission).status),
      async run(args, env) {
        return submitWithSendLimits(kitFactory(env), paymentIntent(args));
      },
    },
  ];
}

export function xrplCommands(
  kitFactory: (env: NodeJS.ProcessEnv) => XrplAgentKit,
  options: { submit?: boolean } = {},
): CliCommand[] {
  return [
    {
      name: "mcp",
      description: "Start the stdio MCP server",
      async run(_args, env) {
        await startXrplMcpServerWithKit(kitFactory(env));
        // The server owns stdout from now on; never resolve so no result is printed to it.
        return new Promise<never>(() => {});
      },
    },
    {
      name: "fee",
      description: "Current transaction fee tiers and congestion",
      async run(_args, env) {
        return (await kitFactory(env).data.fee()).data;
      },
    },
    {
      name: "account",
      description: "Account summary: account <address>",
      positionals: 1,
      async run(args, env) {
        return (await kitFactory(env).data.accountSummary(positional(args, "address"))).data;
      },
    },
    {
      name: "token",
      description: "Issued token data: token <asset>",
      positionals: 1,
      async run(args, env) {
        return (await kitFactory(env).data.token(positional(args, "asset"))).data;
      },
    },
    {
      name: "readiness",
      description:
        "Payment readiness: --from --to [--asset --amount --destination-tag --credentials <id[,id...]>]",
      options: {
        from: str,
        to: str,
        asset: str,
        amount: str,
        "destination-tag": str,
        credentials: str,
      },
      async run(args, env) {
        const query = withoutUndefined<Parameters<XrplAgentKit["data"]["paymentReadiness"]>[0]>({
          source: required(args, "from"),
          destination: required(args, "to"),
          asset: optionText(args, "asset"),
          amount: optionText(args, "amount"),
          destinationTag: optionNumber(args, "destination-tag"),
          credentials: optionText(args, "credentials")?.split(","),
        });
        return (await kitFactory(env).data.paymentReadiness(query)).data;
      },
    },
    {
      name: "prepare-payment",
      description: `Prepare an unsigned payment: ${PAYMENT_FLAGS}`,
      options: PAYMENT_OPTIONS,
      async run(args, env) {
        return kitFactory(env).preparePayment(paymentIntent(args));
      },
    },
    {
      name: "quote-dex",
      description: "DEX quote: --base --quote --amount [--depth --max-slippage]",
      help: QUOTE_DEX_HELP,
      options: { base: str, quote: str, amount: str, depth: str, "max-slippage": str },
      async run(args, env) {
        const input = withoutUndefined<Parameters<XrplAgentKit["dexQuote"]>[0]>({
          base: required(args, "base"),
          quote: required(args, "quote"),
          amount: required(args, "amount"),
          depth: depthNum(args),
          maxSlippagePct: optionText(args, "max-slippage"),
        });
        return kitFactory(env).dexQuote(input);
      },
    },
    {
      name: "address-kind",
      description: "Address kind and payment hints: address-kind <address>",
      positionals: 1,
      async run(args, env) {
        return (await kitFactory(env).data.addressKind(positional(args, "address"))).data;
      },
    },
    {
      name: "stablecoin",
      description: "Stablecoin check of an issued token: stablecoin <asset>",
      positionals: 1,
      async run(args, env) {
        return (await kitFactory(env).data.stablecoin(positional(args, "asset"))).data;
      },
    },
    {
      name: "mpt",
      description: "MPT issuance: mpt <mpt_issuance_id>",
      positionals: 1,
      async run(args, env) {
        return (await kitFactory(env).data.mpt(positional(args, "mptIssuanceId"))).data;
      },
    },
    {
      name: "payment-verify",
      description:
        "Verify a settled payment: --hash --destination --asset --amount [--destination-tag --source --last-ledger-sequence]",
      options: {
        hash: str,
        destination: str,
        asset: str,
        amount: str,
        "destination-tag": str,
        source: str,
        "last-ledger-sequence": str,
      },
      async run(args, env) {
        const query = withoutUndefined<Parameters<XrplAgentKit["data"]["paymentVerify"]>[0]>({
          hash: required(args, "hash"),
          destination: required(args, "destination"),
          asset: required(args, "asset"),
          amount: required(args, "amount"),
          destinationTag: optionNumber(args, "destination-tag"),
          source: optionText(args, "source"),
          lastLedgerSequence: optionNumber(args, "last-ledger-sequence"),
        });
        return (await kitFactory(env).data.paymentVerify(query)).data;
      },
    },
    {
      name: "x402-preflight",
      description:
        "x402 preflight of a payment requirement: --asset --amount --pay-to --payer [--issuer --destination-tag]",
      help: X402_PREFLIGHT_HELP,
      options: {
        asset: str,
        amount: str,
        "pay-to": str,
        payer: str,
        issuer: str,
        "destination-tag": str,
      },
      async run(args, env) {
        const query = withoutUndefined<Parameters<XrplAgentKit["data"]["x402Preflight"]>[0]>({
          asset: required(args, "asset"),
          issuer: optionText(args, "issuer"),
          amount: required(args, "amount"),
          payTo: required(args, "pay-to"),
          payer: required(args, "payer"),
          destinationTag: optionNumber(args, "destination-tag"),
        });
        return (await kitFactory(env).data.x402Preflight(query)).data;
      },
    },
    {
      name: "domain-eligibility",
      description: "Permissioned domain eligibility: domain-eligibility <domain_id> --account",
      positionals: 1,
      options: { account: str },
      async run(args, env) {
        const domainId = positional(args, "domainId");
        const account = required(args, "account");
        return (await kitFactory(env).data.domainEligibility(domainId, { account })).data;
      },
    },
    {
      name: "account-offers",
      description: "Open DEX offers: account-offers <address> [--limit --marker]",
      positionals: 1,
      options: { limit: str, marker: str },
      async run(args, env) {
        const query = withoutUndefined<
          NonNullable<Parameters<XrplAgentKit["data"]["accountOffers"]>[1]>
        >({
          limit: optionNumber(args, "limit"),
          marker: optionText(args, "marker"),
        });
        return (await kitFactory(env).data.accountOffers(positional(args, "address"), query)).data;
      },
    },
    {
      name: "account-commitments",
      description: "Open obligations and deletion blockers: account-commitments <address>",
      positionals: 1,
      async run(args, env) {
        return (await kitFactory(env).data.accountCommitments(positional(args, "address"))).data;
      },
    },
    {
      name: "metrics-pressure",
      description: "Order book pressure of a pair: --base --quote",
      options: { base: str, quote: str },
      async run(args, env) {
        const query = { base: required(args, "base"), quote: required(args, "quote") };
        return (await kitFactory(env).data.metricsPressure(query)).data;
      },
    },
    {
      name: "metrics-peg",
      description: "Peg of a registry stablecoin: --asset [--against]",
      options: { asset: str, against: str },
      async run(args, env) {
        const query = withoutUndefined<Parameters<XrplAgentKit["data"]["metricsPeg"]>[0]>({
          asset: required(args, "asset"),
          against: optionText(args, "against"),
        });
        return (await kitFactory(env).data.metricsPeg(query)).data;
      },
    },
    {
      name: "metrics-fx-basis",
      description: "EUR/USD rate implied on the DEX against the ECB reference",
      async run(_args, env) {
        return (await kitFactory(env).data.metricsFxBasis()).data;
      },
    },
    {
      name: "metrics-arbitrage",
      description: "AMM against order book gap of a pair: --base --quote [--include-triangles]",
      options: { base: str, quote: str, "include-triangles": { type: "boolean" } },
      async run(args, env) {
        const query = withoutUndefined<Parameters<XrplAgentKit["data"]["metricsArbitrage"]>[0]>({
          base: required(args, "base"),
          quote: required(args, "quote"),
          includeTriangles: flag(args, "include-triangles"),
        });
        return (await kitFactory(env).data.metricsArbitrage(query)).data;
      },
    },
    {
      name: "metrics-liquidity-stress",
      description: "Liquidity stress of a registry stablecoin: --asset",
      options: { asset: str },
      async run(args, env) {
        const query = { asset: required(args, "asset") };
        return (await kitFactory(env).data.metricsLiquidityStress(query)).data;
      },
    },
    {
      name: "metrics-network",
      description: "Fee pressure and XRP burn of the ledger (no fee to set; see fee): [--window]",
      options: { window: str },
      async run(args, env) {
        const query = withoutUndefined<
          NonNullable<Parameters<XrplAgentKit["data"]["metricsNetwork"]>[0]>
        >({ window: optionText(args, "window") });
        return (await kitFactory(env).data.metricsNetwork(query)).data;
      },
    },
    {
      name: "metrics-network-history",
      description: "Daily fee escalation and XRP burn of the ledger: [--window]",
      options: { window: str },
      async run(args, env) {
        const query = withoutUndefined<
          NonNullable<Parameters<XrplAgentKit["data"]["metricsNetworkHistory"]>[0]>
        >({ window: optionText(args, "window") });
        return (await kitFactory(env).data.metricsNetworkHistory(query)).data;
      },
    },
    {
      name: "metrics-amm-flow",
      description: "Liquidity flows, LP yield and drain band of an AMM pool: --a --b [--window]",
      options: { a: str, b: str, window: str },
      async run(args, env) {
        const query = withoutUndefined<Parameters<XrplAgentKit["data"]["metricsAmmFlow"]>[0]>({
          a: required(args, "a"),
          b: required(args, "b"),
          window: optionText(args, "window"),
        });
        return (await kitFactory(env).data.metricsAmmFlow(query)).data;
      },
    },
    {
      name: "metrics-book-trend",
      description:
        "Spread and depth of a pair's order book by UTC hour: --base --quote [--window --figures <name[,name...]>]",
      options: { base: str, quote: str, window: str, figures: str },
      async run(args, env) {
        const query = withoutUndefined<Parameters<XrplAgentKit["data"]["metricsBookTrend"]>[0]>({
          base: required(args, "base"),
          quote: required(args, "quote"),
          window: optionText(args, "window"),
          figures: optionText(args, "figures")?.split(","),
        });
        return (await kitFactory(env).data.metricsBookTrend(query)).data;
      },
    },
    bundlesCommand("agent-apis-xrpl", kitFactory),
    {
      name: "topup",
      description: "Buy a prepaid credit bundle: topup <bundle> --max <amount>",
      help: TOPUP_HELP,
      spends: true,
      positionals: 1,
      options: { max: str },
      async run(args, env): Promise<CliReveal> {
        const bundle = positional(args, "bundle");
        const maxAmount = required(args, "max");
        const result = await kitFactory(env).credits.topup({ bundle, maxAmount });
        const { token, wallet, denomination, balance, lotExpiresAt, pending, receipt } = result;
        return {
          reveal: {
            bundle: result.bundle,
            token,
            wallet,
            denomination,
            balance,
            lotExpiresAt,
            pending,
            receipt,
          },
          notice: TOKEN_NOTICE,
        };
      },
    },
    {
      name: "credits",
      description: "Credit status: whether a token is configured, last known balance, top-up spend",
      help: CREDITS_HELP,
      async run(_args, env) {
        const { credits } = kitFactory(env);
        return {
          hasToken: credits.hasToken(),
          balance: credits.lastKnownBalance(),
          topupSpent: credits.topupSpent(),
        };
      },
    },
    {
      name: "credits-summary",
      description:
        "Credit summary of CRIPTON_CREDITS_TOKEN: units left, lots and recent use (free; a small daily read quota per wallet; when spent, rate-limited until 00:00 UTC; never pays)",
      async run(_args, env) {
        return (await kitFactory(env).credits.summary()).data;
      },
    },
    ...submitCommand(kitFactory, options.submit === true),
  ];
}
