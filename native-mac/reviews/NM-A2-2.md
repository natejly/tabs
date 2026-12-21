# NM-A2 review 2 (feat/native-mac-nm-a2, 394f151c8)
Verdict: pass.

## Base
- 0 commits behind origin/build. `git merge-tree --write-tree --name-only origin/build HEAD` is clean.

## Closed items (review 1 blockers and claims)
- Blocking 1, `formatTime12` ignoring the region: fixed. It now renders through `clock()`. Probes: en-GB gives `15:04` and `9:00 – 17:30` in `formatActiveHours`; de-DE gives 24-hour; a Tabs 12h pick overrides to `9:00 PM`; a system 12h switch under ja-JP gives `午後9:00`; a system 24h switch under en-US gives `00:05` for midnight and `12:00` for noon; en-US default keeps `12:05 AM`, `12:00 PM`, `9:00 PM` (the existing logic.test.ts assertions still pass); invalid input is returned unchanged.
- Blocking 2, times not updating live: fixed by reading the code, not at runtime. `setSystemHour12` and `setSystemLocale` bump a version only when the value changes. `AppProvider` reads it with `useSyncExternalStore` and the version is a `useMemo` dependency of the context value, so every context consumer re-renders. Probe: a subscriber that unsubscribes itself during notify is called once, the version advances by exactly the number of real changes, and setting the same value twice does not notify.
- Both split doc comments (protocol `onWindowKey`, `hour12Of`) are fixed in the diff.
- NM-005, NM-059 and NM-060 from review 1 stand. The only changes since be8395f57 are the five files in 394f151c8.
- New tests fail without the fix: with format.ts and timeFormat.ts reset to be8395f57, `timeFormat.test.ts` fails to load (`does not provide an export named 'subscribeSystemTime'`). The tree was restored afterwards.

## Blocking items
None.

## Minor
- In a 24-hour English region, `formatTime12('09:05')` gives `9:05` (and `00:05` gives `0:05` under en-GB), because Intl `numeric` hours are unpadded. Before this round it returned `09:05`. This matches every other clock in the app, but the schedule and quiet-hours text lose the zero. Consider `hour: '2-digit'` for 24-hour output.
- Non-English UI with the system pick (for example de) now shows schedule times in 24-hour. Before this round they were always 12-hour. This is correct for NM-059, but the PR body should mention it. The PR body should also mention the calgrid day labels from review 1.
- The live refresh was not exercised in a running app; only the code path and the subscribe logic were checked.

## Commands and results
- `pnpm -C packages/desktop typecheck` (node and web tsconfigs) through heavy.sh: exit 0.
- `pnpm test:scoped --no-e2e` through heavy.sh: 189 tests, 183 pass, 6 fail. The 6 failures are the baseline guard tests (4px grid, durations <=120ms, composer 48px, status pulses, G-05, G-09). With the 9 changed CSS files reset to origin/build, the same 6 fail, plus G-24, which this branch fixes. `timeFormat.test.ts` passes. One earlier scoped run showed a timeFormat failure only because I had reset source files during it. The clean rerun is the result above.
- Probe file (matrix across en-US, en-GB, de, ja, 12h and 24h picks, system switch, subscriber edge cases): 29 tests pass together with timeFormat, logic and selectedRows. The probe file was deleted. `git status` is clean.
- I did not run the full desktop suite: no core or shared plumbing file changed, and review 1 already showed the same 31 baseline failures on build.
