import { runCli, type CliCommand } from "@criptonlabs/agent-apis-core/cli";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import {
  creditToken,
  expectTokenAbsent,
  loadFixture,
  siwxInfo,
  type ResponseFixture,
} from "../../../../core/tests/support/credit-fixtures.js";
import { FakeClock } from "../../../../core/tests/support/fake-clock.js";
import {
  FakeTransport,
  type RecordedRequest,
} from "../../../../core/tests/support/fake-transport.js";
import { createSolanaAgentKit, type SolanaAgentKit } from "../../../src/index.js";
import { readSolanaEnv } from "../../../src/infrastructure/config/solana-env.js";
import { solanaCommands } from "../../../src/interfaces/cli/commands.js";
import { main } from "../../../src/interfaces/cli/main.js";
import creditSummary from "../../../../core/tests/fixtures/credit-summary.json" with { type: "json" };
import feeReadiness from "../../fixtures/responses/fee-readiness.json" with { type: "json" };
import metricsStablecoinSupply from "../../fixtures/responses/metrics-stablecoin-supply.json" with { type: "json" };
import paymentVerify from "../../fixtures/responses/payment-verify.json" with { type: "json" };
import token from "../../fixtures/responses/token.json" with { type: "json" };
import transactionExpiry from "../../fixtures/responses/transaction-expiry.json" with { type: "json" };
import x402Preflight from "../../fixtures/responses/x402-preflight.json" with { type: "json" };
import { eurOneCreated, eurOneDevnetChallenge } from "../../support/eur-one-topup.js";
import { startFakeSolanaRpc } from "../../support/fake-solana-rpc.js";
import {
  DESTINATION,
  SOURCE,
  healthFixture,
  readiness,
  sentSignature,
  solanaFake,
  stopSubmitKits,
  submitKit,
  type SubmitOutcome,
} from "../../support/interface-kit.js";
import { throwawayKey } from "../../support/keys.js";

/** `solanaCommands` with the submit option, typed here. */
type SubmitCommands = (
  kitFactory: (env: NodeJS.ProcessEnv) => SolanaAgentKit,
  options: { submit: boolean },
) => CliCommand[];
const commandsWithSubmit = solanaCommands as unknown as SubmitCommands;

afterEach(async () => {
  vi.restoreAllMocks();
  await stopSubmitKits();
});

/** The operator's spend opt-in: the spending commands' scenarios run with it. */
const SPEND = { CRIPTON_CLI_ALLOW_SPEND: "1" };

const TRANSFER_FLAGS = ["--from", SOURCE, "--to", DESTINATION, "--mint", "SOL", "--amount", "0.01"];

/** The recorded rotation challenge (bound to `https://api.criptonlabs.com`, Solana mainnet). */
const ROTATION_CHALLENGE = loadFixture("rotation-challenge");
const ROTATION_URL = "https://api.criptonlabs.com/v1/pro/credits/token";

interface RunOptions {
  env?: NodeJS.ProcessEnv;
  /** Answered in order instead of the Solana data routes. */
  responses?: readonly ResponseFixture[];
  /** A ready-made fake transport (answers the Solana routes by URL), instead of `responses`. */
  fake?: FakeTransport;
  /** The kit clock (SIWX challenge expiry). */
  clock?: FakeClock;
}

function fakeFor(responses: RunOptions["responses"]): FakeTransport {
  if (responses === undefined) return solanaFake();
  const fake = new FakeTransport();
  for (const response of responses) fake.respond(response);
  return fake;
}

function run(argv: string[], options: RunOptions = {}) {
  const fake = options.fake ?? fakeFor(options.responses);
  const out: string[] = [];
  const err: string[] = [];
  const done = runCli(
    solanaCommands((env) =>
      createSolanaAgentKit({
        ...readSolanaEnv(env),
        transport: fake.transport,
        ...(options.clock !== undefined ? { clock: options.clock } : {}),
      }),
    ),
    argv,
    options.env ?? {},
    { stdout: (t: string) => out.push(t), stderr: (t: string) => err.push(t) },
  );
  const urls = () => fake.requests.map((r) => new URL(r.url));
  const json = () => JSON.parse(out.join("")) as Record<string, unknown>;
  return { done, out, err, urls, json, fake };
}

const VERIFY_SIGNATURE =
  "B7yABUkY4RudiDfoax94mfqVv2YuNJ4AVsg7LjdFT9Qm8bScsw3PoB2LxpuUqzCkiniKQJ9AKXfSfWaw1kWYFaF";
