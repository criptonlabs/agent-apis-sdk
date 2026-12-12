import { z } from "zod";
import type { CatalogParser } from "../../application/ports.js";
import type { QuestionCatalog } from "../../domain/question-catalog.js";

/**
 * D4: the zod mirror of the API's `question-catalog-schema.ts`, rule for rule. The API measures
 * the canonical form of the parsed catalog; the client measures the bytes it received, which are
 * that form whenever the API signs them.
 */

/** The most bytes a catalog payload may take: 256 KiB. */
const MAX_PAYLOAD_BYTES = 262_144;

const KINDS = [
  "xrpl-address",
  "solana-address",
  "xrpl-asset",
  "xrpl-asset-or-mpt",
  "solana-mint",
  "solana-mint-or-sol",
  "xrpl-currency",
  "decimal",
  "digits",
  "integer",
  "boolean",
  "hex64",
  "hex48",
  "base58-signature",
  "base58-32",
  "word",
] as const;

const PROFILES = [
  "general",
  "analyst",
  "market",
  "payments",
  "stablecoins",
  "operations",
  "verification",
] as const;

const NETWORKS = ["xrpl", "solana"] as const;

const TOPIC_ID = /^[a-z][a-z0-9-]{0,31}$/;
const TYPE_ID = /^(xrpl|solana)\.[a-z][a-z0-9_]{0,47}$/;
const TOOL_NAME = /^(xrpl|solana)_[a-z0-9_]{1,63}$/;
const INPUT_NAME = /^[a-z][A-Za-z0-9]{0,31}$/;
const PATH_SEGMENT = /^[A-Za-z_][A-Za-z0-9_]*(\[\])?$/;
/** With the `u` flag, `\p{Cs}` matches only a lone surrogate. Line breaks are in `Cc`, `Zl` and `Zp`. */
const HIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Bidi_Control}\p{Co}\p{Cn}\p{Cs}]/u;

/** Tools that sign, pay or top up, and credit tools: the catalog names data tools only. */
const EXCLUDED_TOOLS: ReadonlySet<string> = new Set([
  "xrpl_submit_payment",
  "solana_submit_transfer",
  "solana_credits_topup",
  "xrpl_credits_summary",
  "solana_credits_summary",
  "xrpl_credits_status",
  "solana_credits_status",
]);

interface Problem {
  readonly path: readonly (string | number)[];
  readonly message: string;
}

const localized = (max: number) =>
  z.strictObject({ en: z.string().max(max), es: z.string().max(max) });

const fieldPath = z
  .string()
  .max(96)
  .refine((path) => path.split(".").every((segment) => PATH_SEGMENT.test(segment)), {
    message: "Field path must be dotted names, each optionally ending in []",
  });

const inputName = z.string().regex(INPUT_NAME);

const input = z.strictObject({
  name: inputName,
  kind: z.enum(KINDS),
  required: z.boolean(),
  description: localized(160),
});

const conversionNames = z.array(inputName).max(16).exactOptional();

const conversions = z.strictObject({
  numbers: conversionNames,
  lists: conversionNames,
  booleans: conversionNames,
  blockhashes: conversionNames,
});

const topic = z.strictObject({
  id: z.string().regex(TOPIC_ID),
  title: localized(120),
});

/** The index of each item whose key was seen before. */
function repeatedAt<T>(items: readonly T[], keyOf: (item: T) => string): readonly number[] {
  const seen = new Set<string>();
  return items.flatMap((item, index) => {
    const key = keyOf(item);
    if (seen.has(key)) return [index];
    seen.add(key);
    return [];
  });
}

/** The network is the prefix of the id and of the tool. */
function prefixProblems(type: {
  readonly id: string;
  readonly network: string;
  readonly tool: string;
}): readonly Problem[] {
  const found: Problem[] = [];
  if (!type.id.startsWith(`${type.network}.`)) {
    found.push({ path: ["network"], message: "Network must be the prefix of the id" });
  }
  if (!type.tool.startsWith(`${type.network}_`)) {
    found.push({ path: ["tool"], message: "Tool must start with the network" });
  }
  return found;
}

/** Conversions name declared inputs only. */
function conversionProblems(
  declared: ReadonlySet<string>,
  conversionsOf: Readonly<Record<string, readonly string[] | undefined>>,
): readonly Problem[] {
  return Object.entries(conversionsOf).flatMap(([key, names]) =>
    (names ?? []).flatMap((name, index) =>
      declared.has(name)
        ? []
        : [{ path: ["conversions", key, index], message: "Conversions must name declared inputs" }],
    ),
  );
}

function typeProblems(type: {
  readonly id: string;
  readonly network: string;
  readonly tool: string;
  readonly profiles: readonly string[];
  readonly inputs: readonly { readonly name: string }[];
  readonly conversions?: Readonly<Record<string, readonly string[] | undefined>> | undefined;
}): readonly Problem[] {
  const names = new Set(type.inputs.map((item) => item.name));
  return [
    ...prefixProblems(type),
    ...repeatedAt(type.profiles, (item) => item).map((index) => ({
      path: ["profiles", index],
      message: "Profiles must be unique within a type",
    })),
    ...repeatedAt(type.inputs, (item) => item.name).map((index) => ({
      path: ["inputs", index, "name"],
      message: "Input names must be unique within a type",
    })),
    ...conversionProblems(names, type.conversions ?? {}),
  ];
}

