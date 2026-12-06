import { CriptonValidationError } from "@criptonlabs/agent-apis-core";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { Wallet } from "xrpl";
import { describe, expect, it } from "vite-plus/test";
import { FakeTransport } from "../../../../core/tests/support/fake-transport.js";
import { challenge, xrplOption } from "../../../../core/tests/support/x402-fixtures.js";
import { readXrplEnv } from "../../../src/infrastructure/config/xrpl-env.js";
import { createXrplAgentKit } from "../../../src/index.js";
import { createXrplMcpServer } from "../../../src/interfaces/mcp/server.js";
import { RLUSD } from "../../support/interface-kit.js";

/** The error `read` raises, or undefined when it returns. */
function raisedBy(read: () => unknown): unknown {
  try {
    read();
  } catch (error) {
    return error;
  }
  return undefined;
}

function expectInvalidInput(error: unknown, field: string): void {
  expect(error, `an invalid-input error naming ${field}`).toBeInstanceOf(CriptonValidationError);
  expect(error).toMatchObject({ code: "invalid-input", field });
}

describe("readXrplEnv", () => {
  it("Seed without a cap", async () => {
    const seed = Wallet.generate().seed as string;
    const config = readXrplEnv({ CRIPTON_TIER: "pro", CRIPTON_XRPL_PAYER_SEED: seed });
    expect(config.payment).toBeUndefined();
    expect(config.wallet).toEqual({ seed });

    const fake = new FakeTransport().respondWith(() => challenge(xrplOption()));
    const kit = createXrplAgentKit({ ...config, transport: fake.transport });
    const server = await createXrplMcpServer(kit);
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "test-client", version: "0.0.0" });
    await server.connect(serverSide);
    await client.connect(clientSide);
    try {
      const result = await client.callTool({ name: "xrpl_fee", arguments: {} });
      expect(result.isError).toBe(true);
      const content = result.content as Array<{ type: string; text: string }>;
      expect((JSON.parse(content[0]?.text ?? "") as { code: string }).code).toBe(
        "payment-disabled",
      );
    } finally {
      await client.close();
      await server.close();
    }
  });

  it("Invalid XRPL network error never echoes the value", () => {
    let message = "";
    try {
      readXrplEnv({ CRIPTON_XRPL_NETWORK: "devnet" });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain("CRIPTON_XRPL_NETWORK");
    expect(message).not.toContain("devnet");
  });

  it("an invalid seed error never echoes the seed", () => {
    const bad = "sNotARealSeedXXXXXXXXXXXXXXXXX";
    let message = "";
    try {
      readXrplEnv({ CRIPTON_XRPL_PAYER_SEED: bad, CRIPTON_MAX_PER_CALL: "0.05" });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain("CRIPTON_XRPL_PAYER_SEED");
    expect(message).not.toContain(bad);
  });

  it("Purchase tool variables ignored by the XRPL kit", () => {
    const seed = Wallet.generate().seed as string;
    const config = readXrplEnv({
      CRIPTON_XRPL_PAYER_SEED: seed,
      CRIPTON_TOPUP_MAX: "1.21",
      CRIPTON_TOPUP_BUDGET: "5",
    });
    expect(config.credits?.topupBudget).toBeUndefined();
  });

  it("Send maximum without a send budget", () => {
    const error = raisedBy(() => readXrplEnv({ CRIPTON_XRPL_SEND_MAX: "XRP=25" }));
    expectInvalidInput(error, "CRIPTON_XRPL_SEND_BUDGET");
  });

  it("Send limit with an asset outside the grammar", () => {
    const error = raisedBy(() =>
      readXrplEnv({
        CRIPTON_XRPL_SEND_MAX: "RLUSD.rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De=10",
        CRIPTON_XRPL_SEND_BUDGET: "XRP=100",
      }),
    );
    expectInvalidInput(error, "CRIPTON_XRPL_SEND_MAX");
  });

  it("Send limits read from the environment", () => {
    const seed = Wallet.generate().seed as string;
    const config = readXrplEnv({
      CRIPTON_XRPL_PAYER_SEED: seed,
      CRIPTON_XRPL_SEND_MAX: `XRP=25,${RLUSD}=10`,
      CRIPTON_XRPL_SEND_BUDGET: `XRP=100,${RLUSD}=50`,
    });
    expect(config.send).toEqual({
      max: { XRP: "25", [RLUSD]: "10" },
      budget: { XRP: "100", [RLUSD]: "50" },
    });
  });
});

