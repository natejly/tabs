# BG-DD review 2 (fix/bg-desktop-design, d2a8d5be4)
Verdict: changes.

## Closed items (verified by me)

- Base: 0 commits behind origin/build (git rev-list --count HEAD..origin/build gives 0). `git merge-tree --write-tree --name-only origin/build HEAD` is clean (tree 5a71fb20). Review-1 blocker 1 closed.
- The 12 owned names: design-tokens, design-qa, uiRatchet, composerUi, native-mac-guards run through heavy.sh (tsx --test-timeout=120000): 74 pass, 0 fail.
- Typecheck `pnpm typecheck` (tsconfig.node.json then tsconfig.web.json) finished, no error lines.
- `pnpm test:scoped --no-e2e`: 67 pass, 0 fail.
- Failure without fix: with packages/desktop/src/renderer restored to origin/build (tests left at HEAD), 4 fail: "no focus rule in renderer CSS uses accent, warn or bad", "padding, margin and gap px values sit on the 4px grid", "literal durations are <=120ms ...", "no new raw <button> outside ui/". Restored with `git checkout HEAD -- packages/desktop/src/renderer`, git status clean. (G-05, G-09, composer "+" and outside-press were already fixed by build after the round-2 merge, so they no longer fail on build; the stage.css conflict took build's version.)
- Scope of CSS for converted buttons read line by line: every converted class gets `.x.ui-btn` (0,2,0) rules after primitives.css; toast, sysline, ctx-btn, reply-chip, md-chip, thumb-btn, pr-main, fv-crumb, ct-sha, ab-star, bmbar all reset height, padding, border and background. No missing selector found by reading.
- Renamed popover classes: build's own names (`ss-scope-panel`, `pr-hover`) are in use; no `-pop` or `-menu` class added.

## Blocking

1. **GroupBubble.tsx registers useDismiss twice (dead duplicate).** origin/build already has `useDismiss({ active: true, onDismiss: onClose, inside: [ref] }) // Escape and an outside press` after the effect. The package added a second identical call above the effect (line 10, comment "innermost layer only") and moved the `useDismiss` import. Result at HEAD: two identical calls at lines 10 and 17 of the file. Each pushes its own layer on the dismiss stack, so only the later one is ever top and the first never fires. Its claim "GroupBubble outside press fixed" is moot: build already had it, so this file should have no diff against build. Fix: revert GroupBubble.tsx to origin/build (`git checkout origin/build -- packages/desktop/src/renderer/src/components/GroupBubble.tsx`) and drop the spec and PR text that claims the change.
2. **Not verified: converted surfaces have no screenshot.** The 8 after shots in prs/BG-DD-shots/after/ (opened all that load: window-small-dark, -contrast, composer-small-dark and others) show only the sidebar, empty chat and composer. None shows the address bar chip or star, bookmarks bar, toast actions (Dismiss and extras), composer banners ("N more" and "Show less"), stash button, reply chip cancel, image annotator swatches, md thread chip, message thumbs, file crumbs, PR rows, PrDetail remove, sysline, or the context ring. That is about 17 files of Button migration with CSS read only. Capture each (seed a browser tab with bookmarks, fire a toast, open a PR list) and list the paths.
3. **Not verified: smallest window and Reduce Transparency.** The app minimum is 760x480 (src/main/window.ts:98-99). The "small" shots are 900x600 at 2x, not the minimum; composer-small-dark.png is a thin 1256-wide strip showing only the border of the field. Reduce Transparency is absent (the spec admits it). The brief makes both blocking. Capture at 760x480 with a banner or toast visible, plus Reduce Transparency (set it through the OS or the app's own setting).
4. **No before shots.** The PR body says so; the brief wants before and after for UI work. Capture origin/build with the same spec.

## Minor

- Handoff note audit-1219/handoff/BG-DD.md does not exist; pkg-common.md requires the fixer to write it.
- `e2e/pr/bg-dd-shots.spec.ts` is a capture-only spec committed to the product tree (does nothing without BGDD_SHOTS). Move it out of the PR or confirm that is wanted.
- Owner-visible changes not listed in prs/BG-DD.md: `.lib-lrow` selected row now has the accent-soft fill without needing focus (styles.css); `.xl-tab` bottom padding 3px to 4px; toast padding 18 to 16 and margin 6 to 8; `.pptx-exact` and `.docx-pdf` transitions changed from 240ms ease to var(--dur-reveal) var(--ease-out); `.ct-*` fade fallbacks dropped. State them in the PR body.
- The after window shot (window-small-dark.png) shows a microphone button in the composer. The composer guard passes (the test does not match it), but the spec cites the owner decision "no mic button". Confirm that button is the TAB-5/talk-mode control and not the one the guard bans; not examined further.
- The mdInplaceRoundtrip timing flake from review 1 was not re-run; the full suite is not required (no core plumbing file changed).

## Commands run

- git fetch origin; git rev-list --count HEAD..origin/build (0); git merge-tree --write-tree --name-only origin/build HEAD (clean).
- git diff origin/build...HEAD (33 files, +135/-98), read in full for the tsx and css changes.
- heavy.sh tsx --test (5 owned files): 74 pass. heavy.sh pnpm typecheck: clean. heavy.sh pnpm test:scoped --no-e2e: 67 pass.
- No-fix run (renderer at origin/build): 70 pass, 4 fail as listed; tree restored, `git status --short` empty.
- No probe files were written; nothing committed or pushed.
