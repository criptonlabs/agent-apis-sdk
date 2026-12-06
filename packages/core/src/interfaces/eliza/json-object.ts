import type { ElizaValue } from "./types.js";

/** A non-null, non-array object. */
export function isJsonObject(value: unknown): value is Record<string, ElizaValue> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
