# NM-S2 review 2 (feat/native-mac-nm-s2, 440fdc509)
Verdict: changes.

## Closed items
- Base: `git fetch origin`; HEAD already contains origin/build 05f2bb194 (0 behind, 17 ahead); `git merge-tree --write-tree --name-only origin/build HEAD` prints a tree sha only (clean). The branch still carries NM-S1 (not in build), so the diff against build is 100 files; merge order is the main session's.
- Review 1 blocking 1 (sweep corrupts comments): fixed. I ran 12 probes (scratchpad/nms2-r2-probe.mjs) through `sweepCss`: both review-1 repros now give `/* keep me */\n\n/* other */...` and `.a { color: red; } /* c */\n`; multiple comments, comment before a mixed rule, @media, url(data:...;base64), `@import`, trailing comment, scrollbar-pseudo delete: balanced comments, idempotent, rules on their own lines. The single "BAD" flag was my own counter tripping on `content: "/*"` in a string; output is correct.
- Review 1 blocking 2 (missing shots): 760x480 (the minimum, `window.ts:143`) shots exist for chat-main, browser, stage-library, coding-session, coding-diff in four variants; Increase Contrast and Reduce Transparency; wheel-browser; cursor probe manifest (button, sidebar row, tab, menu item `default`; markdown link `pointer`). I opened a sample of each folder, see blocking 1 for what they show.
- Review 1 blocking 3 (B-04): `wheel-diff/coding-diff__glass-light.png` shows the native horizontal overlay scroller under the first hunk; `wheel-browser/browser__glass-light.png` shows the page's vertical overlay scroller. Accepted as evidence.
- Failure proof: `git checkout 13dd93254 -- scripts/nm-s2-sweep.mjs packages/desktop/src/renderer/src`, then `node --test scripts/nm-s2-sweep.test.mjs`: 7 pass, 2 fail (the two new tests); restored with `git checkout HEAD -- ...`, `git status` empty.
- `node scripts/nm-s2-sweep.mjs --check` and `nm-s1-sweep.mjs --check`: 0 files each. `node --test` of both sweep test files: 20 pass, 0 fail.
- Typecheck (`pnpm --filter @boathouse/desktop typecheck` via heavy.sh, scratchpad/nms2-rv2-tc.log): finished, 0 `error TS`.
- `pnpm test:scoped --no-e2e` via heavy.sh (scratchpad/nms2-rv2-scoped.log): desktop 143 tests, 137 pass, 6 fail; other suite 20/20. The six (mode labels, focus rule colours, 4px grid, durations, composer 48px, status pulses) are the same six that review 1 proved also fail on the parent aa889815f and on build. Not caused by this package.
- Scope: round 2 touches only the sweep script, its test, regenerated CSS and shots; PR body now lists the arrow-over-selectable-text change.

## Blocking items
1. **At the smallest window (760x480) the package's own after shots show overlap and clipping, with no recorded decision.** Repro: open `shots/NM-S2/after/760-diff/coding-diff__solid-light.png` and `__glass-dark.png`. The Stage's diff panel is drawn over the session's composer (Codex "Message Codex" row and its Skip permissions / send controls are cut by the blue panel edge); the diff panel's `Task base` select runs under the floating assistant bubble at the right edge; the changed files and hunks are never reachable in view (only the filter checkboxes show), so the NM-012 horizontal scroller cannot be checked at the minimum size. `760/chat-main__glass-light.png`: the composer placeholder is cut ("Message Atlas: Enter queu"), and in `760/browser__*` and `760/stage-library__*` the floating bubble overlaps page content at the right edge. pkg-review.md makes overlap and clipping on the package's surface blocking even when another package caused it. The handoff and spec name the diff overlap as NM-S1/NM-J1's but no main-session decision exists in the spec that moves it. Fix direction: either record that decision (main session, in NATIVE-MAC.md, naming NM-S1/NM-J1 and the bubble/composer items as owned there) and list them in the PR body as known issues, or fix the layout. Also capture one 760 diff shot where a hunk is visible (scroll the Stage panel or close the composer) so B-04 is shown at the minimum size.

## Minor
- The `cursor-probe` manifest's "button" is a `span.ui-btn-label` (and `span.rail-row-pre` in the browser shot), so it measures an inherited value, not the button element itself; fine, but a probe on the `button` element would be firmer.
- Glass sidebar: Blank row overlapped by "Library" in every glass chat shot (NM-G1, already listed in review 1).
- Dead `translate`/`scale` transitions and the two card press fills stay, as decided in round 2.
- The sweep treats a comment containing `*/` inside a string oddly (pathological probe case 5); not present in the tree.

## Commands run
- `git fetch origin`; `git rev-list --left-right --count origin/build...HEAD` (0 17); `git merge-tree --write-tree --name-only origin/build HEAD` (clean).
- Both sweeps `--check` (0 files); both sweep test files (20 pass).
- `node scratchpad/nms2-r2-probe.mjs` (12 comment/edge probes, all correct).
- Failure proof against 13dd93254 (7 pass, 2 fail), restored.
- heavy.sh: desktop typecheck (clean); `pnpm test:scoped --no-e2e` (six known failures only).
- Opened shots: 760 chat-main glass-light and solid-dark, 760 browser glass-dark, 760 stage-library solid-light, 760-diff coding-diff solid-light and glass-dark, wheel-diff glass-light, wheel-browser, increase-contrast settings solid-dark, reduce-transparency chat-main glass-dark. Not every variant file was opened (the rest of the four-variant sets are the same layouts).
- No files left in the worktree; `git status --short` is empty.
