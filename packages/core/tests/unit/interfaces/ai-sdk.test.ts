import { describe, expect, it } from "vite-plus/test";
import { z } from "zod";
import { CriptonProblemError } from "../../../src/domain/errors.js";
import * as core from "../../../src/index.js";
import { SIGNING_ANNOTATIONS } from "../../../src/index.js";
import { toAiSdkTools } from "../../../src/interfaces/ai-sdk/tools.js";
import type { ToolDefinition } from "../../../src/interfaces/tools/definition.js";
import { testTools } from "../../support/test-tools.js";

/** A 5000-character API detail of a 26-letter cycle, so the cut point is visible. */
const LONG_DETAIL = Array.from({ length: 5000 }, (_, i) =>
  String.fromCodePoint(97 + (i % 26)),
).join("");

/** A kit tool whose handler raises an API problem with a long `detail`. */
const longProblemTool: ToolDefinition<unknown, unknown> = {
  name: "fails_long_problem",
  description: "Always fails with an API problem whose detail is long.",
  inputSchema: z.object({}),
  annotations: {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: true,
  },
  async run() {
    throw new CriptonProblemError("upstream-unavailable", 503, "Service Unavailable", LONG_DETAIL);
  },
};

/** The new core error, reached through the namespace so a missing export is an assertion. */
const exported = core as unknown as Record<string, unknown>;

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

  it("Kit error through the AI SDK", async () => {
    expect(typeof exported.CriptonToolError, "CriptonToolError is exported").toBe("function");
    const ToolError = exported.CriptonToolError as new (...args: never[]) => Error;

    const map = toAiSdkTools([longProblemTool]);
    const error = (await map.fails_long_problem?.execute({}).catch((e: unknown) => e)) as Error & {
      json?: unknown;
    };

    expect(error, "the rejection is a CriptonToolError").toBeInstanceOf(ToolError);
    const parsed = JSON.parse(error.message) as Record<string, unknown>;
    expect(parsed).toMatchObject({
      code: "upstream-unavailable",
      status: 503,
      message: `${LONG_DETAIL.slice(0, 300)}[truncated]`,
      details: { untrustedApiText: true },
    });
    expect(error.json, "json holds the parsed message").toEqual(parsed);
    expect(error.cause, "no cause").toBeUndefined();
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
