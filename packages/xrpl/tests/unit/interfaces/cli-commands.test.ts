import { ApiClient, type CreditsApi } from "@criptonlabs/agent-apis-core";
import { runCli, type CliCommand } from "@criptonlabs/agent-apis-core/cli";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import {
  creditToken,
  decodePaymentRequired,
  encodePaymentRequired,
  expectTokenAbsent,
  loadFixture,
  settlementHeader,
  topupCreated,
  type ResponseFixture,
} from "../../../../core/tests/support/credit-fixtures.js";
import {
  FakeTransport,
  type RecordedRequest,
  type ScriptedResponse,
} from "../../../../core/tests/support/fake-transport.js";
import { TX_HASH } from "../../../../core/tests/support/x402-fixtures.js";
import { Wallet } from "xrpl";
import { createXrplAgentKit, type XrplAgentKit } from "../../../src/index.js";
import { readXrplEnv } from "../../../src/infrastructure/config/xrpl-env.js";
import { XRPL_DESCRIPTOR } from "../../../src/infrastructure/descriptor.js";
import { createXrplPayer } from "../../../src/infrastructure/x402/xrpl-payer.js";
import { xrplCommands } from "../../../src/interfaces/cli/commands.js";
import { main } from "../../../src/interfaces/cli/main.js";
import { createFakeXrplClientFactory } from "../../support/fake-xrpl-client-factory.js";
import creditSummary from "../../../../core/tests/fixtures/credit-summary.json" with { type: "json" };
import accountSummary from "../../fixtures/responses/account-summary.json" with { type: "json" };
import fee from "../../fixtures/responses/fee.json" with { type: "json" };
import paymentVerify from "../../fixtures/responses/payment-verify.json" with { type: "json" };
import slippage from "../../fixtures/responses/slippage.json" with { type: "json" };
import token from "../../fixtures/responses/token.json" with { type: "json" };
import metricsAmmFlow from "../../fixtures/responses/metrics-amm-flow.json" with { type: "json" };
import metricsArbitrage from "../../fixtures/responses/metrics-arbitrage.json" with { type: "json" };
import metricsBookTrend from "../../fixtures/responses/metrics-book-trend.json" with { type: "json" };
import x402Preflight from "../../fixtures/responses/x402-preflight.json" with { type: "json" };
import {
  DESTINATION,
  SOURCE,
  readiness,
  submitKit,
  submittedHash,
} from "../../support/interface-kit.js";

const USD = `USD.${DESTINATION}`;
const GATEHUB = "rhub8VRN55s94qWKDv6jmDy1pUykJzF3wq";
const CREDENTIAL = "006E72B33796BEC170F5732535B6D44E688631B83A0E2E2BBD26E82118EA8290";
const VERIFY_HASH = "002C12C53476173ABC1001505C40A24CCC90F642480C924C1B748E339FA1B069";
const VERIFY_DESTINATION = "rfaecmugiPaAkFpBT9Bmq8f3n42oXe6m1C";
const OFFERS_ADDRESS = "rGAs3npYy1VwLPE92kvKvA2QYLR6FSA9n6";
const DOMAIN_ID = "DBABFD44A80DB623522628550B270FA5E2A845341E137530728E2E3699181A4E";
const RLUSD = "524C555344000000000000000000000000000000.rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De";
const USDC = "5553444300000000000000000000000000000000.rGm7WCVp9gb4jZHWTEtGUr4dd74z2XuWhE";
/** The operator's spend opt-in: the spending commands' scenarios run with it. */
const SPEND = { CRIPTON_CLI_ALLOW_SPEND: "1" };
const READY = readiness({ verdict: "ready", reasons: [], warnings: [], checks_failed: [] });

/** `xrplCommands` with the submit option, typed here. */
type SubmitCommands = (
  kitFactory: (env: NodeJS.ProcessEnv) => XrplAgentKit,
  options: { submit: boolean },
) => CliCommand[];
const commandsWithSubmit = xrplCommands as unknown as SubmitCommands;

afterEach(() => {
  vi.restoreAllMocks();
});

/** The argv of `submit-payment` from `from` to the shared destination. */
function submitArgv(from: string, amount: string, extra: string[] = []): string[] {
  return [
    "submit-payment",
    "--from",
    from,
    "--to",
    DESTINATION,
    ...extra,
    "--asset",
    "XRP",
    "--amount",
    amount,
    "--json",
  ];
}