const VERIFY_RECIPIENT = "GEJySUi6LjHwQWKD2BDg3TiGKwhKmBU7JJTjZfk1RD54";
const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const PAY_TO = "29d2S7vB453rNYFdR5Ycwt7y9haRT5fwVwL9zTmBhfV2";
const PAYER = "6vk7icY2FzdMTzMGE4aNRSzovanAmS7xsv9uHwj4YuzY";
const FEE_ADDRESS = "83astBRguLMdt2h5U1Tpdq5tjFoJ6noeGwaY3mDLVcri";

/** A scripted 200 answer carrying `body`. */
function answer(body: Record<string, unknown>): ResponseFixture {
  return { status: 200, headers: {}, body };
}

/** Asserts the binary lists `name` as a command, before a scenario runs it. */
function expectCommand(name: string): void {
  const names = solanaCommands(() => createSolanaAgentKit({})).map((command) => command.name);
  expect(names, `${name} is a command`).toContain(name);
}

/** How many times `needle` occurs in `text` (the count only, so a token is never printed). */
function occurrences(text: string, needle: string): number {
  return text.split(needle).length - 1;
}

describe("Solana CLI commands map flags to requests", () => {
  it("health reads the health route", async () => {
    const r = run(["health", "--json"]);
    expect(await r.done).toBe(0);
    expect(r.urls()[0]?.pathname).toBe("/v1/solana/health");
    expect(r.json()).toMatchObject({ status: healthFixture.status, slot: healthFixture.slot });
  });

  it("token <mint> reads that mint", async () => {
    const r = run(["token", token.mint, "--json"]);
    expect(await r.done).toBe(0);
    expect(r.urls()[0]?.pathname).toBe(`/v1/solana/token/${token.mint}`);
    expect(r.json()).toMatchObject({ mint: token.mint, decimals: token.decimals });
  });

  it("token without a mint exits 2 and sends nothing", async () => {
    const r = run(["token", "--json"]);
    expect(await r.done).toBe(2);
    expect(r.err.join("") + r.out.join("")).toContain("mint");
    expect(r.urls()).toHaveLength(0);
  });

  it("readiness maps --from, --to, --mint and --amount", async () => {
    const r = run(["readiness", ...TRANSFER_FLAGS, "--json"]);
    expect(await r.done).toBe(0);
    const url = r.urls()[0];
    expect(url?.pathname).toBe("/v1/solana/transfer-readiness");
    expect(Object.fromEntries(url?.searchParams ?? [])).toEqual({
      source: SOURCE,
      destination: DESTINATION,
      mint: "SOL",
      amount: "0.01",
    });
    expect(r.json()).toMatchObject({ verdict: "ready" });
  });

  it("prepare-transfer prints the unsigned transfer for a ready SOL readiness", async () => {
    const r = run(["prepare-transfer", ...TRANSFER_FLAGS, "--json"]);
    expect(await r.done).toBe(0);
    const result = r.json() as { transaction: { feePayer: string; recentBlockhash: unknown } };
    expect(result.transaction.feePayer).toBe(SOURCE);
    expect(result.transaction.recentBlockhash).toBeNull();
  });

  it("Transfer readiness unknown in the CLI", async () => {
    const unknown = { verdict: "unknown", checks_failed: ["destination_token_account"] };
    const r = run(["prepare-transfer", ...TRANSFER_FLAGS, "--json"], {
      fake: solanaFake(readiness(unknown)),
    });
    expect(await r.done).toBe(3);
    expect(r.json()).toMatchObject({ code: "transfer-readiness-unknown" });
  });

  it("readiness without --mint exits 2 naming the flag and sends nothing", async () => {
    const r = run(["readiness", "--from", SOURCE, "--to", DESTINATION, "--amount", "1", "--json"]);
    expect(await r.done).toBe(2);
    expect(r.err.join("") + r.out.join("")).toContain("mint");
    expect(r.urls()).toHaveLength(0);
  });

  it("prepare-transfer without --amount exits 2 naming the flag", async () => {
    const r = run(["prepare-transfer", "--from", SOURCE, "--to", DESTINATION, "--mint", "SOL"]);
    expect(await r.done).toBe(2);
    expect(r.err.join("") + r.out.join("")).toContain("amount");
    expect(r.urls()).toHaveLength(0);
  });

  it("Solana top-up command without a maximum", async () => {
    const r = run(["topup", "eur-1"], { env: SPEND });
    expect(await r.done).toBe(2);
    // `--max` as a whole flag name, not a prefix of another flag.
    expect(r.err.join("") + r.out.join("")).toMatch(/--max(?![-\w])/);
    expect(r.urls()).toHaveLength(0);
  });

  it("Solana top-up command prints the token once", async () => {
    const key = throwawayKey();
    const bought = creditToken();
    const rpc = await startFakeSolanaRpc();
    try {
      const r = run(["topup", "eur-1", "--max", "1.21", "--json"], {
        env: {
          ...SPEND,
          CRIPTON_SOLANA_PAYER_KEY: key.base58,
          CRIPTON_SOLANA_NETWORK: "devnet",
          CRIPTON_SOLANA_PAY_ASSET: "EURC",
          CRIPTON_SOLANA_RPC_URL: rpc.url,
        },
        responses: [eurOneDevnetChallenge(), eurOneCreated(key, bought)],
      });

      expect(await r.done).toBe(0);
      expect(occurrences(r.out.join(""), bought), "the token on stdout").toBe(1);
      // A boolean, so a failure never prints stderr (it could hold the token).
      const notice = r.err.join("").includes("CRIPTON_CREDITS_TOKEN");
      expect(notice, "the notice naming CRIPTON_CREDITS_TOKEN on stderr").toBe(true);
    } finally {
      await rpc.stop();
    }
  });

  it("Rotate token command", async () => {
    const newToken = creditToken();
    const created = loadFixture("rotation-201", { "<credit-token>": newToken });
    const r = run(["rotate-token", "--json"], {
      env: {
        CRIPTON_SOLANA_PAYER_KEY: throwawayKey().base58,
        // The recorded challenge is bound to this origin (domain and uri).
        CRIPTON_API_URL: new URL(ROTATION_URL).origin,
      },
      responses: [ROTATION_CHALLENGE, created],
      clock: new FakeClock(Date.parse(siwxInfo(ROTATION_CHALLENGE).issuedAt)),
    });

    expect(await r.done).toBe(0);
    expect(occurrences(r.out.join(""), newToken), "the new token on stdout").toBe(1);
    expect(r.fake.requests.map((request) => `${request.method} ${request.url}`)).toEqual([
      `POST ${ROTATION_URL}`,
      `POST ${ROTATION_URL}`,
    ]);
    expect(r.fake.requests[1]?.headers["sign-in-with-x"], "the signed retry").toBeDefined();
  });

  it("Solana payment verify command", async () => {
    expectCommand("payment-verify");
    const verified = { ...paymentVerify, verdict: "paid" };
    const r = run(
      [
        "payment-verify",
        "--signature",
        VERIFY_SIGNATURE,
        "--recipient",
        VERIFY_RECIPIENT,
        "--mint",
        "SOL",
        "--amount",
        "0.02",
        "--json",
      ],
      { responses: [answer(verified)] },
    );
    expect(await r.done, `exit code (stderr: ${r.err.join("")})`).toBe(0);
    expect(
      Object.fromEntries(r.urls()[0]?.searchParams ?? []),
      "the request carries four parameters",
    ).toEqual({
      signature: VERIFY_SIGNATURE,
      recipient: VERIFY_RECIPIENT,
      mint: "SOL",
      amount: "0.02",
    });
    expect(r.json()).toEqual(verified);
  });

  it("Solana preflight command with a block verdict", async () => {
    expectCommand("x402-preflight");
    const blocked = { ...x402Preflight, verdict: "block" };
    const r = run(
      [
        "x402-preflight",
        "--asset",
        USDC_MINT,
        "--amount",
        "1000000",
        "--pay-to",
        PAY_TO,
        "--payer",
        PAYER,
        "--json",
      ],
      { responses: [answer(blocked)] },
    );
    expect(await r.done, `exit code (stderr: ${r.err.join("")})`).toBe(0);
    expect(r.json()).toMatchObject({ verdict: "block" });
  });

  it("Fee readiness command with counts", async () => {
    expectCommand("fee-readiness");
    const r = run(
      ["fee-readiness", FEE_ADDRESS, "--transaction-count", "10", "--signatures", "2", "--json"],
      { responses: [answer(feeReadiness)] },
    );
    expect(await r.done, `exit code (stderr: ${r.err.join("")})`).toBe(0);
    const url = r.urls()[0];
    expect(
      url?.searchParams.get("transaction_count"),
      "the request carries transaction_count",
    ).toBe("10");
    expect(url?.searchParams.get("signatures"), "the request carries signatures").toBe("2");
  });

  it.each([
    { option: "transaction-count", field: "transactionCount" },
    { option: "signatures", field: "signatures" },
  ])("Empty Solana count refused: --$option", async ({ option, field }) => {
    const r = run(["fee-readiness", FEE_ADDRESS, `--${option}=`, "--json"]);
    expect(await r.done).toBe(2);
    expect(r.json()).toMatchObject({ code: "invalid-input", details: { field } });
    expect(r.urls()).toHaveLength(0);
  });

  it("Preflight command with SOL as the asset", async () => {
    expectCommand("x402-preflight");
    const r = run([
      "x402-preflight",
      "--asset",
      "SOL",
      "--amount",
      "1000000",
      "--pay-to",
      PAY_TO,
      "--payer",
      PAYER,
      "--json",
    ]);
    expect(await r.done).toBe(2);
    expect(r.json()).toMatchObject({ code: "invalid-input", details: { field: "asset" } });
    expect(r.urls()).toHaveLength(0);
  });
});

