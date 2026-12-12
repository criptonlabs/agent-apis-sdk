import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

const root = new URL("../../", import.meta.url);
const dist = (pkg, entry) => new URL(`packages/${pkg}/dist/${entry}.js`, root);
const load = (pkg, entry) => import(pathToFileURL(dist(pkg, entry).pathname).href);

const ENTRIES = {
  core: ["index", "mcp", "ai-sdk", "mastra", "eliza", "cli", "catalog"],
  xrpl: ["index", "mcp", "ai-sdk", "mastra", "eliza"],
  solana: ["index", "mcp", "ai-sdk", "mastra", "eliza"],
};

const NAMED = {
  "core/index": [
    "ApiClient",
    "CriptonKitError",
    "assertDecimal",
    "codeList",
    "loadPeer",
    "CriptonSigningError",
    "assertSecureUrl",
    "boundedApiText",
    "assertLongRunningBudget",
    "destinationListOf",
    "CriptonToolError",
  ],
  "core/eliza": ["toElizaResult", "extractElizaFields"],
  "core/cli": ["cliSpendAllowed", "bundlesCommand"],
  "core/catalog": ["loadQuestionCatalog", "QUESTION_CATALOG_KEYS"],
  "xrpl/index": [
    "createXrplAgentKit",
    "PaymentNotReadyError",
    "createXrplRemoteSigner",
    "createSharedSessionBudget",
  ],
  "xrpl/mcp": ["createXrplMcpServer", "startXrplMcpServer"],
  "xrpl/ai-sdk": ["createCriptonXrplTools"],
  "xrpl/mastra": ["createMastraXrplTools"],
  "xrpl/eliza": ["createCriptonXrplPlugin", "criptonXrplPlugin"],
  "solana/index": [
    "createSolanaAgentKit",
    "TransferNotReadyError",
    "createSolanaPayer",
    "createSharedSessionBudget",
  ],
  "solana/mcp": ["createSolanaMcpServer", "startSolanaMcpServer"],
  "solana/ai-sdk": ["createCriptonSolanaTools"],
  "solana/mastra": ["createMastraSolanaTools"],
  "solana/eliza": ["createCriptonSolanaPlugin", "criptonSolanaPlugin"],
};

for (const [pkg, entries] of Object.entries(ENTRIES)) {
  for (const entry of entries) {
    await test(`${pkg} dist/${entry}.js imports and exposes its named exports`, async () => {
      const mod = await load(pkg, entry);
      for (const name of NAMED[`${pkg}/${entry}`] ?? []) {
        assert.ok(name in mod, `${pkg}/${entry} lacks export ${name}`);
      }
    });
  }
}

