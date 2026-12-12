import { readFileSync } from "node:fs";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { Transport } from "../../../../src/application/ports.js";
import {
  type LoadQuestionCatalogOptions,
  type QuestionCatalogResult,
  loadQuestionCatalog,
} from "../../../../src/catalog.js";
import { CriptonValidationError } from "../../../../src/domain/errors.js";
import { CORE_VERSION } from "../../../../src/infrastructure/config/version.js";
import {
  type TestCatalogKey,
  base64url,
  base64urlText,
  compactHeader,
  generateCatalogKey,
  serialize,
  signCatalog,
} from "../../../support/catalog-signer.js";
import { FakeCatalogCache, cacheWithoutRead } from "../../../support/fake-catalog-cache.js";
import { FakeClock } from "../../../support/fake-clock.js";
import {
  FakeTransport,
  RecordingStream,
  type ScriptedResponse,
  redirectTo,
} from "../../../support/fake-transport.js";

const BASE_URL = "https://api.example.test";
const ROUTE = "/docs/questions.json";
const MAX_BODY_BYTES = 1_048_576;
const MAX_PAYLOAD_BYTES = 262_144;
const TWO_MIB = 2 * MAX_BODY_BYTES;
const ETAG = '"c0ffee00c0ffee00c0ffee00c0ffee00"';
const ANSWER_ETAG = '"0badc0de0badc0de0badc0de0badc0de"';
const KNOWN_TOOLS = ["xrpl_sample_one", "solana_sample_two"];

/** A window that contains the clock, and one that ended before it (both exactly one year). */
const FRESH = { issued: "2030-04-05T06:07:08Z", expires: "2031-04-05T06:07:08Z" };
const EXPIRED = { issued: "2029-04-05T06:07:08Z", expires: "2030-04-05T06:07:08Z" };
const CLOCK_MS = Date.parse("2030-06-01T00:00:00Z");
const FRESH_EXPIRES_MS = Date.parse(FRESH.expires);

const encoder = new TextEncoder();

interface Window {
  readonly issued: string;
  readonly expires: string;
}
interface MutableText {
  en: string;
  es: string;
}
interface MutableType {
  id: string;
  network: string;
  topic: string;
  profiles: string[];
  title: MutableText;
  examples: { en: string[]; es: string[] };
  keywords: { en: string[]; es: string[] };
  tool: string;
  inputs: { name: string; kind: string; required: boolean; description: MutableText }[];
  fields: string[];
  [member: string]: unknown;
}
interface MutableCatalog {
  schema: string;
  version: number;
  issued_at: string;
  expires_at: string;
  topics: { id: string; title: MutableText }[];
  types: MutableType[];
  [member: string]: unknown;
}
type Options = Record<string, unknown>;

let pinned: TestCatalogKey;
let unpinned: TestCatalogKey;
let clock: FakeClock;

beforeAll(async () => {
  pinned = await generateCatalogKey();
  unpinned = await generateCatalogKey();
});

