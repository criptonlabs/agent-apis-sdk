import { describe, expect, it } from "vite-plus/test";
import { z } from "zod";
import {
  CriptonPaymentError,
  CriptonProblemError,
  CriptonValidationError,
  type KitErrorJson,
} from "../../../src/domain/errors.js";
import type { PaymentOptionSummary } from "../../../src/domain/payment-option.js";
import type { PrepaidOffer } from "../../../src/domain/prepaid-offer.js";
import * as core from "../../../src/index.js";
import { ApiClient } from "../../../src/infrastructure/http/api-client.js";
import { toErrorJson } from "../../../src/interfaces/tools/error-json.js";
import { FakePayer } from "../../support/fake-payer.js";
import { FakeTransport } from "../../support/fake-transport.js";
import { apiFree, spentQuota } from "../../support/free-quota-fixtures.js";

const TRUNCATED = "[truncated]";
const SIGNER_ADDRESS = "rrrrrrrrrrrrrrrrrrrrBZbvji";

/** The new core error, reached through the namespace so a missing export is an assertion. */
type SigningErrorClass = new (address: string, message: string) => Error;
const exported = core as unknown as Record<string, unknown>;

/** Runs a tool whose run raises `error` and converts what it raised to the tool error JSON. */
async function toolErrorJson(error: unknown): Promise<KitErrorJson> {
  const tool = {
    async run(): Promise<never> {
      throw error;
    },
  };
  return tool.run().then(
    () => ({ code: "none", message: "the tool returned" }),
    (raised: unknown) => toErrorJson(raised),
  );
}

/** `length` characters of a 26-letter cycle, so any cut point is visible in the text. */
function apiText(length: number, offset = 0): string {
  return Array.from({ length }, (_, i) => String.fromCodePoint(97 + ((i + offset) % 26))).join("");
}

/** A problem as the API sends it, with `detail`, `reason` and `errors` from the API. */
function apiProblem(options: {
  detail: string;
  reason?: string;
  errors?: { field: string; message: string }[];
}): CriptonProblemError {
  return new CriptonProblemError(
    "invalid-request",
    400,
    "Invalid request",
    options.detail,
    "/v1/xrpl/fee",
    undefined,
    {
      ...(options.reason === undefined ? {} : { reason: options.reason }),
      ...(options.errors === undefined ? {} : { errors: options.errors }),
    },
  );
}

/** The text kept before the `[truncated]` mark (the separator, if any, removed). */
function keptPart(text: string): string {
  expect(text.endsWith(TRUNCATED), "a cut text ends with [truncated]").toBe(true);
  return text.slice(0, -TRUNCATED.length).trimEnd();
}

describe("tool error JSON: signing refusals", () => {
  it("Signing error shown to the agent", async () => {
    expect(typeof exported.CriptonSigningError, "CriptonSigningError is exported").toBe("function");
    const SigningError = exported.CriptonSigningError as SigningErrorClass;
    const message = `External signer ${SIGNER_ADDRESS} returned an invalid signature; nothing was sent`;
    const json = await toolErrorJson(new SigningError(SIGNER_ADDRESS, message));
    expect(json).toEqual({
      code: "signing-refused",
      message: expect.stringContaining(SIGNER_ADDRESS),
      details: { address: SIGNER_ADDRESS },
    });
  });
});

describe("tool error JSON: API text is bounded and marked", () => {
  it("Long API problem text bounded in tool errors", async () => {
    const detail = apiText(5000);
    const reason = apiText(200, 7);
    const json = await toolErrorJson(apiProblem({ detail, reason }));
    expect(keptPart(json.message)).toBe(detail.slice(0, 300));
    expect(keptPart(String(json.details?.reason))).toBe(reason.slice(0, 64));
    expect(json.details?.untrustedApiText).toBe(true);
  });

  it("Control characters removed from API text", async () => {
    const json = await toolErrorJson(apiProblem({ detail: "line one\nline two" }));
    expect(json.message).toBe("line one line two");
  });

  it("API field errors bounded", async () => {
    const errors = Array.from({ length: 25 }, (_, i) => ({
      field: `${i}-${apiText(100, i)}`,
      message: `${i}-${apiText(500, i)}`,
    }));
    const json = await toolErrorJson(apiProblem({ detail: "Invalid input", errors }));
    const bounded = json.details?.errors as { field: string; message: string }[] | undefined;
    expect(bounded).toHaveLength(10);
    bounded?.forEach((entry, i) => {
      expect(keptPart(entry.field)).toBe(errors[i]?.field.slice(0, 64));
      expect(keptPart(entry.message)).toBe(errors[i]?.message.slice(0, 200));
    });
  });

  it("Payment error reason bounded in tool errors", async () => {
    const reason = apiText(200, 3);
    const json = await toolErrorJson(new CriptonPaymentError("payment-disabled", [], { reason }));
    expect(keptPart(String(json.details?.reason))).toBe(reason.slice(0, 64));
    expect(json.details?.untrustedApiText).toBe(true);
  });

  it("Kit error without API text stays unmarked", async () => {
    const json = await toolErrorJson(
      new CriptonValidationError("amount", "amount must be a positive decimal string"),
    );
    expect(json).toMatchObject({ code: "invalid-input", details: { field: "amount" } });
    expect(json.details).not.toHaveProperty("untrustedApiText");
    expect(json).not.toHaveProperty("untrustedApiText");
  });
});