await test("data client entries have no static framework import", () => {
  const forbidden = [
    /(?:from|import)\s*\(?\s*["']@modelcontextprotocol\//,
    /(?:from|import)\s*\(?\s*["']ai["']/,
    /(?:from|import)\s*\(?\s*["']@mastra\//,
    /(?:from|import)\s*\(?\s*["']@elizaos\//,
  ];
  for (const pkg of ["core", "xrpl"]) {
    const source = readFileSync(dist(pkg, "index"), "utf8");
    for (const pattern of forbidden) {
      assert.doesNotMatch(source, pattern, `${pkg}/dist/index.js matches ${pattern}`);
    }
  }
});

await test("xrpl package exports no ./cli", () => {
  const manifest = JSON.parse(readFileSync(new URL("packages/xrpl/package.json", root), "utf8"));
  assert.equal(Object.hasOwn(manifest.exports, "./cli"), false);
});

const PACKAGES = ["core", "xrpl", "solana"];
const readManifest = (pkg) =>
  JSON.parse(readFileSync(new URL(`packages/${pkg}/package.json`, root), "utf8"));

await test("ElizaOS peer range in every manifest", () => {
  for (const pkg of PACKAGES) {
    const manifest = readManifest(pkg);
    assert.equal(
      manifest.peerDependencies["@elizaos/core"],
      "^1.7.2 || ^2.0.5",
      `${pkg} peer @elizaos/core range`,
    );
    assert.deepEqual(
      manifest.peerDependenciesMeta["@elizaos/core"],
      { optional: true },
      `${pkg} peer @elizaos/core must be optional`,
    );
    assert.equal(manifest.engines.node, ">=24.0.0", `${pkg} engines.node`);
  }
});

const SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s*)["'](\.\/[^"']+\.js)["']/g;

/** The relative `./*.js` specifiers a built file imports, statically or dynamically. */
function relativeImports(source) {
  return [...source.matchAll(SPECIFIER)].map((match) => match[1]);
}

/** `file` and every relative chunk it imports, transitively, as file URLs (each read once). */
function chunkClosure(file, visited = new Set()) {
  if (visited.has(file.href)) return visited;
  visited.add(file.href);
  for (const specifier of relativeImports(readFileSync(file, "utf8"))) {
    chunkClosure(new URL(specifier, file), visited);
  }
  return visited;
}

await test("ElizaOS entries load no ElizaOS module", () => {
  for (const pkg of PACKAGES) {
    const files = chunkClosure(dist(pkg, "eliza"));
    assert.ok(files.size > 1, `${pkg}/dist/eliza.js reaches its chunks`);
    for (const href of files) {
      assert.equal(
        readFileSync(new URL(href), "utf8").includes("@elizaos/core"),
        false,
        `${href} (reached from ${pkg}/dist/eliza.js) contains the module specifier @elizaos/core`,
      );
    }
  }
});

const REPOSITORY_URL = "git+https://github.com/criptonlabs/agent-apis-sdk.git";

/** `exports` with every `@criptonlabs/source` condition removed from each entry. */
function withoutSourceCondition(exportsMap) {
  return Object.fromEntries(
    Object.entries(exportsMap).map(([key, entry]) => [
      key,
      Object.fromEntries(Object.entries(entry).filter(([cond]) => cond !== "@criptonlabs/source")),
    ]),
  );
}

await test("publication fields in every manifest", () => {
  for (const pkg of PACKAGES) {
    const manifest = readManifest(pkg);
    assert.equal(Object.hasOwn(manifest, "private"), false, `${pkg} must not be private`);
    assert.equal(manifest.publishConfig?.access, "public", `${pkg} publishConfig.access`);
    assert.equal(manifest.repository?.url, REPOSITORY_URL, `${pkg} repository.url`);
    assert.equal(manifest.repository?.directory, `packages/${pkg}`, `${pkg} repository.directory`);
    assert.equal(manifest.author, "Criptonlabs", `${pkg} author`);
    assert.ok(
      typeof manifest.description === "string" && manifest.description.length > 0,
      `${pkg} description`,
    );
    const published = manifest.publishConfig?.exports;
    if (pkg === "core") {
      assert.deepEqual(
        published,
        withoutSourceCondition(manifest.exports),
        "core publishConfig.exports",
      );
    } else {
      assert.equal(published, undefined, `${pkg} has no publishConfig.exports`);
    }
  }
});

const text = (path) => readFileSync(new URL(path, root), "utf8");

await test("every package ships the root NOTICE, which keeps the marks and artwork out of the Apache License", () => {
  const notice = text("NOTICE");
  for (const pkg of PACKAGES) {
    assert.equal(text(`packages/${pkg}/NOTICE`), notice, `${pkg} NOTICE equals the root NOTICE`);
  }
  for (const phrase of [
    "Orbi",
    "logos",
    ".github/assets/",
    "docs/assets/",
    "All rights reserved",
  ]) {
    assert.ok(notice.includes(phrase), `NOTICE names ${phrase}`);
  }
});

await test("the trademark policy covers Orbi and excludes the logos and artwork from the Apache License", () => {
  const policy = text("TRADEMARKS.md");
  for (const phrase of [
    '"Orbi"',
    "## Logos and artwork",
    ".github/assets/",
    "docs/assets/",
    "src/ui/orbi.ts",
    "not licensed under the Apache License",
  ]) {
    assert.ok(policy.includes(phrase), `TRADEMARKS.md names ${phrase}`);
  }
});