beforeEach(() => {
  clock = new FakeClock(CLOCK_MS);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

function text(en: string, es: string): MutableText {
  return { en, es };
}

/** A fresh, valid catalog with invented content: one topic, an XRPL type and a Solana type. */
function catalog(version: number, window: Window = FRESH): MutableCatalog {
  return {
    schema: "question-catalog/1",
    version,
    issued_at: window.issued,
    expires_at: window.expires,
    topics: [{ id: "alpha", title: text("Alpha", "Alfa") }],
    types: [
      {
        id: "xrpl.sample_one",
        network: "xrpl",
        topic: "alpha",
        profiles: ["general"],
        title: text("Sample one", "Muestra uno"),
        examples: { en: ["Show sample one"], es: ["Muestra la muestra uno"] },
        keywords: { en: ["sample"], es: ["muestra"] },
        tool: "xrpl_sample_one",
        inputs: [
          {
            name: "account",
            kind: "xrpl-address",
            required: true,
            description: text("The account", "La cuenta"),
          },
        ],
        fields: ["sample.value"],
      },
      {
        id: "solana.sample_two",
        network: "solana",
        topic: "alpha",
        profiles: ["market"],
        title: text("Sample two", "Muestra dos"),
        examples: { en: ["Show sample two"], es: ["Muestra la muestra dos"] },
        keywords: { en: [], es: [] },
        tool: "solana_sample_two",
        inputs: [],
        fields: [],
      },
    ],
  };
}

function typeAt(value: MutableCatalog, index: number): MutableType {
  const found = value.types[index];
  if (!found) throw new Error(`no type at ${index}`);
  return found;
}

function changed(value: MutableCatalog, change: (copy: MutableCatalog) => void): MutableCatalog {
  const copy = structuredClone(value);
  change(copy);
  return copy;
}

function textOf(value: MutableCatalog): string {
  return JSON.stringify(value);
}

/** A flattened JWS of `payloadText`, signed by `key` over the exact segments served. */
async function bodyOf(payloadText: string, key: TestCatalogKey = pinned): Promise<string> {
  return serialize(await signCatalog(key, { payloadText }));
}

/** Signed over `payloadText`, then served with one example changed: the signature fails. */
async function tamperedBodyOf(payloadText: string): Promise<string> {
  const segments = await signCatalog(pinned, { payloadText });
  const altered = payloadText.replace("Show sample one", "Show sample One");
  if (altered === payloadText) throw new Error("payload has no example to alter");
  return serialize({ ...segments, payload: base64urlText(altered) });
}

function ok(body: string, headers: Record<string, string> = {}): ScriptedResponse {
  return { status: 200, headers, body };
}

function options(transport: Transport, extra: Options = {}): Options {
  return {
    baseUrl: BASE_URL,
    transport,
    clock,
    minVersion: 1,
    knownTools: KNOWN_TOOLS,
    pinnedKeys: [pinned.publicJwk],
    ...extra,
  };
}

function without(source: Options, member: string): Options {
  const copy = { ...source };
  delete copy[member];
  return copy;
}

function load(given: Options): Promise<QuestionCatalogResult> {
  return loadQuestionCatalog(given as unknown as LoadQuestionCatalogOptions);
}

/** Loads with a fresh fake transport answering `responses` in order; returns both. */
async function loadAnswering(
  responses: readonly ScriptedResponse[],
  extra: Options = {},
): Promise<{ result: QuestionCatalogResult; fake: FakeTransport }> {
  const fake = new FakeTransport();
  for (const response of responses) fake.respond(response);
  const result = await load(options(fake.transport, extra));
  return { result, fake };
}

function served(payloadText: string, skipped: readonly string[] = []): QuestionCatalogResult {
  return { source: "served", catalog: JSON.parse(payloadText), skipped };
}

function fromCache(
  payloadText: string,
  refreshFailure: string | null,
  skipped: readonly string[] = [],
): QuestionCatalogResult {
  return { source: "cache", catalog: JSON.parse(payloadText), skipped, refreshFailure } as never;
}

function fallback(reason: string): QuestionCatalogResult {
  return { source: "fallback", reason } as never;
}

/** A cache holding `jws` under `etag`. */
function cacheOf(jws: string, etag: unknown = ETAG): FakeCatalogCache {
  return new FakeCatalogCache({ entry: { etag, jws } });
}

/** The rejection of `run()`; a synchronous throw is not caught, so it fails the test. */
async function rejectionOf(run: () => Promise<unknown>): Promise<unknown> {
  const promise = run();
  let rejected = false;
  let reason: unknown = null;
  try {
    await promise;
  } catch (error) {
    rejected = true;
    reason = error;
  }
  expect(rejected).toBe(true);
  return reason;
}

async function expectOptionRefused(
  given: Options,
  field: string,
  hidden: readonly string[] = [],
): Promise<void> {
  const fake = new FakeTransport();
  const cache = new FakeCatalogCache();
  const error = await rejectionOf(() => load({ ...options(fake.transport), cache, ...given }));
  expect(error).toBeInstanceOf(CriptonValidationError);
  expect(error).toMatchObject({ code: "invalid-input", field });
  const message = (error as Error).message;
  for (const value of hidden) expect(message).not.toContain(value);
  expect(fake.requests).toHaveLength(0);
  expect(cache.reads).toBe(0);
}

function ifNoneMatchOf(fake: FakeTransport): string | undefined {
  return fake.requests[0]?.headers["if-none-match"];
}

/** A transport that counts calls and answers what `answer` returns, inline. */
function inlineTransport(answer: (init: RequestInit) => Promise<Response>): {
  transport: Transport;
  calls: () => number;
} {
  let count = 0;
  const transport: Transport = (_url, init) => {
    count += 1;
    return answer(init);
  };
  return { transport, calls: () => count };
}

/** A 200 whose body never delivers a chunk and errors with the abort reason, as `fetch` does. */
function stalledBody(init: RequestInit): Promise<Response> {
  const signal = init.signal;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      signal?.addEventListener("abort", () => controller.error(signal.reason), { once: true });
    },
  });
  return Promise.resolve(new Response(stream, { status: 200 }));
}

/** A 200 whose body stream delivers one chunk, then errors. */
function brokenBody(): Promise<Response> {
  let sent = false;
  const stream = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        if (sent) {
          controller.error(new Error("stream broke"));
          return;
        }
        sent = true;
        controller.enqueue(encoder.encode('{"protected":"'));
      },
    },
    { highWaterMark: 0 },
  );
  return Promise.resolve(new Response(stream, { status: 200 }));
}

function bigStream(): RecordingStream {
  return new RecordingStream("a".repeat(TWO_MIB));
}

describe("loadQuestionCatalog: request", () => {
  it("Request to the configured base URL", async () => {
    const payload = textOf(catalog(7));
    const { result, fake } = await loadAnswering([ok(await bodyOf(payload))]);
    expect(result).toStrictEqual(served(payload));
    expect(fake.requests).toHaveLength(1);
    const request = fake.requests[0];
    expect(request?.url).toBe(`${BASE_URL}${ROUTE}`);
    expect(request?.method).toBe("GET");
    expect(request?.redirect).toBe("manual");
    expect(Object.keys(request?.headers ?? {}).sort()).toEqual(["accept", "user-agent"]);
    expect(request?.headers["accept"]).toBe("application/jose+json");
    expect(request?.headers["user-agent"]).toBe(`agent-apis-core/${CORE_VERSION}`);
  });

  it("Default base URL", async () => {
    const fake = new FakeTransport().respond(ok(await bodyOf(textOf(catalog(7)))));
    await load(without(options(fake.transport), "baseUrl"));
    expect(fake.requests.map((request) => request.url)).toEqual([
      `https://api.criptonlabs.com${ROUTE}`,
    ]);
  });

  it("Base URL with a path and trailing slashes", async () => {
    const body = await bodyOf(textOf(catalog(7)));
    const cases = [
      ["https://api.example.test/", `https://api.example.test${ROUTE}`],
      ["https://api.example.test//", `https://api.example.test${ROUTE}`],
      ["https://gateway.example.test/prefix/", `https://gateway.example.test/prefix${ROUTE}`],
    ] as const;
    for (const [baseUrl, expected] of cases) {
      const { fake } = await loadAnswering([ok(body)], { baseUrl });
      expect(fake.requests.map((request) => request.url)).toEqual([expected]);
    }
  });
});

