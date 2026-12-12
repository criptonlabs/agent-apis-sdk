import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { describe, expect, it } from "vite-plus/test";
import { createCatalogParser } from "../../../../src/infrastructure/catalog/catalog-schema.js";

const parser = createCatalogParser();
const encoder = new TextEncoder();
const decoder = new TextDecoder();

const MAX_BYTES = 262_144;
const STARTER_SHA256 = "f5e4587fed30fcf36ed33749067fa54006989e9286cd21ca7901f89097de84a2";
const DAY_MS = 86_400_000;

interface MutableText {
  en: string;
  es: string;
}
interface MutableList {
  en: string[];
  es: string[];
}
interface MutableInput {
  name: string;
  kind: string;
  required: boolean;
  description: MutableText;
  [member: string]: unknown;
}
interface MutableType {
  id: string;
  network: string;
  topic: string;
  profiles: string[];
  title: MutableText;
  examples: MutableList;
  keywords: MutableList;
  tool: string;
  inputs: MutableInput[];
  conversions?: Record<string, string[]>;
  fields?: string[];
  [member: string]: unknown;
}
interface MutableTopic {
  id: string;
  title: MutableText;
  [member: string]: unknown;
}
interface MutableCatalog {
  schema: string;
  version: unknown;
  issued_at: string;
  expires_at: string;
  topics: MutableTopic[];
  types: MutableType[];
  [member: string]: unknown;
}

/** One payload, named, built by changing one thing in the valid base catalog. */
interface Case {
  readonly name: string;
  readonly bytes: Uint8Array;
}
interface Change {
  readonly name: string;
  readonly change: (catalog: MutableCatalog) => void;
}

function text(en: string, es: string): MutableText {
  return { en, es };
}

function input(name: string, kind: string): MutableInput {
  return { name, kind, required: true, description: text(`The ${name} value`, `El valor ${name}`) };
}

/** A fresh, valid catalog with invented content: two topics, an XRPL type and a Solana type. */
function baseCatalog(): MutableCatalog {
  return {
    schema: "question-catalog/1",
    version: 3,
    issued_at: "2030-04-05T06:07:08Z",
    expires_at: "2031-04-05T06:07:08Z",
    topics: [
      { id: "alpha-topic", title: text("Alpha topic", "Tema alfa") },
      { id: "beta", title: text("Beta", "Beta") },
    ],
    types: [
      {
        id: "xrpl.sample_one",
        network: "xrpl",
        topic: "alpha-topic",
        profiles: ["general", "analyst"],
        title: text("Sample one", "Muestra uno"),
        examples: {
          en: ["How does sample one look?", "Show me sample one"],
          es: ["¿Cómo se ve la muestra uno?", "Muéstrame la muestra uno"],
        },
        keywords: { en: ["sample", "one"], es: ["muestra"] },
        tool: "xrpl_sample_one",
        inputs: [
          input("account", "xrpl-address"),
          input("depth", "integer"),
          input("flag", "boolean"),
          input("spare", "word"),
        ],
        conversions: { numbers: ["depth"], lists: ["account"], booleans: ["flag"] },
        fields: ["sample.value", "sample.rows[]"],
      },
      {
        id: "solana.sample_two",
        network: "solana",
        topic: "beta",
        profiles: ["market"],
        title: text("Sample two", "Muestra dos"),
        examples: { en: ["Show sample two"], es: ["Muestra la muestra dos"] },
        keywords: { en: [], es: [] },
        tool: "solana_sample_two",
        inputs: [input("blockhash", "base58-32")],
        conversions: { blockhashes: ["blockhash"] },
        fields: ["two.rows[]"],
      },
    ],
  };
}

function typeAt(catalog: MutableCatalog, index: number): MutableType {
  const found = catalog.types[index];
  if (found === undefined) throw new Error(`test catalog has no type ${index}`);
  return found;
}

function topicAt(catalog: MutableCatalog, index: number): MutableTopic {
  const found = catalog.topics[index];
  if (found === undefined) throw new Error(`test catalog has no topic ${index}`);
  return found;
}

function inputAt(type: MutableType, index: number): MutableInput {
  const found = type.inputs[index];
  if (found === undefined) throw new Error(`test type has no input ${index}`);
  return found;
}

function conversionsOf(type: MutableType): Record<string, string[]> {
  if (type.conversions === undefined) throw new Error("test type has no conversions");
  return type.conversions;
}

