# LG-TABS review 6 (feat/lg-tabs, 2c151e33f)
Verdict: pass.

## Claims
Round 6 claims: merged origin/build 64e5c75a4; the INT-1226 blocker (Terminal test in feat-lg-tabs-surfaces failing in small windows) is fixed by pressing Cmd+O (Full) so the narrow chat drawer no longer covers the New tab; two flaky steps in the browser-strip test hardened; no CSS change.

## Closed items
- Base: `rev-list HEAD..origin/build` = 0, so the branch is current; merge-tree clean.
- CSS unchanged: `git diff 09e706da2 HEAD` for liquid-tabs.css, liquidTabs.test.ts and liquidTabsOff.test.ts is empty. Review 5 pass and its shots still apply; no new shots needed. Spec-only round (diff 7c29893d6..HEAD touches only feat-lg-tabs-surfaces.spec.ts).
- INT-1226 blocker: surfaces spec, 3 repeats each, my run on a fresh build: small-dark 15/15, large-dark 15/15 (r6-e2e-small-dark.log, r6-e2e-large-dark.log).
- Fails without the fix: spec restored to 7c29893d6 and run, small-dark, "Terminal tabs in the coding session view": 1 failed (r6-proof.log). HEAD spec restored; git status clean.
- Fix is not a force or a sleep: Cmd+O, then asserts `.cs-chat.over` count 0, then openNewTab, click ntp-start-coding, wait PANE. Hardening: Pin-menu retry via toPass, audio retry (blur and reload, then fresh tone tab). Neither weakens an assertion (the audio and pinned assertions remain).
- Typecheck `tsc --noEmit -p tsconfig.web.json` via heavy.sh: exit 0 (r6-tsc.log).
- Scope: no other files changed this round. The spec still opens the sessions panel after the pane appears, so the Terminal surface is still shot.

## Blocking items
None.

## Minor items
- `pnpm test:scoped --no-e2e`: 66 tests, 62 pass, 4 fail (design-tokens: 4px grid on `margin-bottom: 6px` in a toast rule outside liquid-tabs.css, durations, composer, status shimmer). The same four fail on build per reviews 3 to 5; not this package. liquidTabs and liquidTabsOff pass in the same run.
- Stale first comment line above the Cmd+O step still mentions Esc (the dropped approach); harmless.
- Not re-run by me: feat-lg-tabs, feat-lg-tabs-small, fix-browser-theme-active-tab (CSS and their specs untouched this round, and INT-1226 saw them pass).

## Commands (scratchpad /private/tmp/claude-501/s/466517303421/scratchpad)
- git fetch origin; rev-list HEAD..origin/build 0; merge-tree clean.
- heavy.sh build (canvas-kit + electron-vite build): ok (r6-build.log).
- heavy.sh playwright --project small-dark and large-dark --repeat-each=3 surfaces spec: 15 passed each.
- Proof run on old spec: 1 failed; restored.
- heavy.sh tsc web: exit 0. heavy.sh test:scoped --no-e2e: 62/4 as above (r6-scoped.log).
- No probe files created; no commit or push.
