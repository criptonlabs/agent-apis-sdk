import { randomBytes } from "node:crypto";
import { CriptonValidationError } from "@criptonlabs/agent-apis-core";
import { describe, expect, it } from "vite-plus/test";
import { creditToken } from "../../../../core/tests/support/credit-fixtures.js";
import { readSolanaEnv } from "../../../src/infrastructure/config/solana-env.js";
import { USDC_MINT } from "../../support/interface-kit.js";

function failure(env: NodeJS.ProcessEnv): { field?: string; message: string } {
  try {
    readSolanaEnv(env);
  } catch (error) {
    if (error instanceof CriptonValidationError && error.code === "invalid-input") {
      return { field: error.field, message: error.message };
    }
    return { message: `<unexpected error> ${String(error)}` };
  }
  return { message: "<no error>" };
}

/** A throwaway 64-byte key as a JSON array string, generated per run. */
function throwawayKey(): string {
  return JSON.stringify([...randomBytes(64)]);
}

describe("readSolanaEnv", () => {
  it("Invalid payment asset", () => {
    expect(failure({ CRIPTON_SOLANA_PAY_ASSET: "USDT" }).field).toBe("CRIPTON_SOLANA_PAY_ASSET");
  });

  it("Invalid key never echoed", () => {
    const bad = "notakey!!";
    const result = failure({ CRIPTON_SOLANA_PAYER_KEY: bad, CRIPTON_MAX_PER_CALL: "0.05" });
    expect(result.field).toBe("CRIPTON_SOLANA_PAYER_KEY");
    expect(result.message).not.toContain(bad);
  });

  it("Invalid Solana network", () => {
    expect(failure({ CRIPTON_SOLANA_NETWORK: "testnet" }).field).toBe("CRIPTON_SOLANA_NETWORK");
  });

  it("rejects an invalid RPC URL", () => {
    expect(failure({ CRIPTON_SOLANA_RPC_URL: "not a url" }).field).toBe("CRIPTON_SOLANA_RPC_URL");
  });

  it("configures payment from a key and a cap", () => {
    const key = throwawayKey();
    const config = readSolanaEnv({
      CRIPTON_SOLANA_PAYER_KEY: key,
      CRIPTON_SOLANA_NETWORK: "devnet",
      CRIPTON_SOLANA_PAY_ASSET: "EURC",
      CRIPTON_SOLANA_RPC_URL: "https://api.devnet.solana.com",
      CRIPTON_MAX_PER_CALL: "0.05",
    });
    expect(config.wallet).toEqual({
      key,
      network: "devnet",
      asset: "EURC",
      rpcUrl: "https://api.devnet.solana.com",
    });
    expect(config.payment).toEqual({ maxPerCall: "0.05" });
  });

  it("Solana key without a cap", () => {
    const key = throwawayKey();
    const config = readSolanaEnv({ CRIPTON_TIER: "pro", CRIPTON_SOLANA_PAYER_KEY: key });
    expect(config.payment).toBeUndefined();
    expect(config.wallet).toEqual({ key });
  });

  it("SIWX without a payer key", () => {
    const result = failure({ CRIPTON_TIER: "pro", CRIPTON_SOLANA_SIWX: "on" });
    expect(result.field).toBe("CRIPTON_SOLANA_PAYER_KEY");
  });

  it("Invalid SIWX value", () => {
    expect(failure({ CRIPTON_SOLANA_SIWX: "yes" }).field).toBe("CRIPTON_SOLANA_SIWX");
  });

  it("Credit token from the environment", () => {
    const token = creditToken();
    const config = readSolanaEnv({ CRIPTON_TIER: "pro", CRIPTON_CREDITS_TOKEN: token });
    // A boolean, so a failure never prints the token.
    expect(config.credits?.token === token, "credits.token is the configured token").toBe(true);
  });

  it("SIWX from the environment", () => {
    const config = readSolanaEnv({
      CRIPTON_TIER: "pro",
      CRIPTON_SOLANA_PAYER_KEY: throwawayKey(),
      CRIPTON_SOLANA_SIWX: "on",
    });
    expect(config.credits?.siwx).toBe(true);
  });

  it("reads tier and base URL from the common environment", () => {
    const config = readSolanaEnv({
      CRIPTON_TIER: "pro",
      CRIPTON_API_URL: "https://staging.example.test",
    });
    expect(config.tier).toBe("pro");
    expect(config.baseUrl).toBe("https://staging.example.test");
  });

  it("Solana send budget without a send maximum", () => {
    const result = failure({ CRIPTON_SOLANA_SEND_BUDGET: "SOL=2" });
    expect(result, "an invalid-input error naming CRIPTON_SOLANA_SEND_MAX").toMatchObject({
      field: "CRIPTON_SOLANA_SEND_MAX",
    });
  });

  it("Solana send limit with an invalid mint", () => {
    const result = failure({
      CRIPTON_SOLANA_SEND_MAX: "USDC=10",
      CRIPTON_SOLANA_SEND_BUDGET: "SOL=2",
    });
    expect(result, "an invalid-input error naming CRIPTON_SOLANA_SEND_MAX").toMatchObject({
      field: "CRIPTON_SOLANA_SEND_MAX",
    });
  });

  it("Solana send limits read from the environment", () => {
    const config = readSolanaEnv({
      CRIPTON_SOLANA_PAYER_KEY: throwawayKey(),
      CRIPTON_SOLANA_SEND_MAX: `SOL=0.5,${USDC_MINT}=10`,
      CRIPTON_SOLANA_SEND_BUDGET: `SOL=2,${USDC_MINT}=50`,
    });
    expect(config.send).toEqual({
      max: { SOL: "0.5", [USDC_MINT]: "10" },
      budget: { SOL: "2", [USDC_MINT]: "50" },
    });
  });
});