function bytesOfText(value: string): Uint8Array {
  return encoder.encode(value);
}

function bytesOf(catalog: unknown): Uint8Array {
  return bytesOfText(JSON.stringify(catalog));
}

function changed(change: (catalog: MutableCatalog) => void): MutableCatalog {
  const catalog = baseCatalog();
  change(catalog);
  return catalog;
}

function caseOf(entry: Change): Case {
  return { name: entry.name, bytes: bytesOf(changed(entry.change)) };
}

/** The decoded payload parsed as plain JSON: what an accepted catalog must equal. */
function plain(bytes: Uint8Array): unknown {
  return JSON.parse(decoder.decode(bytes));
}

/** Names of the cases that were not refused. */
function notRefused(cases: readonly Case[]): string[] {
  return cases.filter((entry) => parser.parse(entry.bytes) !== null).map((entry) => entry.name);
}

/** Names of the cases that were refused or that came back different from the parsed payload. */
function notKept(cases: readonly Case[]): string[] {
  return cases
    .filter((entry) => !isDeepStrictEqual(parser.parse(entry.bytes), plain(entry.bytes)))
    .map((entry) => entry.name);
}

/** The control of every refusal test: the unchanged base is accepted, so a refusal is the change. */
function expectBaseAccepted(): void {
  expect(notKept([{ name: "the valid base catalog", bytes: bytesOf(baseCatalog()) }])).toEqual([]);
}

function expectRefusals(changes: readonly Change[]): void {
  expectBaseAccepted();
  expect(notRefused(changes.map(caseOf))).toEqual([]);
}

function expectAcceptances(changes: readonly Change[]): void {
  expectBaseAccepted();
  expect(notKept(changes.map(caseOf))).toEqual([]);
}

function ofLength(length: number): string {
  return "x".repeat(length);
}

function isoAt(ms: number): string {
  return new Date(ms).toISOString().replace(".000Z", "Z");
}

function withDates(issued: string, expires: string): Change["change"] {
  return (catalog) => {
    catalog.issued_at = issued;
    catalog.expires_at = expires;
  };
}

function sizedInputs(count: number): MutableInput[] {
  return Array.from({ length: count }, (_, index) => input(`in${index}`, "word"));
}

function numbered(prefix: string, count: number): string[] {
  return Array.from({ length: count }, (_, index) => `${prefix}${index}`);
}

function topicsOf(count: number): MutableTopic[] {
  return Array.from({ length: count }, (_, index) => ({
    id: index === 0 ? "alpha-topic" : `t${index}`,
    title: text(`Topic ${index}`, `Tema ${index}`),
  }));
}

/** A small valid type, so that 256 of them stay well under the size cap. */
function smallType(index: number): MutableType {
  return {
    id: `xrpl.m${index}`,
    network: "xrpl",
    topic: "alpha-topic",
    profiles: ["general"],
    title: text("Small", "Pequeño"),
    examples: { en: ["Small"], es: ["Pequeño"] },
    keywords: { en: [], es: [] },
    tool: `xrpl_m${index}`,
    inputs: [],
    fields: [],
  };
}

function typesOf(count: number): MutableType[] {
  return Array.from({ length: count }, (_, index) => smallType(index));
}

function renameFirstTopic(catalog: MutableCatalog, id: string): void {
  topicAt(catalog, 0).id = id;
  typeAt(catalog, 0).topic = id;
}

/** A payload of exactly `size` bytes: the base text followed by spaces (valid JSON whitespace). */
function paddedTo(size: number): Uint8Array {
  const body = JSON.stringify(baseCatalog());
  return bytesOfText(body + " ".repeat(size - bytesOfText(body).length));
}

/** The base text with one string value of the first `fields` element replaced by raw JSON text. */
function withRawField(raw: string): Uint8Array {
  const catalog = changed((target) => {
    typeAt(target, 0).fields = ["RAW"];
  });
  return bytesOfText(JSON.stringify(catalog).replace('"RAW"', raw));
}

const TEXT_SPOTS: readonly {
  readonly name: string;
  readonly set: (catalog: MutableCatalog, value: string) => void;
}[] = [
  {
    name: "topic title",
    set: (catalog, value) => {
      topicAt(catalog, 0).title.en = value;
    },
  },
  {
    name: "example",
    set: (catalog, value) => {
      typeAt(catalog, 0).examples.en[0] = value;
    },
  },
  {
    name: "keyword",
    set: (catalog, value) => {
      typeAt(catalog, 0).keywords.en[0] = value;
    },
  },
  {
    name: "input description",
    set: (catalog, value) => {
      inputAt(typeAt(catalog, 0), 0).description.en = value;
    },
  },
];

