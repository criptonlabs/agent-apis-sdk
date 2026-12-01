import { describe, expect, it } from "vite-plus/test";
import { z } from "zod";
import { CriptonProblemError } from "../../../src/domain/errors.js";
import { SIGNING_ANNOTATIONS } from "../../../src/index.js";
import { toAiSdkTools } from "../../../src/interfaces/ai-sdk/tools.js";
import type { ToolDefinition } from "../../../src/interfaces/tools/definition.js";
import { resetRuns, testTools } from "../../support/test-tools.js";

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

describe("AI SDK adapter", () => {
  it("Same tools everywhere (AI SDK side)", () => {
    const map = toAiSdkTools(testTools);
    expect(Object.keys(map).sort()).toEqual(testTools.map((t) => t.name).sort());
    for (const tool of testTools) {
      expect(z.toJSONSchema(map[tool.name]?.inputSchema as z.ZodType)).toEqual(
        z.toJSONSchema(tool.inputSchema as z.ZodType),
      );
      expect(map[tool.name]?.description).toBe(tool.description);
    }
  });

  it("Kit error through AI SDK throws the kit error", async () => {
    resetRuns();
    const map = toAiSdkTools(testTools);
    const error = await map.fails_problem?.execute({}).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CriptonProblemError);
  });

  it("Signing tool needs approval through the AI SDK", () => {
    const readOnly = testTools.find((t) => t.name === "echo");
    expect(readOnly?.annotations.readOnlyHint, "echo is a read-only tool").toBe(true);

    const map = toAiSdkTools([signingTool, readOnly as ToolDefinition<unknown, unknown>]);

    expect(map.test_submit, "the signing tool needs approval").toHaveProperty(
      "needsApproval",
      true,
    );
    expect(map.echo, "the read-only tool has no needsApproval").not.toHaveProperty("needsApproval");
  });
});
