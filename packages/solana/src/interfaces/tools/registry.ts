import {
  CriptonPaymentError,
  CriptonValidationError,
  SIGNING_ANNOTATIONS,
  type KitResponse,
  type ToolDefinition,
} from "@criptonlabs/agent-apis-core";
import { z } from "zod";
import type { SolanaAgentKit } from "../../index.js";
import type { TransferIntent } from "../../domain/prepared-transfer.js";
import type { SolanaSubmission } from "../../domain/submission.js";
import { METRIC_WINDOWS, assertMint } from "../../domain/validation.js";

const ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
} as const;

/** The purchase tool spends funds and each call buys again. */
const PURCHASE_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: true,
} as const;

const address = (what: string) =>
  z.string().describe(`${what}: a base58 Solana address (32 bytes once decoded).`);
const transferMint = z
  .string()
  .describe('Asset to send: a base58 SPL mint address or "SOL" for native SOL.');
const amount = (what: string) => z.string().describe(`${what}: a decimal string, never a float.`);
const count = (min: number, max: number, what: string) =>
  z
    .number()
    .int()
    .min(min)
    .max(max)
    .optional()
    .describe(`${what}, ${min} to ${max} (API default 1).`);
const RUNS_ON_REQUEST = "Runs only when called: the kit never calls it on its own.";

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

const empty = z.strictObject({});

const transfer = z.strictObject({
  source: address("Sending wallet"),
  destination: address("Receiving wallet"),
  mint: transferMint,
  amount: amount("Amount to send in the asset's units"),
});

const purchase = z.strictObject({
  bundle: z
    .string()
    .describe(
      "Credit bundle id, as listed in the API's prepaid credits offer (details.prepaidOffer.bundles[].id of a payment-disabled or credits-required error) or in GET /v1/pro/requirements.",
    ),
});

/**
 * Makes the bought token the kit's token when none is configured; false when one is configured or
 * the kit refuses it. The refusal is dropped, never raised: the purchase has settled.
 */
function keepToken(kit: SolanaAgentKit, token: string): boolean {
  if (kit.credits.hasToken()) return false;
  try {
    kit.credits.adoptToken(token);
    return true;
  } catch {
    return false;
  }
}

/**
 * Buys one credit bundle within the configured per-purchase maximum and the kit's top-up budget,
 * keeps the bought token in the kit's memory only when none is configured, and
 * returns the purchase without the token, with `tokenKept`.
 */
function purchaseTool(kit: SolanaAgentKit, maxAmount: string): ToolDefinition<unknown, unknown> {
  return {
    name: "solana_credits_topup",
    description:
      "Buys one prepaid credit bundle with the configured Solana wallet, paying at most the operator's per-purchase maximum and never more than the process's top-up budget. Each call is a new purchase. The bought credit token is never returned: when no token is configured it is kept in this process for later paid calls; when one is configured, that one stays in use. Returns the bundle, wallet, denomination, balance, lot expiry, pending flag, payment receipt and tokenKept (true when the bought token became this process's token). With tokenKept false the purchase still happened; the CLI rotate-token gives the wallet a token for its credits. A payment-settlement-failed error with details.eventId means the API could not confirm the purchase: it may still settle and its amount already counts toward the top-up budget, so do not buy it again; once the API reconciles the payment, the credits belong to the wallet and the CLI rotate-token gives it a token for them.",
    inputSchema: purchase,
    annotations: PURCHASE_ANNOTATIONS,
    run: async (input) => {
      const { bundle } = purchase.parse(input);
      const result = await kit.credits.topup({ bundle, maxAmount });
      const tokenKept = keepToken(kit, result.token);
      const { wallet, denomination, balance, lotExpiresAt, pending, receipt } = result;
      return {
        bundle: result.bundle,
        wallet,
        denomination,
        balance,
        lotExpiresAt,
        pending,
        receipt,
        tokenKept,
      };
    },
  };
}

/** `solana_credits_topup` when `topup` is given and the kit has tier pro, a wallet and a top-up budget. */
function purchaseTools(
  kit: SolanaAgentKit,
  topup: { maxAmount: string } | undefined,
): ToolDefinition<unknown, unknown>[] {
  if (topup === undefined || !kit.credits.topupReady()) return [];
  return [purchaseTool(kit, topup.maxAmount)];
}

