import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { z } from "zod";
import {
  CriptonNetworkError,
  CriptonProblemError,
  CriptonResponseError,
  CriptonValidationError,
} from "../../../src/domain/errors.js";
import { ApiClient } from "../../../src/infrastructure/http/api-client.js";
import { FakePayer } from "../../support/fake-payer.js";
import { FakeTransport, RecordingStream, redirectTo } from "../../support/fake-transport.js";
import { challenge, xrplOption } from "../../support/x402-fixtures.js";

const coreVersion = (
  JSON.parse(readFileSync(new URL("../../../package.json", import.meta.url), "utf8")) as {
    version: string;
  }
).version;
const descriptor = { network: "xrpl", productToken: "agent-apis-xrpl/0.1.0" };
const meta = {
  ledger_index: 100,
  as_of: "2026-10-18T10:00:00Z",
  age_seconds: 1,
  cache: "miss",
  stale: false,
};
const body = { fee: { economy: "10", standard: "10", priority: "11" }, meta };
const schema = z.object({
  fee: z.object({ economy: z.string(), standard: z.string(), priority: z.string() }),
  meta: z.object({
    ledger_index: z.number(),
    as_of: z.string(),
    age_seconds: z.number(),
    cache: z.string(),
    stale: z.boolean(),
  }),
});

describe("api client", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("Paid tier route", async () => {
    const fake = new FakeTransport().respond({ body });
    const client = new ApiClient(descriptor, { tier: "pro", transport: fake.transport });
    await client.request({ route: "fee", schema });
    expect(fake.requests).toHaveLength(1);
    expect(fake.requests[0]?.method).toBe("GET");
    expect(fake.requests[0]?.url).toBe("https://api.criptonlabs.com/v1/pro/xrpl/fee");
  });

  it("Free tier rate limit does not switch tier", async () => {
    const fake = new FakeTransport().respond({
      status: 429,
      headers: { "content-type": "application/problem+json", "Retry-After": "30" },
      body: {
        type: "https://api.criptonlabs.com/errors/rate-limited.md",
        title: "Rate limited",
        status: 429,
        detail: "Too many requests",
        instance: "/v1/xrpl/fee",
      },
    });
    const client = new ApiClient(descriptor, { tier: "free", transport: fake.transport });
    const error = await client.request({ route: "fee", schema }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CriptonProblemError);
    expect(error).toMatchObject({ code: "rate-limited", status: 429, retryAfterSeconds: 30 });
    expect(fake.requests).toHaveLength(1);
    expect(fake.requests.some((r) => r.url.includes("/v1/pro/"))).toBe(false);
  });

  it("Custom base URL", async () => {
    const fake = new FakeTransport().respond({ body });
    const client = new ApiClient(descriptor, {
      baseUrl: "http://localhost:8787",
      transport: fake.transport,
    });
    await client.request({ route: "ledger/latest", schema });
    expect(fake.requests[0]?.method).toBe("GET");
    expect(fake.requests[0]?.url).toBe("http://localhost:8787/v1/xrpl/ledger/latest");
    const userAgent = fake.requests[0]?.headers["user-agent"] ?? "";
    expect(userAgent).toContain(`agent-apis-xrpl/0.1.0 agent-apis-core/${coreVersion}`);
  });

  it("Stale data surfaced", async () => {
    const stale = { ...body, meta: { ...meta, stale: true, cache: "stale" } };
    const fake = new FakeTransport().respond({ body: stale });
    const client = new ApiClient(descriptor, { transport: fake.transport });
    const result = await client.request({ route: "fee", schema });
    expect(result.data.meta.stale).toBe(true);
    expect(result.data.meta.cache).toBe("stale");
  });

  it("Unexpected response shape", async () => {
    const fake = new FakeTransport().respond({ body: { unexpected: true } });
    const client = new ApiClient(descriptor, { transport: fake.transport });
    const error = await client.request({ route: "fee", schema }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CriptonResponseError);
    expect(error).toMatchObject({ code: "invalid-response" });
  });

  it("Request timeout", async () => {
    const fake = new FakeTransport().hang();
    const client = new ApiClient(descriptor, { transport: fake.transport, timeoutMs: 50 });
    const error = await client.request({ route: "fee", schema }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CriptonNetworkError);
    expect(error).toMatchObject({ code: "timeout" });
    expect(fake.requests).toHaveLength(1);
  });

  it("Each timeout in its order", async () => {
    const spy = vi.spyOn(AbortSignal, "timeout");
    const routed = { ...descriptor, routeTimeoutsMs: { slow: 15_000 } };
    const { transport } = new FakeTransport().respond({ body }).respond({ body }).respond({ body });
    const slow = { route: "slow", schema };
    await new ApiClient(routed, { transport }).request(slow);
    const client = new ApiClient(routed, { transport, timeoutMs: 60_000 });
    await client.request(slow);
    await client.request({ ...slow, timeoutMs: 20_000 });
    expect(spy.mock.calls.map(([ms]) => ms)).toEqual([15_000, 60_000, 20_000]);
  });

  it("Connection failure", async () => {
    const fake = new FakeTransport().reject(new TypeError("fetch failed"));
    const client = new ApiClient(descriptor, { transport: fake.transport });
    const error = await client.request({ route: "fee", schema }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CriptonNetworkError);
    expect(error).toMatchObject({ code: "network-error" });
  });
});