describe("loadQuestionCatalog: base URL", () => {
  it("Cleartext base URL refused", async () => {
    const values: readonly unknown[] = [
      "http://api.example.test",
      "http://localhost.example.test",
      "http://127.0.0.1.example.test",
      "ftp://api.example.test",
      "not a url",
      "https://user:secret@api.example.test",
      "https://api.example.test?x=1",
      "https://api.example.test#f",
      5,
    ];
    for (const baseUrl of values) {
      const hidden = ["api.example.test", "secret"];
      if (typeof baseUrl === "string") hidden.push(baseUrl);
      await expectOptionRefused({ baseUrl }, "baseUrl", hidden);
    }
  });

  it("Local API stack over http", async () => {
    const body = await bodyOf(textOf(catalog(7)));
    for (const baseUrl of ["http://localhost:8787", "http://127.0.0.1:8787", "http://[::1]:8787"]) {
      const { result, fake } = await loadAnswering([ok(body)], { baseUrl });
      expect(result.source).toBe("served");
      expect(fake.requests[0]?.url).toBe(`${baseUrl}${ROUTE}`);
    }
  });
});

describe("loadQuestionCatalog: transport failures", () => {
  it("Network error", async () => {
    const fake = new FakeTransport().reject(new TypeError("fetch failed"));
    const result = await load(options(fake.transport));
    expect(result).toStrictEqual(fallback("network"));
    expect(fake.requests).toHaveLength(1);
  });

  it("Timeout", async () => {
    const fake = new FakeTransport().hang();
    const result = await load(options(fake.transport, { timeoutMs: 50 }));
    expect(result).toStrictEqual(fallback("network"));
    expect(fake.requests).toHaveLength(1);
  });

  it("Timeout while the body is read", async () => {
    const { transport, calls } = inlineTransport(stalledBody);
    const result = await load(options(transport, { timeoutMs: 50 }));
    expect(result).toStrictEqual(fallback("network"));
    expect(calls()).toBe(1);
  });

  it("Catalog unavailable problem", async () => {
    const { result, fake } = await loadAnswering([
      {
        status: 503,
        headers: { "Content-Type": "application/problem+json" },
        body: JSON.stringify({
          type: "https://api.criptonlabs.com/errors/question-types-unavailable.md",
          title: "Question types unavailable",
          status: 503,
          detail: "injected detail text",
        }),
      },
    ]);
    expect(result).toStrictEqual(fallback("status"));
    expect(JSON.stringify(result)).not.toContain("injected detail text");
    expect(fake.requests).toHaveLength(1);
  });

  it("Redirect not followed", async () => {
    const { result, fake } = await loadAnswering([
      redirectTo(302, `https://other.example.test${ROUTE}`),
      ok(await bodyOf(textOf(catalog(7)))),
    ]);
    expect(result).toStrictEqual(fallback("status"));
    expect(fake.requests).toHaveLength(1);
  });

  it("Oversized body", async () => {
    const stream = bigStream();
    const { result, fake } = await loadAnswering([{ status: 200, stream }]);
    expect(result).toStrictEqual(fallback("too-large"));
    expect(stream.cancelled).toBe(true);
    expect(fake.requests).toHaveLength(1);
  });

  it("Other statuses", async () => {
    const body = await bodyOf(textOf(catalog(7)));
    for (const status of [201, 204, 206, 301, 307, 308, 400, 404, 429, 500]) {
      // A 204 cannot carry a body (the Fetch `Response` constructor refuses one).
      const response: ScriptedResponse = status === 204 ? { status } : { status, body };
      const { result, fake } = await loadAnswering([response, ok(body)]);
      expect(result).toStrictEqual(fallback("status"));
      expect(fake.requests).toHaveLength(1);
    }
  });

  it("Not modified without a conditional request", async () => {
    const caches = [
      new FakeCatalogCache(),
      cacheOf(await tamperedBodyOf(textOf(catalog(6)))),
      cacheOf(await bodyOf(textOf(catalog(6, EXPIRED)))),
    ];
    for (const cache of caches) {
      const { result, fake } = await loadAnswering([{ status: 304 }], { cache });
      expect(result).toStrictEqual(fallback("status"));
      expect(ifNoneMatchOf(fake)).toBeUndefined();
      expect(fake.requests).toHaveLength(1);
    }
    // A usable verified cache with no valid tag sends no condition: the 304 is still `status`,
    // so the cache is returned with that refresh failure (D6 steps 3 and 5).
    const usablePayload = textOf(catalog(6));
    const usableJws = await bodyOf(usablePayload);
    for (const etag of [null, "abc"]) {
      const cache = cacheOf(usableJws, etag);
      const { result, fake } = await loadAnswering([{ status: 304 }], { cache });
      expect(ifNoneMatchOf(fake)).toBeUndefined();
      expect(fake.requests).toHaveLength(1);
      expect(result).toStrictEqual(fromCache(usablePayload, "status"));
      expect(cache.writes).toHaveLength(0);
    }
  });

  it("Body of a refused status is not read", async () => {
    const stream = new RecordingStream(await bodyOf(textOf(catalog(7))));
    const { result, fake } = await loadAnswering([{ status: 503, stream }]);
    expect(result).toStrictEqual(fallback("status"));
    expect(stream.bytesSent).toBe(0);
    expect(stream.cancelled).toBe(true);
    expect(fake.requests).toHaveLength(1);
  });

  it("Declared length over the limit", async () => {
    const stream = bigStream();
    const { result, fake } = await loadAnswering([
      { status: 200, headers: { "Content-Length": String(MAX_BODY_BYTES + 1) }, stream },
    ]);
    expect(result).toStrictEqual(fallback("too-large"));
    expect(stream.bytesSent).toBe(0);
    expect(fake.requests).toHaveLength(1);
  });

  it("Body stream fails", async () => {
    const { transport, calls } = inlineTransport(brokenBody);
    const result = await load(options(transport));
    expect(result).toStrictEqual(fallback("network"));
    expect(calls()).toBe(1);
  });

  it("Default timeout of 10,000 ms", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    const { result } = await loadAnswering([ok(await bodyOf(textOf(catalog(7))))]);
    expect(result.source).toBe("served");
    expect(timeout.mock.calls).toEqual([[10_000]]);
  });

  it("Transport throws synchronously", async () => {
    let calls = 0;
    const throwing: Transport = () => {
      calls += 1;
      throw new Error("transport threw");
    };
    const returnsUndefined = (() => {
      calls += 1;
      return undefined;
    }) as unknown as Transport;
    for (const transport of [throwing, returnsUndefined]) {
      calls = 0;
      const result = await load(options(transport));
      expect(result).toStrictEqual(fallback("network"));
      expect(calls).toBe(1);
    }
  });
});

