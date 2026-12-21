# QF-I review 5 (fix/qa-qf-i, e912bd2f8)
Verdict: pass.

## Base
0 commits behind origin/build; `git merge-tree --write-tree --name-only origin/build HEAD` clean. Worktree clean at start and end.

## Closed items
- Main-5 blocking 1 (daily pause never drops a plain pause): usage.ts `pause`/`isPaused` keep plain, `|daily`, `|both`. Read the diff; new test passes (both orders, Bot and global, next day, daily alone). My own probe (stale yesterday `both` replaced by today's plain pause; repeated daily or plain pauses; global daily lifted while a Bot's plain pause stays and another Bot is unpaused) passes; probe deleted.
- Main-5 blocking 2 (import keeps a clean line beside an untrusted twin): dedupe key prefixed clean or untrusted via `untrustedLabel(source)`. New qfi.test.ts test covers both orders, across imports, and re-import skipping both. Passes.
- Main-5 blocking 3 (PR body): prs/QF-I.md Round 5 names the label renames, `perProvider.openai` covering Codex API-key spend, the `openai:codex` fallback price (models.ts:114), and DST unchanged.
- Failure proof: `git checkout HEAD~1 -- usage.ts memory/index.ts` then the two test files: 13 pass, 2 fail (the two new tests). Restored; status clean.
- Scope: round 5 touches only usage.ts, memory/index.ts, their two test files (plus note and PR body).

## Blocking
None.

## Minor
- Still open by design: DST month window; `openai:codex` counts at the fallback price against caps (both documented).

## Commands
- server `tsx --test --test-timeout=120000 src/usage.test.ts src/plugins/memory/qfi.test.ts src/memory.test.ts src/plugins/memory/decide.test.ts` (heavy.sh): 51 pass, 0 fail.
- `pnpm -C packages/server typecheck` (heavy.sh): exit 0.
- `pnpm test:scoped --no-e2e` (heavy.sh): server 410 tests, 404 pass, 5 fail: slots.test.ts 386, 387, 394 (known base failures) and claude.stream-failure.test.ts B12 50, 51 (known load flakes named in the main-session note; my solo re-run never got a heavy slot in time, so not seen finishing; the package does not touch claude.ts in round 5). Desktop 6 pass.
- Full suites not run: no core or shared plumbing file changed (usage.ts is the ledger class, change confined to pause flags).
