# Testing

The full end-to-end suite is slow, so it no longer runs per PR.

## Per PR or run: scoped QA

1. Write a focused Playwright spec for what your change does at `packages/desktop/e2e/pr/<branch-slug>.spec.ts` (branch name with `/` replaced by `-`). Import `test`/`expect` from `../fixtures`. Skip it if the change has no UI.
   Keep-alive leaves earlier Bots' chats mounted but hidden (`<div hidden>`), so a page-level `.composer`, `.transcript`, `.assistant`, `.approval` or `getByLabel('Message')` matches two chats and trips strict mode. Scope chat selectors through `shownChat(page)` or `${SHOWN_CHAT}` (`e2e/shownChat.ts`, re-exported from `../fixtures`).
2. Add or update unit tests next to the code you changed (`foo.ts` -> `foo.test.ts`, or desktop's `src/test/foo*.test.ts`).
3. Run `pnpm typecheck && pnpm test:scoped`.

`pnpm test:scoped` (`scripts/test-scoped.mjs`) diffs against the merge base with `origin/build` (override with `SCOPED_BASE`), runs only the unit test files that changed or match a changed source file's name, then builds the desktop app and runs your `e2e/pr/` spec if it exists. `--dry-run` lists what it would run; `--no-e2e` skips Playwright.

Do not run `pnpm e2e` or `pnpm test:full` on a PR.

## Smoke test (before merges)

`pnpm smoke` builds the desktop app and runs `packages/desktop/e2e/smoke.spec.ts` (Playwright project `smoke`, 1600x1000, dark): three short tests against a throwaway server with the scripted fake model.

- chat: send to a Bot, the reply streams in and both survive a reload;
- files: open, edit and save a Library file, then check the text through the server API;
- handoffs: the fake model calls `request_handoff`, the "Needs you" card shows, and Cancel and a hand back both resume the turn. No container runs, so the screenshot and push are not exercised here (see `plugins/computer/handoff.test.ts`).

Run it before merging into build. It is not part of CI. Use `BOATHOUSE_NO_FOCUS=1` to keep Electron from stealing focus.

## Hourly overnight QA

`scripts/qa-hourly.sh` is the 12–6 AM ET check. It is not the full suite.

On the hour from midnight through 6 AM ET (cron hour 0–6, `CRON_TZ=America/New_York`), it:

1. Looks at commits that landed on `origin/build` in the last 70 minutes (the extra 10 minutes covers an hourly boundary).
2. If there were any, runs `pnpm test:scoped --no-e2e` with `SCOPED_BASE` set to the commit just before that window, so only the unit tests for files those commits touched run. `--no-e2e` skips the desktop rebuild and Playwright.
3. Runs the persona scenario tests (`packages/server/src/personas/scenarios.test.ts` and `packages/desktop/src/test/personas.test.ts`). See `docs/personas.md`.
4. Appends a dated line to `~/Library/Logs/Boathouse/qa-hourly.log` and writes `/tmp/qa-hourly-last.md`.
5. Opens a GitHub issue with `gh` only when a run fails and no open issue already has that title (`QA hourly: scoped tests failed` or `QA hourly: persona tests failed`).

If nothing merged and the persona tests passed last time, it logs a skip and exits. It never runs `pnpm test:full`, `pnpm e2e`, `pnpm install`, or a desktop rebuild.

```
CRON_TZ=America/New_York
0 0-6 * * * cd /path/to/boathouse && ./scripts/qa-hourly.sh
```

The 4 AM hour runs this scoped check and, separately, the full suite below. This script does not start the full suite.

## Full suite

`pnpm test:full` = `pnpm typecheck && pnpm test && pnpm e2e` (every unit test plus all Playwright specs, including the accumulated `e2e/pr/` ones). It runs:

- nightly via `.github/workflows/full-e2e.yml` (08:00 UTC, 4 AM ET), and on demand with workflow_dispatch;
- once before a major merge or a release rebuild (`pnpm package`), run by hand or by the rebuild script;
- in deliberate full-regression runs.

It doesn't run on every push to build, and it doesn't run from `scripts/qa-hourly.sh`, because one Electron run per spec across four size and theme projects takes too long.

## Context index eval

`pnpm --filter @boathouse/server eval:ctxindex` plants facts in files, canvases and old chats and compares inline against the index on accuracy, false "I don't have that", tokens, cache reuse and extra tool calls, using a scripted fake model (this also runs in the tests). Set `BOATHOUSE_EVAL_ANTHROPIC_KEY` to a key to also run it against a real Anthropic model; this costs money and is skipped otherwise. `BOATHOUSE_EVAL_MODEL` picks the model.

## CI

`.github/workflows/pr.yml` runs `pnpm typecheck` + `pnpm test:scoped` on pull requests.

`pnpm audit:deps` checks the dependencies for known security holes. It runs nightly (`dependency-check.yml`, a workflow of its own so that switching the full suite off leaves it on) and before a release build. `pnpm package` and `pnpm install-local` do not run it. What to do when it fails: `docs/security/deps-2026-10-29.md`.

`.github/workflows/hosted-setup.yml` runs `scripts/hosted-setup.test.mjs` on Ubuntu for a pull request that changes `packaging/hosted`. On macOS most of those tests are skipped. A change there also runs that file in `pnpm test:scoped`. On Ubuntu the firewall tests need `sudo sysctl kernel.apparmor_restrict_unprivileged_userns=0`, or they are skipped too.