/** A problem as the API sends it, with its code, `instance` and event id from the API. */
function apiProblemWithIds(code: string, instance: string, eventId: string): CriptonProblemError {
  return new CriptonProblemError(
    code,
    402,
    "Payment Required",
    "Payment required",
    instance,
    undefined,
    {},
    { eventId },
  );
}

/** A payment option as the API offers it. */
function apiOption(network: string, payTo: string): PaymentOptionSummary {
  return { network, asset: "RLUSD", amount: "0.012", payTo };
}

/** 25 options whose every field is longer than 64 characters; each `network` holds a line feed. */
function longOptions(): PaymentOptionSummary[] {
  return Array.from({ length: 25 }, (_, i) => ({
    network: `xrpl\n${i}-${apiText(195, i)}`,
    asset: `${i}-${apiText(198, i + 1)}`,
    amount: `${i}.${"1".repeat(198)}`,
    payTo: `${i}-${apiText(198, i)}`,
  }));
}

/** `length` characters starting with `i-`, so texts stay distinct after the 64-character cut. */
function indexed(i: number, length: number, offset = 0): string {
  const prefix = `${i}-`;
  return `${prefix}${apiText(length - prefix.length, offset + i)}`;
}

/** A URL of exactly `length` characters. */
function apiUrl(length: number): string {
  const prefix = "https://api.criptonlabs.com/v1/pro/credits/";
  return `${prefix}${apiText(length - prefix.length)}`;
}

/** 25 asset entries per denomination, each `asset` and `network` of 200 characters. */
function longAssetEntries(): { asset: string; network: string }[] {
  return Array.from({ length: 25 }, (_, j) => ({
    asset: indexed(j, 200, 1),
    network: indexed(j, 200, 2),
  }));
}

/**
 * A prepaid offer as the API sends it with every text too long: 25 bundles whose `id`, `amount`
 * and `creditedUnits` have 200 characters, URLs of 1000 characters and 25 denominations of keys
 * of 200 characters, each with 25 entries.
 */
function longOffer(): PrepaidOffer {
  return {
    bundleVersion: apiText(200, 4),
    topupUrl: apiUrl(1000),
    requirementsUrl: apiUrl(1000),
    bundles: Array.from({ length: 25 }, (_, i) => ({
      id: indexed(i, 200),
      amount: indexed(i, 200, 3),
      creditedUnits: indexed(i, 200, 6),
      approxCalls: i + 1,
    })),
    assets: Object.fromEntries(
      Array.from({ length: 25 }, (_, i) => [indexed(i, 200, 8), longAssetEntries()]),
    ),
  };
}

/** Each bundle of the JSON is the bounded bundle of the same index. */
function expectBundlesBounded(bundles: PrepaidOffer["bundles"], offer: PrepaidOffer): void {
  expect(bundles).toHaveLength(10);
  bundles.forEach((bundle, i) => {
    const source = offer.bundles[i];
    expect(keptPart(bundle.id)).toBe(source?.id.slice(0, 64));
    expect(keptPart(bundle.amount)).toBe(source?.amount.slice(0, 64));
    expect(keptPart(bundle.creditedUnits)).toBe(source?.creditedUnits.slice(0, 64));
    expect(bundle.approxCalls).toBe(source?.approxCalls);
  });
}

/** The first 10 denominations in the API's order, keys at 64, each with its first 10 entries. */
function expectAssetsBounded(assets: PrepaidOffer["assets"], offer: PrepaidOffer): void {
  const denominations = Object.entries(assets ?? {});
  const sources = Object.entries(offer.assets ?? {});
  expect(denominations).toHaveLength(10);
  denominations.forEach(([key, entries], i) => {
    const [sourceKey, sourceEntries] = sources[i] ?? ["", []];
    expect(keptPart(key)).toBe(sourceKey.slice(0, 64));
    expect(entries).toHaveLength(10);
    entries.forEach(({ asset, network }, j) => {
      expect(keptPart(asset)).toBe(sourceEntries[j]?.asset.slice(0, 64));
      expect(keptPart(network)).toBe(sourceEntries[j]?.network.slice(0, 64));
    });
  });
}