/**
 * The configured send maximum of `mint`, the mint and the listed keys compared through the asset key
 * (`SOL` or a base58 mint); a mint without one is refused as the core ledger refuses
 * it, before any request.
 */
function sendMaxOf(max: Readonly<Record<string, string>>, mint: string): string {
  const key = assertMint("mint", mint);
  const listed = Object.entries(max).find(([entry]) => assertMint("send.max", entry) === key);
  if (listed === undefined) {
    throw new CriptonPaymentError("payment-over-cap", [], { reason: "asset_not_listed" });
  }
  return listed[1];
}

/**
 * Submits `intent` with the configured send maximum of its mint (the submit tool, command and
 * action): without ready send limits the wallet is refused first, then the listing, then the use
 * case.
 */
export function submitWithSendLimits(
  kit: SolanaAgentKit,
  intent: TransferIntent,
): Promise<SolanaSubmission> {
  if (!kit.send.ready()) {
    throw new CriptonValidationError("wallet", "A submission needs a configured wallet");
  }
  return kit.submitTransfer(intent, { maxAmount: sendMaxOf(kit.send.max(), intent.mint) });
}

/** `solana_submit_transfer`, listed only when the kit's send limits are ready. */
function submitTools(kit: SolanaAgentKit): ToolDefinition<unknown, unknown>[] {
  if (!kit.send.ready()) return [];
  return [
    {
      name: "solana_submit_transfer",
      description:
        "Signs and sends a SOL or SPL token transfer from the configured wallet (source must be its address): checks readiness again, builds the transfer itself, signs it once, sends it and waits for its outcome for at most 45 seconds from the call; a transfer not final by then is returned pending with its signature. Exists only with a wallet, CRIPTON_SOLANA_SEND_MAX and CRIPTON_SOLANA_SEND_BUDGET; an asset without a send maximum is never sent. Every outcome (confirmed, failed, expired, rejected, pending) is a result; pending: do not submit it again unless solana_transaction_expiry, asked with its signature, blockhash and lastValidBlockHeight, answers re_sign.",
      inputSchema: transfer,
      annotations: SIGNING_ANNOTATIONS,
      run: async (input) => submitWithSendLimits(kit, transfer.parse(input)),
    },
  ];
}

/**
 * The 17 Solana tools, plus `solana_credits_topup` only when `options.topup` is given and the kit
 * has tier pro, a wallet and a top-up budget, and `solana_submit_transfer` only when the kit has a
 * wallet and both send limits.
 */
export function createSolanaTools(
  kit: SolanaAgentKit,
  options?: { topup?: { maxAmount: string } },
): ToolDefinition<unknown, unknown>[] {
  return [...readTools(kit), ...purchaseTools(kit, options?.topup), ...submitTools(kit)];
}

