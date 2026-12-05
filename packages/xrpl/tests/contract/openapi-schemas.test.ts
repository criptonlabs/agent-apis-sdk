import { ApiClient } from "@criptonlabs/agent-apis-core";
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";
import { z } from "zod";
import { FakeTransport } from "../../../core/tests/support/fake-transport.js";
import { createXrplDataClient } from "../../src/infrastructure/http/xrpl-client.js";
import { RESPONSE_SCHEMAS, XRPL_ROUTE_PATHS } from "../../src/infrastructure/http/schemas.js";

type Json = Record<string, any>;
const here = new URL("../fixtures/", import.meta.url);
// Shared with the Solana kit (kit-solana design D10).
const openapi = JSON.parse(
  readFileSync(new URL("../../../../tests/fixtures/openapi.json", import.meta.url), "utf8"),
) as Json;

function resolveIn(root: Json, node: Json | undefined): Json {
  let current = node ?? {};
  while (typeof current.$ref === "string") {
    const parts = (current.$ref as string).replace(/^#\//, "").split("/");
    current = parts.reduce<Json>((acc, part) => acc[part], root);
  }
  return current;
}

function resolve(node: Json | undefined): Json {
  return resolveIn(openapi, node);
}

function snapshotSchema(path: string): Json {
  const op = openapi.paths[path].get;
  return resolve(op.responses["200"].content["application/json"].schema);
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

const FIXTURE_BY_PATH: Record<string, string> = {
  "/v1/xrpl/fee": "fee",
  "/v1/xrpl/health": "health",
  "/v1/xrpl/network/health": "network-health",
  "/v1/xrpl/health/history": "health-history",
  "/v1/xrpl/ledger/latest": "ledger-latest",
  "/v1/xrpl/orderbook": "orderbook",
  "/v1/xrpl/slippage": "slippage",
  "/v1/xrpl/amm/{a}/{b}": "amm",
  "/v1/xrpl/account/{address}/summary": "account-summary",
  "/v1/xrpl/account/{address}/lines": "account-lines",
  "/v1/xrpl/account/{address}/transactions": "account-transactions",
  "/v1/xrpl/token/{asset}": "token",
  "/v1/xrpl/payment-readiness": "payment-readiness",
  "/v1/xrpl/paths": "paths",
  "/v1/xrpl/address/{address}/kind": "address-kind",
  "/v1/xrpl/stablecoin/{asset}": "stablecoin",
  "/v1/xrpl/mpt/{mpt_issuance_id}": "mpt",
  "/v1/xrpl/payment/verify": "payment-verify",
  "/v1/xrpl/x402/preflight": "x402-preflight",
  "/v1/xrpl/domain/{domain_id}/eligibility": "domain-eligibility",
  "/v1/xrpl/account/{address}/offers": "account-offers",
  "/v1/xrpl/account/{address}/commitments": "account-commitments",
  "/v1/xrpl/metrics/pressure": "metrics-pressure",
  "/v1/xrpl/metrics/peg": "metrics-peg",
  "/v1/xrpl/metrics/fx-basis": "metrics-fx-basis",
  "/v1/xrpl/metrics/arbitrage": "metrics-arbitrage",
  "/v1/xrpl/metrics/liquidity-stress": "metrics-liquidity-stress",
  "/v1/xrpl/metrics/network": "metrics-network",
  "/v1/xrpl/metrics/network-history": "metrics-network-history",
  "/v1/xrpl/metrics/amm-flow": "metrics-amm-flow",
  "/v1/xrpl/metrics/book-trend": "metrics-book-trend",
};

// Response fields that D3 of kit-api-sync makes forward-compatible code lists, by name, with the
// enum fields of kit-api-sync-0-27 design D2 and kit-endpoint-audit design D11. An entry matches
// the trailing segments of the field path, so a name that is also a strict enum elsewhere is
// qualified by its parent (`baseline.window`: the health history `window` stays strict) or, where
// the parent path is the same, by the route (`<route>#window`: the echoed windows of the network
// history and book trend, kit-sync-035 design D2).
const CODE_FIELDS = [
  "verdict",
  "reasons",
  "warnings",
  "blockers",
  "checks_failed",
  "status",
  "state",
  "band",
  "amm_status",
  "obligations_status",
  "best",
  "side",
  "cache",
  "ledger_state",
  "role",
  "direction",
  "server_state",
  "destination_kind",
  "default_account_state",
  "kind",
  "payment_hints",
  "route",
  "figure",
  "components.name",
  "dex_verdict",
  "dex_membership",
  "credential_verdict",
  "account_kind",
  "valuation.flag",
  "registry_entry.peg",
  "baseline.window",
  "time_in_band.window",
  "fee_regime",
  "figures",
  "/v1/xrpl/metrics/network-history#window",
  "/v1/xrpl/metrics/book-trend#window",
];

function isCodeField(route: string, path: string[]): boolean {
  const joined = path.join(".");
  return CODE_FIELDS.some((entry) => {
    const [qualifier, name] = entry.includes("#") ? entry.split("#") : [route, entry];
    return (
      qualifier === route && name !== undefined && (joined === name || joined.endsWith(`.${name}`))
    );
  });
}

interface CodeField {
  path: string[];
  values: string[];
}

function codeFieldsOf(route: string, schema: Json, parents: string[] = []): CodeField[] {
  const found: CodeField[] = [];
  for (const [name, raw] of Object.entries<Json>(resolve(schema).properties ?? {})) {
    const prop = resolve(raw);
    const leaf = prop.type === "array" ? resolve(prop.items) : prop;
    const path = [...parents, name];
    if (isCodeField(route, path) && Array.isArray(leaf.enum)) {
      found.push({ path, values: leaf.enum.filter((v: unknown) => typeof v === "string") });
    }
    found.push(...codeFieldsOf(route, leaf, path));
  }
  return found;
}

function stepInto(node: any): any {
  if (node?.element) return node.element;
  return typeof node?.unwrap === "function" ? node.unwrap() : undefined;
}

function knownOf(node: any): readonly string[] | undefined {
  let current = node;
  while (current && !Array.isArray(current.known)) current = stepInto(current);
  return current?.known;
}

function kitField(schema: unknown, path: string[]): unknown {
  let node: any = schema;
  for (const key of path) {
    while (node && !node.shape) node = stepInto(node);
    node = node?.shape?.[key];
  }
  return node;
}

function knownProblem(known: readonly string[] | undefined, field: CodeField): string | undefined {
  if (!known) return `${field.path.join(".")}: no known list`;
  const absent = field.values.filter((value) => !known.includes(value));
  return absent.length > 0 ? `${field.path.join(".")}: missing ${absent.join(", ")}` : undefined;
}

const ROUTES = XRPL_ROUTE_PATHS;

describe("OpenAPI snapshot contract", () => {
  it("snapshot is API 0.35.0", () => {
    expect(openapi.info.version).toBe("0.35.0");
  });

  it("the route list is the snapshot's non-pro XRPL paths", () => {
    const published = Object.keys(openapi.paths)
      .filter((path) => path.startsWith("/v1/xrpl/"))
      .sort((a, b) => a.localeCompare(b));
    expect(published).toHaveLength(31);
    expect([...XRPL_ROUTE_PATHS].sort((a, b) => a.localeCompare(b))).toEqual(published);
  });

  it("every OpenAPI code value is in the kit's known list", () => {
    const fields = ROUTES.flatMap((route) =>
      codeFieldsOf(route, snapshotSchema(route)).map((field) => ({ route, field })),
    );
    const known = fields.map(({ route, field }) => ({
      route,
      field,
      list: knownOf(kitField(RESPONSE_SCHEMAS[route], field.path)),
    }));
    const checked = known.filter(({ list }) => list !== undefined);
    expect(fields.length).toBeGreaterThan(0);
    expect(checked).toHaveLength(fields.length);
    expect(
      known
        .map(({ route, field, list }) => {
          const problem = knownProblem(list, field);
          return problem ? `${route} ${problem}` : undefined;
        })
        .filter((problem) => problem !== undefined),
    ).toEqual([]);
  });

  for (const path of XRPL_ROUTE_PATHS) {
    it(`schema of ${path} matches the snapshot property names and enums`, () => {
      const kit = z.toJSONSchema(RESPONSE_SCHEMAS[path]) as Json;
      const snap = openapi.paths[path].get.responses["200"].content["application/json"].schema;
      expect(drift({ root: kit, node: kit }, { root: openapi, node: snap }, path)).toEqual([]);
    });
  }

  it("every fixture parses with its route schema", () => {
    const files = readdirSync(new URL("responses/", here))
      .filter((f) => f.endsWith(".json"))
      .map((f) => f.replace(/\.json$/, ""))
      .sort((a, b) => a.localeCompare(b));
    expect(files).toEqual(Object.values(FIXTURE_BY_PATH).sort((a, b) => a.localeCompare(b)));
    const failing: string[] = [];
    for (const path of XRPL_ROUTE_PATHS) {
      const body = JSON.parse(
        readFileSync(new URL(`responses/${FIXTURE_BY_PATH[path]}.json`, here), "utf8"),
      );
      const parsed = RESPONSE_SCHEMAS[path].safeParse(body);
      if (!parsed.success) failing.push(path);
    }
    expect(failing).toEqual([]);
  });

  it("query parameters the client sends are documented", async () => {
    const fake = new FakeTransport().respondWith((request) => {
      const name = FIXTURE_BY_PATH[matchPath(new URL(request.url).pathname)] as string;
      return { body: JSON.parse(readFileSync(new URL(`responses/${name}.json`, here), "utf8")) };
    });
    const api = new ApiClient(
      { network: "xrpl", productToken: "agent-apis-xrpl/0.0.0" },
      { transport: fake.transport },
    );
    const c = createXrplDataClient(api) as ClientWithNewOperations;
    for (const name of NEW_OPERATIONS) {
      expect(typeof (c as Partial<ClientWithNewOperations>)[name], `${name} is an operation`).toBe(
        "function",
      );
    }
    await callExistingOperations(c);
    await callNewOperations(c);
    expect(fake.requests).toHaveLength(XRPL_ROUTE_PATHS.length);
    for (const request of fake.requests) {
      const url = new URL(request.url);
      const path = matchPath(url.pathname);
      const documented = (openapi.paths[path].get.parameters ?? [])
        .map((p: Json) => resolve(p))
        .filter((p: Json) => p.in === "query")
        .map((p: Json) => p.name as string);
      for (const key of url.searchParams.keys()) {
        expect(documented, `${path} ${key}`).toContain(key);
      }
    }
    // The new parameters really travel, so the documented check above cannot pass vacuously.
    expectParametersTravel(fake);
  });
});

const A = "rhub8VRN55s94qWKDv6jmDy1pUykJzF3wq";
const B = "rN7n7otQDd6FczFgLdSqtcsAUxDkw6fzRH";
const I = "USD.rvYAfWj5gh67oV6fW32ZzP3Aw4Eubs59B";
const DOMAIN_ID = "DBABFD44A80DB623522628550B270FA5E2A845341E137530728E2E3699181A4E";
const CREDENTIAL_ID = "006E72B33796BEC170F5732535B6D44E688631B83A0E2E2BBD26E82118EA8290";
const TX_HASH = "002C12C53476173ABC1001505C40A24CCC90F642480C924C1B748E339FA1B069";
const MPT_ID = "05FA6AB8561E39FA605779B829BB5974E82B40AF173D6AF3";
const RLUSD_CODE = "524C555344000000000000000000000000000000";
const RLUSD_ISSUER = "rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De";
const RLUSD = `${RLUSD_CODE}.${RLUSD_ISSUER}`;
const USDC = "5553444300000000000000000000000000000000.rGm7WCVp9gb4jZHWTEtGUr4dd74z2XuWhE";

// The operations of the API 0.27 routes (kit-endpoint-audit design Contracts) and of the API 0.35
// routes (kit-sync-035 design D5).
const NEW_OPERATIONS = [
  "addressKind",
  "stablecoin",
  "mpt",
  "paymentVerify",
  "x402Preflight",
  "domainEligibility",
  "accountOffers",
  "accountCommitments",
  "metricsPressure",
  "metricsPeg",
  "metricsFxBasis",
  "metricsArbitrage",
  "metricsLiquidityStress",
  "metricsNetwork",
  "metricsNetworkHistory",
  "metricsAmmFlow",
  "metricsBookTrend",
] as const;

// Loose until the kit defines the operations (kit-endpoint-audit task 2.2), so that this file
// compiles and fails on the assertion that each operation exists.
type NewOperation = (...args: any[]) => Promise<unknown>;
type ClientWithNewOperations = ReturnType<typeof createXrplDataClient> &
  Record<(typeof NEW_OPERATIONS)[number], NewOperation>;

async function callExistingOperations(c: ClientWithNewOperations): Promise<void> {
  await c.fee();
  await c.health();
  await c.networkHealth();
  await c.healthHistory({ window: "24h" });
  await c.latestLedger();
  await c.orderbook({ base: "XRP", quote: I, depth: 10, domain: DOMAIN_ID });
  await c.slippage({
    base: "XRP",
    quote: I,
    amount: "1",
    depth: 10,
    side: "sell",
    domain: DOMAIN_ID,
  });
  await c.amm("XRP", I);
  await c.accountSummary(A);
  await c.accountLines(A, { limit: 10, peer: B, marker: "m" });
  await c.accountTransactions(A, { limit: 1, marker: "m" });
  await c.token(I);
  await c.paymentReadiness({
    source: A,
    destination: B,
    asset: "XRP",
    amount: "1",
    destinationTag: 1,
    credentials: [CREDENTIAL_ID],
  });
  await c.paths({
    source: A,
    destination: B,
    asset: "XRP",
    amount: "1",
    sendMaxAsset: I,
    sendMax: "2",
    sourceAssets: [I],
  });
}

// Every new operation with every optional parameter.
async function callNewOperations(c: ClientWithNewOperations): Promise<void> {
  await c.addressKind(A);
  await c.stablecoin(RLUSD);
  await c.mpt(MPT_ID);
  await c.paymentVerify({
    hash: TX_HASH,
    destination: B,
    asset: "XRP",
    amount: "0.00001",
    destinationTag: 12345,
    source: A,
    lastLedgerSequence: 108267504,
  });
  await c.x402Preflight({
    asset: RLUSD_CODE,
    issuer: RLUSD_ISSUER,
    amount: "1",
    payTo: B,
    payer: A,
    destinationTag: 12345,
  });
  await c.domainEligibility(DOMAIN_ID, { account: A });
  await c.accountOffers(A, { limit: 20, marker: "m" });
  await c.accountCommitments(A);
  await c.metricsPressure({ base: "XRP", quote: RLUSD });
  await c.metricsPeg({ asset: RLUSD, against: USDC });
  await c.metricsFxBasis();
  await c.metricsArbitrage({ base: "XRP", quote: RLUSD, includeTriangles: true });
  await c.metricsLiquidityStress({ asset: RLUSD });
  await c.metricsNetwork({ window: "1h" });
  await c.metricsNetworkHistory({ window: "1y" });
  await c.metricsAmmFlow({ a: "XRP", b: RLUSD, window: "24h" });
  await c.metricsBookTrend({
    base: "XRP",
    quote: USDC,
    window: "30d",
    figures: ["depth_bid_10", "spread_bps"],
  });
}

function queryOf(fake: FakeTransport, route: string): Record<string, string> {
  const url = fake.requests
    .map((request) => new URL(request.url))
    .find((candidate) => candidate.pathname === `/v1/xrpl/${route}`);
  if (url === undefined) throw new Error(`no request to ${route}`);
  return Object.fromEntries(url.searchParams);
}

function expectParametersTravel(fake: FakeTransport): void {
  expect(queryOf(fake, "orderbook").domain).toBe(DOMAIN_ID);
  expect(queryOf(fake, "slippage")).toMatchObject({ side: "sell", domain: DOMAIN_ID });
  expect(queryOf(fake, "payment-readiness").credentials).toBe(CREDENTIAL_ID);
  expect(queryOf(fake, "payment/verify")).toMatchObject({
    destination_tag: "12345",
    source: A,
    last_ledger_sequence: "108267504",
  });
  expect(queryOf(fake, "x402/preflight")).toMatchObject({
    issuer: RLUSD_ISSUER,
    pay_to: B,
    payer: A,
    destination_tag: "12345",
  });
  expect(queryOf(fake, `account/${A}/offers`)).toMatchObject({ limit: "20", marker: "m" });
  expect(queryOf(fake, "metrics/peg").against).toBe(USDC);
  expect(queryOf(fake, "metrics/arbitrage").include_triangles).toBe("true");
  expect(queryOf(fake, "metrics/network")).toEqual({ window: "1h" });
  expect(queryOf(fake, "metrics/network-history")).toEqual({ window: "1y" });
  expect(queryOf(fake, "metrics/amm-flow")).toEqual({ a: "XRP", b: RLUSD, window: "24h" });
  expect(queryOf(fake, "metrics/book-trend")).toEqual({
    base: "XRP",
    quote: USDC,
    window: "30d",
    figures: "depth_bid_10,spread_bps",
  });
}

function matchPath(pathname: string): string {
  for (const template of XRPL_ROUTE_PATHS) {
    const re = new RegExp(`^${template.replace(/\{[^}]+\}/g, "[^/]+")}$`);
    if (re.test(pathname)) return template;
  }
  throw new Error(`unmatched path ${pathname}`);
}
