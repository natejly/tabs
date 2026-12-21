# LG-TABS handoff (round 6, feat/lg-tabs, head: see structured result / last commit on the branch)

## What the package changes
`packages/desktop/src/renderer/src/liquid-tabs.css` (imported once, main.tsx:19), every selector `html.glass`. Selected browser/stage tab (`.bs-list`, `.bs-bot-list`, `.bs-ug`) is a 28px glass pill; inactive tabs are text; close/audio/new-tab are glass circles; `.ui-tabs`, `.xl-tabs` get the same pill; fallbacks for glass-solid, hi-contrast, prefers-* media. Glass tabs sit `margin-bottom: 8px`. No change to toprail.css, browserstrip.css, primitives.css, styles.css. Round 6 changed NO CSS (so no new shots).

## Round 6 (this round): INT-1226 blocking item, the failing Terminal test
Review: native-mac/reviews/LG-TABS-int1226.md. Merged origin/build 64e5c75a4 (merge commit, clean).
Cause (not LG-TABS CSS): in small (900px) windows `Stage.tsx` treats the window as narrow, and Split (⌘I) shows the chat as a drawer over the Stage (`stage.css:20` `.chat-stage[data-narrow] .cs-chat.over`, z-index 7, absolute). The spec pressed ⌘I, so the drawer covered the New tab rows. Playwright log: first "element is not stable" twice (the New tab entrance, settles within ~100 ms: later retries say "visible, enabled and stable"), then "`.transcript` / `.reaction-tools` from `section.cs-chat.over` subtree intercepts pointer events" for 30 s. So the movement is a short entrance, the real blocker is the drawer. Measured from the Playwright call logs of 3 pre-fix runs (small-dark, $TMPDIR/lgt6-small-dark-{1,2,3}.log, all fail identically); I did not poll boundingBox or run a scratch build tree: the drawer is in stage.css which this package does not touch, and large windows (no drawer) pass.
Fix (spec only): feat-lg-tabs-surfaces.spec.ts Terminal test presses ⌘O (Full: Stage alone, `narrowView` gives chatOver=false) when the stage is on, asserts `.cs-chat.over` count 0, then openNewTab, click ntp-start-coding, wait PANE. No force, no sleep. Two earlier attempts failed and were dropped: Esc after openSessions (drawer re-covered), Esc loop (the New tab did not show).
Also hardened two flakes in the browser-strip test of the same spec (both seen on a loaded machine, both before any CSS matter): right-click "Pin tab" menu is retried until visible (toPass); the audio tab retries: blur + reload twice, then opens a fresh tone tab twice.

## Runs (from packages/desktop; PATH: /Users/natejly/.nvm/versions/node/v22.23.5/bin)
Cmd: `BOATHOUSE_NO_FOCUS=1 QA_SHOTS_DIR=$TMPDIR/lgt6-shots HEAVY_SLOTS=2 sh audit-1219/tools/heavy.sh ./node_modules/.bin/playwright test -c e2e/playwright.config.ts --project <p> --repeat-each=3 --output $TMPDIR/pw6-x e2e/pr/feat-lg-tabs-surfaces.spec.ts`
- Before fix, small-dark x3: 4 pass, 1 fail (Terminal) each time. Logs $TMPDIR/lgt6-small-dark-{1,2,3}.log. This is the failure proof (the spec is the test; its parent state is 09e706da2's spec).
- Mid-way large-dark runs: 5/5 x2, then one fail in the browser-strip test twice (audio autoplay; Pin menu): logs lgt6-c1.log, lgt6-d-large-dark.log, lgt6-e-large-dark.log. Flakes fixed as above.
- Final: small-dark 15/15 (3 repeats), large-dark 15/15: logs lgt6-f-small-dark.log, lgt6-f-large-dark.log (file lgt6-f-*.log in $TMPDIR).
- feat-lg-tabs, feat-lg-tabs-small, fix-browser-theme-active-tab, small-dark + large-dark: $TMPDIR/lgt6-g.log. tsc: lgt6-tsc.log. test:scoped --no-e2e: lgt6-scoped.log (results in the structured result).
- Build before e2e: `node scripts/build-canvas-kit.mjs && ./node_modules/.bin/electron-vite build` (27 s once admitted).

## Known failures that also exist on build (not this package)
design-tokens.test.ts (4px grid in another file, durations, composer, status shimmer); e2e feat-tabstrip-chrome ("chips moved") in both themes.

## Pitfalls
- A colour transition runs after a class toggle: poll computed colours.
- tool-guard blocks a Bash node -e edit with an `/api/...` path, and editing a file with sed -i then running it in one command; use the Edit tool and run in a separate call.
- Terminal surface: mock every `/api/claude-code/sessions/s-live/*` route; 404 is a console error.
- The loading spinner ends within seconds; the spec asserts it was visible first.
- `.sheet-tabs` unreachable (probe); split pair `.bs-group` has no shot.
- heavy.sh pressure level 2 stalls jobs 10 to 25 minutes.