/** The global `fetch` replaced by a refusal, so no scenario can reach a network. */
function refusingFetch() {
  return vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("no network in tests"));
}

/** The recorded `usd-starter` top-up challenge with its RLUSD `xrpl:0` entry priced at `amount`. */
function topupChallengeRlusd(amount: string): ResponseFixture {
  const recorded = loadFixture("topup-challenge-usd-starter");
  const required = decodePaymentRequired(recorded.headers["payment-required"] ?? "");
  const accepts = (required.accepts as Array<Record<string, unknown>>).map((option) =>
    option.network === "xrpl:0" ? { ...option, amount } : option,
  );
  const rebound = { ...required, accepts };
  return {
    ...recorded,
    headers: { ...recorded.headers, "payment-required": encodePaymentRequired(rebound) },
    body: { ...recorded.body, ...rebound },
  };
}

/** The default answer of the XRPL data routes, by path. */
function routeFor(request: RecordedRequest): ScriptedResponse {
  const path = new URL(request.url).pathname;
  if (path.endsWith("/fee")) return { body: fee };
  if (path.endsWith("/summary")) return { body: accountSummary };
  if (path.includes("/token/")) return { body: token };
  if (path.endsWith("/payment-readiness")) return { body: READY };
  if (path.endsWith("/slippage")) return { body: slippage };
  return { status: 404, body: {} };
}

function run(
  argv: string[],
  env: NodeJS.ProcessEnv = {},
  scripted?: ResponseFixture,
  failing = false,
) {
  const fake = new FakeTransport();
  if (failing) fake.reject(new Error("socket hang up"));
  else fake.respondWith((request) => scripted ?? routeFor(request));
  const out: string[] = [];
  const err: string[] = [];
  const done = runCli(
    xrplCommands((cliEnv) =>
      createXrplAgentKit({ ...readXrplEnv(cliEnv), transport: fake.transport }),
    ),
    argv,
    env,
    { stdout: (t: string) => out.push(t), stderr: (t: string) => err.push(t) },
  );
  const urls = () => fake.requests.map((r) => new URL(r.url));
  return { done, out, err, urls, fake };
}

/** The kit's credits as an `ApiClient` with `XRPL_DESCRIPTOR`, the transport and that wallet. */
function apiCredits(client: ApiClient): CreditsApi {
  return {
    topup: (request) => client.topup(request),
    lastKnownBalance: () => client.lastKnownBalance(),
    topupSpent: () => client.topupSpent(),
    hasToken: () => client.hasCreditToken(),
    summary: () => client.creditSummary(),
  };
}

/**
 * The CLI kit of the signed top-up: `createXrplAgentKit` has no
 * XRPL client seam, so its `credits` come from an `ApiClient` whose `createXrplPayer` wallet (the
 * seed of the environment) signs on the fake XRPL client factory; the rest is the kit's own.
 */
function signingKit(cliEnv: NodeJS.ProcessEnv, fake: FakeTransport): XrplAgentKit {
  const config = readXrplEnv(cliEnv);
  if (config.wallet === undefined) throw new Error("the scenario sets CRIPTON_XRPL_PAYER_SEED");
  const wallet = createXrplPayer({
    ...config.wallet,
    clientFactory: createFakeXrplClientFactory().factory,
  });
  const client = new ApiClient(XRPL_DESCRIPTOR, { transport: fake.transport, wallet });
  const kit = createXrplAgentKit({ ...config, transport: fake.transport });
  return { ...kit, credits: apiCredits(client) };
}

/** A scripted 200 answer carrying `body`. */
function answer(body: Record<string, unknown>): ResponseFixture {
  return { status: 200, headers: {}, body };
}

/** Asserts the binary lists `name` as a command, before a scenario runs it. */
function expectCommand(name: string): void {
  const names = xrplCommands(() => createXrplAgentKit({})).map((command) => command.name);
  expect(names, `${name} is a command`).toContain(name);
}

/** How many times `needle` occurs in `text` (the count only, so a token is never printed). */
function occurrences(text: string, needle: string): number {
  return text.split(needle).length - 1;
}

