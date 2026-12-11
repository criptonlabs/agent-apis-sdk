import { type CliReveal, CriptonValidationError } from "@criptonlabs/agent-apis-core";
import {
  bundlesCommand,
  optionNumber,
  optionText,
  submissionExitCode,
  withoutUndefined,
  type CliCommand,
} from "@criptonlabs/agent-apis-core/cli";
import type { SolanaAgentKit, SolanaSubmission, TransferIntent } from "../../index.js";
import { solanaMcpOptions, startSolanaMcpServerWithKit } from "../mcp/server.js";
import { submitWithSendLimits } from "../tools/registry.js";

type Args = Parameters<CliCommand["run"]>[0];

function required(args: Args, name: string): string {
  const value = args.values[name];
  if (typeof value !== "string") {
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

function transferIntent(args: Args): TransferIntent {
  return {
    source: required(args, "from"),
    destination: required(args, "to"),
    mint: required(args, "mint"),
    amount: required(args, "amount"),
  };
}

const str = { type: "string" } as const;
const transferOptions = { from: str, to: str, mint: str, amount: str };

const TOKEN_NOTICE = "Store this credit token in CRIPTON_CREDITS_TOKEN now: it is not shown again.";

/** The spend opt-in and the per-process limits, in every spending command's help. */
const SPEND_NOTE = `Spending opt-in:
  - Runs only with CRIPTON_CLI_ALLOW_SPEND=1 in the environment; otherwise it is
    refused before anything is sent or signed.
  - Spend limits and budgets last per process: separate runs do not share them.
`;

const TOPUP_HELP = `Usage: agent-apis-solana topup <bundle> --max <amount> [--json]

Buys one prepaid credit bundle with the Solana wallet (CRIPTON_SOLANA_PAYER_KEY)
in its configured asset (CRIPTON_SOLANA_PAY_ASSET: USDC pays the bundles priced
in USD, EURC the bundles priced in EUR) and prints the new credit token once.
Bundle ids and prices come from the API's credits offer at run time; none is
fixed in the kit.
List the bundle ids on sale with: agent-apis-solana bundles

Purchase limits:
  - --max <amount> is mandatory: the most this purchase may pay, decimal string.
    A bundle priced above it is refused before anything is signed.
  - maxPerCall (CRIPTON_MAX_PER_CALL) and sessionBudget (CRIPTON_SESSION_BUDGET)
    never apply to purchases; they limit per-call payments only.
  - CRIPTON_TOPUP_BUDGET (set together with CRIPTON_TOPUP_MAX) caps the total of
    this process's purchases.
  - The credit token is shown once: store it in CRIPTON_CREDITS_TOKEN right away.
    A Solana wallet recovers its credits with agent-apis-solana rotate-token,
    which revokes the wallet's earlier tokens.
  - The MCP tool solana_credits_topup exists only with CRIPTON_TIER=pro,
    CRIPTON_SOLANA_PAYER_KEY, CRIPTON_TOPUP_MAX (its per-purchase maximum) and
    CRIPTON_TOPUP_BUDGET (its per-process budget). It keeps the bought token in
    process memory and never shows it to the model; with CRIPTON_CREDITS_TOKEN
    set, it keeps using that token and does not keep the bought one.
  - Its result reports tokenKept: true when the bought token became the
    process's token. When tokenKept is false (a token was already configured,
    or the bought token could not be kept), the purchase still happened:
    agent-apis-solana rotate-token gives the wallet a token for its credits and
    revokes the wallet's earlier tokens.

${SPEND_NOTE}`;

const ROTATE_TOKEN_HELP = `Usage: agent-apis-solana rotate-token [--json]

Issues a new credit token for the Solana wallet (CRIPTON_SOLANA_PAYER_KEY) with a
Sign-In-With-X proof and prints it once; the API revokes every earlier token of
the wallet. Use it to recover the wallet's credits when its token is lost. It
never debits credits; a wallet without credits gets credits-required. Needs the
optional peer @x402/extensions. Store the new token in CRIPTON_CREDITS_TOKEN
right away: it is not shown again.
`;

const CREDITS_HELP = `Usage: agent-apis-solana credits [--json]

Prints whether a credit token is configured (CRIPTON_CREDITS_TOKEN), whether SIWX
spending is on (CRIPTON_SOLANA_SIWX), the last known balance per denomination and
the amount spent on top-ups by this process. Sends no request and never prints
the token. A fresh process has balance null.
`;

const X402_PREFLIGHT_HELP = `Usage: agent-apis-solana x402-preflight --asset <mint> --amount <base units> --pay-to <address> --payer <address> [--json]

After a 402 from any x402 server and before signing: can --payer settle this
payment requirement to --pay-to? Prints the API's preflight verdict (ok, warn
or block), blockers, warnings and readiness; a block verdict is data, with
exit code 0. A warn carrying payer_readiness_unknown is not a cleared payment.
Runs only when called: the kit never calls it on its own.

--asset: the mint of the requirement (SOL is not a mint).
--amount: in the mint's base units (digits only, not a decimal), exactly as
the requirement states it.
`;

const SUBMIT_HELP = `Usage: agent-apis-solana submit-transfer --from <address> --to <address> --mint <SOL|mint> --amount <amount> [--json]

Signs and sends a transfer from the wallet (CRIPTON_SOLANA_PAYER_KEY) within the
send limits CRIPTON_SOLANA_SEND_MAX and CRIPTON_SOLANA_SEND_BUDGET.
CRIPTON_SOLANA_SEND_DESTINATIONS, when set, lists the only destinations allowed.

${SPEND_NOTE}`;

/**
 * `submit-transfer`, only when both send variables are present, with the options of
 * `prepare-transfer`; the limits are read when it runs.
 */
function submitCommand(
  kitFactory: (env: NodeJS.ProcessEnv) => SolanaAgentKit,
  submit: boolean,
): CliCommand[] {
  if (!submit) return [];
  return [
    {
      name: "submit-transfer",
      description:
        "Sign and send a transfer from the wallet within the send limits: --from --to --mint --amount",
      help: SUBMIT_HELP,
      spends: true,
      options: transferOptions,
      exitCodeOf: (result) => submissionExitCode((result as SolanaSubmission).status),
      async run(args, env) {
        return submitWithSendLimits(kitFactory(env), transferIntent(args));
      },
    },
  ];
}

export function solanaCommands(
  kitFactory: (env: NodeJS.ProcessEnv) => SolanaAgentKit,
  options: { submit?: boolean } = {},
): CliCommand[] {
  return [
    {
      name: "mcp",
      description: "Start the stdio MCP server",
      async run(_args, env) {
        await startSolanaMcpServerWithKit(kitFactory(env), solanaMcpOptions(env));
        // The server owns stdout from now on; never resolve so no result is printed to it.
        return new Promise<never>(() => {});
      },
    },
    {
      name: "slot",
      description: "Latest Solana slot and block time",
      async run(_args, env) {
        return (await kitFactory(env).data.latestSlot()).data;
      },
    },
    {
      name: "health",
      description: "Solana network health summary",
      async run(_args, env) {
        return (await kitFactory(env).data.health()).data;
      },
    },
    {
      name: "token",
      description: "SPL token mint data: token <mint>",
      positionals: 1,
      async run(args, env) {
        return (await kitFactory(env).data.token(positional(args, "mint"))).data;
      },
    },
    {
      name: "readiness",
      description: "Transfer readiness: --from --to --mint --amount",
      options: transferOptions,
      async run(args, env) {
        return (await kitFactory(env).data.transferReadiness(transferIntent(args))).data;
      },
    },
    {
      name: "prepare-transfer",
      description: "Prepare an unsigned transfer description: --from --to --mint --amount",
      options: transferOptions,
      async run(args, env) {
        return kitFactory(env).prepareTransfer(transferIntent(args));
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
      description: "Stablecoin check of a mint: stablecoin <mint>",
      positionals: 1,
      async run(args, env) {
        return (await kitFactory(env).data.stablecoin(positional(args, "mint"))).data;
      },
    },
    {
      name: "payment-verify",
      description:
        "Verify a settled payment: --signature --recipient --mint --amount [--reference --source]",
      options: {
        signature: str,
        recipient: str,
        mint: str,
        amount: str,
        reference: str,
        source: str,
      },
      async run(args, env) {
        const query = withoutUndefined<Parameters<SolanaAgentKit["data"]["paymentVerify"]>[0]>({
          signature: required(args, "signature"),
          recipient: required(args, "recipient"),
          mint: required(args, "mint"),
          amount: required(args, "amount"),
          reference: optionText(args, "reference"),
          source: optionText(args, "source"),
        });
        return (await kitFactory(env).data.paymentVerify(query)).data;
      },
    },
    {
      name: "fee-readiness",
      description:
        "Fee readiness of a fee payer: fee-readiness <address> [--transaction-count --signatures]",
      positionals: 1,
      options: { "transaction-count": str, signatures: str },
      async run(args, env) {
        const query = withoutUndefined<
          NonNullable<Parameters<SolanaAgentKit["data"]["feeReadiness"]>[1]>
        >({
          transactionCount: optionNumber(args, "transaction-count"),
          signatures: optionNumber(args, "signatures"),
        });
        return (await kitFactory(env).data.feeReadiness(positional(args, "address"), query)).data;
      },
    },
    {
      name: "token-hygiene",
      description: "Token account hygiene of a wallet: token-hygiene <address>",
      positionals: 1,
      async run(args, env) {
        return (await kitFactory(env).data.tokenHygiene(positional(args, "address"))).data;
      },
    },
    {
      name: "x402-preflight",
      description: "x402 preflight of a payment requirement: --asset --amount --pay-to --payer",
      help: X402_PREFLIGHT_HELP,
      options: { asset: str, amount: str, "pay-to": str, payer: str },
      async run(args, env) {
        const query = {
          asset: required(args, "asset"),
          amount: required(args, "amount"),
          payTo: required(args, "pay-to"),
          payer: required(args, "payer"),
        };
        return (await kitFactory(env).data.x402Preflight(query)).data;
      },
    },
    {
      name: "transaction-expiry",
      description:
        "Whether a sent transaction landed, can still land or must be signed again: --signature --blockhash [--last-valid-block-height]",
      options: { signature: str, blockhash: str, "last-valid-block-height": str },
      async run(args, env) {
        const query = withoutUndefined<Parameters<SolanaAgentKit["data"]["transactionExpiry"]>[0]>({
          signature: required(args, "signature"),
          blockhash: required(args, "blockhash"),
          lastValidBlockHeight: optionNumber(args, "last-valid-block-height"),
        });
        return (await kitFactory(env).data.transactionExpiry(query)).data;
      },
    },
    {
      name: "metrics-fee-regime",
      description: "Load, slot rate and fee regimes of Solana (no fee value; see fee-readiness)",
      async run(_args, env) {
        return (await kitFactory(env).data.metricsFeeRegime()).data;
      },
    },
    {
      name: "metrics-stablecoin-supply",
      description: "Net mint or burn of a registry stablecoin over a window: --mint [--window]",
      options: { mint: str, window: str },
      async run(args, env) {
        const query = withoutUndefined<
          Parameters<SolanaAgentKit["data"]["metricsStablecoinSupply"]>[0]
        >({ mint: required(args, "mint"), window: optionText(args, "window") });
        return (await kitFactory(env).data.metricsStablecoinSupply(query)).data;
      },
    },
    bundlesCommand("agent-apis-solana", kitFactory),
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
      name: "rotate-token",
      description: "Issue a new credit token for the wallet (revokes its earlier tokens)",
      help: ROTATE_TOKEN_HELP,
      async run(_args, env): Promise<CliReveal> {
        const { token } = await kitFactory(env).credits.rotateToken();
        return { reveal: { token }, notice: TOKEN_NOTICE };
      },
    },
    {
      name: "credits",
      description:
        "Credit status: whether a token is configured, SIWX spending, last known balance, top-up spend",
      help: CREDITS_HELP,
      async run(_args, env) {
        const { credits } = kitFactory(env);
        return {
          hasToken: credits.hasToken(),
          siwxEnabled: credits.siwxEnabled(),
          balance: credits.lastKnownBalance(),
          topupSpent: credits.topupSpent(),
        };
      },
    },
    {
      name: "credits-summary",
      description:
        "Credit summary with CRIPTON_CREDITS_TOKEN or a SIWX proof of the wallet: units left, lots and recent use (free; a small daily read quota per wallet; when spent, rate-limited until 00:00 UTC; never pays)",
      async run(_args, env) {
        return (await kitFactory(env).credits.summary()).data;
      },
    },
    ...submitCommand(kitFactory, options.submit === true),
  ];
}
