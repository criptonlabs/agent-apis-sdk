import {
  address,
  createNoopSigner,
  getBase64Decoder,
  isSignerRole,
  isWritableRole,
  type AccountMeta,
  type Address,
  type Instruction,
  type TransactionSigner,
} from "@solana/kit";
import { getTransferSolInstruction } from "@solana-program/system";
import {
  findAssociatedTokenPda,
  getCreateAssociatedTokenIdempotentInstruction,
  getTransferCheckedInstruction,
} from "@solana-program/token";
import type { TransferInstructionBuilder } from "../../application/ports.js";
import type { PreparedInstruction, TransferPlan } from "../../domain/prepared-transfer.js";

type SplPlan = Extract<TransferPlan, { kind: "spl" }>;

const base64 = getBase64Decoder();

function toPrepared(instruction: Instruction): PreparedInstruction {
  const accounts = (instruction.accounts ?? []) as readonly AccountMeta[];
  return {
    programAddress: instruction.programAddress,
    accounts: accounts.map((account) => ({
      address: account.address,
      signer: isSignerRole(account.role),
      writable: isWritableRole(account.role),
    })),
    data: base64.decode(instruction.data ?? new Uint8Array()),
  };
}

function solInstructions(
  plan: Extract<TransferPlan, { kind: "sol" }>,
  authority: TransactionSigner,
): Instruction[] {
  return [
    getTransferSolInstruction({
      source: authority,
      destination: address(plan.destination),
      amount: BigInt(plan.lamports),
    }),
  ];
}

async function ataOf(mint: Address, owner: Address, tokenProgram: Address): Promise<Address> {
  const [pda] = await findAssociatedTokenPda({ mint, owner, tokenProgram });
  return pda;
}

async function splInstructions(plan: SplPlan, owner: TransactionSigner): Promise<Instruction[]> {
  const mint = address(plan.mint);
  const destination = address(plan.destination);
  const tokenProgram = address(plan.tokenProgram);
  const sourceAta = await ataOf(mint, owner.address, tokenProgram);
  const destinationAta = await ataOf(mint, destination, tokenProgram);
  const create = plan.createDestinationAccount
    ? [
        getCreateAssociatedTokenIdempotentInstruction({
          payer: owner,
          ata: destinationAta,
          owner: destination,
          mint,
          tokenProgram,
        }),
      ]
    : [];
  const transfer = getTransferCheckedInstruction(
    {
      source: sourceAta,
      mint,
      destination: destinationAta,
      authority: owner,
      amount: BigInt(plan.amountRaw),
      decimals: plan.decimals,
    },
    { programAddress: tokenProgram },
  );
  return [...create, transfer];
}

/**
 * The instructions of a transfer plan with `authority` as the source's signer (design D7): the one
 * encoder of preparation (a no-op signer) and of submission (the wallet's key pair signer).
 */
export async function transferInstructions(
  plan: TransferPlan,
  authority: TransactionSigner,
): Promise<Instruction[]> {
  return plan.kind === "sol" ? solInstructions(plan, authority) : splInstructions(plan, authority);
}

/** Encodes transfer plans into instruction descriptions; no network access. */
export function createInstructionBuilder(): TransferInstructionBuilder {
  return {
    async build(plan) {
      const instructions = await transferInstructions(plan, createNoopSigner(address(plan.source)));
      return instructions.map(toPrepared);
    },
  };
}