describe("XRPL CLI commands map flags to requests", () => {
  it("account <address> reads that account's summary", async () => {
    const r = run(["account", SOURCE, "--json"]);
    expect(await r.done).toBe(0);
    expect(r.urls()[0]?.pathname).toBe(`/v1/xrpl/account/${SOURCE}/summary`);
    expect(JSON.parse(r.out.join(""))).toHaveProperty("meta");
  });

  it("account without an address exits 2", async () => {
    const r = run(["account", "--json"]);
    expect(await r.done).toBe(2);
    expect(r.urls()).toHaveLength(0);
  });

  it("token <asset> reads that token", async () => {
    const r = run(["token", USD, "--json"]);
    expect(await r.done).toBe(0);
    expect(decodeURIComponent(r.urls()[0]?.pathname ?? "")).toBe(`/v1/xrpl/token/${USD}`);
  });

  it("readiness maps --from, --to, --asset, --amount and --destination-tag", async () => {
    const r = run([
      "readiness",
      "--from",
      SOURCE,
      "--to",
      DESTINATION,
      "--asset",
      "XRP",
      "--amount",
      "10",
      "--destination-tag",
      "42",
      "--json",
    ]);
    expect(await r.done).toBe(0);
    const url = r.urls()[0];
    expect(url?.pathname).toBe("/v1/xrpl/payment-readiness");
    expect(Object.values(Object.fromEntries(url?.searchParams ?? []))).toEqual(
      expect.arrayContaining([SOURCE, DESTINATION, "XRP", "10", "42"]),
    );
  });

  it("readiness without --to exits 2 and sends nothing", async () => {
    const r = run(["readiness", "--from", SOURCE, "--json"]);
    expect(await r.done).toBe(2);
    expect(r.err.join("") + r.out.join("")).toContain("to");
    expect(r.urls()).toHaveLength(0);
  });

  it("prepare-payment prints the unsigned transaction", async () => {
    const r = run([
      "prepare-payment",
      "--from",
      SOURCE,
      "--to",
      DESTINATION,
      "--asset",
      "XRP",
      "--amount",
      "10",
      "--destination-tag",
      "9",
      "--fee-tier",
      "priority",
      "--json",
    ]);
    expect(await r.done).toBe(0);
    const result = JSON.parse(r.out.join("")) as {
      transaction: { Account: string; Destination: string };
      fee: { tier: string };
    };
    expect(result.transaction).toMatchObject({ Account: SOURCE, Destination: DESTINATION });
    expect(result.fee.tier).toBe("priority");
  });

  it.each(["", " ", "0x10", "1e3", "7.0", "-1", "+7", " 7"])(
    "prepare-payment refuses --destination-tag %j and sends nothing",
    async (tag) => {
      const parties = ["--from", SOURCE, "--to", DESTINATION];
      const payment = ["--asset", "XRP", "--amount", "10", `--destination-tag=${tag}`];
      const r = run(["prepare-payment", ...parties, ...payment, "--json"]);
      expect(await r.done).toBe(2);
      expect(JSON.parse(r.out.join(""))).toMatchObject({
        code: "invalid-input",
        details: { field: "destinationTag" },
      });
      expect(r.urls()).toHaveLength(0);
    },
  );

  it("prepare-payment without --amount exits 2", async () => {
    const r = run(["prepare-payment", "--from", SOURCE, "--to", DESTINATION, "--asset", "XRP"]);
    expect(await r.done).toBe(2);
    expect(r.urls()).toHaveLength(0);
  });

  it("quote-dex maps --base, --quote, --amount and --depth", async () => {
    const r = run([
      "quote-dex",
      "--base",
      "XRP",
      "--quote",
      USD,
      "--amount",
      "1000",
      "--depth",
      "50",
      "--json",
    ]);
    expect(await r.done).toBe(0);
    const url = r.urls()[0];
    expect(url?.pathname).toBe("/v1/xrpl/slippage");
    expect(url?.searchParams.get("depth")).toBe("50");
    expect(url?.searchParams.get("amount")).toBe("1000");
    expect(JSON.parse(r.out.join(""))).toMatchObject({ filled: "1000" });
  });

  it("quote-dex above --max-slippage is a refusal (non-zero exit with the refusal code)", async () => {
    const r = run([
      "quote-dex",
      "--base",
      "XRP",
      "--quote",
      USD,
      "--amount",
      "1000",
      "--max-slippage",
      "0.0001",
      "--json",
    ]);
    expect(await r.done).not.toBe(0);
    expect(r.out.join("") + r.err.join("")).toContain("slippage-over-limit");
  });

  it("quote-dex without --quote exits 2", async () => {
    const r = run(["quote-dex", "--base", "XRP", "--amount", "1"]);
    expect(await r.done).toBe(2);
  });

  it("Top-up command without a maximum", async () => {
    const r = run(["topup", "usd-starter"], SPEND);
    expect(await r.done).toBe(2);
    // `--max` as a whole flag name: the usage text of an unknown command lists `--max-slippage`.
    expect(r.err.join("") + r.out.join("")).toMatch(/--max(?![-\w])/);
    expect(r.urls()).toHaveLength(0);
  });

  it("Top-up command over its cap", async () => {
    const env = {
      ...SPEND,
      CRIPTON_XRPL_PAYER_SEED: Wallet.generate().seed as string,
      // Unreachable local WebSocket: a CLI that tried to sign could never reach a ledger.
      CRIPTON_XRPL_WS_URL: "ws://127.0.0.1:9",
    };
    const r = run(
      ["topup", "usd-starter", "--max", "0.5", "--json"],
      env,
      topupChallengeRlusd("1.00"),
    );
    expect(await r.done).toBe(3);
    expect(JSON.parse(r.out.join(""))).toMatchObject({ code: "payment-over-cap" });
  });

  it("Top-up command prints the token once", async () => {
    const seed = Wallet.generate().seed as string;
    const buyer = Wallet.fromSeed(seed).classicAddress;
    const token = creditToken();
    const created = topupCreated(
      token,
      settlementHeader({ transaction: TX_HASH, network: "xrpl:0", payer: buyer }),
      { wallet: `xrpl:0:${buyer}` },
    );
    const fake = new FakeTransport().respond(topupChallengeRlusd("1.00")).respond(created);
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(
      xrplCommands((cliEnv) => signingKit(cliEnv, fake)),
      ["topup", "usd-starter", "--max", "1.00", "--json"],
      { ...SPEND, CRIPTON_XRPL_PAYER_SEED: seed },
      { stdout: (t: string) => out.push(t), stderr: (t: string) => err.push(t) },
    );

    expect(code).toBe(0);
    expect(occurrences(out.join(""), token), "the token on stdout").toBe(1);
    // A boolean, so a failure never prints stderr (it could hold the token).
    const notice = err.join("").includes("CRIPTON_CREDITS_TOKEN");
    expect(notice, "the notice naming CRIPTON_CREDITS_TOKEN on stderr").toBe(true);
  });

  it("Credits command", async () => {
    const token = creditToken();
    const env = { CRIPTON_TIER: "pro", CRIPTON_CREDITS_TOKEN: token };
    const r = run(["credits", "--json"], env);
    expect(await r.done).toBe(0);
    expect(JSON.parse(r.out.join(""))).toEqual({
      hasToken: true,
      balance: null,
      topupSpent: "0",
    });
    expectTokenAbsent([r.out.join(""), r.err.join("")], token);
  });

  it("Readiness command with credentials", async () => {
    const r = run([
      "readiness",
      "--from",
      GATEHUB,
      "--to",
      DESTINATION,
      "--credentials",
      CREDENTIAL,
      "--json",
    ]);
    expect(await r.done, `exit code (stderr: ${r.err.join("")})`).toBe(0);
    const url = r.urls()[0];
    expect(url?.pathname).toBe("/v1/xrpl/payment-readiness");
    expect(url?.searchParams.get("credentials"), "the request carries the credential id").toBe(
      CREDENTIAL,
    );
    expect(JSON.parse(r.out.join(""))).toEqual(READY);
  });

  it("Readiness command with an invalid credential", async () => {
    const r = run([
      "readiness",
      "--from",
      GATEHUB,
      "--to",
      DESTINATION,
      "--credentials",
      "006E72",
      "--json",
    ]);
    expect(await r.done).toBe(2);
    const printed = r.out.join("");
    expect(printed, "standard output holds the error JSON").toContain("invalid-input");
    expect(JSON.parse(printed)).toMatchObject({
      code: "invalid-input",
      details: { field: "credentials" },
    });
    expect(r.urls()).toHaveLength(0);
  });

  it("Depth text that is not decimal digits rejected", async () => {
    for (const text of ["1e2", "0x14", " 20 "]) {
      const r = run([
        "quote-dex",
        "--base",
        "XRP",
        "--quote",
        USD,
        "--amount",
        "100",
        "--depth",
        text,
        "--json",
      ]);
      expect(await r.done, `exit code for depth ${JSON.stringify(text)}`).toBe(2);
      expect(JSON.parse(r.out.join("")), `error for depth ${JSON.stringify(text)}`).toMatchObject({
        code: "invalid-input",
        details: { field: "depth" },
      });
      expect(r.urls(), `requests for depth ${JSON.stringify(text)}`).toHaveLength(0);
    }
  });

  it("Payment verify command", async () => {
    expectCommand("payment-verify");
    const r = run(
      [
        "payment-verify",
        "--hash",
        VERIFY_HASH,
        "--destination",
        VERIFY_DESTINATION,
        "--asset",
        "XRP",
        "--amount",
        "0.00001",
        "--json",
      ],
      {},
      answer({ ...paymentVerify, verdict: "paid" }),
    );
    expect(await r.done, `exit code (stderr: ${r.err.join("")})`).toBe(0);
    const url = r.urls()[0];
    expect(
      Object.fromEntries(url?.searchParams ?? []),
      "the request carries four parameters",
    ).toEqual({
      hash: VERIFY_HASH,
      destination: VERIFY_DESTINATION,
      asset: "XRP",
      amount: "0.00001",
    });
    expect(JSON.parse(r.out.join(""))).toEqual({ ...paymentVerify, verdict: "paid" });
  });

  it("Preflight command with a block verdict", async () => {
    expectCommand("x402-preflight");
    const blocked = { ...x402Preflight, verdict: "block" };
    const r = run(
      [
        "x402-preflight",
        "--asset",
        "XRP",
        "--amount",
        "10000000",
        "--pay-to",
        GATEHUB,
        "--payer",
        DESTINATION,
        "--json",
      ],
      {},
      answer(blocked),
    );
    expect(await r.done, `exit code (stderr: ${r.err.join("")})`).toBe(0);
    expect(JSON.parse(r.out.join(""))).toMatchObject({ verdict: "block" });
  });

  it("Arbitrage command with triangles", async () => {
    expectCommand("metrics-arbitrage");
    const r = run(
      ["metrics-arbitrage", "--base", "XRP", "--quote", RLUSD, "--include-triangles", "--json"],
      {},
      answer(metricsArbitrage),
    );
    expect(await r.done, `exit code (stderr: ${r.err.join("")})`).toBe(0);
    expect(
      r.urls()[0]?.searchParams.get("include_triangles"),
      "the request carries include_triangles=true",
    ).toBe("true");
  });

  it("Domain eligibility command without an account", async () => {
    expectCommand("domain-eligibility");
    const r = run(["domain-eligibility", DOMAIN_ID, "--json"]);
    expect(await r.done).toBe(2);
    expect(JSON.parse(r.out.join(""))).toMatchObject({
      code: "invalid-input",
      details: { field: "account" },
    });
    expect(r.urls()).toHaveLength(0);
  });

  it("Offers command with a limit out of range", async () => {
    expectCommand("account-offers");
    const r = run(["account-offers", OFFERS_ADDRESS, "--limit", "51", "--json"]);
    expect(await r.done).toBe(2);
    expect(JSON.parse(r.out.join(""))).toMatchObject({
      code: "invalid-input",
      details: { field: "limit" },
    });
    expect(r.urls()).toHaveLength(0);
  });
});

