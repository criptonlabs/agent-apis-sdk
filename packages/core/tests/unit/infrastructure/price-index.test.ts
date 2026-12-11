import { describe, expect, it } from "vite-plus/test";
import type { PriceIndex } from "../../../src/application/ports.js";
import { ApiClient } from "../../../src/infrastructure/http/api-client.js";
import { toPriceIndex } from "../../../src/infrastructure/x402/price-index.js";
import {
  creditToken,
  expectTokenAbsent,
  loadFixture,
  type ResponseFixture,
} from "../../support/credit-fixtures.js";
import { FakeTransport } from "../../support/fake-transport.js";

const descriptor = { network: "xrpl", productToken: "agent-apis-xrpl/0.1.0" };
const REQUIREMENTS_URL = "https://api.criptonlabs.com/v1/pro/requirements";

/**
 * Reads the recorded price index with a credit token configured and checks the single request:
 * `GET /v1/pro/requirements` without `resource` and without credentials (token-safe checks).
 */
async function readIndex(
  response: ResponseFixture = loadFixture("price-index"),
): Promise<PriceIndex> {
  const token = creditToken();
  const fake = new FakeTransport().respond(response);
  const client = new ApiClient(descriptor, {
    tier: "pro",
    transport: fake.transport,
    credits: { token },
  });
  const index = await client.priceIndex();
  expect(fake.requests).toHaveLength(1);
  const request = fake.requests[0];
  expect(request?.method).toBe("GET");
  const url = new URL(request?.url ?? "");
  expect(url.origin + url.pathname).toBe(REQUIREMENTS_URL);
  expect(url.searchParams.has("resource")).toBe(false);
  const headers = request?.headers ?? {};
  expect("authorization" in headers, "the index request has an Authorization").toBe(false);
  expectTokenAbsent([headers], token);
  expect(index.paymentsMode).toBe("x402");
  return index;
}

function entryOf(index: PriceIndex, resource: string) {
  return index.routes.find((entry) => entry.resource === resource);
}

/** A denomination of an index entry, as the kit types it (`approxCalls` only when sent). */
interface IndexDenomination {
  denomination: string;
  debit: string;
  approxCalls?: number;
}

/** The recorded price index with its routes replaced by one inline route (derived from the 0.27.0 route shape). */
function indexWithRoute(route: Record<string, unknown>): ResponseFixture {
  const recorded = loadFixture("price-index");
  return { ...recorded, body: { ...recorded.body, routes: [route] } };
}

/** The `denominations` of an entry; read at run time. */
function denominationsOf(entry: object | undefined): readonly IndexDenomination[] | undefined {
  return (entry as { denominations?: readonly IndexDenomination[] } | undefined)?.denominations;
}

/** The recorded price index with the given body members set (or replaced) on a copy of it. */
function indexWith(members: Record<string, unknown>): ResponseFixture {
  const recorded = loadFixture("price-index");
  return { ...recorded, body: { ...recorded.body, ...members } };
}

/** The recorded price index with the three members removed from a copy of it. */
function indexWithout(...names: string[]): ResponseFixture {
  const recorded = loadFixture("price-index");
  const body = { ...recorded.body };
  for (const name of names) delete body[name];
  return { ...recorded, body };
}

const ISSUER = "rTestIssuer1111111111111111111111";
const HEX_CODE = "5445535400000000000000000000000000000000";
const xrplAsset = (members: Record<string, unknown> = {}) => ({
  asset: "TEST",
  issuer: ISSUER,
  currency: HEX_CODE,
  ...members,
});
const bundle = (members: Record<string, unknown> = {}) => ({
  id: "test-bundle",
  denomination: "EUR",
  paid: "7.31",
  credited_units: "6.2",
  topup: { rest: "https://example.test/topup", mcp: "example://topup" },
  ...members,
});
const READABLE_BUNDLE = {
  id: "test-bundle",
  denomination: "EUR",
  paid: "7.31",
  creditedUnits: "6.2",
  topup: { rest: "https://example.test/topup", mcp: "example://topup" },
};

/** Reads the recorded index, whole, to compare the unchanged members. */
async function recordedRoutes(): Promise<PriceIndex["routes"]> {
  return (await readIndex()).routes;
}

