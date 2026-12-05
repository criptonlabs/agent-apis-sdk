import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";
import { z } from "zod";

type Json = Record<string, any>;

const SUMMARY_PATH = "/v1/pro/credits/summary";
/** The module of the summary schema (design D9, Contracts), imported at run time. */
const SUMMARY_MODULE = "../../src/infrastructure/credits/credit-summary.js";

// Shared with both kits' contract tests (kit-solana design D10).
const openapi = JSON.parse(
  readFileSync(new URL("../../../../tests/fixtures/openapi.json", import.meta.url), "utf8"),
) as Json;

/** The API's 200 example of the credit summary (`tests/fixtures/credit-summary.json`). */
const fixture: unknown = JSON.parse(
  readFileSync(new URL("../fixtures/credit-summary.json", import.meta.url), "utf8"),
);

/** The module's exports, or none when it cannot be loaded, so the schema assertion reports it. */
async function summaryModule(): Promise<Record<string, unknown>> {
  try {
    return (await import(SUMMARY_MODULE)) as Record<string, unknown>;
  } catch {
    return {};
  }
}

/** `creditSummaryBody`, after asserting that it is a zod schema. */
async function creditSummaryBody(): Promise<z.ZodType> {
  const schema = (await summaryModule()).creditSummaryBody;
  expect(schema, "creditSummaryBody is a zod schema").toBeInstanceOf(z.ZodType);
  return schema as z.ZodType;
}

function resolveIn(root: Json, node: Json | undefined): Json {
  let current = node ?? {};
  while (typeof current.$ref === "string") {
    const parts = (current.$ref as string).replace(/^#\//, "").split("/");
    current = parts.reduce<Json>((acc, part) => acc[part], root);
  }
  return current;
}

// Non-null branches of a node in the document `root`: `$ref` resolved, `anyOf` / `oneOf`
// flattened and `null` branches dropped (kit-api-sync-0-27 design D3).
function branchesOf(root: Json, node: Json | undefined): Json[] {
  const current = resolveIn(root, node);
  const nested: Json[] = [...(current.anyOf ?? []), ...(current.oneOf ?? [])];
  if (nested.length === 0) return current.type === "null" ? [] : [current];
  return nested.flatMap((branch) => branchesOf(root, branch));
}

// Enum set of a node: the values of its branches' `enum`, without the `null` of a nullable
// `type` array, sorted; undefined when no branch lists values.
function enumSet(root: Json, node: Json | undefined): unknown[] | undefined {
  const values = branchesOf(root, node).flatMap((branch: Json) =>
    Array.isArray(branch.enum) ? branch.enum.filter((v: unknown) => v !== null) : [],
  );
  const byJson = (a: unknown, b: unknown) => JSON.stringify(a).localeCompare(JSON.stringify(b));
  return values.length > 0 ? values.sort(byJson) : undefined;
}

function propertiesOf(root: Json, node: Json | undefined): Record<string, Json> | undefined {
  return branchesOf(root, node).find((branch) => branch.properties !== undefined)?.properties;
}

function itemsOf(root: Json, node: Json | undefined): Json | undefined {
  return branchesOf(root, node).find((branch) => branch.items !== undefined)?.items;
}

function sortedKeys(properties: Record<string, Json> | undefined): string[] {
  return Object.keys(properties ?? {}).sort((a, b) => a.localeCompare(b));
}

interface Side {
  root: Json;
  node: Json | undefined;
}

function enumDrift(kit: Side, snap: Side, path: string): string[] {
  const kitEnum = JSON.stringify(enumSet(kit.root, kit.node));
  const snapEnum = JSON.stringify(enumSet(snap.root, snap.node));
  return kitEnum === snapEnum ? [] : [`${path}: enum kit ${kitEnum} snapshot ${snapEnum}`];
}

function propertyDrift(kit: Side, snap: Side, path: string): string[] {
  const kitProps = propertiesOf(kit.root, kit.node);
  const snapProps = propertiesOf(snap.root, snap.node);
  if (kitProps === undefined && snapProps === undefined) return [];
  const kitNames = sortedKeys(kitProps);
  const snapNames = sortedKeys(snapProps);
  const problems =
    JSON.stringify(kitNames) === JSON.stringify(snapNames)
      ? []
      : [`${path}: properties kit ${kitNames.join(",")} snapshot ${snapNames.join(",")}`];
  for (const name of kitNames.filter((n) => snapNames.includes(n))) {
    problems.push(
      ...drift(
        { root: kit.root, node: kitProps?.[name] },
        { root: snap.root, node: snapProps?.[name] },
        `${path}.${name}`,
      ),
    );
  }
  return problems;
}

function itemDrift(kit: Side, snap: Side, path: string): string[] {
  const kitItems = itemsOf(kit.root, kit.node);
  const snapItems = itemsOf(snap.root, snap.node);
  if (kitItems === undefined && snapItems === undefined) return [];
  if (kitItems === undefined || snapItems === undefined) return [`${path}[]: array on one side`];
  return drift(
    { root: kit.root, node: kitItems },
    { root: snap.root, node: snapItems },
    `${path}[]`,
  );
}

// Property-name and enum differences at every object and array-item depth (design D3).
function drift(kit: Side, snap: Side, path: string): string[] {
  return [
    ...enumDrift(kit, snap, path),
    ...propertyDrift(kit, snap, path),
    ...itemDrift(kit, snap, path),
  ];
}

describe("credit summary schema contract", () => {
  it(`schema of ${SUMMARY_PATH} matches the snapshot property names and enums`, async () => {
    const kit = z.toJSONSchema(await creditSummaryBody()) as Json;
    const snap =
      openapi.paths[SUMMARY_PATH].get.responses["200"].content["application/json"].schema;
    expect(drift({ root: kit, node: kit }, { root: openapi, node: snap }, SUMMARY_PATH)).toEqual(
      [],
    );
  });

  it("the credit summary fixture parses with the summary schema", async () => {
    const parsed = (await creditSummaryBody()).safeParse(fixture);
    expect(parsed.success).toBe(true);
  });
});