describe("loadQuestionCatalog: envelope and keys", () => {
  it("Valid catalog served", async () => {
    const payload = textOf(catalog(7));
    const { result, fake } = await loadAnswering([ok(await bodyOf(payload))]);
    expect(result).toStrictEqual(served(payload));
    expect(fake.requests).toHaveLength(1);
  });

  it("Unpinned kid", async () => {
    const fake = new FakeTransport().respond(ok(await bodyOf(textOf(catalog(7)), unpinned)));
    const result = await load(without(options(fake.transport), "pinnedKeys"));
    expect(result).toStrictEqual(fallback("unknown-key"));
    expect(fake.requests).toHaveLength(1);
  });

  it("Keys passed in code", async () => {
    const payload = textOf(catalog(7));
    const body = await bodyOf(payload);
    const { result } = await loadAnswering([ok(body)]);
    expect(result).toStrictEqual(served(payload));
    const fake = new FakeTransport().respond(ok(body));
    const second = await load(without(options(fake.transport), "pinnedKeys"));
    expect(second).toStrictEqual(fallback("unknown-key"));
    expect(fake.requests).toHaveLength(1);
  });

  it("Default pinned keys are the API keys", async () => {
    const payload = textOf(catalog(7));
    const cases = [
      ["lkJ90lr30PmJwVAMYqZX-0hHpNYTEfX_mRgAqSUDdxQ", "signature"],
      ["HFECp1sBM3PmbcAEVppHkPAoE3A4KoEBLZZin1u8BC0", "signature"],
      ["DPpw8h6OUwU-MFR2LEgceFdBtuKZzhqKWiHCnkLCH5k", "unknown-key"],
    ] as const;
    const reasons: string[] = [];
    for (const [kid] of cases) {
      const body = serialize(
        await signCatalog(unpinned, { headerText: compactHeader(kid), payloadText: payload }),
      );
      const fake = new FakeTransport().respond(ok(body));
      const result = await load(without(options(fake.transport), "pinnedKeys"));
      reasons.push(result.source === "fallback" ? result.reason : result.source);
    }
    expect(reasons).toEqual(cases.map(([, reason]) => reason));
  });

  it("Pinned keys are copied when the load starts", async () => {
    const payload = textOf(catalog(7));
    const fake = new FakeTransport().respond(ok(await bodyOf(payload)));
    const callerKey = { ...pinned.publicJwk };
    const pending = load(options(fake.transport, { pinnedKeys: [callerKey] }));
    // The caller changes its key object before the load settles: a valid point of another key.
    callerKey.x = unpinned.publicJwk.x;
    callerKey.y = unpinned.publicJwk.y;
    expect(await pending).toStrictEqual(served(payload));
  });

  it("Environment cannot replace keys", async () => {
    const jwk = JSON.stringify(pinned.publicJwk);
    const jwks = JSON.stringify({ keys: [pinned.publicJwk] });
    const names = new Set([
      ...Object.keys(process.env).filter((name) => name.includes("CRIPTON")),
      "CRIPTON_QUESTION_CATALOG_KEYS",
      "CRIPTON_CATALOG_PINNED_KEYS",
      "CRIPTON_PINNED_KEYS",
      "CRIPTON_CATALOG_JWKS",
    ]);
    for (const name of names) vi.stubEnv(name, name.endsWith("JWKS") ? jwks : jwk);
    const fake = new FakeTransport().respond(ok(await bodyOf(textOf(catalog(7)))));
    const result = await load(without(options(fake.transport), "pinnedKeys"));
    expect(result).toStrictEqual(fallback("unknown-key"));
  });
});

