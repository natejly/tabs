# BG-DD review 4 (fix/bg-desktop-design, 346ccd479)
Verdict: changes.

## Closed items
- Review-3 blocker 1 (thumbnail height): MessageThumbs.tsx no longer passes size="sm". after/message-thumbs-large-light.png shows the picture above the caption, no overlap. bgddLayout test 1 covers it.
- Review-3 blocker 2 (stash widens the row): the count is now a corner badge. after/stash-toast-window-min-dark.png: the row is not wider, the "+" is not cut off, the "2" sits on the circle's corner. after/message-thumbs-window-min-dark.png: no sideways scroll.
- Review-3 blocker 4 (placeholder clipped mid-word): after/banner-and-toast-window-min-dark-nokeys.png shows "Message Tabby: Enter q..." with an ellipsis.
- Review-3 blocker 3, partly: PR rows (pr-rows-window-min-dark, pr-rows-large-light) and PrDetail buttons (pr-detail-window-min-dark) are now pictured, and the context ring is drawn in context-ring-large-light.png.
- 6 guard files (bgddLayout, design-tokens, design-qa, uiRatchet, composerUi, native-mac-guards) via heavy.sh tsx --test --test-timeout=120000: 77 pass, 0 fail.
- Failure without the fix: MessageThumbs.tsx, ComposerStash.tsx, composer-shell.css and ComposerField.tsx checked out from 2e839e868, then bgddLayout.test.ts gives 0 pass, 3 fail. Restored with `git checkout HEAD -- packages/desktop/src/renderer`, git status clean.
- `pnpm -C packages/desktop typecheck` (node and web configs): exit 0 (log $TMPDIR/r4/tc.log).
- `pnpm test:scoped --no-e2e`: exit 0, 70 pass, 0 fail.
- Merge check: `git merge-tree --write-tree origin/build HEAD` is clean (tree 897d30e6).

## Blocking
1. **Stale base.** The branch is 24 commits behind origin/build (rev-list --left-right --count origin/build...HEAD gives "24 8"). It merges cleanly, but the brief makes a stale base blocking. Fix direction: git merge origin/build, re-run the guards, typecheck and test:scoped on the merged tree, and re-check any build commit that touched the converted files (composer, toast, PR plugins, stage.css).
2. **Not verified: surfaces the package converted still have no real picture at the smallest window.**
   - after/event-line-sysline-window-min-dark.png and sysline-min-dark.png show an empty chat with no sysline (`.sysline.ui-btn`, EntryView).
   - after/files-crumbs-window-large-light.png shows "Pick a file", so the `.fv-crumb` crumbs (Files.tsx) are not drawn. The handoff admits this.
   - The model fallback link (ModelChip) is not visible in model-fallback-large-light.png, which looks like a plain composer. The handoff admits this.
   - The `.ab-star` edit bubble and the on state are not captured.
   - after/pr-detail-window-min-dark.png has no `.pr-link` remove "x" chips. The Labels row is cut off at the panel bottom.
   - after/pr-rows-min-dark.png is a 950x65 empty strip and shows nothing.
   - after/message-thumbs-window-min-dark.png shows the toast sitting over message text, but a toast is transient.
   Review-3 blocker 3 asked for exactly these (seeded, at 760x480 and large), and they are still open. Fix direction: seed an open file with its breadcrumb, a sysline event, a fallback model, a bookmarked tab and PR labels or reviewers, then capture each at 760x480 and large. Open every shot.
3. **Placeholder fitting can break e2e prefix selectors (ComposerField.tsx).**
   - e2e/fixtures.ts:373 waits for `.composer textarea[placeholder^="Message <name>"]`. canvas.spec.ts:36 and genui.spec.ts:30 use `toHaveAttribute('placeholder', /^Message <name>/)`.
   - At narrow widths with a long Bot name, the fitted placeholder ("Message Tabby: Enter q...") is shorter than the prefix, so these waits fail. I did not run the e2e (Electron slots), so this is a code-reading finding.
   - Fix direction: keep the full text in a `data-placeholder` or `title`, or point the selectors at the aria-label. Add a test that a long name at a narrow box still keeps the name in the attribute.
   - The change also makes the textarea always use `setEl`, which handles both ref kinds. The RichField path is unchanged.

## Minor
- The stash toast title is truncated ("bring...") and repeats its body, and the toast overlaps chat text at 760x480. Both are the same in before and not caused by this package.
- The hover and press fills that the converted controls inherit are in the PR body per round 4, but the PR body should list each control.
- The `ctx` ring test in bgddLayout only greps source text. It does not measure layout.
- The code-session scenarios at 760x480 still time out at "Start coding", in both before and after.

## Commands run
- git fetch origin; rev-list --left-right --count (24 8); merge-tree clean.
- heavy.sh tsx --test (6 files): 77 pass. Failure proof: 3 fail without the fix, tree restored.
- heavy.sh pnpm typecheck: exit 0. heavy.sh pnpm test:scoped --no-e2e: 70 pass.
- Opened after shots: message-thumbs (large light, window min dark), stash-toast-window-min-dark, banner-and-toast-window-min-dark-nokeys, pr-rows (min dark, window min dark), pr-detail-window-min-dark, context-ring (min dark, large light), files-crumbs-window-large-light, event-line-sysline-window-min-dark. No probe files written. Nothing committed or pushed. The full desktop suite was not run, because no core or shared plumbing file changed.
