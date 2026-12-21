# BG-DD: desktop design and guard tests green

Fixes the 12 desktop design/guard unit tests that fail at origin/build 68a506a21 (bg-dd.names). The tests are the UI rules, so the product was brought to the rules; no guard or baseline was loosened.

## What changed
- Dead `160ms` fallbacks removed from three transitions (styles.css).
- stage.css cert details use `--t-12` and weight 500 (G-05, G-09).
- 19 raw `<button>` over the per-file ceilings moved to `Button` (AddressBar, BookmarkStar, BookmarksBar, ComposerBanners, ComposerStash, ImageAnnotator, Markdown, MessageThumbs, ModelChip, PlainMarkdown, IssuesTab, PullsTab, PrDetail, toast, Files crumbs, EntryView, Composer).
- GroupBubble closes on outside press and Escape through `useDismiss`.
- `pr-pop` and `ss-scope-menu` content wrappers renamed (`pr-peek`, `ss-scope-body`); they already sat inside Popover.
- composerUi test accepts the `t()`-wrapped Attach labels (P131); WIP edits to design-tokens and design-qa kept (composer-shell move, `steps(30)` shimmer).
- The three BG-DL tests the WIP touched are reverted to origin/build.

## Finding ids
bg-dd.names: 12 names (see qa/fix-BG-DD.md).

## Tests
Each fix's guard fails with the source at the parent and passes with the fix (spec, Round 1). 74/74 in the five guard files, scoped 67/67, tsc web and node clean. Full desktop suite: no owned name fails; the rest are baseline failures owned by BG-DL.

## Owner-visible behaviour
Converted controls now use the shared Button focus ring and hover; sizes are held by the old rules. Please eyeball the browser address bar, bookmarks bar, toasts and PR rows. After screenshots (small and large window, Increase Contrast, reduced motion): /Users/natejly/Desktop/personal-agent/audit-1219/prs/BG-DD-shots/after/ (composer-*.png, window-*.png). Before shots, Reduce Transparency and the address bar, bookmarks bar, toast and PR row views are not captured (see spec Round 2).

## Round 5
- The fitted composer placeholder keeps "Message <name>" whole: only the hint after the name is cut (`fitPlaceholder.ts`). The full text is in `aria-description`; aria-label is still "Message". Test: bgddLayout.test.ts.
- Hover and press for each converted control (all share `.ui-btn.ghost:hover` / `:active`; the package's own older hover rules tie or lose): address bar chip, bookmark star, bookmarks bar items, composer banner Connect and dismiss, stash button, image annotator swatch, Markdown thread chip, message thumbnails, ModelChip fallback link, commit sha chips, Issues and PR rows (`.pr-main`), PrDetail remove chips, toast action and dismiss, Files crumbs, sysline event line, composer Attach "+" and Cancel reply.
- Pictures in audit-1219/prs/BG-DD-shots/after/. Real shots: sysline and context ring (bot-chat-window-*), PR rows and PrDetail with remove chips (pr-rows-*, pr-detail-*), bookmarked page with the star on and the edit bubble (ab-star-*, ab-bubble-*), plus all earlier real shots. Probes, because the harness cannot reach the state: Files crumbs of an open file (the mock viewer does not open a file) and the ModelChip fallback link (not in the reachable layout): probe-crumbs-fallback-*, probe-fallback-hover-*, computed styles in probe-computed-*.json. Exact markup and class names, the repo's own view.css and tab.css added to the page.
- Owner-visible, not from this package: the fallback "Use ..." link is white on the light theme (`--accent-text` aliased to `--accent-fg` at styles.css:1256, same on build); at 760x480 a PR row title shrinks to one letter beside its badges (same CSS on build); the stash toast truncates at 760x480 (same before).
- e2e at 760x480: canvas, genui, narrow-placeholder pass; fix-bot-midturn specs read the busy hint from `aria-description`. Two failures are the same on origin/build (midturn "seq done" strict-mode, "Start coding" click at 760).

## Round 4
- Message thumbnails keep their full height (the button is no longer size sm). The composer stash count is a corner badge, so the composer row does not widen at 760x480. The composer placeholder is cut to the box width and ends in an ellipsis instead of clipping mid-word. New test: src/test/bgddLayout.test.ts.
- Owner-visible hover and press: converted controls (sysline, thumbnails, PR rows, commit sha chips, thread chips, fallback links, toast dismiss) now share the Button ghost hover and press fills.
- New shots in after/: pr-rows-*, pr-detail-*, sysline-*, thread-chip-*, context-ring-*, code-session2-window-large-light, files-crumbs-window-large-light, model-fallback-large-light. Specs in audit-1219/prs/BG-DD-shots/spec/ (bgdd-capture2.spec.ts). Still not captured: an open file's crumbs, the bookmark edit bubble, code-session scenarios at 760x480 (see spec Round 4).

## Round 3
- GroupBubble is no longer part of this PR (build already used `useDismiss`). The "GroupBubble closes on outside press" line above is withdrawn.
- The capture-only e2e spec is not in the PR; it lives in audit-1219/prs/BG-DD-shots/spec/.
- Screenshots, 760x480 dark and 1600x1000 light, before (origin/build) and after: audit-1219/prs/BG-DD-shots/before/ and after/ (address bar, bookmarks bar, error toast with Dismiss, composer banner plus toast, stash, reply chip, thumbs, image annotator, sysline, commit chip, code session; Reduce Transparency variants). Not captured: PR rows, PrDetail, file viewer crumbs, thread chip, context ring (see spec Round 3).
- Also owner-visible: `.lib-lrow` selected row keeps its selected fill without needing focus (the fill is build's `var(--fill-2)` since the 12-21 merge with NM-S1; it was accent-soft before); `.xl-tab` bottom padding 3px to 4px; toast padding 18 to 16 and margin 6 to 8; `.pptx-exact` and `.docx-pdf` transitions use var(--dur-reveal) var(--ease-out) instead of 240ms ease; `.ct-*` fade fallbacks dropped.
- Verified: 74/74 owned, typecheck clean, scoped 67/67 after merging build again.

## Round 2
Merged origin/build (8 conflicts, both sides kept; build's own `ss-scope-panel` and `pr-hover` renames taken), fixed a duplicate `useDismiss` import, re-ran on the merged tree: 74/74 owned, typecheck clean, scoped 67/67, 6 guards fail with the sources at the parent.

## Round 6
- PR row title keeps a 12ch minimum with ellipsis and the badges wrap beneath it (pulls.css), so it no longer collapses to one letter at 760x480. Test in bgddLayout.test.ts.
- New shots: after/pr-detail-labels-window-* and pr-detail-reviewers-window-* (Labels and Reviewers chips, both sizes); pr-rows-* retaken.
- e2e at small-dark: 35 pass; the 6 failures are the same midturn and queue-delivery ones that fail on build.

## Notes
- The branch was merged with build acd7a00bc on 2026-12-21 to resolve conflicts in bookmarksbar.css, plugins/claude-code/tab/tab.css, styles.css, design-qa.test.ts and design-tokens.test.ts, with the desktop typecheck passing, and it landed without further QA on the owner's instruction.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
