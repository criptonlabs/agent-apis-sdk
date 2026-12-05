// ElizaOS input extraction shared by the kits' plugins (design D2 to D5). It imports nothing from
// the ElizaOS package: the model types are the strings both 1.x and 2.x use (design D1).

import { isJsonObject } from "./json-object.js";

export interface ElizaExtractionRequest {
  description: string;
  keys: readonly string[];
  text: string;
}

/** The runtime members the extraction reads, kept private (the 1.x and 2.x runtimes both have them). */
interface ElizaModelRuntime {
  useModel(type: string, params: { prompt: string; stream: false }): Promise<unknown>;
  getModel?: (type: string) => unknown;
}

const OBJECT_MODEL = "OBJECT_SMALL";
const TEXT_MODEL = "TEXT_SMALL";
const FENCE = "```";
const FENCE_LANGUAGE = "json";

function asModelRuntime(runtime: unknown): ElizaModelRuntime {
  const useModel = (runtime as { useModel?: unknown } | null | undefined)?.useModel;
  if (typeof useModel !== "function") throw new Error("The ElizaOS runtime has no useModel");
  return runtime as ElizaModelRuntime;
}

/** OBJECT_SMALL when the registry has a handler for it (the 1.x call), TEXT_SMALL otherwise (D3). */
function modelTypeFor(runtime: ElizaModelRuntime): string {
  if (typeof runtime.getModel !== "function") return TEXT_MODEL;
  return runtime.getModel(OBJECT_MODEL) === undefined ? TEXT_MODEL : OBJECT_MODEL;
}

/** Byte-identical to the prompt the 1.x plugins composed: their template had no placeholder. */
function promptFor({ description, keys, text }: ElizaExtractionRequest): string {
  return `Extract the parameters for this request: ${description}\nFields: ${keys.join(", ")}.\nAnswer with a JSON object holding only the fields found in the message.\n\nMessage:\n${text}`;
}

/** Removes one surrounding Markdown code fence (``` or ```json) from trimmed text. */
function unfence(text: string): string {
  const fenced = text.length >= 2 * FENCE.length && text.startsWith(FENCE) && text.endsWith(FENCE);
  if (!fenced) return text;
  const body = text.slice(FENCE.length, -FENCE.length);
  return body.startsWith(FENCE_LANGUAGE) ? body.slice(FENCE_LANGUAGE.length) : body;
}

function parseJsonObject(text: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(unfence(text.trim()));
    return isJsonObject(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

/** A JSON object answer, as an object or as JSON text; anything else yields no field (D4). */
function readAnswer(answer: unknown): Record<string, unknown> {
  if (isJsonObject(answer)) return answer;
  return typeof answer === "string" ? parseJsonObject(answer) : {};
}

/** Copies only the asked keys that the answer owns with a defined value. */
function pickAsked(
  source: Record<string, unknown>,
  keys: readonly string[],
): Record<string, unknown> {
  const asked = keys.filter((key) => Object.hasOwn(source, key) && source[key] !== undefined);
  return Object.fromEntries(asked.map((key) => [key, source[key]]));
}

/**
 * Asks the runtime model once (OBJECT_SMALL when registered, else TEXT_SMALL; stream: false) and
 * keeps the asked fields of a JSON object answer. It composes no state (D5); a rejection propagates.
 */
export async function extractElizaFields(
  runtime: unknown,
  request: ElizaExtractionRequest,
): Promise<Record<string, unknown>> {
  const model = asModelRuntime(runtime);
  const answer = await model.useModel(modelTypeFor(model), {
    prompt: promptFor(request),
    stream: false,
  });
  return pickAsked(readAnswer(answer), request.keys);
}