/** Every bound of the prepaid offer text in tool errors. */
function expectOfferBounded(json: KitErrorJson, offer: PrepaidOffer): void {
  const found: unknown = json.details?.prepaidOffer;
  expect(found, "the JSON carries the prepaid offer").toBeDefined();
  const bounded = found as PrepaidOffer;
  expect(keptPart(String(bounded.bundleVersion))).toBe(offer.bundleVersion.slice(0, 64));
  expectBundlesBounded(bounded.bundles, offer);
  expect(keptPart(String(bounded.topupUrl))).toBe(String(offer.topupUrl).slice(0, 256));
  expect(keptPart(String(bounded.requirementsUrl))).toBe(
    String(offer.requirementsUrl).slice(0, 256),
  );
  expectAssetsBounded(bounded.assets, offer);
}

describe("tool error JSON: remaining API text is bounded", () => {
  it("Problem code, instance and event id bounded in tool errors", async () => {
    const code = apiText(100);
    const instance = apiText(1000, 5);
    const eventId = apiText(500, 9);
    const json = await toolErrorJson(apiProblemWithIds(code, instance, eventId));
    expect(keptPart(json.code)).toBe(code.slice(0, 64));
    expect(keptPart(String(json.details?.instance))).toBe(instance.slice(0, 256));
    expect(keptPart(String(json.details?.eventId))).toBe(eventId.slice(0, 128));
    expect(json.details?.untrustedApiText).toBe(true);
  });

  it("Problem code kept whole on the error object", async () => {
    const error = apiProblemWithIds(apiText(100), "/v1/xrpl/fee", "event");
    await toolErrorJson(error);
    expect(error.code).toHaveLength(100);

    const instance = apiText(500, 2);
    const problem = apiProblemWithIds("invalid-request", instance, "event");
    await toolErrorJson(problem);
    expect(problem.instance, "the problem keeps its instance whole").toBe(instance);

    const options = longOptions();
    const offer = longOffer();
    const payment = new CriptonPaymentError("payment-disabled", options, { prepaidOffer: offer });
    await toolErrorJson(payment);
    expect(payment.options, "the payment error keeps its options whole").toStrictEqual(
      longOptions(),
    );
    expect(payment.prepaidOffer, "the payment error keeps its offer whole").toStrictEqual(
      longOffer(),
    );
  });

  it("Payment options bounded in tool errors", async () => {
    const options = longOptions();
    const json = await toolErrorJson(new CriptonPaymentError("payment-disabled", options));
    const bounded = json.details?.options as PaymentOptionSummary[] | undefined;
    expect(bounded).toHaveLength(10);
    bounded?.forEach((entry, i) => {
      const source = options[i];
      expect(keptPart(entry.payTo)).toBe(source?.payTo.slice(0, 64));
      expect(keptPart(entry.network)).toBe(source?.network.slice(0, 64).replaceAll("\n", " "));
      expect(keptPart(entry.asset)).toBe(source?.asset.slice(0, 64));
      expect(keptPart(entry.amount)).toBe(source?.amount.slice(0, 64));
    });
    expect(json.details?.untrustedApiText).toBe(true);
  });

  it("Payment error with options marked", async () => {
    const option = apiOption("xrpl:1", "rPayTo");
    const json = await toolErrorJson(new CriptonPaymentError("payment-disabled", [option]));
    expect(json.details?.options).toEqual([option]);
    expect(json.details?.untrustedApiText).toBe(true);
  });

  it("Payment error without API text stays unmarked", async () => {
    const json = await toolErrorJson(new CriptonPaymentError("payment-over-cap", []));
    expect(json.code).toBe("payment-over-cap");
    expect(json.details).not.toHaveProperty("untrustedApiText");
    expect(json).not.toHaveProperty("untrustedApiText");
  });
});