describe("agent-interfaces: external signers come from code only", () => {
  it("Environment without payer secret has no wallet", () => {
    const config = readXrplEnv({ CRIPTON_TIER: "pro", CRIPTON_MAX_PER_CALL: "0.05" });

    expect(config.wallet, "the configuration's wallet").toBeUndefined();
    expect("wallet" in config, "the configuration has a wallet member").toBe(false);
  });
});

/** `config.send` with the send members, read loosely. */
function sendOf(config: ReturnType<typeof readXrplEnv>): Record<string, unknown> {
  return (config.send ?? {}) as Record<string, unknown>;
}

describe("xrpl-agent-tools: XRPL send safety variables", () => {
  it("Fee cap read from the environment", () => {
    const config = readXrplEnv({ CRIPTON_XRPL_SEND_MAX_FEE_DROPS: "50000" });

    expect(sendOf(config)["maxFeeDrops"]).toBe("50000");
  });

  it("Fee cap variable that is not integer drops", () => {
    const error = raisedBy(() => readXrplEnv({ CRIPTON_XRPL_SEND_MAX_FEE_DROPS: "1.5" }));

    expectInvalidInput(error, "CRIPTON_XRPL_SEND_MAX_FEE_DROPS");
  });

  it("XRPL destinations read from the environment", () => {
    const config = readXrplEnv({
      CRIPTON_XRPL_SEND_DESTINATIONS:
        "rvYAfWj5gh67oV6fW32ZzP3Aw4Eubs59B,rhub8VRN55s94qWKDv6jmDy1pUykJzF3wq",
    });

    expect(sendOf(config)["destinations"]).toEqual([
      "rvYAfWj5gh67oV6fW32ZzP3Aw4Eubs59B",
      "rhub8VRN55s94qWKDv6jmDy1pUykJzF3wq",
    ]);
  });

  it("XRPL destination variable with an invalid address", () => {
    const error = raisedBy(() =>
      readXrplEnv({
        CRIPTON_XRPL_SEND_DESTINATIONS: "rvYAfWj5gh67oV6fW32ZzP3Aw4Eubs59B,not-an-address",
      }),
    );

    expectInvalidInput(error, "CRIPTON_XRPL_SEND_DESTINATIONS");
  });
});

describe("xrpl-agent-tools: XRPL secure node URL", () => {
  it("Cleartext XRPL node URL refused", () => {
    const error = raisedBy(() =>
      readXrplEnv({ CRIPTON_XRPL_WS_URL: "ws://s.altnet.rippletest.net:51233" }),
    );

    expectInvalidInput(error, "CRIPTON_XRPL_WS_URL");
  });
});

/** `config.wallet` read loosely, `maxFeeDrops` included. */
function walletOf(config: ReturnType<typeof readXrplEnv>): Record<string, unknown> {
  return (config.wallet ?? {}) as Record<string, unknown>;
}

describe("xrpl-agent-tools: XRPL payment fee cap variable", () => {
  it("Payment fee cap read from the environment", () => {
    const seed = Wallet.generate().seed as string;
    const config = readXrplEnv({
      CRIPTON_XRPL_PAYER_SEED: seed,
      CRIPTON_XRPL_PAY_MAX_FEE_DROPS: "500",
    });

    expect(walletOf(config)["maxFeeDrops"], "the wallet's maxFeeDrops").toBe("500");
  });

  it("Payment fee cap variable that is not integer drops", () => {
    const error = raisedBy(() => readXrplEnv({ CRIPTON_XRPL_PAY_MAX_FEE_DROPS: "0" }));

    expectInvalidInput(error, "CRIPTON_XRPL_PAY_MAX_FEE_DROPS");
  });
});
