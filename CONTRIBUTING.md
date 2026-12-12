# Contributing

Thanks for helping. The quick path below covers most changes; the rest of this file has the details.

## Quick path

1. `pnpm install` (Node.js 24, pnpm through Corepack, gitleaks installed; see Prerequisites).
2. Write a failing test for the change, then the code that makes it pass.
3. Run `pnpm typecheck && pnpm lint && pnpm test && pnpm build`.
4. If behavior changes, run `pnpm changeset` and update the docs.
5. Commit with Conventional Commits and open a pull request; its template is a five-item checklist.

## Prerequisites

- Node.js 24 or newer (CI uses 24; packages require >= 24).
- pnpm 11 (pinned by `packageManager`; use Corepack).
- gitleaks v8.30.1, installed locally. The pre-commit hook fails closed without it.

## Setup

```bash
pnpm install
```

`pnpm install` runs the `prepare` script, which sets `git config core.hooksPath .githooks` and enables the hooks:

- `pre-commit`: gitleaks on the staged changes, `pnpm lint` and `pnpm typecheck`.
- `pre-push`: `pnpm test` (with coverage thresholds), `pnpm build` and `pnpm test:exports`.

Both fail closed. Lint enforces cyclomatic complexity <= 8, nesting depth <= 2, no dynamic code evaluation and the `eslint-plugin-security` rules (see `vite.config.ts`); refactor rather than disable a rule. CI runs the same checks plus the history scan, the secret rule verification, the dependency audit and `npm pack`.

## Commands

Run from the repository root:

| Task                     | Command                           |
| ------------------------ | --------------------------------- |
| Install                  | `pnpm install`                    |
| Typecheck                | `pnpm typecheck`                  |
| Lint and format check    | `pnpm lint`                       |
| Tests (with coverage)    | `pnpm test`                       |
| Build                    | `pnpm build`                      |
| Built-entry import check | `pnpm test:exports` (after build) |
| Dependency audit         | `pnpm audit --audit-level high`   |

Before opening a pull request, run `pnpm typecheck && pnpm lint && pnpm test && pnpm build` and make sure it is green.

## Test-driven workflow

1. Write the test for one scenario first.
2. Run it and confirm it fails for the right reason (an assertion about behavior, not a missing import).
3. Write the minimal code to pass.
4. Refactor with the tests green.

Do one scenario at a time. Never write code and tests together. Amounts are decimal strings and decimal math goes only through the core money module, never floats.

## Changesets and releases

Every pull request that changes behavior adds a changeset:

```bash
pnpm changeset
```

Versions are independent per package. Do not edit versions by hand.

On pushes to `main`, after the `verify` job passes (it is skipped on the merge of the version PR, see below), the CI `release` job opens or updates a pull request titled "chore: version packages". That PR bumps versions, writes each package's `CHANGELOG.md` and removes the consumed changesets. Merging it makes the next `release` run create one git tag per package (`<package name>@<version>`) and one GitHub Release per tag. After tagging, the `npm-stage` job stages the new versions on npm through trusted publishing (OIDC, no token) when the repository variable `NPM_STAGE_PUBLISH` is `on`. Nothing goes live until a maintainer approves the staged versions with 2FA; a GitHub Release alone does not mean the version is on npm. If staging fails after tagging, a maintainer re-runs the workflow by hand on `main`.

The version PR is opened with the workflow token, so its CI run waits until a maintainer approves it. CI skips the `verify` job on the version PR and on the push of its squash merge to `main`: that PR only holds what changesets generated from a `main` that `verify` already checked. A pull request from a fork is never treated as the version PR. Only maintainers merge the version PR. Merge the version PR only when the `ci` run of the current `main` head is complete and green, and its `release` job is the one that last updated the version PR.
After a kit minor release, review the starters' Dependabot pull requests.

## Commit style

Conventional commits: `feat:`, `fix:`, `docs:`, `test:`, `chore:`, and so on. Keep each commit focused.

## Secrets policy

- Never commit seeds, private keys, tokens or `.env` files with values.
- Tests generate any key material at runtime; no real or sample secret is committed.
- The gitleaks hook and CI scan reject XRPL seeds, Solana keys, `clc_` tokens and `CRIPTON_*_SEED=`, `CRIPTON_*_SECRET=` or `CRIPTON_*_KEY=` style assignments. Do not bypass the hook.