describe("tool error JSON: prepaid offer text is bounded", () => {
  it("Prepaid offer bounded in tool errors", async () => {
    const offer = longOffer();
    const problem = new CriptonProblemError(
      "payment-required",
      402,
      "Payment Required",
      "Payment required",
      "/v1/pro/xrpl/fee",
      undefined,
      { prepaidOffer: offer },
    );
    expectOfferBounded(await toolErrorJson(problem), offer);

    const payment = new CriptonPaymentError("payment-disabled", [], { prepaidOffer: offer });
    expectOfferBounded(await toolErrorJson(payment), offer);
  });

  it("Payment error with a prepaid offer marked", async () => {
    const offer: PrepaidOffer = {
      bundleVersion: "2026-11-11",
      topupUrl: "https://api.criptonlabs.com/v1/pro/credits",
      bundles: [{ id: "usd-starter", amount: "1.00", creditedUnits: "100", approxCalls: 100 }],
    };
    const error = new CriptonPaymentError("payment-disabled", [], { prepaidOffer: offer });
    const json = await toolErrorJson(error);
    expect(json.details?.untrustedApiText).toBe(true);
  });
});

/** The API data a kit refusal carries (readiness answers, the DEX quote). */
interface RefusalData {
  reasons?: readonly string[];
  warnings?: readonly string[];
  checksFailed?: readonly string[];
  quote?: Record<string, unknown>;
}

/**
 * A refusal error with the members the kits' subclasses have, built on the core class reached
 * through the namespace (core has no concrete subclass).
 */
class ApiRefusal extends core.CriptonRefusalError {
  readonly code = "payment-not-ready";
  readonly reasons: readonly string[] | undefined;
  readonly warnings: readonly string[] | undefined;
  readonly checksFailed: readonly string[] | undefined;
  readonly quote: Record<string, unknown> | undefined;

  constructor(data: RefusalData) {
    super("Payment is not ready");
    this.reasons = data.reasons;
    this.warnings = data.warnings;
    this.checksFailed = data.checksFailed;
    this.quote = data.quote;
  }
}

/** A key of 70 characters, longer than the key bound of 64. */
const LONG_KEY = "key-".padEnd(70, "k");

/** 25 distinct reasons of 200 characters each. */
function longReasons(): string[] {
  return Array.from({ length: 25 }, (_, i) => indexed(i, 200));
}

/** An object of 30 keys (`k00` to `k29`) in that order. */
function wideObject(): Record<string, number> {
  return Object.fromEntries(
    Array.from({ length: 30 }, (_, i) => [`k${String(i).padStart(2, "0")}`, i]),
  );
}

/** A member whose deepest value is 6 levels below `details` (`details.quote` is level 1). */
function nestedMember(): Record<string, unknown> {
  return { l3: { leaf: "kept", l4: { l5: { l6: "deep" } } } };
}

/**
 * A quote as a plain object: a string of 200 characters, a member whose key has 70 characters, a
 * member of 30 keys, a member nested 6 levels deep, a number and a boolean.
 */
function longQuote(): Record<string, unknown> {
  return {
    text: apiText(200, 11),
    [LONG_KEY]: "long-key-value",
    wide: wideObject(),
    nested: nestedMember(),
    count: 12.5,
    partial: true,
  };
}

/**
 * Two keys of 70 characters sharing their first 64 bound to one key: the first value is kept; a
 * parsed `__proto__` key stays an own member and changes no prototype.
 */
async function expectCollidingKeysBounded(): Promise<void> {
  const parsed = JSON.parse('{"__proto__":"proto-value"}') as Record<string, unknown>;
  const quote = {
    ...parsed,
    [`${LONG_KEY.slice(0, 64)}first-6`]: "first",
    [`${LONG_KEY.slice(0, 64)}second`]: "second",
  };
  const bounded = quoteOf(await toolErrorJson(new ApiRefusal({ quote })));
  expect(bounded[`${LONG_KEY.slice(0, 64)}${TRUNCATED}`], "the first colliding key wins").toBe(
    "first",
  );
  expect(
    Object.getOwnPropertyDescriptor(bounded, "__proto__")?.value,
    "an own __proto__ member",
  ).toBe("proto-value");
  expect(Object.getPrototypeOf(bounded), "the prototype unchanged").toBe(Object.prototype);
}

/** The JSON's `details.quote`, which must be present. */
function quoteOf(json: KitErrorJson): Record<string, unknown> {
  const quote: unknown = json.details?.quote;
  expect(quote, "the JSON carries the quote").toBeDefined();
  return quote as Record<string, unknown>;
}

