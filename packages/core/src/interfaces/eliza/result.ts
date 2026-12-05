import { toErrorJson } from "../tools/error-json.js";
import { isJsonObject } from "./json-object.js";
import type { ElizaActionResultLike } from "./types.js";

/** The value is always the JSON text; only a JSON object is also carried as `data` (design D7). */
export function toElizaResult(
  outcome: { ok: true; value: unknown } | { ok: false; error: unknown },
): ElizaActionResultLike & { text: string } {
  if (!outcome.ok) return { success: false, text: JSON.stringify(toErrorJson(outcome.error)) };
  const text = JSON.stringify(outcome.value);
  return isJsonObject(outcome.value)
    ? { success: true, text, data: outcome.value }
    : { success: true, text };
}