describe("XRPL CLI commands of the API 0.35 routes", () => {
  it("Book trend command with figures", async () => {
    expectCommand("metrics-book-trend");
    const r = run(
      [
        "metrics-book-trend",
        "--base",
        "XRP",
        "--quote",
        USDC,
        "--window",
        "30d",
        "--figures",
        "spread_bps,depth_bid_10",
        "--json",
      ],
      {},
      answer(metricsBookTrend),
    );
    expect(await r.done, `exit code (stderr: ${r.err.join("")})`).toBe(0);
    expect(r.urls()).toHaveLength(1);
    const url = r.urls()[0];
    expect(url?.pathname).toBe("/v1/xrpl/metrics/book-trend");
    expect(Object.fromEntries(url?.searchParams ?? []), "the request carries the options").toEqual({
      base: "XRP",
      quote: USDC,
      window: "30d",
      figures: "spread_bps,depth_bid_10",
    });
    expect(JSON.parse(r.out.join("")), "the CLI prints the book trend JSON").toEqual(
      metricsBookTrend,
    );
  });

  it("AMM flow command", async () => {
    expectCommand("metrics-amm-flow");
    const draining = { ...metricsAmmFlow, drain: { ...metricsAmmFlow.drain, band: "draining" } };
    const r = run(
      ["metrics-amm-flow", "--a", "XRP", "--b", RLUSD, "--window", "7d", "--json"],
      {},
      answer(draining),
    );
    expect(await r.done, `exit code (stderr: ${r.err.join("")})`).toBe(0);
    expect(r.urls()).toHaveLength(1);
    const url = r.urls()[0];
    expect(url?.pathname).toBe("/v1/xrpl/metrics/amm-flow");
    expect(
      Object.fromEntries(url?.searchParams ?? []),
      "the request carries a, b and window",
    ).toEqual({ a: "XRP", b: RLUSD, window: "7d" });
    expect(JSON.parse(r.out.join("")), "the CLI prints the AMM flow JSON").toEqual(draining);
    expect(JSON.parse(r.out.join(""))).toMatchObject({ drain: { band: "draining" } });
  });

  it("Network history command with an invalid window", async () => {
    expectCommand("metrics-network-history");
    const r = run(["metrics-network-history", "--window", "7d", "--json"]);
    expect(await r.done).toBe(2);
    expect(JSON.parse(r.out.join(""))).toMatchObject({
      code: "invalid-input",
      details: { field: "window" },
    });
    expect(r.urls(), "no HTTP request is sent").toHaveLength(0);
  });

  it("Credit summary command", async () => {
    expectCommand("credits-summary");
    const token = creditToken();
    const env = { CRIPTON_TIER: "pro", CRIPTON_CREDITS_TOKEN: token };
    const r = run(["credits-summary", "--json"], env, answer(creditSummary));
    expect(await r.done, `exit code (stderr: ${r.err.join("")})`).toBe(0);
    expect(r.urls().map((url) => url.pathname)).toEqual(["/v1/pro/credits/summary"]);
    expect(JSON.parse(r.out.join("")), "the CLI prints the summary JSON").toEqual(creditSummary);
    expectTokenAbsent([r.out.join(""), r.err.join("")], token);
  });

  it("Credit summary command without a token", async () => {
    expectCommand("credits-summary");
    const r = run(["credits-summary", "--json"]);
    expect(await r.done).toBe(2);
    expect(JSON.parse(r.out.join(""))).toMatchObject({
      code: "invalid-input",
      details: { field: "credentials" },
    });
    expect(r.urls(), "no HTTP request is sent").toHaveLength(0);
  });
});

