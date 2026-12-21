# NM-A2 review 1 (feat/native-mac-nm-a2, be8395f57)
Verdict: changes.

No earlier review exists for this package.

## Base
- 0 commits behind origin/build. `git merge-tree --write-tree origin/build HEAD` is clean.

## Closed items
- NM-005 grey selection and accent when the window is not key: `html.inactive` is driven by main's BrowserWindow focus and blur (`desktop:windowKey`) plus `html[data-force-key]`. `inactiveLook` matrix probed over 24 combinations of away, force and key; it matches the spec table. I read after/inactive/chat-main__glass-light.png myself: the selected row, Approve button and traffic lights are grey. In after/key/chat-main__glass-dark.png the row and Approve are blue.
- NM-059 12/24-hour: probes passed.
  - System 24h gives `15:04` in `clock`, `railTime` and `msgTime`.
  - System 12h under en-GB gives `3:04 pm`.
  - The Tabs 12h/24h pick overrides the system setting.
  - A German UI locale gives 24h and German weekdays.
  - NaN timestamps and junk locale tags do not throw.
  - No G-23 offenders remain. The 4 `nm-time-ok` lines are parsers, zone checks or ISO keys.
- NM-060 Reduce Transparency: no `backdrop-filter` is declared outside the one block in ui/glass.css; the only other declarations are listed in it. The per-file `prefers-reduced-transparency` rules are gone (the only other mention is the `not` query in liquid-chat.css). Increase Contrast sets the border and separator tokens. G-24 is at zero.
- Added tests fail without the fix: `timeFormat.test.ts` and `selectedRows.test.ts`, run against an origin/build export, both fail to load (missing `dayText` export and missing `windowState`).

## Blocking items
1. **Regional 12/24-hour is not followed by `formatTime12`.**
   - Repro: probe with `setSystemLocale('en-GB')` and no forced hour. `clock()` gives `15:04`, but `formatTime12('15:04')` gives `3:04 PM`. It reads only the forced `hour12` and never the locale default.
   - Expected: `15:04`.
   - Effect: schedule and quiet-hours times stay 12-hour in a 24-hour region while every other time is 24-hour. NM-059 asks for system and region behaviour.
   - Fix direction: make `formatTime12` use `clock()` or `Intl` with `hour12Of()` and the system locale, and add a test.
2. **Times do not update live.** The PR body tells QA to "flip 24-hour and see sidebar times change", but `setSystemHour12` and `setSystemLocale` only set module variables from `onSystemLook` in main.tsx. Nothing triggers a React re-render, so rendered times stay stale until something else re-renders them. Fix direction: bump a store or context that `Shell` subscribes to, the way `setTimeFormat` is driven from Settings. I did not test this at runtime, so I am reporting it from reading the code.

## Minor
- `packages/protocol/src/index.ts`: the new `onWindowKey` doc comment sits between the `onSystemLook` doc comment and `onSystemLook` itself, so it splits that comment from its method.
- `timeFormat.ts`: the "The 12-hour answer for a format pick" doc comment is orphaned above the locale code.
- `calgrid.ts` day labels are now locale-dependent (previously fixed en-US). This is a behaviour change the PR body does not mention.
- `html.inactive { --accent: ... !important }` also greys every other `--accent` use, such as links, which the PR body mentions only for controls. The design look matches the screenshots.

## Commands and results
- `pnpm typecheck` (desktop): exit 0, run by me through heavy.sh.
- Desktop unit suite: 2721 tests, 2690 pass, 31 fail. The same suite on an origin/build export gives 2713 tests, 2682 pass, 31 fail, and the failing test names are identical. The PR body says 32, but the failures are baseline drift, not NM-A2. The count ran 8 higher because of the 8 new tests, all passing.
- Probe file (10 tests, all passing) was deleted afterwards; `git status` is clean.
