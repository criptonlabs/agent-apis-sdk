import { z } from "zod";
import type { SiwxSigner } from "../../application/ports.js";
import type { CreditSummaryResponse } from "../../domain/credit-summary.js";
import { CriptonResponseError, CriptonValidationError } from "../../domain/errors.js";
import { assertBound } from "../../domain/siwx-challenge.js";
import { codeList } from "../http/code-list.js";
import { parseProblem, readJson } from "../http/problem.js";
import { challengeOf, creditRefusal } from "./siwx-flow.js";

/** The request header that carries a SIWX proof. */
const SIWX_HEADER = "SIGN-IN-WITH-X";

const str = z.string();
const denomination = codeList(["EUR", "USD"]);

/**
 * The summary body (API `prepaid-credits` "Credit summary", snapshot `/v1/pro/credits/summary`
 * 200): code fields are open lists and amounts stay decimal strings (design D2, D9).
 */
export const creditSummaryBody: z.ZodType<CreditSummaryResponse> = z.object({
  pockets: z.array(
    z.object({ denomination, remaining: str, oldest_lot_expires_at: str.nullable() }),
  ),
  lots: z.array(
    z.object({
      denomination,
      credited: str,
      remaining: str,
      lot_state: codeList(["pending", "active", "expired"]),
      expires_at: str,
      settlement_ref: str.nullable(),
    }),
  ),
  usage: z.array(
    z.object({
      day: str,
      resource: str,
      denomination,
      units: str,
      calls: z.number().int(),
    }),
  ),
  usage_truncated: z.boolean(),
  usage_complete_from: str,
  meta: z.object({
    as_of: str,
    age_seconds: z.number().int(),
    cache: str,
    stale: z.boolean(),
  }),
});

/**
 * How a summary read reaches the API: `GET <base>/v1/pro/credits/summary` with the configured
 * credit token or the kit's SIWX signer, never with a payment or an idempotency key.
 */
export interface SummaryPort {
  token: string | undefined;
  signer: SiwxSigner | undefined;
  baseUrl: string;
  url: string;
  send(headers: Record<string, string>): Promise<Response>;
}

/** The summary of a 200 answer (`invalid-response` when its body does not match); else its refusal. */
async function summaryOf(response: Response): Promise<CreditSummaryResponse> {
  if (!response.ok) throw await creditRefusal(response);
  const parsed = creditSummaryBody.safeParse(await readJson(response));
  if (!parsed.success) {
    throw new CriptonResponseError("Credit summary response does not match the expected schema");
  }
  return parsed.data;
}

/**
 * The summary read with a SIWX proof: the unsigned request, its challenge for the signer's chain
 * checked against the API origin and the summary URL, signed once and resent once. No next
 * challenge is kept.
 */
async function summaryWithProof(
  port: SummaryPort,
  signer: SiwxSigner,
): Promise<CreditSummaryResponse> {
  const first = await port.send({});
  const challenge = challengeOf(first, signer.chainId);
  if (challenge === undefined) throw await parseProblem(first);
  assertBound(challenge, port.baseUrl, port.url);
  const proof = await signer.proofHeader(challenge, port.url);
  return summaryOf(await port.send({ [SIWX_HEADER]: proof }));
}

/**
 * Reads the credit summary (design D9): with the credit token, one Bearer request that signs
 * nothing; else with the kit's SIWX signer, whether SIWX spending is on or not; else no request.
 * Never pays and never retries.
 */
export async function readCreditSummary(port: SummaryPort): Promise<CreditSummaryResponse> {
  if (port.token !== undefined) {
    return summaryOf(await port.send({ Authorization: `Bearer ${port.token}` }));
  }
  if (port.signer === undefined) {
    throw new CriptonValidationError(
      "credentials",
      "The credit summary needs a credit token or a SIWX signer",
    );
  }
  return summaryWithProof(port, port.signer);
}
