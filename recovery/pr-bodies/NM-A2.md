NM-A2: key-window state, system time, reduced transparency

## Summary
- NM-005: `html.inactive` follows the main process's window focus and blur (`desktop:windowKey`, sent from `main/systemPrefs.ts`). When the window is not key, selected rows, default buttons and other accent controls turn grey, the focus ring and backdrop blur drop away, and `::selection` is grey. A `html[data-force-key]` hook lets captures force the key state. Selected rows moved to the `--sel-*` tokens.
- NM-059: times follow the system 12/24-hour setting and the region. One helper in `lib/timeFormat.ts` reads `hour12`; the raw `toLocaleTimeString`, `toLocaleDateString` and `DateTimeFormat` calls in about 26 renderer files now go through `lib/format.ts` and `lib/msgTime.ts`. The Tabs 12h/24h pick still overrides the system setting. `formatTime12` (schedule and quiet-hours text) follows the region too.
- NM-059 (live refresh): `setSystemHour12` and `setSystemLocale` bump a version that `AppProvider` reads with `useSyncExternalStore`, so every context consumer re-renders when the system time format changes.
- NM-060: every `backdrop-filter` is now listed in one `prefers-reduced-transparency` block in `ui/glass.css`. The per-file reduced-transparency rules are deleted. Increase Contrast sets the border and separator tokens.
- Guards: the native-mac guard baseline drops the G-23 (raw locale time calls) and G-24 (backdrop-filter outside the block) offenders to zero.

## Screenshots
Before (window unfocused, as origin/build ships), in `/Users/natejly/Desktop/personal-agent/audit-1219/native-mac/shots/NM-A2/before/`: chat-main, coding-sessions-list, settings-general (glass and solid, light and dark), palette, popover-model-picker and toast (glass, light and dark).

After, in `/Users/natejly/Desktop/personal-agent/audit-1219/native-mac/shots/NM-A2/after/`:
- `key/`: chat-main, coding-sessions-list, settings-general (glass and solid, light and dark), palette, popover-model-picker, toast (glass), plus `nma2-probe__<variant>.json`.
- `inactive/`: the same set, with the window forced inactive.
- `reduce-transparency/`: chat-main, coding-sessions-list, palette and others (glass), plus probe JSON.
- `increase-contrast/`: chat-main, coding-sessions-list, settings-general, palette, popover-model-picker, toast (glass), plus probe JSON.

Pairs to compare: `before/chat-main__glass-light.png` against `after/inactive/chat-main__glass-light.png` (grey row) and `after/key/chat-main__glass-dark.png` (blue row). The captures come from the capture tool's fixture app, not from a real user profile.

## Tests
Added:
- `packages/desktop/src/test/timeFormat.test.ts` (12/24-hour, region, Tabs pick override, `formatTime12`, subscriber and version behaviour).
- `packages/desktop/src/test/selectedRows.test.ts` (selected-row and inactive-window look).
- Updated `railTime.test.ts`, `design-tokens.test.ts`, `native-mac-guards.test.ts` and its baseline.

Commands as the passing review states them:
- `pnpm -C packages/desktop typecheck` (node and web tsconfigs), through heavy.sh: exit 0.
- `pnpm test:scoped --no-e2e`, through heavy.sh: 189 tests, 183 pass, 6 fail. The 6 failures are baseline guard tests (4px grid, durations <=120ms, composer 48px, status pulses, G-05, G-09). With the 9 changed CSS files reset to origin/build the same 6 fail, plus G-24, which this branch fixes. `timeFormat.test.ts` passes.
- Review 2 did not run the full desktop suite. In review 1 the full suite gave 2721 tests, 2690 pass, 31 fail, against 2713 tests, 2682 pass, 31 fail on origin/build, with identical failing names (baseline drift).
- Both new test files fail on origin/build and the fixed code is needed for them to load.

## Review
- Review 1, `audit-1219/native-mac/reviews/NM-A2-1.md`: changes, at be8395f57. Two blockers: `formatTime12` ignored the region, and times did not refresh live.
- Review 2, `audit-1219/native-mac/reviews/NM-A2-2.md`: pass, at 394f151c8, with no blocking items. Both blockers are fixed.
- Branch head `394f151c85f23a74cbf6eaa20bf4a019a494c125` equals the reviewed head.

## Notes
- Behaviour changes to know about:
  - Day labels in `calgrid.ts` now depend on the locale (they were fixed en-US).
  - `html.inactive` sets `--accent` grey with `!important`, so links and other `--accent` uses grey out too, not only controls.
  - A non-English UI language with the system pick now shows schedule and quiet-hours times in 24-hour (they were always 12-hour).
  - In a 24-hour English region `formatTime12('09:05')` gives `9:05`, not `09:05`. This matches the other clocks. Using `hour: '2-digit'` for 24-hour output would keep the zero (minor, left open).
- The live time refresh was checked by reading code and subscriber probes, not in a running app.
- The 6 scoped-suite failures and the full-suite baseline failures exist on origin/build and are not caused by this branch.
- Merge check: `git merge-tree --write-tree origin/build refs/heads/feat/native-mac-nm-a2` merges cleanly against origin/build (68a506a21) with no conflicting files.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
