import type { z } from "zod";
import type { ToolDefinition } from "../tools/definition.js";
import { runBounded } from "../tools/error-json.js";

export interface AiSdkTool {
  description: string;
  inputSchema: z.ZodType;
  /** Present (true) only on a tool that signs and sends a transaction: the AI SDK asks the user first. */
  needsApproval?: boolean;
  execute(input: unknown): Promise<unknown>;
}

export function toAiSdkTools(
  tools: readonly ToolDefinition<unknown, unknown>[],
): Record<string, AiSdkTool> {
  const map: Record<string, AiSdkTool> = {};
  for (const tool of tools) {
    map[tool.name] = {
      description: tool.description,
      inputSchema: tool.inputSchema,
      ...(tool.annotations.destructiveHint ? { needsApproval: true } : {}),
      execute: (input) => runBounded(() => tool.run(input)),
    };
  }
  return map;
}