const FEE = "/v1/pro/xrpl/fee";
const feeRoute = (members: Record<string, unknown>) => ({
  resource: FEE,
  description: "Current XRPL fee tiers in drops with a congestion score.",
  mode: "credits",
  ...members,
});

describe("price index", () => {
  it("Index entry of a credits-only route", async () => {
    const index = await readIndex(
      indexWithRoute(
        feeRoute({
          denominations: [
            { denomination: "EUR", debit: "0.0005", approx_calls: 2000 },
            { denomination: "USD", debit: "0.0006", approx_calls: 1366 },
          ],
        }),
      ),
    );
    const entry = entryOf(index, FEE);
    expect(entry).toMatchObject({ resource: FEE, mode: "credits" });
    expect(denominationsOf(entry)).toEqual([
      { denomination: "EUR", debit: "0.0005", approxCalls: 2000 },
      { denomination: "USD", debit: "0.0006", approxCalls: 1366 },
    ]);
    expect(entry?.prices).toEqual([]);
  });

  it("Index entry with an RLUSD price", async () => {
    const readiness = "/v1/pro/xrpl/payment-readiness";
    const index = await readIndex(
      indexWithRoute({
        resource: readiness,
        mode: "both",
        denominations: [{ denomination: "EUR", debit: "0.03", approx_calls: 33 }],
        prices: [
          {
            amount: "0.01452",
            asset: "RLUSD",
            network: "xrpl:0",
            issuer: "rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De",
            currency: "524C555344000000000000000000000000000000",
          },
        ],
      }),
    );
    const entry = entryOf(index, readiness);
    expect(entry).toMatchObject({ resource: readiness, mode: "both" });
    expect(entry?.prices).toContainEqual(
      expect.objectContaining({
        amount: "0.01452",
        asset: "RLUSD",
        network: "xrpl:0",
        issuer: "rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De",
        currency: "524C555344000000000000000000000000000000",
      }),
    );
  });

  it("Denomination without approximate calls", async () => {
    const index = await readIndex(
      indexWithRoute(feeRoute({ denominations: [{ denomination: "EUR", debit: "0.0005" }] })),
    );
    const denominations = denominationsOf(entryOf(index, FEE));
    expect(denominations).toStrictEqual([{ denomination: "EUR", debit: "0.0005" }]);
    expect(denominations?.[0]).not.toHaveProperty("approxCalls");
  });

  it("Malformed denomination left out", async () => {
    const index = await readIndex(
      indexWithRoute(
        feeRoute({
          denominations: [
            { denomination: "EUR", debit: "abc" },
            { denomination: "USD", debit: "0.0006" },
          ],
        }),
      ),
    );
    expect(denominationsOf(entryOf(index, FEE))).toStrictEqual([
      { denomination: "USD", debit: "0.0006" },
    ]);
  });

  it("Former debit map ignored", async () => {
    const index = await readIndex(indexWithRoute(feeRoute({ debit: { EUR: "0.0005" } })));
    expect(denominationsOf(entryOf(index, FEE))).toEqual([]);
  });

  it("Index with settlement assets", async () => {
    const index = await readIndex(
      indexWith({
        assets: [
          { asset: "USDC", mint: "MintAaaa1111" },
          { asset: "EURC", mint: "MintBbbb2222" },
        ],
      }),
    );
    expect(index.assets).toStrictEqual([
      { asset: "USDC", mint: "MintAaaa1111" },
      { asset: "EURC", mint: "MintBbbb2222" },
    ]);
  });

  it("Index with the XRPL rail", async () => {
    const index = await readIndex(
      indexWith({
        xrpl: { network: "xrpl:0", assets: [xrplAsset({ currency_ascii: "TEST" })] },
      }),
    );
    expect(index.xrpl).toStrictEqual({
      network: "xrpl:0",
      assets: [{ asset: "TEST", issuer: ISSUER, currency: HEX_CODE, currencyAscii: "TEST" }],
    });
  });

  it("XRPL asset without readable currency text", async () => {
    const index = await readIndex(
      indexWith({
        xrpl: {
          network: "xrpl:0",
          assets: [xrplAsset({ currency_ascii: null }), xrplAsset({ asset: "OTHER" })],
        },
      }),
    );
    const assets = index.xrpl?.assets ?? [];
    expect(assets).toHaveLength(2);
    expect(assets[0]).toHaveProperty("currencyAscii", null);
    expect(assets[1]).not.toHaveProperty("currencyAscii");
  });

  it("Index with top-ups on sale", async () => {
    const index = await readIndex(indexWith({ bundles: [bundle()] }));
    expect(index.bundles).toStrictEqual([READABLE_BUNDLE]);
  });

  it("Members the API does not send", async () => {
    const index = await readIndex(indexWithout("assets", "xrpl", "bundles"));
    expect("assets" in index).toBe(false);
    expect("xrpl" in index).toBe(false);
    expect("bundles" in index).toBe(false);
    expect(index.routes).toStrictEqual(await recordedRoutes());
    expect(index.paymentsMode).toBe("x402");
  });

  it("Members of the wrong kind left out", async () => {
    const index = await readIndex(
      indexWith({ assets: { asset: "USDC", mint: "MintAaaa1111" }, bundles: "none", xrpl: [] }),
    );
    expect("assets" in index).toBe(false);
    expect("xrpl" in index).toBe(false);
    expect("bundles" in index).toBe(false);
    expect(index.routes).toStrictEqual(await recordedRoutes());
  });

  it("Unreadable top-up left out", async () => {
    const index = await readIndex(
      indexWith({
        bundles: [bundle({ paid: "abc" }), bundle({ credited_units: 6.2 }), bundle()],
      }),
    );
    expect(index.bundles).toStrictEqual([READABLE_BUNDLE]);
  });

  it("Unreadable settlement asset left out", async () => {
    const index = await readIndex(indexWith({ assets: [{ asset: "USDC" }] }));
    expect(index.assets).toStrictEqual([]);
  });

  it("Unreadable XRPL asset left out", async () => {
    const index = await readIndex(
      indexWith({
        xrpl: {
          network: "xrpl:0",
          assets: [xrplAsset({ issuer: undefined }), xrplAsset({ currency: 7 }), xrplAsset()],
        },
      }),
    );
    expect(index.xrpl).toStrictEqual({
      network: "xrpl:0",
      assets: [{ asset: "TEST", issuer: ISSUER, currency: HEX_CODE }],
    });
  });

  it("Unreadable currency text left out", async () => {
    const index = await readIndex(
      indexWith({ xrpl: { network: "xrpl:0", assets: [xrplAsset({ currency_ascii: 5 })] } }),
    );
    const assets = index.xrpl?.assets ?? [];
    expect(assets).toStrictEqual([{ asset: "TEST", issuer: ISSUER, currency: HEX_CODE }]);
    expect(assets[0]).not.toHaveProperty("currencyAscii");
  });

  it("Top-up without id, denomination or URLs left out", async () => {
    const index = await readIndex(
      indexWith({
        bundles: [
          bundle({ id: undefined }),
          bundle({ denomination: 3 }),
          bundle({ topup: { rest: "https://example.test/topup" } }),
          bundle(),
        ],
      }),
    );
    expect(index.bundles).toStrictEqual([READABLE_BUNDLE]);
  });

  it("Malformed XRPL rail left out", async () => {
    const malformed: unknown[] = [{ assets: [xrplAsset()] }, { network: "xrpl:0" }, "xrpl:0"];
    const routes = await recordedRoutes();
    for (const xrpl of malformed) {
      const index = await readIndex(indexWith({ xrpl }));
      expect("xrpl" in index).toBe(false);
      expect(index.routes).toStrictEqual(routes);
    }
  });

  it("Recorded top-ups stay readable", () => {
    const recorded = loadFixture("price-index").body.bundles as readonly { id: string }[];
    const index = toPriceIndex(loadFixture("price-index").body);
    expect(recorded.length).toBeGreaterThan(0);
    expect(index.bundles).toHaveLength(recorded.length);
    expect(index.bundles?.map((b) => b.id)).toStrictEqual(recorded.map((b) => b.id));
  });
});