const EXPIRY_BLOCKHASH = "8BLYkYHZUjAgxoFbvV8QVSR6uFbgfhvLBSAHb9GJu8kV";
const EURC_MINT = "HzwqbKZw8HxMN6bF2yFZNrht3c2iXXzpKcFu7uBEDKtr";

describe("Solana CLI commands of the API 0.35 routes", () => {
  it("Transaction expiry command", async () => {
    expectCommand("transaction-expiry");
    const r = run(
      [
        "transaction-expiry",
        "--signature",
        VERIFY_SIGNATURE,
        "--blockhash",
        EXPIRY_BLOCKHASH,
        "--last-valid-block-height",
        "444222848",
        "--json",
      ],
      { responses: [answer(transactionExpiry)] },
    );
    expect(await r.done, `exit code (stderr: ${r.err.join("")})`).toBe(0);
    expect(r.urls()).toHaveLength(1);
    const url = r.urls()[0];
    expect(url?.pathname).toBe("/v1/solana/transaction/expiry");
    expect(Object.fromEntries(url?.searchParams ?? []), "the request carries the options").toEqual({
      signature: VERIFY_SIGNATURE,
      blockhash: EXPIRY_BLOCKHASH,
      last_valid_block_height: "444222848",
    });
    expect(r.json(), "the CLI prints the expiry JSON").toEqual(transactionExpiry);
  });

  it("Stablecoin supply command", async () => {
    expectCommand("metrics-stablecoin-supply");
    const r = run(["metrics-stablecoin-supply", "--mint", EURC_MINT, "--window", "30d", "--json"], {
      responses: [answer(metricsStablecoinSupply)],
    });
    expect(await r.done, `exit code (stderr: ${r.err.join("")})`).toBe(0);
    expect(r.urls()).toHaveLength(1);
    const url = r.urls()[0];
    expect(url?.pathname).toBe("/v1/solana/metrics/stablecoin-supply");
    expect(
      Object.fromEntries(url?.searchParams ?? []),
      "the request carries mint and window",
    ).toEqual({ mint: EURC_MINT, window: "30d" });
    expect(r.json(), "the CLI prints the supply JSON").toEqual(metricsStablecoinSupply);
  });

  it("Stablecoin supply command with SOL as the mint", async () => {
    expectCommand("metrics-stablecoin-supply");
    const r = run(["metrics-stablecoin-supply", "--mint", "SOL", "--json"]);
    expect(await r.done).toBe(2);
    expect(r.json()).toMatchObject({ code: "invalid-input", details: { field: "mint" } });
    expect(r.urls(), "no HTTP request is sent").toHaveLength(0);
  });

  it("Solana credit summary command with a token", async () => {
    expectCommand("credits-summary");
    const creditsToken = creditToken();
    const env = { CRIPTON_TIER: "pro", CRIPTON_CREDITS_TOKEN: creditsToken };
    const r = run(["credits-summary", "--json"], { env, responses: [answer(creditSummary)] });
    expect(await r.done, `exit code (stderr: ${r.err.join("")})`).toBe(0);
    expect(r.urls().map((url) => url.pathname)).toEqual(["/v1/pro/credits/summary"]);
    expect(r.json(), "the CLI prints the summary JSON").toEqual(creditSummary);
    // A boolean, so a failure never prints the token.
    const leaked = r.out.join("").includes(creditsToken) || r.err.join("").includes(creditsToken);
    expect(leaked, "neither stdout nor stderr contains the token").toBe(false);
  });

  it("Solana credit summary command without credentials", async () => {
    expectCommand("credits-summary");
    const r = run(["credits-summary", "--json"]);
    expect(await r.done).toBe(2);
    expect(r.json()).toMatchObject({ code: "invalid-input", details: { field: "credentials" } });
    expect(r.urls(), "no HTTP request is sent").toHaveLength(0);
  });
});

