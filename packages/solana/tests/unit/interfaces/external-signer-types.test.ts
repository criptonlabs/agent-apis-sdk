import type { createPrivySigner } from "@solana/keychain-privy";
import { describe, expect, it } from "vite-plus/test";
import type { SolanaKitConfig } from "../../../src/index.js";

type PrivySigner = Awaited<ReturnType<typeof createPrivySigner>>;
type WalletSigner = Extract<NonNullable<SolanaKitConfig["wallet"]>, { signer: unknown }>["signer"];

/** Compile-time only: never called, so the vendor package runs nothing. */
export function walletFromPrivy(signer: PrivySigner): NonNullable<SolanaKitConfig["wallet"]> {
  const accepted: WalletSigner = signer;
  return { signer: accepted };
}

describe("external signer types", () => {
  it("A Privy signer fits the wallet signer type", () => {
    expect(typeof walletFromPrivy).toBe("function");
  });
});