function readTools(kit: SolanaAgentKit): ToolDefinition<unknown, unknown>[] {
  const { data } = kit;
  return [
    define(
      "solana_latest_slot",
      "Latest Solana slot: slot number and block time. Read-only.",
      empty,
      async () => unwrap(await data.latestSlot()),
    ),
    define(
      "solana_network_health",
      "Solana network health summary: status (up, down, unknown or unavailable), latest slot, probe latency and last probe time. Read-only.",
      empty,
      async () => unwrap(await data.health()),
    ),
    define(
      "solana_health_history",
      "Solana network health history over a time window: time buckets with samples, uptime percent and average latency. Read-only.",
      z.strictObject({
        window: z
          .enum(["1h", "24h", "7d"])
          .optional()
          .describe("Time window: 1h, 24h or 7d (API default when omitted)."),
      }),
      async (i) => unwrap(await data.healthHistory(strip(i))),
    ),
    define(
      "solana_token",
      "SPL token mint data: token program, decimals, supply in display units and supply_atomic in base units, mint and freeze authorities, extensions, transfer fee and the API's risk verdict (safe, warn or danger, the highest level matched; a heuristic, not a guarantee) with every matched reason code. Read-only.",
      z.strictObject({ mint: address("Token mint (SOL is not a mint)") }),
      async (i) => unwrap(await data.token(i.mint)),
    ),
    define(
      "solana_transfer_readiness",
      "Checks whether a SOL or SPL token transfer between two wallets can succeed (balance, token accounts, fees). Returns a verdict (ready, not_ready or unknown), reasons (blocking codes), warnings and checks_failed (token accounts that exist but cannot be decoded), with amount_atomic, transfer_fee_atomic and net_amount_atomic in base units. The verdict is not_ready on any reason, else unknown on any failed check, else ready. Read-only.",
      transfer,
      async (i) => unwrap(await data.transferReadiness(i)),
    ),
    define(
      "solana_prepare_transfer",
      "Builds an unsigned Solana transfer description (instructions, readiness and token account creation cost) after checking readiness. A not_ready verdict fails with transfer-not-ready (details.reasons, details.warnings); an unknown or any other verdict fails with transfer-readiness-unknown (also details.checksFailed). Returns the unsigned transfer description only; it never signs or sends a transaction. Read-only.",
      transfer,
      async (i) => kit.prepareTransfer(i),
    ),
    define(
      "solana_address_kind",
      "Kind of a Solana address, to decide whether a payment should go to it: a wallet, or a token account or program. Carried by kind, payment_hints and token_owner, as the API sends them. Read-only.",
      z.strictObject({ address: address("Address to classify") }),
      async (i) => unwrap(await data.addressKind(i.address)),
    ),
    define(
      "solana_stablecoin",
      "Whether a Solana mint is the canonical stablecoin it claims to be. Carried by canonical, posture_matches_registry and posture_differences, as the API sends them. Read-only.",
      z.strictObject({ mint: address("Mint to check (SOL is not a mint)") }),
      async (i) => unwrap(await data.stablecoin(i.mint)),
    ),
    define(
      "solana_payment_verify",
      `After a Solana payment settles: was the expected amount delivered to the recipient? Carried by verdict, delivered, excess and failure_code, as the API sends them; every verdict is a result, never an error. ${RUNS_ON_REQUEST} Read-only.`,
      z.strictObject({
        signature: z
          .string()
          .describe(
            "Transaction signature of the payment to verify: base58, 64 bytes once decoded.",
          ),
        recipient: address("Wallet the payment had to reach (not its token account)"),
        mint: z
          .string()
          .describe(
            'Asset the payment had to deliver: "SOL" for native SOL, or the mint address of the SPL Token or Token-2022 token.',
          ),
        amount: amount(
          "Amount the payment had to deliver, in the asset's units (not lamports or base units; at most 9 decimals for SOL)",
        ),
        reference: z
          .string()
          .optional()
          .describe(
            "Reference key the payment had to carry among its account keys (the Solana Pay marker); without it the reference is not compared.",
          ),
        source: address(
          "Wallet the payment had to be signed by; without it the sender is not compared",
        ).optional(),
      }),
      async (i) => unwrap(await data.paymentVerify(strip(i))),
    ),
    define(
      "solana_fee_readiness",
      "Whether a fee payer can pay the base fees of a number of transactions now. Carried by verdict, reasons and required_fee_sol; the verdict is the API's, passed through unchanged. Read-only.",
      z.strictObject({
        address: address("Fee-payer account"),
        transactionCount: count(1, 1000, "Number of transactions to pay for"),
        signatures: count(1, 10, "Signatures per transaction"),
      }),
      async (i) => {
        const { address: payer, ...query } = i;
        return unwrap(await data.feeReadiness(payer, strip(query)));
      },
    ),
    define(
      "solana_token_hygiene",
      "Token account hygiene of a Solana wallet, to weigh its risk (delegated or frozen token accounts) and the rent it can reclaim. Carried by verdict, reasons, the account counts (such as delegated_accounts and frozen_accounts) and reclaimable_rent_sol; the verdict is the API's, passed through unchanged. Read-only.",
      z.strictObject({ address: address("Owner wallet whose token accounts are scanned") }),
      async (i) => unwrap(await data.tokenHygiene(i.address)),
    ),
    define(
      "solana_x402_preflight",
      `x402 preflight, after a 402 from any x402 server and before signing: can this payer settle this payment requirement? Carried by verdict, blockers (such as pay_to_ata_missing), warnings and readiness, as the API sends them; a block verdict is a result, never an error, and a warn carrying payer_readiness_unknown is not a cleared payment. ${RUNS_ON_REQUEST} Read-only.`,
      z.strictObject({
        asset: z
          .string()
          .describe(
            "Mint of the requirement, the token the payment moves: a base58 SPL mint address (SOL is not a mint).",
          ),
        amount: z
          .string()
          .describe(
            "Amount the requirement asks for, in the mint's base units (digits only, not a decimal), exactly as the requirement states it.",
          ),
        payTo: address("Wallet the requirement pays (not its token account)"),
        payer: address("Wallet that would pay"),
      }),
      async (i) => unwrap(await data.x402Preflight(i)),
    ),
    define(
      "solana_transaction_expiry",
      `After sending a Solana transaction: did it land, can it still land (wait), or has its blockhash expired, so the API reports the earlier transaction can no longer land (re_sign)? Carried by verdict and blockhash_valid, as the API sends them; every verdict is a result, never an error. A pending solana_submit_transfer outcome is checked with its signature, blockhash and lastValidBlockHeight. Not for what a payment delivered: solana_payment_verify gives it. ${RUNS_ON_REQUEST} Read-only.`,
      z.strictObject({
        signature: z
          .string()
          .describe("Signature of the sent transaction: base58, 64 bytes once decoded."),
        blockhash: z
          .string()
          .describe(
            "Recent blockhash the transaction was signed with: base58, 32 bytes once decoded.",
          ),
        lastValidBlockHeight: z
          .number()
          .int()
          .optional()
          .describe(
            "Last block height at which that blockhash is valid, as returned with it (an integer from 0).",
          ),
      }),
      async (i) => unwrap(await data.transactionExpiry(strip(i))),
    ),
    define(
      "solana_metrics_fee_regime",
      "Whether Solana is under unusual load now, to decide whether to delay a non-urgent transaction. Carried by load_regime, slot_rate_regime, fee_regime, nonvote_tps_zscore, slot_rate_zscore, coverage and reasons; the regimes and reasons are the API's, passed through unchanged, and every regime is a result, never an error. It returns no fee value to set on a transaction; whether a wallet can pay its fees is solana_fee_readiness. Read-only.",
      empty,
      async () => unwrap(await data.metricsFeeRegime()),
    ),
    define(
      "solana_metrics_stablecoin_supply",
      "Whether a registry stablecoin on Solana is being net minted or net burned over a window, as an input to stablecoin exposure. Carried by net_change (signed), window_range and reasons (warming_up, gap, ui_amount_scaled), as the API sends them; every reason is a result, never an error. Which mints the registry holds is the API's call. Not for the current supply or authorities (solana_token) or the canonical check (solana_stablecoin). Read-only.",
      z.strictObject({
        mint: address("Mint of a registry stablecoin (SOL is not a mint)"),
        window: z
          .enum(METRIC_WINDOWS)
          .optional()
          .describe(
            `Window the net change covers, one of ${METRIC_WINDOWS.join(", ")}; omit it for the API default.`,
          ),
      }),
      async (i) => unwrap(await data.metricsStablecoinSupply(strip(i))),
    ),
    define(
      "solana_credits_status",
      "Prepaid credit status of this process: whether a credit token is configured, whether SIWX spending is on, the last known balance per denomination (null before any credit-paid response or credit summary) and the amount spent on top-ups. Sends no request and never returns the token. Read-only.",
      empty,
      async () => ({
        hasToken: kit.credits.hasToken(),
        siwxEnabled: kit.credits.siwxEnabled(),
        balance: kit.credits.lastKnownBalance(),
        topupSpent: kit.credits.topupSpent(),
      }),
    ),
    define(
      "solana_credits_summary",
      "Prepaid credit summary, to decide whether and when to top up. Carried by pockets (units left per denomination), lots (each with its expires_at and lot_state), usage (units and calls per day and route), usage_truncated and usage_complete_from; units are consumption units, not money amounts. The read is free and uses the credit token (CRIPTON_CREDITS_TOKEN) or, without one, a SIWX proof of the configured wallet; it has a small daily read quota per wallet; when spent, rate-limited until 00:00 UTC. Never pays and never returns the token; solana_credits_status gives the last known balance without a request. Read-only.",
      empty,
      async () => unwrap(await kit.credits.summary()),
    ),
  ];
}
