# Testing

The full end-to-end suite is slow, so it no longer runs per PR.

## Per PR or run: scoped QA

1. Write a focused Playwright spec for what your change does at `packages/desktop/e2e/pr/<branch-slug>.spec.ts` (branch name with `/` replaced by `-`). Import `test`/`expect` from `../fixtures`. Skip it if the change has no UI.
2. Add or update unit tests next to the code you changed (`foo.ts` -> `foo.test.ts`, or desktop's `src/test/foo*.test.ts`).
3. Run `pnpm typecheck && pnpm test:scoped`.

`pnpm test:scoped` (`scripts/test-scoped.mjs`) diffs against the merge base with `origin/build` (override with `SCOPED_BASE`), runs only the unit test files that changed or match a changed source file's name, then builds the desktop app and runs your `e2e/pr/` spec if it exists. `--dry-run` lists what it would run; `--no-e2e` skips Playwright.

Do not run `pnpm e2e` or `pnpm test:full` on a PR.

## Full suite

`pnpm test:full` = `pnpm typecheck && pnpm test && pnpm e2e` (every unit test plus all Playwright specs, including the accumulated `e2e/pr/` ones). It runs:

- nightly via `.github/workflows/full-e2e.yml` (08:00 UTC, about 4 AM ET), and on demand with workflow_dispatch;
- once before a major merge or a release rebuild (`pnpm package`), run by hand or by the rebuild script;
- in deliberate full-regression runs.

It doesn't run on every push to build, because one Electron run per spec across four size and theme projects takes too long.

## CI

`.github/workflows/pr.yml` runs `pnpm typecheck` + `pnpm test:scoped` on pull requests.