const TWO_MIB = 2 * 1024 * 1024;
/** A valid fee body padded with an extra member to at least 2 MiB of JSON text. */
const oversizedFeeText = JSON.stringify({ ...body, padding: "x".repeat(TWO_MIB) });

/** The error a synchronous step throws, or `undefined` when it returns. */
function thrown(run: () => unknown): unknown {
  try {
    run();
    return undefined;
  } catch (error) {
    return error;
  }
}

describe("api client: spend limits checked when the client is created", () => {
  it("Per-call cap that is not a decimal", () => {
    const fake = new FakeTransport();
    const error = thrown(
      () =>
        new ApiClient(descriptor, {
          tier: "pro",
          transport: fake.transport,
          wallet: new FakePayer(),
          payment: { maxPerCall: "1e-2" },
        }),
    );
    expect(error).toBeInstanceOf(CriptonValidationError);
    expect(error).toMatchObject({ code: "invalid-input", field: "payment.maxPerCall" });
    expect(fake.requests).toHaveLength(0);
  });

  it("Session budget that is not a decimal", () => {
    const error = thrown(
      () =>
        new ApiClient(descriptor, {
          tier: "pro",
          transport: new FakeTransport().transport,
          wallet: new FakePayer(),
          payment: { maxPerCall: "0.07", sessionBudget: "-5" },
        }),
    );
    expect(error).toBeInstanceOf(CriptonValidationError);
    expect(error).toMatchObject({ code: "invalid-input", field: "payment.sessionBudget" });
  });
});

describe("api client: redirects are never followed", () => {
  it("Redirect answer not followed", async () => {
    const fake = new FakeTransport().respond(redirectTo(302, "https://other.example/v1/xrpl/fee"));
    const client = new ApiClient(descriptor, { tier: "free", transport: fake.transport });
    const error = await client.request({ route: "fee", schema }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CriptonProblemError);
    expect(error).toMatchObject({ code: "unexpected-status", status: 302 });
    expect(fake.requests).toHaveLength(1);
    expect(fake.requests[0]?.redirect).toBe("manual");
  });

  it("Redirect after a signed payment", async () => {
    const fake = new FakeTransport()
      .respond(challenge(xrplOption("0.012")))
      .respond(redirectTo(307, "https://other.example/v1/pro/xrpl/fee"));
    const client = new ApiClient(descriptor, {
      tier: "pro",
      transport: fake.transport,
      wallet: new FakePayer(),
      payment: { maxPerCall: "0.05" },
    });
    const error = await client.request({ route: "fee", schema }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CriptonProblemError);
    expect(error).toMatchObject({ code: "unexpected-status", status: 307 });
    expect(fake.requests).toHaveLength(2);
    expect(client.spent()).toBe("0.012");
  });
});

describe("api client: API URLs must be secure", () => {
  it("Cleartext base URL in code refused", () => {
    const fake = new FakeTransport();
    const error = thrown(
      () =>
        new ApiClient(descriptor, { baseUrl: "http://api.example.com", transport: fake.transport }),
    );
    expect(error).toBeInstanceOf(CriptonValidationError);
    expect(error).toMatchObject({ code: "invalid-input", field: "baseUrl" });
    expect(String((error as Error | undefined)?.message)).not.toContain("api.example.com");
    expect(fake.requests).toHaveLength(0);
  });
});

describe("api client: response bodies are bounded", () => {
  it("Oversized data body refused", async () => {
    const stream = new RecordingStream(oversizedFeeText);
    const fake = new FakeTransport().respond({
      status: 200,
      headers: { "content-type": "application/json" },
      stream,
    });
    const client = new ApiClient(descriptor, { transport: fake.transport });
    const error = await client.request({ route: "fee", schema }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CriptonResponseError);
    expect(error).toMatchObject({ code: "invalid-response" });
    expect(stream.cancelled, "the body was cancelled once past the limit").toBe(true);
    expect(stream.bytesSent).toBeLessThan(stream.size);
  });

  it("Oversized declared length refused before reading", async () => {
    const stream = new RecordingStream(oversizedFeeText);
    const fake = new FakeTransport().respond({
      status: 200,
      headers: { "content-type": "application/json", "content-length": String(TWO_MIB) },
      stream,
    });
    const client = new ApiClient(descriptor, { transport: fake.transport });
    const error = await client.request({ route: "fee", schema }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CriptonResponseError);
    expect(error).toMatchObject({ code: "invalid-response" });
    expect(stream.bytesSent, "no byte of the body was read").toBe(0);
  });

  it("Oversized problem body", async () => {
    const fake = new FakeTransport().respond({
      status: 500,
      headers: { "content-type": "application/problem+json" },
      body: {
        type: "https://api.criptonlabs.com/errors/upstream-unavailable.md",
        title: "Upstream unavailable",
        status: 500,
        detail: "x".repeat(TWO_MIB),
        instance: "/v1/xrpl/fee",
      },
    });
    const client = new ApiClient(descriptor, { transport: fake.transport });
    const error = await client.request({ route: "fee", schema }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CriptonProblemError);
    expect(error).toMatchObject({ code: "unexpected-status", status: 500 });
  });
});
