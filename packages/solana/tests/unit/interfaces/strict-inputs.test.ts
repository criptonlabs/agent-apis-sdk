import { afterEach, describe, expect, it } from "vite-plus/test";
import { z } from "zod";
import type { SolanaAgentKit } from "../../../src/index.js";
import { createSolanaTools } from "../../../src/interfaces/tools/registry.js";
import { DESTINATION, TOOL_NAMES, stopSubmitKits, submitKit } from "../../support/interface-kit.js";

const UNKNOWN = "reference_key";

afterEach(async () => {
  await stopSubmitKits();
});

/** Every tool of a kit, with the purchase tool listed as a funded kit lists it. */
function allTools(kit: SolanaAgentKit) {
  const credits = { ...kit.credits, topupReady: () => true };
  return createSolanaTools({ ...kit, credits }, { topup: { maxAmount: "1" } });
}

describe("Tools refuse unknown input fields", () => {
  it.each([...TOOL_NAMES, "solana_submit_transfer", "solana_credits_topup"])(
    "Every tool is strict: %s",
    async (name) => {
      const tool = allTools((await submitKit()).kit).find((entry) => entry.name === name);
      const parsed = tool?.inputSchema.safeParse({ [UNKNOWN]: "x" });
      const codes = parsed?.error?.issues.map((issue) =>
        issue.code === "unrecognized_keys" ? issue.keys : [],
      );

      expect(codes?.flat(), "the refusal names the field").toEqual([UNKNOWN]);
      expect(z.toJSONSchema(tool?.inputSchema as z.ZodType, { io: "input" })).toMatchObject({
        additionalProperties: false,
      });
    },
  );

  it("a transfer with an unknown field is never signed", async () => {
    const { kit, fake, address } = await submitKit();
    const tool = allTools(kit).find((entry) => entry.name === "solana_submit_transfer");
    const input = { source: address, destination: DESTINATION, mint: "SOL", amount: "0.01" };

    await expect(tool?.run({ ...input, [UNKNOWN]: "x" })).rejects.toThrow(UNKNOWN);

    expect(fake.requests, "no request is sent").toHaveLength(0);
  });
});