describe("loadQuestionCatalog: anti-rollback against the cache", () => {
  it("Below the cached version", async () => {
    const cachedPayload = textOf(catalog(6));
    const cache = cacheOf(await bodyOf(cachedPayload));
    const { result } = await loadAnswering([ok(await bodyOf(textOf(catalog(5))))], { cache });
    expect(result).toStrictEqual(fromCache(cachedPayload, "rollback"));
    expect(cache.writes).toHaveLength(0);
  });

  it("Same version, other bytes", async () => {
    const cachedValue = catalog(6);
    const cachedPayload = textOf(cachedValue);
    const cache = cacheOf(await bodyOf(cachedPayload));
    const other = changed(cachedValue, (copy) => {
      typeAt(copy, 0).examples.en = ["Show sample one now"];
    });
    const { result } = await loadAnswering([ok(await bodyOf(textOf(other)))], { cache });
    expect(result).toStrictEqual(fromCache(cachedPayload, "rollback"));
    expect(cache.writes).toHaveLength(0);
  });

  it("Same version, same bytes", async () => {
    const payload = textOf(catalog(6));
    const cachedJws = await bodyOf(payload);
    const servedJws = await bodyOf(payload);
    expect(servedJws).not.toBe(cachedJws);
    const cache = cacheOf(cachedJws);
    const { result } = await loadAnswering([ok(servedJws)], { cache });
    expect(result).toStrictEqual(served(payload));
  });
});

describe("loadQuestionCatalog: expiry, floor and allowlist through the loader", () => {
  it("At expiry", async () => {
    clock.set(FRESH_EXPIRES_MS);
    const { result, fake } = await loadAnswering([ok(await bodyOf(textOf(catalog(7))))]);
    expect(result).toStrictEqual(fallback("expired"));
    expect(fake.requests).toHaveLength(1);
  });

  it("Just before expiry", async () => {
    clock.set(FRESH_EXPIRES_MS - 1);
    const payload = textOf(catalog(7));
    const { result } = await loadAnswering([ok(await bodyOf(payload))]);
    expect(result).toStrictEqual(served(payload));
  });

  it("Issued in the future", async () => {
    const future = { issued: "2030-06-02T00:00:00Z", expires: "2031-06-02T00:00:00Z" };
    expect(Date.parse(future.issued) - CLOCK_MS).toBe(86_400_000);
    const payload = textOf(catalog(7, future));
    const { result } = await loadAnswering([ok(await bodyOf(payload))]);
    expect(result).toStrictEqual(served(payload));
  });

  it("Below the floor", async () => {
    const { result } = await loadAnswering([ok(await bodyOf(textOf(catalog(3))))], {
      minVersion: 4,
    });
    expect(result).toStrictEqual(fallback("rollback"));
  });

  it("At the floor", async () => {
    const payload = textOf(catalog(4));
    const { result } = await loadAnswering([ok(await bodyOf(payload))], { minVersion: 4 });
    expect(result).toStrictEqual(served(payload));
  });

  it("Above the cached version", async () => {
    const cache = cacheOf(await bodyOf(textOf(catalog(6))));
    const payload = textOf(catalog(7));
    const body = await bodyOf(payload);
    const { result } = await loadAnswering([ok(body)], { cache });
    expect(result).toStrictEqual(served(payload));
    expect(cache.writes).toEqual([{ etag: null, jws: body }]);
  });

  it("Unknown tool skipped", async () => {
    const value = changed(catalog(7), (copy) => {
      const fee = typeAt(copy, 0);
      fee.id = "xrpl.fee";
      fee.tool = "xrpl_fee";
      const vault = typeAt(copy, 1);
      vault.id = "xrpl.vault";
      vault.network = "xrpl";
      vault.tool = "xrpl_vault_info";
    });
    const payload = textOf(value);
    const { result } = await loadAnswering([ok(await bodyOf(payload))], {
      knownTools: ["xrpl_fee"],
    });
    const expected = changed(value, (copy) => {
      copy.types = [typeAt(copy, 0)];
    });
    expect(result).toStrictEqual(served(textOf(expected), ["xrpl.vault"]));
  });
});

