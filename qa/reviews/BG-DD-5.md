# BG-DD review 5 (fix/bg-desktop-design, 3465debac)
Verdict: changes.

## Closed items
- Review-4 blocking 1 (stale base): `git rev-list --left-right --count origin/build...HEAD` gives "0 12"; `git merge-tree --write-tree` is clean.
- Review-4 blocking 3 (placeholder prefix): fitPlaceholder.ts keeps "Message <name>" whole, returns it unclipped when it alone does not fit; full text in `aria-description`; aria-label stays "Message". Read the diff and the bgddLayout test. bot-chat-window-min-dark.png shows "Message Throwaway" whole at 760x480.
- Failure proof: Composer.tsx + ComposerField.tsx checked out from 426fe31d2, bgddLayout.test.ts gives 2 pass, 2 fail; restored with `git checkout HEAD -- packages/desktop`, git status clean.
- Guards (bgddLayout, design-tokens, design-qa, uiRatchet, composerUi, native-mac-guards) via heavy.sh tsx --test: 78 pass, 0 fail.
- `pnpm -C packages/desktop typecheck` (node and web): exit 0. `pnpm test:scoped --no-e2e`: 71 pass, 0 fail.
- New real shots opened: bot-chat-window-min-dark (sysline, composer), ab-star-bubble-window-min-dark (star on, bubble fits), pr-detail-window-min-dark, pr-rows-window-min-dark / large-light, probe-crumbs-fallback-min-dark. Bubble, composer and PrDetail buttons show no clipping or overlap.

## Blocking
1. **PR row title collapses to one letter at 760x480 (the package's own converted surface).**
   - pr-rows-window-min-dark.png: the row shows "F." then the badges, with the meta line cut off at the panel bottom. `.pr-main` is converted in this package (pulls.css), and the picture makes the defect visible.
   - The brief makes this blocking even when the CSS is the same on build. The fixer reported it and did not fix it. Only the stash toast was waived by the main session.
   - Fix direction: give `.pr-title > span:first-child` a min-width (about 12ch, flex-shrink 1 with ellipsis) and let `.pr-title` wrap badges (`flex-wrap: wrap`, or `flex-shrink: 0` on the badges only when there is room); retake pr-rows-window-min-dark and open it.
2. **PrDetail remove chips are still not pictured.** pr-detail-remove-min-dark.png and -large-light.png are 114x56 crops where the "x" is a speck, and pr-detail-window-min-dark.png ends before the Labels row ("Labels" is cut at the panel bottom). Review 4 asked for the labels and reviewers rows. Fix direction: scroll the PrDetail panel to the Labels and Reviewers rows and shoot the whole window, at both sizes; open them.
3. **Not verified: the e2e specs.** The brief (main-5, item 2) asks for the specs that use the placeholder prefix (e2e/fixtures.ts:373, canvas, genui, midturn) with `--project small-dark`. I did not run Electron e2e in this review (no slot time), so I cannot confirm the fixer's claim that canvas, genui and narrow-placeholder pass and that the two midturn/queue failures also fail on build. Run them (HEAVY_SLOTS=2, own PORT, data root and user-data-dir) and record the logs.

## Minor
- Files crumbs and the ModelChip fallback link are probes (accepted by main-5); the probe states its reason in the PR body. The fallback "Use ..." link is white on light (`--accent-text`), not this package's.
- In the 760x480 shots the selected sidebar row ("Tabby") is cut after its first message line when the PR/Issues panel is open (pr-rows-window-min-dark, pr-detail-window-min-dark). Same on build.
- The ctx ring test only greps the source (accepted by main-5).

## Commands run
- git fetch origin; rev-list (0 12); merge-tree clean.
- heavy.sh tsx --test (6 guard files): 78 pass. Log: /private/tmp/claude-501/s/466517303421/scratchpad/r5/guards.log.
- heavy.sh pnpm typecheck: exit 0. heavy.sh pnpm test:scoped --no-e2e: 71 pass (scoped.log).
- Failure proof on bgddLayout: 2 fail at 426fe31d2 (proof.log). Tree restored, clean.
- No probe files written. Nothing committed or pushed. Full desktop suite not run (no core or shared plumbing file changed).