/** The argv of `submit-transfer` from `from` to the shared destination, as JSON. */
function submitArgv(from: string): string[] {
  return [
    "submit-transfer",
    "--from",
    from,
    "--to",
    DESTINATION,
    "--mint",
    "SOL",
    "--amount",
    "0.01",
    "--json",
  ];
}

/** Runs `submit-transfer` over the helper kit whose RPC ends as `outcome`. */
async function runSubmit(outcome: SubmitOutcome) {
  const setup = await submitKit({ outcome });
  const commands = commandsWithSubmit(
    (cliEnv) => createSolanaAgentKit(setup.configure(readSolanaEnv(cliEnv))),
    { submit: true },
  );
  expect(
    commands.map((command) => command.name),
    "submit-transfer is a command",
  ).toContain("submit-transfer");
  const out: string[] = [];
  const err: string[] = [];
  const code = await runCli(
    commands,
    submitArgv(setup.address),
    { ...setup.env, ...SPEND },
    {
      stdout: (t: string) => out.push(t),
      stderr: (t: string) => err.push(t),
    },
  );
  return { setup, code, out: out.join(""), err: err.join("") };
}

describe("Solana CLI submit-transfer", () => {
  it("Solana submit command confirmed", async () => {
    const { setup, code, out, err } = await runSubmit("confirmed");

    expect(code, `exit code (stderr: ${err})`).toBe(0);
    expect(JSON.parse(out)).toMatchObject({
      status: "confirmed",
      signature: sentSignature(setup.rpc),
    });
  });

  it("Solana submit command without send limits", async () => {
    const { env, address, rpc } = await submitKit({ send: null });
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error("no network in tests"));
    const out: string[] = [];
    const err: string[] = [];

    const code = await main(
      submitArgv(address),
      { ...env, ...SPEND },
      {
        stdout: (t: string) => out.push(t),
        stderr: (t: string) => err.push(t),
      },
    );

    expect(code).toBe(2);
    const listing = err.join("");
    expect(listing, "the commands are listed").toContain("prepare-transfer");
    expect(listing, "without submit-transfer").not.toContain("submit-transfer");
    expect(fetchSpy, "no request is sent").not.toHaveBeenCalled();
    expect(rpc.methods, "no RPC request is sent").toHaveLength(0);
  });

  it("Solana submit command with a pending outcome", async () => {
    const { setup, code, out, err } = await runSubmit("pending");

    expect(code, `exit code (stderr: ${err})`).toBe(5);
    expect(JSON.parse(out)).toMatchObject({
      status: "pending",
      signature: sentSignature(setup.rpc),
    });
  });

  it("Solana submit command without a wallet", async () => {
    const env = {
      ...SPEND,
      CRIPTON_SOLANA_SEND_MAX: "SOL=0.5",
      CRIPTON_SOLANA_SEND_BUDGET: "SOL=2",
    };
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error("no network in tests"));
    const listed: string[] = [];
    await main([], env, { stdout: () => {}, stderr: (t: string) => listed.push(t) });
    expect(listed.join(""), "submit-transfer is a command").toContain("submit-transfer");
    const out: string[] = [];

    const code = await main(
      [
        "submit-transfer",
        "--from",
        SOURCE,
        "--to",
        DESTINATION,
        "--mint",
        USDC_MINT,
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

describe("Solana CLI bundles command", () => {
  it("Bundles listed without a secret", async () => {
    expectCommand("bundles");
    const globalFetch = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error("no network in tests"));
    const r = run(["bundles", "--json"], { env: {}, responses: [answer(SAMPLE_INDEX)] });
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
      CRIPTON_SOLANA_PAYER_KEY: throwawayKey().base58,
      CRIPTON_CREDITS_TOKEN: token,
      CRIPTON_MAX_PER_CALL: "0.07",
      ...SPEND,
    };
    const globalFetch = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error("no network in tests"));
    const r = run(["bundles", "--json"], { env: env, responses: [answer(SAMPLE_INDEX)] });
    expect(await r.done).toBe(0);
    expect(globalFetch, "no request outside the kit transport").not.toHaveBeenCalled();
    expect(JSON.parse(r.out.join(""))).toEqual(SAMPLE_OUTPUT);
    expectOnlyIndexRead(r.fake.requests);
    expectTokenAbsent([r.out.join(""), r.err.join("")], token);
  });

  it("Bundles with SIWX on and a payer key, without a token, send no credentials", async () => {
    expectCommand("bundles");
    const env = {
      CRIPTON_TIER: "pro",
      CRIPTON_SOLANA_PAYER_KEY: throwawayKey().base58,
      CRIPTON_SOLANA_SIWX: "on",
    };
    const r = run(["bundles", "--json"], { env, responses: [answer(SAMPLE_INDEX)] });
    expect(await r.done).toBe(0);
    expect(JSON.parse(r.out.join(""))).toEqual(SAMPLE_OUTPUT);
    expectOnlyIndexRead(r.fake.requests);
  });

  it("No top-ups on sale", async () => {
    expectCommand("bundles");
    const r = run(["bundles", "--json"], { env: {}, responses: [answer(indexBody({}))] });
    expect(await r.done).toBe(0);
    const result = JSON.parse(r.out.join("")) as { note?: string };
    expect(result).toMatchObject({ onSale: false, bundles: [] });
    expect(result.note ?? "").not.toBe("");
  });

  it("Empty top-up list", async () => {
    expectCommand("bundles");
    const r = run(["bundles", "--json"], {
      env: {},
      responses: [answer(indexBody({ bundles: [] }))],
    });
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
    const r = run(["bundles", "--json"], { env: {}, responses: [unavailable] });
    expect(await r.done).toBe(4);
    expect(JSON.parse(r.out.join(""))).toMatchObject({ code: "upstream-unavailable" });
  });

  it("Default output is indented JSON", async () => {
    expectCommand("bundles");
    const r = run(["bundles"], { env: {}, responses: [answer(SAMPLE_INDEX)] });
    expect(await r.done).toBe(0);
    expect(r.out.join("")).toBe(`${JSON.stringify(SAMPLE_OUTPUT, null, 2)}\n`);
  });

  it("Bundles help", async () => {
    expectCommand("bundles");
    const r = run(["bundles", "--help"], { env: {}, responses: [answer(SAMPLE_INDEX)] });
    expect(await r.done).toBe(0);
    const help = flat(r.out.join(""));
    expect(help).toContain("agent-apis-solana bundles");
    expect(help).toContain("onSale");
    expect(help).toContain("no secret");
    expect(r.fake.requests).toHaveLength(0);
  });

  // Guards the runner's generic path: a set but malformed variable exits 2 before any request.
  it("Bundles with a malformed variable exits 2 with no request", async () => {
    expectCommand("bundles");
    const r = run(["bundles", "--json"], {
      env: { CRIPTON_SOLANA_PAYER_KEY: "not-a-key" },
      responses: [answer(SAMPLE_INDEX)],
    });
    expect(await r.done).toBe(2);
    expect(r.fake.requests).toHaveLength(0);
  });

  // Guards the runner's generic path: a transport failure exits 5.
  it("Bundles with a transport failure exits 5", async () => {
    expectCommand("bundles");
    const fake = new FakeTransport().reject(new Error("socket hang up"));
    const r = run(["bundles", "--json"], { env: {}, fake });
    expect(await r.done).toBe(5);
  });

  it("Bundles takes no purchase limit", async () => {
    expectCommand("bundles");
    const r = run(["bundles", "--max", "3.70", "--json"], {
      env: {},
      responses: [answer(SAMPLE_INDEX)],
    });
    expect(await r.done).toBe(2);
    expect(r.fake.requests).toHaveLength(0);
  });
});

describe("Solana CLI top-up help and usage name the bundles command", () => {
  it("Top-up help names the bundles command", async () => {
    const r = run(["topup", "--help"], { env: {}, responses: [answer(SAMPLE_INDEX)] });
    expect(await r.done).toBe(0);
    expect(flat(r.out.join(""))).toContain("agent-apis-solana bundles");
  });

  it("Usage lists the bundles command", async () => {
    const r = run(["no-such-command"], { env: {}, responses: [answer(SAMPLE_INDEX)] });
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