describe("XRPL CLI submit-payment", () => {
  it("Submit command confirmed", async () => {
    const { env, address, node, configure } = submitKit({ destinationTag: 12345 });
    const commands = commandsWithSubmit(
      (cliEnv) => createXrplAgentKit(configure(readXrplEnv(cliEnv))),
      { submit: true },
    );
    expect(
      commands.map((command) => command.name),
      "submit-payment is a command",
    ).toContain("submit-payment");
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(
      commands,
      submitArgv(address, "10", ["--destination-tag", "12345"]),
      { ...env, ...SPEND },
      { stdout: (t: string) => out.push(t), stderr: (t: string) => err.push(t) },
    );

    expect(code, `exit code (stderr: ${err.join("")})`).toBe(0);
    expect(JSON.parse(out.join(""))).toMatchObject({
      status: "confirmed",
      hash: submittedHash(node),
    });
  });

  it("Submit command without send limits", async () => {
    const { env, address } = submitKit({ send: null });
    const fetchSpy = refusingFetch();
    const out: string[] = [];
    const err: string[] = [];

    const code = await main(
      submitArgv(address, "10"),
      { ...env, ...SPEND },
      {
        stdout: (t: string) => out.push(t),
        stderr: (t: string) => err.push(t),
      },
    );

    expect(code).toBe(2);
    const listing = err.join("");
    expect(listing, "the commands are listed").toContain("prepare-payment");
    expect(listing, "without submit-payment").not.toContain("submit-payment");
    expect(fetchSpy, "no request is sent").not.toHaveBeenCalled();
  });

  it("Submit command over the maximum", async () => {
    const { env, address } = submitKit();
    const fetchSpy = refusingFetch();
    const listed: string[] = [];
    await main([], env, { stdout: () => {}, stderr: (t: string) => listed.push(t) });
    expect(listed.join(""), "submit-payment is a command").toContain("submit-payment");
    const out: string[] = [];

    const code = await main(
      submitArgv(address, "30"),
      { ...env, ...SPEND },
      {
        stdout: (t: string) => out.push(t),
        stderr: () => {},
      },
    );

    expect(code).toBe(3);
    expect(JSON.parse(out.join(""))).toMatchObject({ code: "payment-over-cap" });
    expect(fetchSpy, "no request is sent").not.toHaveBeenCalled();
  });

  it("Submit command without a wallet", async () => {
    const env = {
      ...SPEND,
      CRIPTON_XRPL_SEND_MAX: "XRP=25",
      CRIPTON_XRPL_SEND_BUDGET: "XRP=100",
    };
    const fetchSpy = refusingFetch();
    const listed: string[] = [];
    await main([], env, { stdout: () => {}, stderr: (t: string) => listed.push(t) });
    expect(listed.join(""), "submit-payment is a command").toContain("submit-payment");
    const out: string[] = [];

    const code = await main(
      [
        "submit-payment",
        "--from",
        GATEHUB,
        "--to",
        DESTINATION,
        "--asset",
        RLUSD,
        "--amount",
        "1",
        "--json",
      ],
      env,
      { stdout: (t: string) => out.push(t), stderr: () => {} },
    );

    expect(JSON.parse(out.join(""))).toMatchObject({
      code: "invalid-input",
      details: { field: "wallet" },
    });
    expect(code).toBe(2);
    expect(fetchSpy, "no request is sent").not.toHaveBeenCalled();
  });
});