describe("agent-interfaces: external signers come from code only", () => {
  it("Environment builds a key wallet only", () => {
    const key = throwawayKey();
    const signerModule = "./signer.js";

    const config = readSolanaEnv({
      CRIPTON_TIER: "pro",
      CRIPTON_MAX_PER_CALL: "0.05",
      CRIPTON_SOLANA_PAYER_KEY: key,
      CRIPTON_SOLANA_SIGNER: signerModule,
    });

    // Booleans and the signer module path only, so a failure never prints the key.
    expect(config.wallet?.key === key, "the wallet has the key").toBe(true);
    expect(Object.keys(config.wallet ?? {}), "the wallet's members").toEqual(["key"]);
    expect(
      config.wallet !== undefined && "signer" in config.wallet,
      "the wallet has a signer",
    ).toBe(false);
    expect(
      JSON.stringify(config).includes(signerModule),
      "the configuration names the signer module",
    ).toBe(false);
  });
});

/** `config.send` with the send members, read loosely. */
function sendOf(config: ReturnType<typeof readSolanaEnv>): Record<string, unknown> {
  return (config.send ?? {}) as Record<string, unknown>;
}

const LISTED = "2wKupLR9q6wXYppw8Gr2NvWxKBUqm4PPJKkQfoxHDBg4";
const OTHER_LISTED = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";

describe("solana-agent-tools: Solana send destination variable", () => {
  it("Solana destinations read from the environment", () => {
    const config = readSolanaEnv({
      CRIPTON_SOLANA_SEND_DESTINATIONS: `${LISTED},${OTHER_LISTED}`,
    });

    expect(sendOf(config)["destinations"]).toEqual([LISTED, OTHER_LISTED]);
  });

  it("Solana destination variable with a repeated address", () => {
    const result = failure({ CRIPTON_SOLANA_SEND_DESTINATIONS: `${LISTED},${LISTED}` });

    expect(result, "an invalid-input error naming the variable").toMatchObject({
      field: "CRIPTON_SOLANA_SEND_DESTINATIONS",
    });
  });
});

describe("solana-agent-tools: Solana secure RPC URL", () => {
  it("Cleartext Solana RPC URL refused", () => {
    const result = failure({ CRIPTON_SOLANA_RPC_URL: "http://rpc.example.com" });

    expect(result, "an invalid-input error naming the variable").toMatchObject({
      field: "CRIPTON_SOLANA_RPC_URL",
    });
  });
});
