import { beforeAll, describe, expect, it } from "vite-plus/test";
import { createSolanaAgentKit, type SolanaSubmission } from "../../src/index.js";
import { walletSignerOf } from "../../src/infrastructure/solana/solana-ledger.js";
import { guardedBaseUrl, payerKey, submitDestination } from "./e2e-env.js";

// Design D14 of `kit-submit`: real SOL and devnet USDC transfers from the x402 payer's wallet,
// finalized on the devnet RPC, then each verified on request through the API. The payer's SOL comes
// from `requestAirdrop` on the public devnet RPC and its devnet USDC is what it already holds
// (decision 9, Open Question 9). The key stays in memory: only the payer's public address, the
// signature, the status and the delivered amount are printed.

const DEVNET_USDC = "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU";
const BASE58_SIGNATURE = /^[1-9A-HJ-NP-Za-km-z]{64,88}$/;

// Confirmation may take up to the kit's 45 s deadline; readiness, the blockhash, sending and the
// verify call come on top, so each test allows 90 s.
const SUBMIT_TIMEOUT_MS = 90_000;

let payer: string | undefined;

function payerAddress(): string {
  if (payer === undefined) throw new Error("the payer address was not derived");
  return payer;
}

/** Submits `amount` of `mint` from the payer to the destination with that amount as its maximum. */
async function submitted(mint: string, amount: string): Promise<SolanaSubmission> {
  const kit = createSolanaAgentKit({
    baseUrl: guardedBaseUrl(),
    wallet: { key: payerKey(), network: "devnet" },
  });
  const outcome = await kit.submitTransfer(
    { source: payerAddress(), destination: submitDestination(), mint, amount },
    { maxAmount: amount },
  );
  console.info(
    `solana-submit ${outcome.status} ${outcome.signature} delivered ${JSON.stringify(outcome.delivered)}`,
  );
  return outcome;
}

/** The API's on-request verdict for a submitted transfer, from the outcome's members. */
async function verdictOf(outcome: SolanaSubmission): Promise<string> {
  const kit = createSolanaAgentKit({ baseUrl: guardedBaseUrl() });
  const response = await kit.data.paymentVerify({
    signature: outcome.signature,
    recipient: outcome.destination,
    mint: outcome.mint,
    amount: outcome.amount,
  });
  console.info(`solana-verify ${outcome.signature} ${response.data.verdict}`);
  return response.data.verdict;
}

describe("Solana transfer submission on devnet end to end (opt-in)", () => {
  beforeAll(async () => {
    guardedBaseUrl();
    payer = (await walletSignerOf(payerKey())).address;
    console.info(`Solana devnet payer address: ${payer}`);
  });

  it(
    "SOL transfer submitted and finalized on devnet",
    async () => {
      const outcome = await submitted("SOL", "0.001");

      expect(outcome.status).toBe("confirmed");
      expect(outcome.delivered).toEqual({ mint: "SOL", amount: "0.001" });
      expect(outcome.signature).toMatch(BASE58_SIGNATURE);
      expect(await verdictOf(outcome)).toBe("paid");
    },
    SUBMIT_TIMEOUT_MS,
  );

  it(
    "USDC transfer submitted and finalized on devnet",
    async () => {
      const outcome = await submitted(DEVNET_USDC, "0.01");

      expect(outcome.status).toBe("confirmed");
      expect(outcome.delivered).toEqual({ mint: DEVNET_USDC, amount: "0.01" });
      expect(outcome.signature).toMatch(BASE58_SIGNATURE);
      expect(await verdictOf(outcome)).toBe("paid");
    },
    SUBMIT_TIMEOUT_MS,
  );
});
