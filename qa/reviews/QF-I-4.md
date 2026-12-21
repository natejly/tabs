# QF-I review 4 (fix/qa-qf-i, 67e4b05d6)
Verdict: pass.

Round 4 fixes the one blocker from review 3 (`daysFor('month')` gave 31 for ja, ko and zh-Hans). The round changes two files only.

## Base
`git fetch origin`: 0 commits behind origin/build. `git merge-tree --write-tree --name-only origin/build HEAD` is clean (prints a tree id only). Worktree clean at start and at the end.

## Closed items
- Review 3 blocking 1: usageView.ts `daysFor` now takes `/\d+/` from the `dayText` result. Locale probe in node (Nov 5, UTC, `day:'numeric', numberingSystem:'latn'`): en, de, es, fr, pl, pt-BR, ru, sv, ar, hi, th give "5"; ja "5日", ko "5일", zh-Hans and zh-CN "5日". The digit regex covers every shipped locale (de, es, fr, ja, ko, pl, pt-BR, ru, sv, zh-Hans).
- The added test (usageQfi.test.ts, "daysFor: This month reads the day in ja, ko and zh-Hans...") loads and sets each locale, expects 5, and resets to en in `finally`. With the fix: usageQfi + i18n + native-mac-guards, 40 pass, 0 fail. With the old line `Number(d)` put back by hand: usageQfi 5 pass, 1 fail. Fix then restored.
- Items 01-13 and the int1222 fixes were accepted earlier; round 4 touched none of them (`git diff 2709c82d1..HEAD --stat`: usageView.ts and usageQfi.test.ts only).
- Scope: nothing outside the spec. PR body exists at P/audit-1219/prs/QF-I.md.

## Blocking
None.

## Minor
- Still open from reviews 1-3 (listed in handoff/QF-I.md): import skips a clean line that has an untrusted twin; a `daily` pause overwrites a Bot computer's plain pause; month window around DST; the `openai:codex` placeholder counts at the fallback price against caps. Payer label renames and the `perProvider.openai` cap now covering Codex API-key spend should be in the PR body.
- Process note: while restoring after my failure proof my first edit left a duplicated trailing comment in usageView.ts. I fixed it, and `git status --short` is empty, so the tree equals HEAD.

## Commands and results
- `pnpm -C packages/desktop typecheck` (heavy.sh): exit 0.
- desktop `pnpm exec tsx --test --test-timeout=120000 src/test/usageQfi.test.ts src/test/i18n.test.ts src/test/native-mac-guards.test.ts` (heavy.sh): 40 pass, 0 fail. Failure proof as above: 5 pass, 1 fail.
- `pnpm test:scoped --no-e2e` (heavy.sh): server 408 tests, 402 pass, 5 fail: slots.test.ts 385, 386, 393 (base failures, same as reviews 2 and 3) and claude.stream-failure.test.ts "B12" 50 and 51 (retry timing tests under heavy load). `claude.stream-failure.test.ts` re-run alone: 17 pass, 0 fail, so those two are load flakes, and the package touches claude.ts only for the unrelated `daily:true` pause flag. Desktop part: 6 pass, 0 fail.
- Full suites not run: round 4 changed no core or shared plumbing file.
- Server typecheck not re-run: round 4 touched no server file; it was clean in review 3 at the parent.