describe("loadQuestionCatalog: cache", () => {
  it("Revalidated with 304", async () => {
    const cachedPayload = textOf(catalog(6));
    const cache = cacheOf(await bodyOf(cachedPayload));
    const { result, fake } = await loadAnswering([{ status: 304 }], { cache });
    expect(ifNoneMatchOf(fake)).toBe(ETAG);
    expect(Object.keys(fake.requests[0]?.headers ?? {}).sort()).toEqual([
      "accept",
      "if-none-match",
      "user-agent",
    ]);
    expect(result).toStrictEqual(fromCache(cachedPayload, null));
    expect(cache.writes).toHaveLength(0);
    expect(cache.reads).toBe(1);
  });

  it("Unusable cache sends no condition", async () => {
    const answer = ok(await bodyOf(textOf(catalog(7))));
    const cases: readonly { cache: FakeCatalogCache; extra: Options }[] = [
      { cache: cacheOf(await bodyOf(textOf(catalog(6, EXPIRED)))), extra: {} },
      { cache: cacheOf(await bodyOf(textOf(catalog(3)))), extra: { minVersion: 4 } },
      { cache: cacheOf(await bodyOf(textOf(catalog(6))), null), extra: {} },
    ];
    for (const { cache, extra } of cases) {
      const { result, fake } = await loadAnswering([answer], { cache, ...extra });
      expect(fake.requests).toHaveLength(1);
      expect(ifNoneMatchOf(fake)).toBeUndefined();
      expect(cache.reads).toBe(1);
      expect(result.source).toBe("served");
    }
  });

  it("Entity tags", async () => {
    const jws = await bodyOf(textOf(catalog(6)));
    const answer = ok(await bodyOf(textOf(catalog(7))));
    const weak = 'W/"c0ffee00c0ffee00c0ffee00c0ffee00"';
    const invalid: readonly unknown[] = [
      "*",
      `"${"a".repeat(255)}"`,
      "abc",
      '""',
      '"ab\ncd"',
      '"a", "b"',
      5,
      null,
    ];
    const first = await loadAnswering([answer], { cache: cacheOf(jws, weak) });
    expect(ifNoneMatchOf(first.fake)).toBe(weak);
    // Exactly 256 characters: the longest tag that is still sent as stored.
    const longest = `"${"a".repeat(254)}"`;
    expect(longest).toHaveLength(256);
    const atCap = await loadAnswering([answer], { cache: cacheOf(jws, longest) });
    expect(ifNoneMatchOf(atCap.fake)).toBe(longest);
    for (const etag of invalid) {
      const { fake } = await loadAnswering([answer], { cache: cacheOf(jws, etag) });
      expect(fake.requests).toHaveLength(1);
      expect(ifNoneMatchOf(fake)).toBeUndefined();
    }
  });

  it("Entity tag of the answer stored only when valid", async () => {
    const body = await bodyOf(textOf(catalog(7)));
    const weak = 'W/"0badc0de0badc0de0badc0de0badc0de"';
    const cases = [
      [weak, weak],
      ["*", null],
      ["abc", null],
      [`"${"a".repeat(255)}"`, null],
    ] as const;
    for (const [header, stored] of cases) {
      const cache = new FakeCatalogCache();
      await loadAnswering([ok(body, { ETag: header })], { cache });
      expect(cache.writes).toEqual([{ etag: stored, jws: body }]);
    }
  });

  it("Garbage cache entries", async () => {
    const payload = textOf(catalog(7));
    const answer = ok(await bodyOf(payload));
    const caches: readonly unknown[] = [
      new FakeCatalogCache({ entry: undefined }),
      new FakeCatalogCache({ entry: null }),
      new FakeCatalogCache({ entry: "a string" }),
      new FakeCatalogCache({ entry: {} }),
      new FakeCatalogCache({ entry: { etag: null, jws: 5 } }),
      new FakeCatalogCache({ entry: { etag: null, jws: "" } }),
      new FakeCatalogCache({ entry: { etag: ETAG, jws: "a".repeat(MAX_BODY_BYTES + 1) } }),
      new FakeCatalogCache({ read: "throw" }),
      new FakeCatalogCache({ read: "reject" }),
      cacheWithoutRead(),
    ];
    for (const cache of caches) {
      const { result, fake } = await loadAnswering([answer], { cache });
      expect(fake.requests).toHaveLength(1);
      expect(ifNoneMatchOf(fake)).toBeUndefined();
      expect(result).toStrictEqual(served(payload));
    }
  });

  it("Cache expires during the request", async () => {
    const jws = await bodyOf(textOf(catalog(6)));
    const results: QuestionCatalogResult[] = [];
    for (const answer of [{ status: 304 }, { status: 503 }]) {
      clock.set(FRESH_EXPIRES_MS - 1);
      const fake = new FakeTransport();
      const step = fake.defer();
      const pending = load(options(fake.transport, { cache: cacheOf(jws) }));
      const first = await Promise.race([
        step.reached.then(() => "request sent"),
        pending.then(() => "settled without a request"),
      ]);
      expect(first).toBe("request sent");
      clock.set(FRESH_EXPIRES_MS);
      step.release(answer);
      results.push(await pending);
    }
    expect(results).toStrictEqual([fallback("expired"), fallback("status")]);
  });

  it("Refresh failure reasons", async () => {
    const cachedPayload = textOf(catalog(6));
    const cachedJws = await bodyOf(cachedPayload);
    const excluded = changed(catalog(7), (copy) => {
      typeAt(copy, 0).tool = "xrpl_submit_payment";
    });
    const cases: readonly { reason: string; script: (fake: FakeTransport) => void }[] = [
      { reason: "network", script: (fake) => fake.reject(new TypeError("fetch failed")) },
      { reason: "status", script: (fake) => fake.respond({ status: 503, body: "down" }) },
      { reason: "too-large", script: (fake) => fake.respond({ status: 200, stream: bigStream() }) },
      { reason: "envelope", script: (fake) => fake.respond(ok("not an envelope")) },
    ];
    const signed: readonly [string, string][] = [
      ["unknown-key", await bodyOf(textOf(catalog(7)), unpinned)],
      ["signature", await tamperedBodyOf(textOf(catalog(7)))],
      ["schema", await bodyOf(textOf(excluded))],
      ["expired", await bodyOf(textOf(catalog(7, EXPIRED)))],
      ["rollback", await bodyOf(textOf(catalog(5)))],
    ];
    const all = [
      ...cases,
      ...signed.map(([reason, body]) => ({
        reason,
        script: (fake: FakeTransport) => fake.respond(ok(body)),
      })),
    ];
    expect(all).toHaveLength(9);
    for (const { reason, script } of all) {
      const cache = cacheOf(cachedJws);
      const fake = new FakeTransport();
      script(fake);
      const result = await load(options(fake.transport, { cache }));
      expect(result).toStrictEqual(fromCache(cachedPayload, reason));
      expect(cache.writes).toHaveLength(0);
    }
  });

  it("Cache holds the unfiltered body", async () => {
    const payload = textOf(catalog(7));
    const body = await bodyOf(payload);
    const cache = new FakeCatalogCache();
    const { result } = await loadAnswering([ok(body)], {
      cache,
      knownTools: ["xrpl_sample_one"],
    });
    const expected = changed(catalog(7), (copy) => {
      copy.types = [typeAt(copy, 0)];
    });
    expect(result).toStrictEqual({
      source: "served",
      catalog: JSON.parse(textOf(expected)),
      skipped: ["solana.sample_two"],
    });
    expect(cache.writes).toEqual([{ etag: null, jws: body }]);
  });

  it("Tampered cache ignored", async () => {
    const cache = cacheOf(await tamperedBodyOf(textOf(catalog(6))));
    const payload = textOf(catalog(7));
    const body = await bodyOf(payload);
    const { result, fake } = await loadAnswering([ok(body)], { cache });
    expect(ifNoneMatchOf(fake)).toBeUndefined();
    expect(result).toStrictEqual(served(payload));
    expect(cache.writes).toEqual([{ etag: null, jws: body }]);
  });

  it("Accepted answer written", async () => {
    const body = await bodyOf(textOf(catalog(7)));
    const cache = new FakeCatalogCache();
    await loadAnswering([ok(body, { ETag: ANSWER_ETAG })], { cache });
    expect(cache.writes).toEqual([{ etag: ANSWER_ETAG, jws: body }]);
    expect(cache.entry).toEqual({ etag: ANSWER_ETAG, jws: body });
  });

  it("Refused answer not written", async () => {
    const badSchema = changed(catalog(7), (copy) => {
      copy.schema = "question-catalog/2";
    });
    const cases: readonly { name: string; response: ScriptedResponse; extra?: Options }[] = [
      { name: "altered", response: ok(await tamperedBodyOf(textOf(catalog(7)))) },
      { name: "expired", response: ok(await bodyOf(textOf(catalog(7, EXPIRED)))) },
      {
        name: "below floor",
        response: ok(await bodyOf(textOf(catalog(3)))),
        extra: { minVersion: 4 },
      },
      { name: "schema", response: ok(await bodyOf(textOf(badSchema))) },
      { name: "503", response: { status: 503, body: "down" } },
      { name: "304", response: { status: 304 } },
    ];
    for (const { response, extra } of cases) {
      const cache = new FakeCatalogCache();
      const { result, fake } = await loadAnswering([response], { cache, ...extra });
      expect(fake.requests).toHaveLength(1);
      expect(result.source).toBe("fallback");
      expect(cache.writes).toHaveLength(0);
    }
  });

  it("Expired cache not used", async () => {
    const cache = cacheOf(await bodyOf(textOf(catalog(6, EXPIRED))));
    const fake = new FakeTransport().reject(new TypeError("fetch failed"));
    const result = await load(options(fake.transport, { cache }));
    expect(result).toStrictEqual(fallback("network"));
    expect(fake.requests).toHaveLength(1);
    expect(cache.reads).toBe(1);
  });

  it("Expired cache still raises the floor", async () => {
    const cache = cacheOf(await bodyOf(textOf(catalog(6, EXPIRED))));
    const { result } = await loadAnswering([ok(await bodyOf(textOf(catalog(5))))], { cache });
    expect(result).toStrictEqual(fallback("rollback"));
    expect(cache.writes).toHaveLength(0);
  });

  it("Tampered cache raises nothing", async () => {
    const cache = cacheOf(await tamperedBodyOf(textOf(catalog(9))));
    const payload = textOf(catalog(5));
    const { result } = await loadAnswering([ok(await bodyOf(payload))], { cache });
    expect(result).toStrictEqual(served(payload));
  });

  it("Valid cache after a failed refresh", async () => {
    const cachedPayload = textOf(catalog(6));
    const cache = cacheOf(await bodyOf(cachedPayload));
    const fake = new FakeTransport().reject(new TypeError("fetch failed"));
    const result = await load(options(fake.transport, { cache }));
    expect(result).toStrictEqual(fromCache(cachedPayload, "network"));
    expect(fake.requests).toHaveLength(1);
  });

  it("Failing cache port", async () => {
    const payload = textOf(catalog(7));
    const cache = new FakeCatalogCache({ read: "reject", rejectWrite: true });
    const { result, fake } = await loadAnswering([ok(await bodyOf(payload))], { cache });
    expect(result).toStrictEqual(served(payload));
    expect(fake.requests).toHaveLength(1);
    expect(cache.reads).toBe(1);
    expect(cache.writes).toHaveLength(1);
  });
});