const catalogType = z
  .strictObject({
    id: z.string().regex(TYPE_ID),
    network: z.enum(NETWORKS),
    topic: z.string().regex(TOPIC_ID),
    profiles: z.array(z.enum(PROFILES)).min(1).max(7),
    title: localized(120),
    examples: z.strictObject({
      en: z.array(z.string().max(160)).min(1).max(5),
      es: z.array(z.string().max(160)).min(1).max(5),
    }),
    keywords: z.strictObject({
      en: z.array(z.string().max(40)).max(24),
      es: z.array(z.string().max(40)).max(24),
    }),
    tool: z.string().regex(TOOL_NAME),
    inputs: z.array(input).max(16),
    conversions: conversions.exactOptional(),
    fields: z.array(fieldPath).max(24),
  })
  .check((payload) => {
    for (const { path, message } of typeProblems(payload.value)) {
      payload.issues.push({ code: "custom", input: payload.value, path: [...path], message });
    }
  });

/** What breaks the text rule in one string, or nothing. */
function textProblem(value: string): string | undefined {
  if (value === "") return "Text must not be empty";
  if (value !== value.normalize("NFC")) return "Text must be in NFC form";
  if (HIDDEN.test(value))
    return "Text must be one line with no control, hidden or unassigned character";
  if (value !== value.trim()) return "Text must not start or end with whitespace";
  return undefined;
}

/** What makes one string a URL or a route path, or nothing. */
function linkProblem(value: string): string | undefined {
  if (value.includes("://")) return "Text must not hold a URL";
  if (value.startsWith("/v1/")) return "Text must not be a route path";
  return undefined;
}

/** Every string value at any depth under one rule, each problem at its own path. */
function stringProblems(
  value: unknown,
  rule: (text: string) => string | undefined,
  path: readonly (string | number)[] = [],
): readonly Problem[] {
  if (typeof value === "string") {
    const message = rule(value);
    return message === undefined ? [] : [{ path, message }];
  }
  if (Array.isArray(value)) {
    return value.flatMap((item: unknown, index) => stringProblems(item, rule, [...path, index]));
  }
  if (typeof value !== "object" || value === null) return [];
  return Object.entries(value).flatMap(([key, item]) => stringProblems(item, rule, [...path, key]));
}

/** Types whose tool signs, pays, tops up or reads credits, each at its tool. */
function excludedToolProblems(types: readonly { readonly tool: string }[]): readonly Problem[] {
  return types.flatMap((item, index) =>
    EXCLUDED_TOOLS.has(item.tool)
      ? [{ path: ["types", index, "tool"], message: "Tool must be a data tool" }]
      : [],
  );
}

/** One calendar year after an instant in UTC; 29 February gives 28 February of the next year. */
function oneYearAfter(issuedMs: number): number {
  const issued = new Date(issuedMs);
  const month = issued.getUTCMonth();
  const day = month === 1 && issued.getUTCDate() === 29 ? 28 : issued.getUTCDate();
  return Date.UTC(
    issued.getUTCFullYear() + 1,
    month,
    day,
    issued.getUTCHours(),
    issued.getUTCMinutes(),
    issued.getUTCSeconds(),
    issued.getUTCMilliseconds(),
  );
}

/** The expiry comes after the issue date and is exactly one year after it; the clock is never read. */
function expiryProblems(file: {
  readonly issued_at: string;
  readonly expires_at: string;
}): readonly Problem[] {
  const issued = Date.parse(file.issued_at);
  const expires = Date.parse(file.expires_at);
  if (!(expires > issued)) {
    return [{ path: ["expires_at"], message: "Expiry must be after the issue date" }];
  }
  if (expires === oneYearAfter(issued)) return [];
  return [{ path: ["expires_at"], message: "Expiry must be one year after the issue date" }];
}

/** Ids that repeat, topics that are not listed and the expiry, as problems of the file. */
function fileProblems(file: {
  readonly issued_at: string;
  readonly expires_at: string;
  readonly topics: readonly { readonly id: string }[];
  readonly types: readonly { readonly id: string; readonly topic: string }[];
}): readonly Problem[] {
  const listed = new Set(file.topics.map((item) => item.id));
  return [
    ...repeatedAt(file.topics, (item) => item.id).map((index) => ({
      path: ["topics", index, "id"],
      message: "Topic ids must be unique",
    })),
    ...repeatedAt(file.types, (item) => item.id).map((index) => ({
      path: ["types", index, "id"],
      message: "Type ids must be unique",
    })),
    ...file.types.flatMap((item, index) =>
      listed.has(item.topic)
        ? []
        : [{ path: ["types", index, "topic"], message: "Topic must be listed in topics" }],
    ),
    ...expiryProblems(file),
  ];
}

/** The question catalog of the shape `question-catalog/1`; every object refuses unknown members. */
const questionCatalogSchema = z
  .strictObject({
    schema: z.literal("question-catalog/1"),
    version: z.int().min(1),
    issued_at: z.iso.datetime(),
    expires_at: z.iso.datetime(),
    topics: z.array(topic).max(32),
    types: z.array(catalogType).max(256),
  })
  .check((payload) => {
    for (const { path, message } of [
      ...fileProblems(payload.value),
      ...stringProblems(payload.value, textProblem),
      ...stringProblems(payload.value, linkProblem),
      ...excludedToolProblems(payload.value.types),
    ]) {
      payload.issues.push({ code: "custom", input: payload.value, path: [...path], message });
    }
  });

/** UTF-8 with `fatal`; the BOM is kept so it can never be skipped silently. */
function decodeUtf8(bytes: Uint8Array): string {
  return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
}

/** D4 pipeline: size, strict UTF-8, JSON, schema. Any throw or issue is `null`, with no detail. */
function parseCatalog(payload: Uint8Array): QuestionCatalog | null {
  try {
    if (payload.byteLength > MAX_PAYLOAD_BYTES) return null;
    const parsed: unknown = JSON.parse(decodeUtf8(payload));
    const result = questionCatalogSchema.safeParse(parsed);
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

export function createCatalogParser(): CatalogParser {
  return { parse: parseCatalog };
}
