import {
  CriptonPaymentError,
  CriptonProblemError,
  cmp,
  type CreditSummaryResponse,
  type KitResponse,
} from "@criptonlabs/agent-apis-core";
import { describe, expect, it } from "vite-plus/test";
import { createXrplAgentKit } from "../../src/index.js";
import {
  decimalOf,
  guardedBaseUrl,
  payerSeed,
  recordingTransport,
  rejectionOf,
  type SentRequest,
} from "./e2e-env.js";

// API facts from the released revision `8bbad8ca` (API 0.27.0):
// - Since the API change `per-call-tiers-and-catalog`, every `/v1/pro/*` route takes both per-call
//   payment and credits, so `/v1/pro/xrpl/fee` is per-call; without a payer the kit raises
//   `payment-disabled`, which still carries the `prepaidOffer`. It debits tier 1, 0.0005 EUR or
//   0.0006 USD (`src/config/credits.ts`).
// - `usd-starter` costs 1.00 USD, paid with RLUSD on the XRP Ledger (bundle table `2026-10-26`,
//   `openspec/specs/prepaid-credits/spec.md` "Top-up bundles").
// - A replayed `Idempotency-Key` is served without a new debit and answers the same balance
//   (`openspec/specs/prepaid-credits/spec.md` "Debit idempotency", `docs/e2e-scenarios.md` F5).
// - The credit summary (API 0.35.0, `prepaid-credits` "Credit summary") is read by an XRPL wallet
//   with a live token only, 3 times per wallet per UTC day and once per 60 s; past either it answers
//   429 `rate-limited`, accepted here as "quota spent today" (design D13 of `kit-sync-035`).
// The bought token stays in this module's memory: it is never printed, written or put in a message.

const STARTER_MAX = "1.00";

// A 200 summary, or a 429 `rate-limited` as "quota spent today" (design D13 of `kit-sync-035`).
const SUMMARY_OUTCOMES = ["summary", "rate-limited"];

interface Bought {
  token: string;
  denomination: string;
  balance: string;
}

let bought: Bought | undefined;
let spendBalance: string | undefined;
const idempotencyKey = `e2e-fee-${globalThis.crypto.randomUUID()}`;

function boughtCredits(): Bought {
  if (bought === undefined) throw new Error("the usd-starter top-up did not complete");
  return bought;
}

/** "summary" when a 200 summary parsed into its arrays, with no receipt. */
function summaryOf({ data, receipt }: KitResponse<CreditSummaryResponse>): string {
  const parsed =
    Array.isArray(data.pockets) && Array.isArray(data.lots) && Array.isArray(data.usage);
  return parsed && receipt === null ? "summary" : "unparsed summary";
}

/** "rate-limited" for a 429 `rate-limited` (quota spent today); any other refusal is rethrown. */
function spentQuotaOf(error: unknown): string {
  const limited =
    error instanceof CriptonProblemError && error.code === "rate-limited" && error.status === 429;
  if (!limited) throw error;
  return "rate-limited";
}

/** The outcome of a summary read, logged by credential kind only, never the credential. */
async function summaryOutcome(
  credential: string,
  read: Promise<KitResponse<CreditSummaryResponse>>,
): Promise<string> {
  const outcome = await read.then(summaryOf, spentQuotaOf);
  console.info(`credit-summary ${credential} ${outcome}`);
  return outcome;
}

describe("XRPL prepaid credits testnet end to end (opt-in)", () => {
  it("answers payment-disabled with a prepaid offer on a per-call route without credentials", async () => {
    const kit = createXrplAgentKit({ baseUrl: guardedBaseUrl(), tier: "pro" });

    const error = await rejectionOf(kit.data.fee());

    expect(error).toBeInstanceOf(CriptonPaymentError);
    const refusal = error as CriptonPaymentError;
    expect(refusal.code).toBe("payment-disabled");
    expect(refusal.prepaidOffer?.bundles.length ?? 0).toBeGreaterThan(0);
  }, 60_000);

  it("tops up usd-starter with RLUSD within maxAmount 1.00 and returns a token and a settled receipt", async () => {
    const kit = createXrplAgentKit({
      baseUrl: guardedBaseUrl(),
      wallet: { seed: payerSeed(), network: "testnet" },
    });

    const result = await kit.credits.topup({ bundle: "usd-starter", maxAmount: STARTER_MAX });

    expect(result.token.startsWith("clc_")).toBe(true);
    expect(result.receipt).not.toBeNull();
    expect(result.receipt?.network).toBe("xrpl:1");
    bought = {
      token: result.token,
      denomination: decimalOf(result.denomination, "the top-up denomination"),
      balance: decimalOf(result.balance, "the top-up balance"),
    };
    // Live ledger: autofill, signing, settlement on a validated ledger and the credit delivery.
  }, 120_000);

  it("spends the token on fee and reports a lower balance than right after the top-up", async () => {
    const { token, denomination, balance } = boughtCredits();
    const kit = createXrplAgentKit({ baseUrl: guardedBaseUrl(), tier: "pro", credits: { token } });

    const response = await kit.data.fee({ idempotencyKey });

    const remaining = decimalOf(response.credits?.[denomination], "the balance after the spend");
    expect(cmp(remaining, balance)).toBe(-1);
    expect(response.replayed).toBe(false);
    spendBalance = remaining;
  }, 60_000);

  it("replays the same Idempotency-Key without a second debit", async () => {
    const { token, denomination } = boughtCredits();
    const before = decimalOf(spendBalance, "the balance of the first keyed spend");
    const kit = createXrplAgentKit({ baseUrl: guardedBaseUrl(), tier: "pro", credits: { token } });

    const response = await kit.data.fee({ idempotencyKey });

    expect(response.replayed).toBe(true);
    const remaining = decimalOf(response.credits?.[denomination], "the balance of the replay");
    expect(cmp(remaining, before)).toBe(0);
  }, 60_000);

  it("Credit summary on testnet", async () => {
    const { token } = boughtCredits();
    const sent: SentRequest[] = [];
    const kit = createXrplAgentKit({
      baseUrl: guardedBaseUrl(),
      tier: "pro",
      credits: { token },
      transport: recordingTransport(sent),
    });

    expect(SUMMARY_OUTCOMES).toContain(await summaryOutcome("token", kit.credits.summary()));
    expect(sent.length).toBeGreaterThan(0);
    expect(sent.every((request) => request.authorization && !request.siwx)).toBe(true);
  }, 60_000);
});