function atEverySpot(values: readonly { name: string; text: string }[]): Change[] {
  return TEXT_SPOTS.flatMap((spot) =>
    values.map((value) => ({
      name: `${spot.name}: ${value.name}`,
      change: (catalog: MutableCatalog) => {
        spot.set(catalog, value.text);
      },
    })),
  );
}

// Unassigned in every Unicode version: U+FFFF and U+10FFFF (never a recent addition).
const REFUSED_TEXTS: readonly { name: string; text: string }[] = [
  { name: "U+0000", text: "abc\u0000def" },
  { name: "tab", text: "abc\tdef" },
  { name: "line feed", text: "abc\ndef" },
  { name: "U+0085", text: "abc\u0085def" },
  { name: "U+200B", text: "abc\u200bdef" },
  { name: "U+2028", text: "abc\u2028def" },
  { name: "U+2029", text: "abc\u2029def" },
  { name: "U+202E", text: "abc\u202edef" },
  { name: "U+061C", text: "abc\u061cdef" },
  { name: "U+E000", text: "abc\ue000def" },
  { name: "U+FFFF", text: "abc\uffffdef" },
  { name: "U+10FFFF", text: "abc\u{10ffff}def" },
  { name: "lone U+D800", text: "abc\ud800def" },
  { name: "lone U+DC00", text: "abc\udc00def" },
  { name: "e then U+0301 (not NFC)", text: "cafe\u0301" },
  { name: "leading U+00A0", text: "\u00a0abc" },
  { name: "trailing U+3000", text: "abc\u3000" },
  { name: "empty", text: "" },
  { name: "https URL", text: "https://example.test" },
  { name: "a://b", text: "a://b" },
  { name: "HTTPS://X", text: "HTTPS://X" },
  { name: "route path", text: "/v1/xrpl/foo" },
];

const ACCEPTED_TEXTS: readonly { name: string; text: string }[] = [
  { name: "inner U+00A0", text: "abc\u00a0def" },
  { name: "inner U+3000", text: "abc\u3000def" },
  { name: "double space", text: "abc  def" },
  { name: "see /v1/x", text: "see /v1/x" },
  { name: "/V1/x", text: "/V1/x" },
  { name: "//host/x", text: "//host/x" },
  { name: "mailto", text: "mailto:a@b" },
];

const EXCLUDED_TOOLS: readonly string[] = [
  "xrpl_submit_payment",
  "solana_submit_transfer",
  "solana_credits_topup",
  "xrpl_credits_summary",
  "solana_credits_summary",
  "xrpl_credits_status",
  "solana_credits_status",
];

const KINDS: readonly string[] = [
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
];

const PROFILES: readonly string[] = [
  "general",
  "analyst",
  "market",
  "payments",
  "stablecoins",
  "operations",
  "verification",
];

function toolChange(tool: string): Change {
  const index = tool.startsWith("solana_") ? 1 : 0;
  return {
    name: tool,
    change: (catalog) => {
      typeAt(catalog, index).tool = tool;
    },
  };
}

