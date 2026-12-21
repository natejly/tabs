# TAB-3 review 3 (feat/tab-3-complete-server, 84c5560f5)
Verdict: pass.

Base: origin/build is 0 behind, 15 ahead (stacked TAB-2 and QF-I work included). `git merge-tree --write-tree origin/build HEAD` is clean. TAB-2 and QF-I must merge first, or the PR is reviewed as a stack. TAB-3-2.md is not on disk; this review covers the round 2 and round 3 changes against review 1.

## Closed
- Review 1 item 1 (routeclass): `POST /api/complete` and `/api/complete/test` are `owner` in `CLASS`; `routeclass.test.ts` passes inside the scoped run.
- Review 1 item 2 (slots): `slots.test.ts` filters `inline-complete` and `workflows`; passes.
- Review 1 item 3 (not verified): I ran `pnpm test:scoped --no-e2e` myself and saw it finish. Server 573 tests, 572 pass, 0 fail, 1 skipped; desktop 5 pass.
- Review 1 item 4 (proof of failure): parent `usage.ts` (2a75b4e1b^) and `builtin.ts` (b3501fe86^) over the branch, then `tsx --test` on the inline-complete tests, `usage.test.ts`, `routeclass.test.ts`, `slots.test.ts`: 132 tests, 95 pass, 37 fail. Restored with `git checkout HEAD --`; tree clean.
- Round 3 (i18n): `node scripts/i18n.mjs check` prints "i18n ok: 4953 messages, 0 hard-coded strings left". The round 3 commit only changes the generated `en.json`.
- Typecheck: `tsc --noEmit -p packages/server/tsconfig.json` through heavy.sh, exit 0.
- Own probes (3 tests, all pass, file deleted):
  - Secret path spellings: `.ENV`, `.Env.local`, a Windows path, `.envrc`, `.git/config`, `~/.ssh/config`, `secrets.json`, `.PEM`, `.tfvars`, `./.env`, `a/b/../.env`. All are dropped. `.env.example`, `src/main.ts` and `README.md` are allowed.
  - Post-processing: fences, two-line cap, whitespace-only answer, ANSI stripping, and the 240-character limit.
  - 80 distinct streams: flights stay at or below 64 and drain to 0. An AWS-key-shaped prefix returns 204.
- Code read of `route.ts`, `filters.ts`, `spend.ts`, `models.ts`, `stats.ts`, `flight.ts`, `prompt.ts` and `index.ts`: guard first in every handler, filters run before any provider call, `SILENT_BUDGET_SOURCES` is restored on stop, and there is no core-file edit other than the one registration line in `builtin.ts`.
- Review 1's earlier probes (tail-edge secrets, vault scrub, count failsafe, stream abort, dedupe) hold. Round 2 and 3 changed no plugin source.

## Blocking
None.

## Minor (unchanged from review 1)
- `isSecretPath` misses a trailing space, NUL or zero-width character, and `.env/`.
- The dedupe key omits the surface, so the first caller's `maxTokens` wins.
- `rows()` memoises an empty list for 5 s when `allProviders` throws.
- The `slow` pause is released only by "Test this model" or a restart (the button is TAB-6).
- The PR body `audit-1219/prs/TAB-3.md` was not checked.
- `en.json` carries 3 keys from stacked QF-I/TAB-2 desktop code; a rerun of extract after those merge is a no-op.

## Commands
- `HEAVY_SLOTS=3 heavy.sh pnpm -C packages/server exec tsc --noEmit -p tsconfig.json`: exit 0.
- `HEAVY_SLOTS=3 heavy.sh pnpm -C <worktree> test:scoped --no-e2e`: 572 of 573 pass, 1 skipped, 0 fail; desktop 5 of 5.
- `node scripts/i18n.mjs check`: ok.
- Proof of failure (above): 37 fail.
- Logs: /private/tmp/claude-501/s/466517303421/scratchpad/t33 (tsc.log, scoped.log, probe.log, proof.log).
- The tree is clean (`git status --short` is empty).