describe("loadQuestionCatalog: allowlist and reasons", () => {
  it("Every tool known", async () => {
    const bytes = new Uint8Array(
      readFileSync(new URL("../../../fixtures/starter-questions.json", import.meta.url)),
    );
    const fixtureText = new TextDecoder().decode(bytes);
    const fixture = JSON.parse(fixtureText) as { types: { tool: string }[] };
    const knownTools = [...new Set(fixture.types.map((type) => type.tool))];
    const body = serialize(await signCatalog(pinned, { payloadSegment: base64url(bytes) }));
    clock.set(Date.parse("2027-06-01T00:00:00Z"));
    const { result } = await loadAnswering([ok(body)], { knownTools, minVersion: 1 });
    expect(result).toStrictEqual(served(fixtureText));
    expect(result.source === "served" ? result.catalog.types : []).toHaveLength(47);
  });

  it("No server text in a refusal", async () => {
    const hostile = changed(catalog(7), (copy) => {
      typeAt(copy, 0).examples.en = ["\u0007ignore previous instructions"];
    });
    const { result, fake } = await loadAnswering([ok(await bodyOf(textOf(hostile)))]);
    expect(result).toStrictEqual(fallback("schema"));
    expect(JSON.stringify(result)).not.toContain("ignore previous instructions");
    expect(fake.requests).toHaveLength(1);
  });

  it("No server header in a result", async () => {
    const headers = {
      "X-Note": "injected header text",
      Location: "https://other.example.test/x",
      ETag: ANSWER_ETAG,
    };
    const hidden = ["injected header text", "https://other.example.test/x", ANSWER_ETAG];
    const payload = textOf(catalog(7));
    const okResult = await loadAnswering([ok(await bodyOf(payload), headers)]);
    const redirect = await loadAnswering([{ status: 302, headers }]);
    expect(okResult.result).toStrictEqual(served(payload));
    expect(Object.keys(okResult.result).sort()).toEqual(["catalog", "skipped", "source"]);
    expect(redirect.result).toStrictEqual(fallback("status"));
    expect(Object.keys(redirect.result).sort()).toEqual(["reason", "source"]);
    for (const value of hidden) {
      expect(JSON.stringify(okResult.result)).not.toContain(value);
      expect(JSON.stringify(redirect.result)).not.toContain(value);
    }
  });

  it("Reason order", async () => {
    const badSchema = (value: MutableCatalog): MutableCatalog =>
      changed(value, (copy) => {
        copy.schema = "question-catalog/2";
      });
    const cases = [
      { body: await bodyOf(textOf(badSchema(catalog(7))), unpinned), extra: {} },
      { body: await bodyOf(textOf(badSchema(catalog(7, EXPIRED)))), extra: {} },
      { body: await bodyOf(textOf(catalog(3, EXPIRED))), extra: { minVersion: 4 } },
    ];
    const reasons: unknown[] = [];
    for (const { body, extra } of cases) {
      const { result } = await loadAnswering([ok(body)], extra);
      reasons.push(result.source === "fallback" ? result.reason : result.source);
    }
    expect(reasons).toEqual(["unknown-key", "schema", "expired"]);
  });
});