describe("tool error JSON: refusal details are bounded and marked", () => {
  it("Refusal reasons bounded in tool errors", async () => {
    const reasons = longReasons();
    const refusal = new ApiRefusal({ reasons, warnings: ["line one\nline two"], checksFailed: [] });
    const json = await toolErrorJson(refusal);
    expect(json.details?.reasons, "the first 10 reasons, each cut at 128").toEqual(
      reasons.slice(0, 10).map((reason) => `${reason.slice(0, 128)}${TRUNCATED}`),
    );
    expect(json.details?.warnings, "the line feed is a space").toEqual(["line one line two"]);
    expect(json.details?.untrustedApiText).toBe(true);
  });

  it("Refusal quote bounded in tool errors", async () => {
    const quote = longQuote();
    const json = await toolErrorJson(new ApiRefusal({ quote }));
    const bounded = quoteOf(json);
    expect(bounded.text, "the string member cut at 128").toBe(
      `${String(quote.text).slice(0, 128)}${TRUNCATED}`,
    );
    expect(bounded, "the 70-character key cut at 64").toHaveProperty(
      [`${LONG_KEY.slice(0, 64)}${TRUNCATED}`],
      "long-key-value",
    );
    expect(bounded).not.toHaveProperty([LONG_KEY]);
    await expectCollidingKeysBounded();
    const firstKeys = Object.entries(wideObject()).slice(0, 20);
    expect(
      Object.keys(bounded.wide as Record<string, number>),
      "the first 20 keys in order",
    ).toEqual(firstKeys.map(([key]) => key));
    expect(bounded.wide).toEqual(Object.fromEntries(firstKeys));
    expect(bounded.nested, "the value 5 levels below details is [truncated]").toEqual({
      l3: { leaf: "kept", l4: { l5: TRUNCATED } },
    });
    expect(bounded.count, "the number unchanged").toBe(12.5);
    expect(bounded.partial, "the boolean unchanged").toBe(true);
    expect(json.details?.untrustedApiText).toBe(true);
  });

  it("Refusal with short details marked", async () => {
    const refusal = new ApiRefusal({
      reasons: ["source_line_missing"],
      warnings: ["low_reserve"],
      checksFailed: ["trust_line"],
    });
    const json = await toolErrorJson(refusal);
    expect(json.details).toStrictEqual({
      reasons: ["source_line_missing"],
      warnings: ["low_reserve"],
      checksFailed: ["trust_line"],
      untrustedApiText: true,
    });
    expect(json.details).not.toHaveProperty("quote");
  });

  it("Refusal details kept whole on the error object", async () => {
    const quote = { text: apiText(200, 11), wide: wideObject() };
    const refusal = new ApiRefusal({ reasons: longReasons(), quote });
    await toolErrorJson(refusal);
    expect(refusal.reasons, "the error keeps its 25 reasons whole").toStrictEqual(longReasons());
    expect(refusal.reasons).toHaveLength(25);
    refusal.reasons?.forEach((reason) => expect(reason).toHaveLength(200));
    expect(refusal.quote?.text, "the error keeps the whole string").toBe(apiText(200, 11));
    expect(Object.keys(refusal.quote?.wide ?? {}), "the error keeps all 30 keys").toHaveLength(30);
    expect(refusal.quote?.wide).toStrictEqual(wideObject());
  });
});

describe("Free quota in tool errors", () => {
  it("Long text in the free quota", async () => {
    const per = apiText(100);
    const resetsAt = apiText(100, 3);
    const fake = new FakeTransport().respond(
      spentQuota({ free: { ...apiFree, per, resets_at: resetsAt } }),
    );
    const client = new ApiClient(
      { network: "xrpl", productToken: "agent-apis-xrpl/0.1.0" },
      { transport: fake.transport },
    );
    const error = await client
      .request({ route: "fee", schema: z.object({}) })
      .catch((e: unknown) => e);
    const json = await toolErrorJson(error);
    expect(json.details?.free).toStrictEqual({
      requests: 100,
      per: `${per.slice(0, 64)}${TRUNCATED}`,
      resetsAt: `${resetsAt.slice(0, 64)}${TRUNCATED}`,
    });
    expect(json.details?.untrustedApiText).toBe(true);
  });

  it("Limit refusal after the free quota is marked", async () => {
    const per = apiText(100);
    const fake = new FakeTransport().respond(spentQuota({ free: { ...apiFree, per } }));
    const client = new ApiClient(
      { network: "xrpl", productToken: "agent-apis-xrpl/0.1.0" },
      {
        transport: fake.transport,
        wallet: new FakePayer(),
        payment: { maxPerCall: "0.01", afterFreeQuota: true },
      },
    );
    const error = await client
      .request({ route: "fee", schema: z.object({}) })
      .catch((e: unknown) => e);
    const json = await toolErrorJson(error);
    expect(json).toMatchObject({ code: "payment-over-cap", retryAfterSeconds: 3600 });
    expect(json.details?.free).toStrictEqual({
      requests: 100,
      per: `${per.slice(0, 64)}${TRUNCATED}`,
      resetsAt: apiFree.resets_at,
    });
    expect(json.details?.untrustedApiText).toBe(true);
  });
});
