LG-TABS: Apple glass styling for tab strips

## Summary

- With Liquid Glass on, every tab strip gets the Apple look, as decided in DECISIONS.md "Rail and tabs (owner, 2026-12-20)", item 4. Chrome's tab behaviour (drag, close, overflow, pinned width) is kept.
- One new stylesheet, `packages/desktop/src/renderer/src/liquid-tabs.css`, imported once in main.tsx. It uses tokens only, with no blur, no app-region and no container-type.
- Every rule in it is scoped to `html.glass`, also inside `@media`. With Liquid Glass off, the tab strips look as before. No tab rule changed in toprail.css, browserstrip.css, primitives.css or styles.css.
- Findings: LGT-1 (inventory of tab surfaces, in the spec), LGT-2 (the glass look), LGT-3 (Chrome behaviour kept), LGT-4 (glass off unchanged; Reduce Transparency and Increase Contrast apply).
- Round 5 fixed a defect the new shots found: the selected tab inside one of your own tab groups was not a pill.
- Round 6 (integration finding INT-1226) changed no CSS and no product code, only the new e2e spec:
  - The "Terminal tabs in the coding session view" test in `feat-lg-tabs-surfaces.spec.ts` failed in small windows. The cause was not this package: in a small (900 px) window the narrow chat drawer opens over the Stage (`stage.css`: `.chat-stage[data-narrow] .cs-chat.over`, z-index 7), and the test pressed Split (Cmd+I), so the drawer covered the New tab. Playwright first reported "element is not stable" for a short entrance of the New tab (it settles within about 100 ms), then reported that the drawer intercepted pointer events for 30 s. Large windows have no drawer and passed.
  - The test now opens the Full layout first (Cmd+O, Stage alone), asserts the drawer is not there (`.cs-chat.over` count 0), then opens the New tab, clicks "start coding" and waits for the pane. It uses no `force` and no sleep.
  - Two flaky steps in the browser-strip test of the same spec were hardened (retry the "Pin tab" menu until it shows; retry the audio tab with a reload, then a fresh tone tab). No assertion was weakened.
  - origin/build 64e5c75a4 is merged (clean merge commit).
- A note on two commits that share a title: `73817b3c2` and `e43a32410` are both titled "LG-TABS round 2: off-mode hash guard, e2e spec, focus ring over contrast outline", but they differ. `73817b3c2` adds the off-mode guard test, the `feat-lg-tabs.spec.ts` spec and a 5-line CSS change; `e43a32410` (the later one) only touches the two e2e specs, `feat-lg-tabs.spec.ts` and `fix-browser-theme-active-tab.spec.ts`. Neither is a duplicate, and history is not rewritten.

## What the owner will notice (Liquid Glass on)

- The selected browser or stage tab is a raised glass pill (control material, rim, sheen, keyline). Its weight stays 500 and its height equals its neighbours.
- The colour ring of a tab group stays on its selected tab, which is now a pill too.
- Separators go. Inactive tabs are plain text on glass with a hover wash. The close, audio and new-tab buttons are glass circles. Glass tabs sit on the 4 px grid, 8 px off the strip bottom.
- Bot editor sections, Terminal tabs, Office sheet tabs and sheet tabs get the same pill, without blur.
- Reduce Transparency: an opaque pill with a 1 px keyline and no sheen. Increase Contrast: a 3 px outline. A keyboard-focused selected tab shows the 3 px focus ring in every mode.
- Liquid Glass off: no change. Round 6 changes nothing the owner sees.

## Tests

- `test/liquidTabs.test.ts` and `test/liquidTabsOff.test.ts` (the off-mode guard): 12 of 12 pass. The guard holds by construction: every selector is `html.glass`-scoped (a parser test that handles `@media`, proved to fail when an unscoped `.top-rail .bs-tab` rule is added), and the file is imported once.
- The new tab-group test fails on the round-4 CSS (11 pass, 1 fail); the earlier focus-ring test fails on the round-3 CSS.
- e2e `e2e/pr/feat-lg-tabs-surfaces.spec.ts` (each surface in glass, Reduce Transparency, Increase Contrast and glass off, with a computed-style probe per variant). Round 6, review 6 on a fresh build, three repeats each: small-dark 15 of 15 and large-dark 15 of 15. Before the fix the Terminal test failed in small-dark (1 failed), shown again by review 6 with the old spec.
- `feat-lg-tabs.spec.ts`, `feat-lg-tabs-small.spec.ts` (drag, close, overflow, pinned width, 760x480) and `fix-browser-theme-active-tab.spec.ts` (the glass-off case asserts the old opaque, taller, heavier tab): INT-1226 saw them pass, and their specs and the CSS are untouched in round 6, so review 6 did not re-run them.
- `tsc --noEmit -p tsconfig.web.json`: exit 0.
- `pnpm test:scoped --no-e2e`: 66 tests, 62 pass, 4 fail. The four are build's design-tokens failures (4px grid on a `margin-bottom: 6px` in a toast rule in another file, durations, composer, status shimmer); none is in liquid-tabs.css.

## Review

- `audit-1219/native-mac/reviews/LG-TABS-1.md` to `LG-TABS-4.md` (changes, with 4, 4, 5 and 2 blocking items), `LG-TABS-main5.md` (main-session note), `LG-TABS-5.md` (pass at 09e706da2), `LG-TABS-int1226.md` (the INT-1226 finding and the round 6 brief) and `LG-TABS-6.md` (pass at 2c151e33f).
- The passing verdict is review 6 at 2c151e33f, with no blocking items. It found the branch current with build (`rev-list HEAD..origin/build` is 0, merge-tree clean) and `liquid-tabs.css` and both CSS unit tests unchanged since review 5, so review 5's shots still apply. The branch head `origin/feat/lg-tabs` is 2c151e33f, so it equals the reviewed head.

## Notes

- Screenshots: `audit-1219/native-mac/shots/LG-TABS/after-r5/`, described in `audit-1219/native-mac/shots/LG-TABS/after-r5/MANIFEST.md` (browser, tab group, group bubble, Bot editor, Office sheet, Terminal, native window captures, in glass, Reduce Transparency, Increase Contrast and glass off, light and dark, plus a 760x480 set and a keyboard-focus shot). Before shots are in `shots/LG-TABS/before/`. No new shots in round 6, because no CSS changed.
- Not shot: the split pair `.bs-group` (CSS unit test only) and the real SheetView `.sheet-tabs` (a computed-style probe of identical markup is used instead).
- Existing e2e specs such as `feat-tabstrip-chrome` fail in this environment with or without the glass CSS ("chips moved", both themes), also on build.
- Minor, left: a stale first comment line above the Cmd+O step in the spec still mentions Esc, the dropped approach. Minor shot notes (pre-existing): the small-window tooltip over the omnibox, and the tab-title fade under the close button in the narrow native shot.
- The main session tests this head merged on build and lands it as a merge commit pinned to the reviewed head.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
