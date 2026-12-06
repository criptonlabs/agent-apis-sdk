## What and why

<!-- One or two sentences. Link the issue if there is one: Closes #123 -->

## Checklist

- [ ] Commits follow Conventional Commits (`feat:`, `fix:`, `docs:`...)
- [ ] Tests come first and cover the change
- [ ] `pnpm typecheck && pnpm lint && pnpm test && pnpm build` is green
- [ ] Behavior changes add a changeset (`pnpm changeset`) and update the docs
- [ ] No seeds, private keys, `clc_` tokens or `.env` values