/** An invented top-up listing: two bundles with their top-up URLs, and the bundles' expected output. */
const SAMPLE_BUNDLES = [
  { id: "usd-sample", denomination: "USD", paid: "7.40", creditedUnits: "8.9" },
  { id: "eur-sample", denomination: "EUR", paid: "6.45", creditedUnits: "7.7" },
];

function indexBody(extra: Record<string, unknown>): Record<string, unknown> {
  return { payments_mode: "x402", routes: [], ...extra };
}

const SAMPLE_INDEX = indexBody({
  bundles: SAMPLE_BUNDLES.map((bundle) => ({
    id: bundle.id,
    denomination: bundle.denomination,
    paid: bundle.paid,
    credited_units: bundle.creditedUnits,
    topup: {
      rest: `https://api.criptonlabs.com/v1/pro/credits/${bundle.id}`,
      mcp: `mcp://criptonlabs/pro/credits_topup/${bundle.id}`,
    },
  })),
});

const SAMPLE_OUTPUT = { onSale: true, bundles: SAMPLE_BUNDLES };
const FORBIDDEN_HEADERS = ["authorization", "payment-signature", "sign-in-with-x"];

/** Asserts the one request sent was the price index read, without credentials. */
function expectOnlyIndexRead(requests: readonly RecordedRequest[]): void {
  expect(requests, "exactly one request").toHaveLength(1);
  const url = new URL(requests[0]?.url ?? "");
  expect(requests[0]?.method).toBe("GET");
  expect(url.pathname).toBe("/v1/pro/requirements");
  expect(url.search).toBe("");
  const names = Object.keys(requests[0]?.headers ?? {});
  for (const forbidden of FORBIDDEN_HEADERS) expect(names).not.toContain(forbidden);
}

