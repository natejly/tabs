# QF-I review 3 (fix/qa-qf-i, 2709c82d1)
Verdict: changes.

Round 3 fixed the two int1222 blockers (i18n key, G-23). The fix for G-23 reintroduces a bug in item 08 for Japanese, Korean and Chinese interface languages.

## Base
`git fetch origin`: branch is 0 commits behind origin/build; `git merge-tree --write-tree --name-only origin/build HEAD` is clean. Worktree clean.

## Closed items
- int1222 blocking 1 (i18n): en.json holds the new Usage hint key and the old key is gone. All 9 shipped locales (de, fr, ja, ko, pl, pt-BR, ru, sv, zh-Hans) carry the new key with a real translation and keep the "Stop at the limit" wording of their catalog; es already had it. i18n.test.ts passes.
- int1222 blocking 2 (G-23): usageView.ts now calls `dayText` from lib/timeFormat.ts; no baseline or guard change. native-mac-guards.test.ts passes.
- Items 01-12 were accepted in reviews 1 and 2 and round 3 touched none of them apart from `daysFor` (see blocking 1).

## Blocking
1. **`daysFor('month')` returns 31 for Japanese, Korean and Chinese UI languages (item 08 regressed by the round 3 change).**
   - `dayText` formats with the UI locale (`localeTag()`), and for ja, ko and zh-Hans the `day: 'numeric'` text carries a unit suffix. `numberingSystem: 'latn'` only fixes the digits.
   - Repro (node, no repo code): `new Date(Date.UTC(2026,10,5,12)).toLocaleDateString(l, {timeZone:'UTC', day:'numeric', numberingSystem:'latn'})` gives `"5日"` for ja, `"5일"` for ko, `"5日"` for zh-Hans (de, ru, pl, en give `"5"`).
   - `daysFor` does `Number(d)`, which is NaN for those strings, so it falls to `RANGE_DAYS.month` (31). Expected 5 on Nov 5; actual 31 in those three UI languages. The Details table then covers 31 days while the headline covers the month so far, which is the original item 08 bug.
   - The existing usageQfi tests run in the default locale (`localeTag()` undefined), so they pass and do not see this.
   - Fix direction: parse the digits out of the text (`/\d+/`), or format with a fixed locale through a sanctioned helper, and add a test that sets the UI language to ja (or ko or zh-Hans) and expects 5 on the 5th. The test must fail on the current head.

## Minor
- Minors from reviews 1 and 2 are still open (import skips a clean line that has an untrusted twin; a `daily` pause overwrites a Bot computer's plain pause; month window around DST; `openai:codex` placeholder counts at the fallback price against caps; payer label renames and the `perProvider.openai` cap now covering Codex API-key spend belong in the PR body).
- The handoff note P/audit-1219/handoff/QF-I.md does not exist; the spec's round sections served instead.

## Commands and results
- `pnpm -C packages/desktop typecheck` (heavy.sh): exit 0.
- `pnpm -C packages/server exec tsc --noEmit -p tsconfig.json` (heavy.sh): exit 0.
- desktop `tsx --test --test-timeout=120000 src/test/i18n.test.ts src/test/native-mac-guards.test.ts src/test/usageQfi.test.ts` (heavy.sh): 39 pass, 0 fail.
- `pnpm test:scoped --no-e2e` (heavy.sh): 408 tests in the server run, 404 pass, 3 fail, all in slots.test.ts (385, 386, 393: the provider-slot tests with the extra `workflows` provider, same three as review 2, a base failure this package does not touch); desktop part 5 of 5. I did not rerun full suites: round 3 changed no core or shared plumbing file (only locale JSON, en.json and usageView.ts).
- Locale probe: the node one-liner above (no repo files written, nothing to clean up).