## End-to-end checks on the test networks

Maintainers only: contributors do not need these checks.

The suites in `packages/xrpl/tests/e2e/` (XRPL testnet) and `packages/solana/tests/e2e/` (Solana devnet) pay real test-network transactions through a local copy of the API. They are opt-in (`CRIPTON_E2E=1`, set by each package's `test:e2e` script) and stay excluded from `pnpm test` and CI.

### Who may run them

- People and automated agents may run them on Solana devnet and XRPL testnet. Never with mainnet keys, seeds or RPC URLs.
- Funding the payers of the x402 and credits suites (testnet RLUSD, devnet USDC and EURC) is done by a person. Agents never request faucet funds for those suites. The submission suites follow the rule in "Submission suites" below.
- The API repository is read only: no edit, no install, no dev server and no writing git command inside it. The only git command run on it is `git archive` (with the read-only `git rev-parse` that checks the revision).

### Local API stack

`scripts/e2e-api-stack.mjs` runs the API's released main revision without touching the API repository. It needs Node 26 and pnpm 11.28.4 installed through Corepack (the script runs that `pnpm.cjs`).

The e2e suites need maintainer access to the API source: link its checkout once with `ln -s <path to your API checkout> .e2e-api/api-source` before running the script.

```bash
node scripts/e2e-api-stack.mjs start                        # API stack on http://localhost:8787
node scripts/e2e-api-stack.mjs run <xrpl|solana> [filter]   # ECB and health triggers, then a kit's test:e2e
```

- `start` (no arguments) exports the API's released main revision with `git archive` into the gitignored `.e2e-api/<rev>/` of this repository (once; a marker file records a complete export), runs `pnpm install --frozen-lockfile` inside the export, writes fresh per-run test secrets and local overrides to `.e2e-api/<rev>/sdk-e2e.env` (mode 0600; `PUBLIC_ORIGIN=http://localhost:8787` and an empty `XRPL_TESTNET_ISSUER_OVERRIDE`), and starts the export's Workers with the API's env files (`.dev.vars`, `.env.solana-data`, `.env.solana-devnet`, `.env.xrpl-testnet`, read in place, never copied) followed by the generated file, passing `--test-scheduled` to every `wrangler dev` (the local stack never fires cron triggers by itself). It refuses to start unless the merged environment has `SOLANA_NETWORK=devnet`, `XRPL_NETWORK=testnet` and no mainnet `SOLANA_RPC_URL`.
- `run <xrpl|solana> [filter]` needs a gateway answering on `http://localhost:8787`. It first fires the billing Worker's ECB trigger once (`GET http://localhost:8987/__scheduled?cron=15+15+*+*+1-5`, the public ECB daily feed), because the ledger values USD amounts with the latest ECB rate, and stops unless it answers 200. It then fires the gateway's health cron once (`GET http://localhost:8787/__scheduled?cron=*/2+*+*+*+*`) and stops unless it answers 200: the local stack never fires the gateway's two-minute health cron, and without it XRPL payment readiness stays `unknown` with `network_health`. Then it runs `pnpm -C packages/<kit> test:e2e [filter]` with `CRIPTON_E2E_BASE_URL` set to the gateway. The payer secrets are read in memory from the API's env files: for `xrpl`, `XRPL_TESTNET_PAYER_SEED` as `CRIPTON_XRPL_PAYER_SEED` with `CRIPTON_XRPL_NETWORK=testnet`; for `solana`, the 32-byte hex `X402_E2E_CLIENT_SEED` expanded to `CRIPTON_SOLANA_PAYER_KEY`, its address as `CRIPTON_E2E_SOLANA_SOURCE`, and `CRIPTON_SOLANA_NETWORK=devnet`. Set `CRIPTON_SOLANA_PAY_ASSET` (`USDC` default, or `EURC`) in your shell to choose the Solana asset.
- The script never prints an env value, seed or key, and writes none except the generated test secrets in `sdk-e2e.env`.

### Guards

- Every suite refuses a `CRIPTON_E2E_BASE_URL` other than localhost, 127.0.0.1 or [::1].
- The XRPL suite requires `CRIPTON_XRPL_NETWORK=testnet` and the Solana suite `CRIPTON_SOLANA_NETWORK=devnet`.
- The kit pays only the official RLUSD issuer of each network; there is no issuer override.

### Payers and XRPL testnet resets

- The XRPL payer needs a trust line to the official testnet RLUSD issuer and some testnet RLUSD. The Solana payer needs devnet USDC or EURC.
- The XRPL testnet is reset from time to time. After a reset, the XRPL suites run only once a person confirms that the payer holds official testnet RLUSD again; the kit keeps refusing any other issuer.

### Submission suites

- `packages/xrpl/tests/e2e/submit-testnet.e2e.test.ts`: an XRP payment submitted and confirmed on testnet, verified on request; a submission over its maximum signs nothing.
- `packages/solana/tests/e2e/submit-devnet.e2e.test.ts`: SOL and devnet USDC (`4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU`) transfers submitted and finalized on devnet, each verified on request.
- Run them with the same script: `node scripts/e2e-api-stack.mjs run xrpl submit` and `node scripts/e2e-api-stack.mjs run solana submit` (the `run` filter is a file filter).
- Precondition: the API stack must answer readiness from test-network chain data. The stack of `scripts/e2e-api-stack.mjs` reads chain data from mainnet today, so these suites refuse before signing (`transfer-not-ready`, or an unknown devnet mint) until the local stack reads test-network chain data.
- Destinations: set `CRIPTON_E2E_XRPL_DESTINATION` and `CRIPTON_E2E_SOLANA_DESTINATION` in your shell (the script passes the shell environment through). A suite names a missing variable and never prints a value.
- Funding rule for these suites: maintainers fund test wallets from keyless faucet APIs only: XRPL testnet XRP (payer and destination) and Solana devnet SOL (`requestAirdrop` on the public devnet RPC) for fees and rent. Devnet USDC stays as the payer already holds it; a person tops it up through the Circle web faucet if needed. Never a login or captcha faucet, and never mainnet.

### Privy runners

`packages/solana/tests/e2e/privy-devnet.e2e.test.ts` and `packages/xrpl/tests/e2e/privy-testnet.e2e.test.ts` check the external signer recipes of both READMEs against a Privy wallet and its policy. The recipe cases pay nothing: their paid calls go to a fake API and a fake Solana RPC or XRPL node, and only Privy is real. Only the optional settlement case below pays, on devnet. Devnet and testnet only.

- Variables, set in your shell only (never in a file, an argument or a chat): `CRIPTON_E2E_PRIVY_APP_ID`, `CRIPTON_E2E_PRIVY_APP_SECRET`, `CRIPTON_E2E_PRIVY_AUTHORIZATION_KEY` (optional, for wallets owned by an authorization key), `CRIPTON_E2E_PRIVY_SOLANA_WALLET_ID`, `CRIPTON_E2E_PRIVY_SOLANA_MINT_WALLET_ID` (optional) and `CRIPTON_E2E_PRIVY_XRPL_WALLET_ID`.
- Without the variables a suite skips its Privy cases, prints one line naming the missing variables (never a value) and exits green. The case "Privy policies" always runs, needs no credentials, and prints the policy JSON to create in Privy (public values only):

```bash
CRIPTON_E2E=1 pnpm -C packages/solana exec vp test tests/e2e/privy-devnet.e2e.test.ts --reporter=verbose
CRIPTON_E2E=1 pnpm -C packages/xrpl exec vp test tests/e2e/privy-testnet.e2e.test.ts --reporter=verbose
```

- Add `-t "Privy policies"` to print the policies only.
- The suites log public facts only: addresses, the transaction version, `allowed` or `denied` with a known Privy error code, and the signature check. Never a credential, wallet id, authorization key, signed transaction or blob.
- The optional settlement case "Privy payment settles on devnet" also needs the local API stack and devnet USDC in the Privy wallet: `node scripts/e2e-api-stack.mjs run solana privy`. It prints the destination token account to allow in the policy before it signs.

## Reporting security issues

Do not open a public issue. Follow [SECURITY.md](SECURITY.md).