describe("Catalog schema", () => {
  it("Schema refusals", () => {
    expectRefusals([
      {
        name: "extra member in a type",
        change: (catalog) => {
          typeAt(catalog, 0).extra = true;
        },
      },
      {
        name: "schema question-catalog/2",
        change: (catalog) => {
          catalog.schema = "question-catalog/2";
        },
      },
      {
        name: "issued_at with +00:00",
        change: (catalog) => {
          catalog.issued_at = "2030-04-05T06:07:08+00:00";
        },
      },
      {
        name: "example holding U+202E",
        change: (catalog) => {
          typeAt(catalog, 0).examples.en[0] = "Show\u202e me";
        },
      },
      {
        name: "empty example",
        change: (catalog) => {
          typeAt(catalog, 0).examples.en[0] = "";
        },
      },
      {
        name: "example holding a URL",
        change: (catalog) => {
          typeAt(catalog, 0).examples.en[0] = "https://example.test";
        },
      },
      toolChange("xrpl_submit_payment"),
      toolChange("solana_credits_summary"),
      {
        name: "input of kind email",
        change: (catalog) => {
          inputAt(typeAt(catalog, 0), 0).kind = "email";
        },
      },
      {
        name: "expires_at 364 days after issued_at",
        change: (catalog) => {
          catalog.expires_at = isoAt(Date.parse(catalog.issued_at) + 364 * DAY_MS);
        },
      },
    ]);
    expect(notRefused([{ name: "262,145 bytes", bytes: paddedTo(MAX_BYTES + 1) }])).toEqual([]);
  });

  it("Unsigned-transaction types accepted", () => {
    const catalog = changed((target) => {
      typeAt(target, 0).tool = "xrpl_prepare_payment";
      typeAt(target, 1).tool = "solana_prepare_transfer";
    });
    const parsed = parser.parse(bytesOf(catalog));
    expect(parsed).toEqual(catalog);
    expect(parsed?.types.map((type) => type.tool)).toEqual([
      "xrpl_prepare_payment",
      "solana_prepare_transfer",
    ]);
  });

  it("Structure and closed-list refusals", () => {
    expectRefusals([
      ...[0, 1.5, 9_007_199_254_740_992].map((version) => ({
        name: `version ${version}`,
        change: (catalog: MutableCatalog) => {
          catalog.version = version;
        },
      })),
      {
        name: "version as a string",
        change: (catalog) => {
          catalog.version = "3";
        },
      },
      {
        name: "input kind Decimal",
        change: (catalog) => {
          inputAt(typeAt(catalog, 0), 0).kind = "Decimal";
        },
      },
      {
        name: "empty profiles",
        change: (catalog) => {
          typeAt(catalog, 0).profiles = [];
        },
      },
      {
        name: "unknown profile",
        change: (catalog) => {
          typeAt(catalog, 0).profiles = ["general", "expert"];
        },
      },
      {
        name: "0 english examples",
        change: (catalog) => {
          typeAt(catalog, 0).examples.en = [];
        },
      },
      {
        name: "0 spanish examples",
        change: (catalog) => {
          typeAt(catalog, 0).examples.es = [];
        },
      },
      {
        name: "topic id twice",
        change: (catalog) => {
          topicAt(catalog, 1).id = "alpha-topic";
          typeAt(catalog, 1).topic = "alpha-topic";
        },
      },
      {
        name: "type id twice",
        change: (catalog) => {
          typeAt(catalog, 1).id = "xrpl.sample_one";
          typeAt(catalog, 1).network = "xrpl";
          typeAt(catalog, 1).tool = "xrpl_sample_two";
        },
      },
      {
        name: "profile listed twice",
        change: (catalog) => {
          typeAt(catalog, 0).profiles = ["general", "general"];
        },
      },
      {
        name: "input name used twice",
        change: (catalog) => {
          inputAt(typeAt(catalog, 0), 1).name = "account";
          typeAt(catalog, 0).conversions = { lists: ["account"] };
        },
      },
      {
        name: "topic not listed",
        change: (catalog) => {
          typeAt(catalog, 0).topic = "gamma";
        },
      },
      {
        name: "id does not start with the network",
        change: (catalog) => {
          typeAt(catalog, 0).id = "solana.sample_one";
        },
      },
      {
        name: "tool does not start with the network",
        change: (catalog) => {
          typeAt(catalog, 0).tool = "solana_sample_one";
        },
      },
      {
        name: "conversion names an undeclared input",
        change: (catalog) => {
          conversionsOf(typeAt(catalog, 0)).numbers = ["missing"];
        },
      },
      {
        name: "unknown conversion list",
        change: (catalog) => {
          conversionsOf(typeAt(catalog, 0)).strings = ["account"];
        },
      },
      {
        name: "field path a[][]",
        change: (catalog) => {
          typeAt(catalog, 0).fields = ["a[][]"];
        },
      },
      {
        name: "field path .a",
        change: (catalog) => {
          typeAt(catalog, 0).fields = [".a"];
        },
      },
    ]);
    const proto = bytesOfText(`{"__proto__":{},${JSON.stringify(baseCatalog()).slice(1)}`);
    expect(notRefused([{ name: "__proto__ at the root", bytes: proto }])).toEqual([]);
  });

  it("Every object refuses unknown members", () => {
    const extra = (name: string, add: (catalog: MutableCatalog) => void): Change => ({
      name,
      change: add,
    });
    expectRefusals([
      extra("root", (catalog) => {
        catalog.extra = 1;
      }),
      extra("topic", (catalog) => {
        topicAt(catalog, 0).extra = 1;
      }),
      extra("topic title", (catalog) => {
        Object.assign(topicAt(catalog, 0).title, { fr: "Alpha" });
      }),
      extra("type title", (catalog) => {
        Object.assign(typeAt(catalog, 0).title, { fr: "Un" });
      }),
      extra("examples", (catalog) => {
        Object.assign(typeAt(catalog, 0).examples, { fr: ["Un"] });
      }),
      extra("keywords", (catalog) => {
        Object.assign(typeAt(catalog, 0).keywords, { fr: ["un"] });
      }),
      extra("input", (catalog) => {
        inputAt(typeAt(catalog, 0), 0).extra = 1;
      }),
      extra("input description", (catalog) => {
        Object.assign(inputAt(typeAt(catalog, 0), 0).description, { fr: "Le" });
      }),
    ]);
    const proto = JSON.stringify(baseCatalog()).replace(
      '"tool":"xrpl_sample_one"',
      '"tool":"xrpl_sample_one","__proto__":{}',
    );
    expect(notRefused([{ name: "__proto__ in a type", bytes: bytesOfText(proto) }])).toEqual([]);
  });

  it("Patterns, required members and wrong types refused", () => {
    const remove = (name: string, drop: (catalog: MutableCatalog) => void): Change => ({
      name: `missing ${name}`,
      change: drop,
    });
    expectRefusals([
      ...["Alpha", "1alpha", "alpha_one"].map((id) => ({
        name: `topic id ${id}`,
        change: (catalog: MutableCatalog) => renameFirstTopic(catalog, id),
      })),
      ...["xrpl.Upper", "xrpl.1a", "xrpl_x", "other.x", "xrpl."].map((id) => ({
        name: `type id ${id}`,
        change: (catalog: MutableCatalog) => {
          typeAt(catalog, 0).id = id;
        },
      })),
      ...["xrpl_", "xrpl_Upper", "xrpl_a-b"].map((tool) => ({
        name: `tool ${tool}`,
        change: (catalog: MutableCatalog) => {
          typeAt(catalog, 0).tool = tool;
        },
      })),
      ...["Account", "1abc", "ac_count"].map((name) => ({
        name: `input name ${name}`,
        change: (catalog: MutableCatalog) => {
          inputAt(typeAt(catalog, 0), 3).name = name;
        },
      })),
      ...["a..b", "a.1b", "a.b[]c", "a b", ""].map((path) => ({
        name: `field path ${path}`,
        change: (catalog: MutableCatalog) => {
          typeAt(catalog, 0).fields = [path];
        },
      })),
      {
        name: "network ethereum",
        change: (catalog) => {
          typeAt(catalog, 0).network = "ethereum";
        },
      },
      {
        name: "profile General",
        change: (catalog) => {
          typeAt(catalog, 0).profiles = ["General"];
        },
      },
      {
        name: "required as a string",
        change: (catalog) => {
          inputAt(typeAt(catalog, 0), 0).required = "yes" as unknown as boolean;
        },
      },
      {
        name: "title as a plain string",
        change: (catalog) => {
          typeAt(catalog, 0).title = "Sample" as unknown as MutableText;
        },
      },
      remove("tool", (catalog) => {
        Reflect.deleteProperty(typeAt(catalog, 0), "tool");
      }),
      remove("inputs", (catalog) => {
        Reflect.deleteProperty(typeAt(catalog, 0), "inputs");
      }),
      remove("fields", (catalog) => {
        Reflect.deleteProperty(typeAt(catalog, 0), "fields");
      }),
      remove("examples", (catalog) => {
        Reflect.deleteProperty(typeAt(catalog, 0), "examples");
      }),
      remove("input description", (catalog) => {
        Reflect.deleteProperty(inputAt(typeAt(catalog, 0), 0), "description");
      }),
      remove("root topics", (catalog) => {
        Reflect.deleteProperty(catalog, "topics");
      }),
      remove("root expires_at", (catalog) => {
        Reflect.deleteProperty(catalog, "expires_at");
      }),
    ]);
  });

  it("Text and link rule refusals", () => {
    expectRefusals(atEverySpot(REFUSED_TEXTS));
    expect(notKept(atEverySpot(ACCEPTED_TEXTS).map(caseOf))).toEqual([]);
  });

  it("Excluded tools refused", () => {
    expectRefusals(EXCLUDED_TOOLS.map(toolChange));
  });

  it("Window refusals", () => {
    const start = Date.parse("2030-04-05T06:07:08Z");
    expectRefusals([
      {
        name: "expires_at equal to issued_at",
        change: withDates("2030-04-05T06:07:08Z", "2030-04-05T06:07:08Z"),
      },
      {
        name: "expires_at before issued_at",
        change: withDates("2030-04-05T06:07:08Z", isoAt(start - DAY_MS)),
      },
      {
        name: "expires_at 366 days after",
        change: withDates("2030-04-05T06:07:08Z", isoAt(start + 366 * DAY_MS)),
      },
      {
        name: "expires_at 1 ms past one year",
        change: withDates("2030-04-05T06:07:08Z", "2031-04-05T06:07:08.001Z"),
      },
      {
        name: "29 February to 1 March",
        change: withDates("2028-02-29T10:00:00Z", "2029-03-01T10:00:00Z"),
      },
      {
        name: "28 February 2027 to 29 February 2028",
        change: withDates("2027-02-28T10:00:00Z", "2028-02-29T10:00:00Z"),
      },
      ...["2030-04-05T06:07Z", "2030-04-05T06:07:08z", "2030-02-30T06:07:08Z", "2030-04-05"].map(
        (issued) => ({
          name: `issued_at ${issued}`,
          change: withDates(issued, "2031-04-05T06:07:08Z"),
        }),
      ),
      ...["2031-04-05T06:07Z", "2031-04-05T06:07:08z", "2031-02-30T06:07:08Z", "2031-04-05"].map(
        (expires) => ({
          name: `expires_at ${expires}`,
          change: withDates("2030-04-05T06:07:08Z", expires),
        }),
      ),
    ]);
  });

  it("Window accepted", () => {
    expectAcceptances([
      {
        name: "29 February to 28 February",
        change: withDates("2028-02-29T10:00:00Z", "2029-02-28T10:00:00Z"),
      },
      {
        name: "same milliseconds",
        change: withDates("2026-12-11T00:00:00.123Z", "2027-12-11T00:00:00.123Z"),
      },
      {
        name: "fraction .5 and .500",
        change: withDates("2026-12-11T00:00:00.5Z", "2027-12-11T00:00:00.500Z"),
      },
    ]);
  });

  it("Limits refused one past the cap", () => {
    expectRefusals([
      {
        name: "33 topics",
        change: (catalog) => {
          catalog.topics = topicsOf(33);
          typeAt(catalog, 1).topic = "alpha-topic";
        },
      },
      {
        name: "257 types",
        change: (catalog) => {
          catalog.types = typesOf(257);
        },
      },
      {
        name: "6 examples",
        change: (catalog) => {
          typeAt(catalog, 0).examples.en = numbered("Example ", 6);
        },
      },
      {
        name: "25 keywords",
        change: (catalog) => {
          typeAt(catalog, 0).keywords.en = numbered("kw", 25);
        },
      },
      {
        name: "17 inputs",
        change: (catalog) => {
          typeAt(catalog, 0).inputs = sizedInputs(17);
          Reflect.deleteProperty(typeAt(catalog, 0), "conversions");
        },
      },
      {
        name: "25 fields",
        change: (catalog) => {
          typeAt(catalog, 0).fields = numbered("f", 25);
        },
      },
      {
        name: "17 names in one conversion list",
        change: (catalog) => {
          conversionsOf(typeAt(catalog, 0)).numbers = Array<string>(17).fill("depth");
        },
      },
      {
        name: "161-character example",
        change: (catalog) => {
          typeAt(catalog, 0).examples.en[0] = ofLength(161);
        },
      },
      {
        name: "41-character keyword",
        change: (catalog) => {
          typeAt(catalog, 0).keywords.en[0] = ofLength(41);
        },
      },
      {
        name: "121-character type title",
        change: (catalog) => {
          typeAt(catalog, 0).title.en = ofLength(121);
        },
      },
      {
        name: "121-character topic title",
        change: (catalog) => {
          topicAt(catalog, 0).title.es = ofLength(121);
        },
      },
      {
        name: "161-character input description",
        change: (catalog) => {
          inputAt(typeAt(catalog, 0), 0).description.es = ofLength(161);
        },
      },
      {
        name: "97-character field path",
        change: (catalog) => {
          typeAt(catalog, 0).fields = [ofLength(97)];
        },
      },
      {
        name: "33-character input name",
        change: (catalog) => {
          inputAt(typeAt(catalog, 0), 3).name = `a${ofLength(32)}`;
        },
      },
      {
        name: "49 characters after the dot in a type id",
        change: (catalog) => {
          typeAt(catalog, 0).id = `xrpl.a${ofLength(48)}`;
        },
      },
      {
        name: "64 characters after the prefix in a tool",
        change: (catalog) => {
          typeAt(catalog, 0).tool = `xrpl_${ofLength(64)}`;
        },
      },
      {
        name: "33-character topic id",
        change: (catalog) => {
          renameFirstTopic(catalog, `a${ofLength(32)}`);
        },
      },
      {
        name: "title of 121 U+1F600",
        change: (catalog) => {
          typeAt(catalog, 0).title.en = "\u{1F600}".repeat(121);
        },
      },
    ]);
  });

  it("Limits accepted at the cap", () => {
    expectAcceptances([
      {
        name: "32 topics",
        change: (catalog) => {
          catalog.topics = topicsOf(32);
          typeAt(catalog, 1).topic = "alpha-topic";
        },
      },
      {
        name: "256 types",
        change: (catalog) => {
          catalog.types = typesOf(256);
        },
      },
      {
        name: "5 examples",
        change: (catalog) => {
          typeAt(catalog, 0).examples.en = numbered("Example ", 5);
        },
      },
      {
        name: "24 keywords",
        change: (catalog) => {
          typeAt(catalog, 0).keywords.en = numbered("kw", 24);
        },
      },
      {
        name: "16 inputs",
        change: (catalog) => {
          typeAt(catalog, 0).inputs = sizedInputs(16);
          Reflect.deleteProperty(typeAt(catalog, 0), "conversions");
        },
      },
      {
        name: "24 fields",
        change: (catalog) => {
          typeAt(catalog, 0).fields = numbered("f", 24);
        },
      },
      {
        name: "16 names in one conversion list",
        change: (catalog) => {
          conversionsOf(typeAt(catalog, 0)).numbers = Array<string>(16).fill("depth");
        },
      },
      {
        name: "160-character example",
        change: (catalog) => {
          typeAt(catalog, 0).examples.en[0] = ofLength(160);
        },
      },
      {
        name: "40-character keyword",
        change: (catalog) => {
          typeAt(catalog, 0).keywords.en[0] = ofLength(40);
        },
      },
      {
        name: "120-character type title",
        change: (catalog) => {
          typeAt(catalog, 0).title.en = ofLength(120);
        },
      },
      {
        name: "120-character topic title",
        change: (catalog) => {
          topicAt(catalog, 0).title.es = ofLength(120);
        },
      },
      {
        name: "160-character input description",
        change: (catalog) => {
          inputAt(typeAt(catalog, 0), 0).description.es = ofLength(160);
        },
      },
      {
        name: "96-character field path",
        change: (catalog) => {
          typeAt(catalog, 0).fields = [ofLength(96)];
        },
      },
      {
        name: "32-character input name",
        change: (catalog) => {
          inputAt(typeAt(catalog, 0), 3).name = `a${ofLength(31)}`;
        },
      },
      {
        name: "48 characters after the dot in a type id",
        change: (catalog) => {
          typeAt(catalog, 0).id = `xrpl.a${ofLength(47)}`;
        },
      },
      {
        name: "63 characters after the prefix in a tool",
        change: (catalog) => {
          typeAt(catalog, 0).tool = `xrpl_${ofLength(63)}`;
        },
      },
      {
        name: "32-character topic id",
        change: (catalog) => {
          renameFirstTopic(catalog, `a${ofLength(31)}`);
        },
      },
      {
        name: "title of 120 U+1F600",
        change: (catalog) => {
          typeAt(catalog, 0).title.en = "\u{1F600}".repeat(120);
        },
      },
      {
        name: "empty topics and types",
        change: (catalog) => {
          catalog.topics = [];
          catalog.types = [];
        },
      },
    ]);
    const padded = paddedTo(MAX_BYTES);
    expect(padded.byteLength).toBe(MAX_BYTES);
    expect(notKept([{ name: "262,144 bytes", bytes: padded }])).toEqual([]);
  });

  it("Closed lists accepted", () => {
    expectAcceptances([
      {
        name: "all 16 input kinds",
        change: (catalog) => {
          typeAt(catalog, 0).inputs = KINDS.map((kind, index) => input(`in${index}`, kind));
          Reflect.deleteProperty(typeAt(catalog, 0), "conversions");
        },
      },
      {
        name: "all 7 profiles",
        change: (catalog) => {
          typeAt(catalog, 0).profiles = [...PROFILES];
        },
      },
      {
        name: "both networks",
        change: () => undefined,
      },
    ]);
  });

  it("Rules the API does not have are not added", () => {
    expectAcceptances([
      {
        name: "unused topic",
        change: (catalog) => {
          catalog.topics.push({ id: "unused", title: text("Unused", "Sin uso") });
        },
      },
      {
        name: "same tool in two types",
        change: (catalog) => {
          catalog.types.push({ ...smallType(0), tool: typeAt(catalog, 0).tool });
        },
      },
      {
        name: "repeated field path",
        change: (catalog) => {
          typeAt(catalog, 0).fields = ["sample.value", "sample.value"];
        },
      },
      {
        name: "same input name twice in one conversion list",
        change: (catalog) => {
          conversionsOf(typeAt(catalog, 0)).numbers = ["depth", "depth"];
        },
      },
      {
        name: "empty conversions object",
        change: (catalog) => {
          typeAt(catalog, 0).conversions = {};
        },
      },
      {
        name: "no conversions member",
        change: (catalog) => {
          Reflect.deleteProperty(typeAt(catalog, 0), "conversions");
        },
      },
      {
        name: "no keywords",
        change: (catalog) => {
          typeAt(catalog, 0).keywords = { en: [], es: [] };
        },
      },
      {
        name: "no fields",
        change: (catalog) => {
          typeAt(catalog, 0).fields = [];
        },
      },
      {
        name: "no inputs",
        change: (catalog) => {
          typeAt(catalog, 0).inputs = [];
          Reflect.deleteProperty(typeAt(catalog, 0), "conversions");
        },
      },
      {
        name: "examples of different lengths in en and es",
        change: (catalog) => {
          typeAt(catalog, 0).examples = { en: ["One", "Two", "Three"], es: ["Uno"] };
        },
      },
      {
        name: "a tool that only resembles an excluded name",
        change: (catalog) => {
          typeAt(catalog, 0).tool = "xrpl_submit_payment_preview";
          typeAt(catalog, 1).tool = "solana_credits_topup2";
        },
      },
    ]);
  });

  it("Undecodable payload refused", () => {
    const valid = bytesOf(baseCatalog());
    // One 0xff byte inside a string value: the JSON stays well formed, so only a fatal decoder
    // refuses it (a lenient one turns the byte into U+FFFD and the catalog would parse).
    const marked = JSON.stringify(baseCatalog()).replace("Sample one", "Sample X one");
    const invalidUtf8 = bytesOfText(marked);
    invalidUtf8[marked.indexOf("X")] = 0xff;
    const withBom = new Uint8Array([0xef, 0xbb, 0xbf, ...valid]);
    const cases: readonly Case[] = [
      { name: "invalid UTF-8", bytes: invalidUtf8 },
      { name: "byte order mark before JSON", bytes: withBom },
      { name: "not JSON", bytes: bytesOfText("not json") },
      { name: "empty payload", bytes: new Uint8Array() },
      { name: "null", bytes: bytesOfText("null") },
      { name: "array", bytes: bytesOfText("[]") },
      { name: "string", bytes: bytesOfText('"question-catalog/1"') },
      {
        name: "field nested 100,000 levels",
        bytes: withRawField("[".repeat(100_000) + "]".repeat(100_000)),
      },
    ];
    expectBaseAccepted();
    expect(() => cases.forEach((entry) => parser.parse(entry.bytes))).not.toThrow();
    expect(notRefused(cases)).toEqual([]);
  });

  it("Starter catalog passes the schema", () => {
    const bytes = new Uint8Array(
      readFileSync(new URL("../../../fixtures/starter-questions.json", import.meta.url)),
    );
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(STARTER_SHA256);
    const parsed = parser.parse(bytes);
    expect(parsed).not.toBeNull();
    expect(parsed).toEqual(plain(bytes));
  });

  it("Starter fixture has the recorded hash", () => {
    const bytes = readFileSync(
      new URL("../../../fixtures/starter-questions.json", import.meta.url),
    );
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(STARTER_SHA256);
    expect(bytes.byteLength).toBe(74_283);
  });
});
