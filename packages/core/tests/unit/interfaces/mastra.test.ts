import { describe, expect, it } from "vite-plus/test";
import { z } from "zod";
import { SIGNING_ANNOTATIONS } from "../../../src/index.js";
import { toMastraTools } from "../../../src/interfaces/mastra/tools.js";
import type { ToolDefinition } from "../../../src/interfaces/tools/definition.js";
import { testTools } from "../../support/test-tools.js";

/** A kit tool that signs and sends, defined with the core's signing annotations. */
const signingTool: ToolDefinition<unknown, unknown> = {
  name: "test_submit",
  description: "Signs and sends a transaction from the agent's wallet.",
  inputSchema: z.object({}),
  annotations: SIGNING_ANNOTATIONS,
  async run() {
    return { status: "confirmed" };
  },
};

describe("Mastra adapter", () => {
  it("Same tools everywhere (Mastra side)", async () => {
    const map = (await toMastraTools(testTools)) as Record<string, { inputSchema: z.ZodType }>;
    expect(Object.keys(map).sort()).toEqual(testTools.map((t) => t.name).sort());
    for (const tool of testTools) {
      expect(z.toJSONSchema(map[tool.name]?.inputSchema as z.ZodType)).toEqual(
        z.toJSONSchema(tool.inputSchema as z.ZodType),
      );
    }
  });

  it("Signing tool needs approval through Mastra", async () => {
    const readOnly = testTools.find((t) => t.name === "echo");
    expect(readOnly?.annotations.readOnlyHint, "echo is a read-only tool").toBe(true);

    const map = (await toMastraTools([
      signingTool,
      readOnly as ToolDefinition<unknown, unknown>,
    ])) as Record<string, { requireApproval?: unknown }>;

    expect(map.test_submit?.requireApproval, "the signing tool needs approval").toBe(true);
    expect(map.echo?.requireApproval, "the read-only tool keeps Mastra's default").toBe(false);
  });
});