/** The text with every run of whitespace collapsed to one space. */
function flat(text: string): string {
  return text.replace(/\s+/g, " ");
}

describe("XRPL CLI bundles command", () => {
  it("Bundles listed without a secret", async () => {
    expectCommand("bundles");
    const globalFetch = refusingFetch();
    const r = run(["bundles", "--json"], {}, answer(SAMPLE_INDEX));
    expect(await r.done).toBe(0);
    expect(globalFetch, "no request outside the kit transport").not.toHaveBeenCalled();
    expect(r.out.join("")).toBe(`${JSON.stringify(SAMPLE_OUTPUT)}\n`);
    expectOnlyIndexRead(r.fake.requests);
  });

  it("Bundles with a configured payer and token send no credentials", async () => {
    expectCommand("bundles");
    const token = creditToken();
    const env = {
      CRIPTON_TIER: "pro",
      CRIPTON_XRPL_PAYER_SEED: Wallet.generate().seed as string,
      CRIPTON_CREDITS_TOKEN: token,
      CRIPTON_MAX_PER_CALL: "0.07",
      ...SPEND,
    };
    const globalFetch = refusingFetch();
    const r = run(["bundles", "--json"], env, answer(SAMPLE_INDEX));
    expect(await r.done).toBe(0);
    expect(globalFetch, "no request outside the kit transport").not.toHaveBeenCalled();
    expect(JSON.parse(r.out.join(""))).toEqual(SAMPLE_OUTPUT);
    expectOnlyIndexRead(r.fake.requests);
    expectTokenAbsent([r.out.join(""), r.err.join("")], token);
  });

  it("No top-ups on sale", async () => {
    expectCommand("bundles");
    const r = run(["bundles", "--json"], {}, answer(indexBody({})));
    expect(await r.done).toBe(0);
    const result = JSON.parse(r.out.join("")) as { note?: string };
    expect(result).toMatchObject({ onSale: false, bundles: [] });
    expect(result.note ?? "").not.toBe("");
  });

  it("Empty top-up list", async () => {
    expectCommand("bundles");
    const r = run(["bundles", "--json"], {}, answer(indexBody({ bundles: [] })));
    expect(await r.done).toBe(0);
    const result = JSON.parse(r.out.join("")) as { note?: string };
    expect(result).toMatchObject({ onSale: false, bundles: [] });
    expect(result.note ?? "").not.toBe("");
  });

  it("Price index read fails", async () => {
    expectCommand("bundles");
    const unavailable: ResponseFixture = {
      status: 503,
      headers: { "content-type": "application/problem+json" },
      body: {
        type: "https://api.criptonlabs.com/errors/upstream-unavailable.md",
        title: "Upstream unavailable",
        status: 503,
        detail: "The index is down",
        instance: "/v1/pro/requirements",
      },
    };
    const r = run(["bundles", "--json"], {}, unavailable);
    expect(await r.done).toBe(4);
    expect(JSON.parse(r.out.join(""))).toMatchObject({ code: "upstream-unavailable" });
  });

  it("Default output is indented JSON", async () => {
    expectCommand("bundles");
    const r = run(["bundles"], {}, answer(SAMPLE_INDEX));
    expect(await r.done).toBe(0);
    expect(r.out.join("")).toBe(`${JSON.stringify(SAMPLE_OUTPUT, null, 2)}\n`);
  });

  it("Bundles help", async () => {
    expectCommand("bundles");
    const r = run(["bundles", "--help"], {}, answer(SAMPLE_INDEX));
    expect(await r.done).toBe(0);
    const help = flat(r.out.join(""));
    expect(help).toContain("agent-apis-xrpl bundles");
    expect(help).toContain("onSale");
    expect(help).toContain("no secret");
    expect(r.fake.requests).toHaveLength(0);
  });

  // Guards the runner's generic path: a set but malformed variable exits 2 before any request.
  it("Bundles with a malformed variable exits 2 with no request", async () => {
    expectCommand("bundles");
    const r = run(
      ["bundles", "--json"],
      { CRIPTON_XRPL_PAYER_SEED: "not-a-seed" },
      answer(SAMPLE_INDEX),
    );
    expect(await r.done).toBe(2);
    expect(r.fake.requests).toHaveLength(0);
  });

  // Guards the runner's generic path: a transport failure exits 5.
  it("Bundles with a transport failure exits 5", async () => {
    expectCommand("bundles");
    const r = run(["bundles", "--json"], {}, undefined, true);
    expect(await r.done).toBe(5);
  });

  it("Bundles takes no purchase limit", async () => {
    expectCommand("bundles");
    const r = run(["bundles", "--max", "3.70", "--json"], {}, answer(SAMPLE_INDEX));
    expect(await r.done).toBe(2);
    expect(r.fake.requests).toHaveLength(0);
  });
});

describe("XRPL CLI top-up help and usage name the bundles command", () => {
  it("Top-up help names the bundles command", async () => {
    const r = run(["topup", "--help"], {}, answer(SAMPLE_INDEX));
    expect(await r.done).toBe(0);
    expect(flat(r.out.join(""))).toContain("agent-apis-xrpl bundles");
  });

  it("Usage lists the bundles command", async () => {
    const r = run(["no-such-command"], {}, answer(SAMPLE_INDEX));
    expect(await r.done).toBe(2);
    const lines = r.err
      .join("")
      .split("\n")
      .map((l) => l.trim());
    const bundles = lines.findIndex((l) => l.startsWith("bundles"));
    const topup = lines.findIndex((l) => l.startsWith("topup"));
    expect(bundles, "a bundles line").toBeGreaterThanOrEqual(0);
    expect(bundles, "before the topup line").toBeLessThan(topup);
  });
});