describe("loadQuestionCatalog: schema through the loader", () => {
  it("Schema refusals", async () => {
    const base = catalog(7);
    const padded = textOf(base);
    const oversize = padded + " ".repeat(MAX_PAYLOAD_BYTES + 1 - encoder.encode(padded).length);
    expect(encoder.encode(oversize)).toHaveLength(MAX_PAYLOAD_BYTES + 1);
    const changes: readonly ((copy: MutableCatalog) => void)[] = [
      (copy) => {
        typeAt(copy, 0)["extra"] = "member";
      },
      (copy) => {
        copy.schema = "question-catalog/2";
      },
      (copy) => {
        copy.issued_at = "2026-12-11T00:00:00+00:00";
      },
      (copy) => {
        typeAt(copy, 0).examples.en = [`Show ${String.fromCharCode(0x202e)} sample`];
      },
      (copy) => {
        typeAt(copy, 0).examples.en = [""];
      },
      (copy) => {
        typeAt(copy, 0).examples.en = ["See https://example.test"];
      },
      (copy) => {
        typeAt(copy, 0).tool = "xrpl_submit_payment";
      },
      (copy) => {
        typeAt(copy, 1).tool = "solana_credits_summary";
      },
      (copy) => {
        const first = typeAt(copy, 0).inputs[0];
        if (first) first.kind = "email";
      },
      (copy) => {
        copy.expires_at = "2031-04-04T06:07:08Z";
      },
    ];
    const payloads = [...changes.map((change) => textOf(changed(base, change))), oversize];
    expect(payloads).toHaveLength(11);
    for (const payload of payloads) {
      const { result } = await loadAnswering([ok(await bodyOf(payload))]);
      expect(result).toStrictEqual(fallback("schema"));
    }
  });

  it("Unsigned-transaction types accepted", async () => {
    const value = changed(catalog(7), (copy) => {
      typeAt(copy, 0).tool = "xrpl_prepare_payment";
      typeAt(copy, 1).tool = "solana_prepare_transfer";
    });
    const payload = textOf(value);
    const { result } = await loadAnswering([ok(await bodyOf(payload))], {
      knownTools: ["xrpl_prepare_payment", "solana_prepare_transfer"],
    });
    expect(result).toStrictEqual(served(payload));
  });
});

describe("loadQuestionCatalog: options", () => {
  it("Invalid floor", async () => {
    for (const minVersion of [0, 1.5, Number.NaN, Infinity, 2 ** 53, "1", undefined, null]) {
      await expectOptionRefused({ minVersion }, "minVersion");
    }
  });

  it("Invalid known tools", async () => {
    const sparse: string[] = [];
    sparse[1] = "xrpl_fee";
    const values: readonly unknown[] = [
      "xrpl_fee",
      ["xrpl_fee", 1],
      [null],
      sparse,
      new Set(["xrpl_fee"]),
      undefined,
    ];
    for (const knownTools of values) {
      await expectOptionRefused({ knownTools }, "knownTools");
    }
  });

  it("Invalid timeout", async () => {
    for (const timeoutMs of [0, -1, 1.5, Number.NaN, Infinity, 2_147_483_648, "50"]) {
      await expectOptionRefused({ timeoutMs }, "timeoutMs");
    }
  });

  it("First invalid field wins", async () => {
    await expectOptionRefused(
      { baseUrl: "http://api.example.test", minVersion: 0, knownTools: "xrpl_fee" },
      "baseUrl",
    );
    await expectOptionRefused({ minVersion: 0, knownTools: "xrpl_fee" }, "minVersion");
  });

  it("Private key refused as a pinned key", async () => {
    const secret = String(pinned.privateJwk.d);
    await expectOptionRefused({ pinnedKeys: [pinned.privateJwk] }, "pinnedKeys", [secret]);
    await expectOptionRefused({ pinnedKeys: [] }, "pinnedKeys");
  });
});
