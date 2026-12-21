# BG-DD: desktop design and guard tests

Worktree P/wt.noindex/bg-dd, branch fix/bg-desktop-design. Base: WIP head cbc13a977 (one "WIP snapshot" commit, 11 files) with origin/build merged in (merge commit fbb759c41; conflicts in motion.css and design-tokens.test.ts, resolved below). No product code is changed in the spec step beyond that merge.

## Scope

The 12 names in baseline/build-68a506a21/bg-dd.names. These tests are the UI rules: where the product breaks a rule, fix the product (tokens, ui.tsx controls, docs/ui/REFERENCE.md); never loosen a guard, never raise a baseline.

## Merge resolution (done)

- motion.css: the WIP moved the `.ui-pop` / `.ui-dialog` entry motion into ui/popover-motion.css (imported from main.tsx). Build left that block in place and added the `html.blurred` block after it. Kept build's blurred block and the WIP move; the old block is gone from motion.css (a pointer comment stays). No line from build was dropped.
- design-tokens.test.ts: the WIP and build both widened the backdrop-blur test. Took build's version (a superset: it also allows g-surface, g-edge, settings-scrim, web-find, fp).

## Test run

Desktop unit suite at the merged tree (tsx, `--test-timeout=120000`, through heavy.sh): 2719 tests, 2694 pass, 25 fail, no hang. Every one of the 25 is in baseline i21-m-desktop.names, so there is no new failure against origin/build. 9 baseline names pass now: the 5 BG-DD names the WIP fixed (below) and 4 not owned by this package (pageCsp x2, resolveServer, serve), which look like load flakes in the baseline run.

## Findings table

| name | status | cause and class | file:line | plan |
|---|---|---|---|---|
| chat status pulses all use dot-pulse ... shimmer | already fixed by WIP | Stale test. Build changed `.shimmer` to `animation: shimmer-text 2s steps(30) infinite` (idle CPU) and the test still asked for `linear`. | styles.css:832, test design-tokens.test.ts:201 | Keep the WIP test edit (`steps(30)`). Passes. |
| composer: 48px, radius 16, flat, neutral focus border, 32px radius-8 buttons | already fixed by WIP, renamed | Stale test. fd5408314 "Unify the Bot and coding composers in one ComposerShell" moved the rules from composer-fidelity.css (now 7 lines) to composer-shell.css: radius 16 and flat still hold; focus is deliberately a faint fill with no border (comment at composer-shell.css:3); icon buttons are 28px radius 8; DECISIONS.md line 93 (composer floats as glass, round + button, capsule field). The WIP rewrote the test to read composer-shell.css and now also asserts there is no `border-color` in any `:focus-within` rule, so the focus rule is stricter, not looser. | composer-shell.css:2-3, test design-tokens.test.ts:187 | Keep. The test title changes to "composer: radius 16, flat, faint-fill focus (no border), 28px radius-8 buttons". Reviewers: this is the one renamed owned name, justified by fd5408314. |
| mode labels use theme tokens, no raw orange | already fixed by WIP | Stale test: `.mode-chip.skip` in composer-fidelity.css became `.cshell-perm.skip` in composer-shell.css (same `color: var(--bad)`); the no-raw-orange and no-`.composer-meta.mode-skip` asserts are unchanged. | design-qa.test.ts:26 | Keep WIP edit. |
| no focus rule in renderer CSS uses accent, warn or bad | already fixed by WIP (indirectly) | Product bug. WIP changed `.lib-lrow:has([aria-selected='true']:focus-visible)` to `:has([aria-selected='true'])`, so the rule no longer pairs focus with the accent fill. Not a test edit. | styles.css (.lib-lrow) | Keep. |
| padding, margin and gap px values sit on the 4px grid | already fixed by WIP | Product bug. WIP snapped toast padding 18 to 16, toast margin 6 to 8, `.xl-edit` 3 to 4, `.xl-tab` `calc(... + 3px)` to `var(--s-2)`. No allow-list entry added. | styles.css (.bh-toast-*, .xl-*) | Keep. |
| literal durations are <=120ms except progress and ambient animations | confirmed | Product bug. Three rules in styles.css carry a literal `160ms` as a var() fallback: `.md-anchor`, `.ct-msg-actions`, `.ct-copyprompt` (`transition: opacity var(--dur-snap, 160ms) var(--ease-out, ease-out)`). The token is always defined (motion.css:9), so the fallback is dead text. Probe over styles.css finds exactly these 3. Same pattern the WIP already applied to `.entry-leave`, `.pptx-exact`, `.docx-pdf`. | styles.css:3083, 3101, 3105 | Drop the fallbacks: `var(--dur-snap) var(--ease-out)`. (The same fallback style in plugins/*.css and components/*.css is outside this test's scope and left alone.) |
| G-05: font-size that is not a --t-* token | confirmed | Product bug. components/stage.css#fs 22 against limit 21: `.web-cert { font-size: var(--fs-0) }` (stage.css:343, added by C10 b96cc9e6f). | stage.css:343 | `font-size: var(--t-12)`. Baseline json untouched. |
| G-09: font weight 700+ and 600 | confirmed | Product bug. components/stage.css#600 13 against limit 12: `.web-cert dt { font-weight: 600 }` (stage.css:344, same C10 commit). A definition label is not a title. | stage.css:344 | `font-weight: 500` (the guard counts only 600 and 700+). Baseline json untouched. |
| composer: "+" Attach files button, no mic button, no talk mode, no read-aloud control, no attach caps | confirmed, stale test | Stale test. P131 wrapped the labels in `t()` for the interface language (8ebcdb55d, 0d13ca157), so the source is `aria-label={pages.length ? t('Attach') : t('Attach files')}` (Composer.tsx:654) and the regex wants the bare string. Behaviour matches the owner decision (a "+" Attach files button; no mic, talk, read-aloud, attach caps; the sibling doesNotMatch asserts still pass). | Composer.tsx:654-656, composerUi.test.ts:11-12 | Update the two regexes to accept `t('Attach')` / `t('Attach files')`; every doesNotMatch stays. Cite P131 in a test comment. Also convert this raw `<button>` to `<Button>` (see ratchet rows; Composer.tsx is 8 against 6). |
| no new raw <button> outside ui/ | confirmed | Product bug. 19 raw `<button>` over the per-file ceilings in 17 files (probe, ceiling in brackets): AddressBar 1 [0], BookmarkStar 1 [0], BookmarksBar 4 [0], Composer 8 [6], ComposerBanners 2 [0], ComposerStash 1 [0], ImageAnnotator 1 [0], Markdown 1 [0], entries/EntryView 7 [6], entries/MessageThumbs 1 [0], lib/toast 2 [1], claude-code/tab/Files 2 [1], claude-code/tab/ModelChip 1 [0], claude-code/tab/PlainMarkdown 2 [0], issues/IssuesTab 1 [0], pulls/PrDetail 1 [0], pulls/PullsTab 1 [0]. The WIP only did ContextRing (kept). | see list | Migrate each to `<Button variant="ghost" size=...>` from ui (or MenuTrigger / PopoverTrigger for popup triggers), keep class names and `aria-label`s, re-point selectors as the WIP did for `.ctx-btn.ui-btn` (specificity: `.x.ui-btn`). No baseline change. Regenerate docs/ui/REFERENCE.md only if ui.tsx changes (it should not). |
| no new hand-rolled outside-press listeners | confirmed | Product bug. components/GroupBubble.tsx has one `document.addEventListener('mousedown' ...)` over its ceiling of 0. | GroupBubble.tsx | Replace with the Popover / useDismiss primitive. |
| no new -pop or -menu popover classes | confirmed | Product bug. Two new classes: `pr-pop` (plugins/pulls/pulls.css) and `ss-scope-menu` (plugins/claude-code/sessions/sessions.css). | those two css files and their tsx users | Rebuild each popup on Popover / Menu and delete the class (or rename to a non-popover name only if it is not a popup). The frozen list is not edited. |

Owned elsewhere (seen failing in this tree, not in bg-dd.names; do not touch): the 18 other baseline failures, including cheat sheet and everyday settings (BG-DL). The WIP also edited three BG-DL tests (main/handoff.test.ts import suffixes, test/r5verify.test.ts, test/seamless.test.ts); seamless and r5verify still fail after the merge and handoff passes without the edit, so the fix step reverts those three files to origin/build and leaves them to BG-DL.

## Tests planned

- The 12 owned names pass; test files touched: composerUi.test.ts (t() regexes, stale per P131). design-tokens.test.ts and design-qa.test.ts edits from the WIP stay (cited above).
- Proof each fix fails without it: the guards are the tests. After committing, `git checkout <parent> -- <fixed css/tsx>` and re-run design-tokens, native-mac-guards, uiRatchet; each must fail as in the table; then `git checkout HEAD --`.
- Add no new test except where a migration needs one (GroupBubble: an outside click and Escape close it, if a test seam exists).
- Typecheck desktop (`pnpm -C packages/desktop exec tsc --noEmit -p tsconfig.web.json` and the node config), then `pnpm test:scoped --no-e2e`, then the full desktop unit suite once more: no failure outside the 18 owned elsewhere.
- Screenshots: before/after of the composer "+" and context ring, the browser address bar and bookmarks bar, the PR list popover and the sessions scope menu (Playwright against a fake-provider server on port 48xxx, temp data root). Paths go in P/audit-1219/prs/BG-DD.md.

## Risks

- The button migrations touch about 17 files: Button adds its own padding, height, background and focus styling; each converted control needs its CSS made specific enough (`.x.ui-btn`) and a visual check. Icon-only ones need `aria-label` (a ratchet test enforces it).
- Popover migrations (`pr-pop`, `ss-scope-menu`, GroupBubble) change focus and Escape behaviour to the primitive's; that is the intent of the rule.
- Dropping the `160ms` fallbacks assumes motion.css is always loaded before first paint (it is imported in main.tsx; the tokens are defined at :root).
- The three BG-DL tests the WIP touched may conflict if BG-DL's branch edits them; reverting them here avoids that.

## Owner calls

None. Decisions made here: the composer test follows the ComposerShell decision (focus is a fill, not a border; DECISIONS.md line 93); stage.css cert details take whole-px tokens and weight 500; no baseline or allow-list is raised.

## Round 1

Commit 1915df086 on fix/bg-desktop-design (parent fbb759c41, build already merged, 0 behind origin/build).

**Changed**
- Reverted the three BG-DL tests the WIP touched (main/handoff.test.ts, test/r5verify.test.ts, test/seamless.test.ts) to origin/build.
- styles.css: removed the dead `160ms` / `ease-out` var() fallbacks on `.md-anchor`, `.ct-msg-actions`, `.ct-copyprompt`.
- stage.css: `.web-cert` font-size `var(--t-12)`, `.web-cert dt` weight 500 (G-05, G-09). Baseline json untouched.
- Raw `<button>` to `<Button variant="ghost">` (CSS selectors bumped to `.x.ui-btn`, no baseline change): AddressBar chip, BookmarkStar, BookmarksBar (4), ComposerBanners (2), ComposerStash, ImageAnnotator swatch, Markdown thread chip, MessageThumbs, ModelChip fallback link, PlainMarkdown (2 sha buttons), IssuesTab and PullsTab `.pr-main`, PrDetail remove, lib/toast (2), claude-code Files crumbs (2), EntryView `.sysline`, Composer (Attach "+" and Cancel reply). Counts are now at or under every ceiling in uiRatchet.baseline.json.
- GroupBubble: outside press and Escape through `useDismiss` (ui/hooks), the hand-rolled `pointerdown` listener is gone; Enter in the name field and window blur still close it.
- `pr-pop` renamed `pr-peek` and `ss-scope-menu` renamed `ss-scope-body`. Both were only content wrappers inside an existing PopoverTrigger, not popups, so no primitive swap was needed. The frozen list is not edited.
- composerUi.test.ts: the two Attach regexes accept `t('Attach')` / `t('Attach files')` (P131, 8ebcdb55d). Every doesNotMatch is kept.
- The WIP's already-correct edits (design-tokens, design-qa, composer-shell, popover-motion move, ContextRing, grid snaps, .lib-lrow) stay as classified in the findings table.

**Tests and proof** (heavy.sh, node 22.23.5): with the changed source files restored to fbb759c41 and composerUi.test.ts at the parent, these fail: composer "+" Attach, literal durations, raw `<button>`, outside-press listeners, `-pop`/`-menu` classes, G-05, G-09. With the fix all 12 owned names pass (design-tokens, design-qa, uiRatchet, composerUi, native-mac-guards: 74 pass, 0 fail). Tree was restored and is clean.
- tsc web and node configs: clean.
- `pnpm test:scoped --no-e2e`: 67 pass, 0 fail.
- Full desktop unit suite: 2719 tests, 2700 pass, 19 fail. None of the 12 owned names fail. 18 of the 19 are in the baseline (owned elsewhere, BG-DL). The 19th, "5000-line doc converts quickly and round-trips" (mdInplaceRoundtrip.test.ts), is a timing test that failed under the heavy-queue load; re-run alone it passes (24 pass, 0 fail): a load flake, not caused by this change.

**Left out**: the `var(--dur-*, fallback)` style in plugins/*.css and components/*.css (outside the guard); no screenshots taken (the machine was under load level 2 the whole run, Electron/Playwright launches were not admitted); visual check of the converted buttons is by CSS specificity reading only, so reviewers should look at the browser bar, bookmarks bar, toast actions, PR rows and the composer "+" in a real run.

**Decisions**: icon-only variants keep their `aria-label`s; `size="sm"` is dropped where the old rule has the same specificity as `.ui-btn.sm`; no new primitive or ui.tsx change, so docs/ui/REFERENCE.md is not regenerated.

## Round 2

Review BG-DD-1 blocked on a stale base, unverified tests, no screenshots and no proof on the merged tree.

**Merge** (faf8d1f09): merged origin/build (34 commits). Eight conflicts, all resolved keeping both sides:
- stage.css: took build's `.web-cert dt { color: var(--text) }` (build dropped the 600 weight, so G-09 holds without our 500).
- ScopeMenu.tsx, sessions.css, PrDetail.tsx, PrLink.tsx, pulls.css: build independently renamed the content wrappers (`ss-scope-panel`, `pr-hover`); took build's names, kept our `.pr-link.ui-btn` rule and the PrDetail `Button` remove control. Neither class is a `-pop`/`-menu` name.
- ModelChip.tsx: build's `clock()` call with our `Button` fallback link.
- composerUi.test.ts: build's regexes plus our P131 comment.

**Fix** (d2a8d5be4): the merge left `GroupBubble.tsx` importing `useDismiss` twice (TS2300); removed the duplicate. Added `e2e/pr/bg-dd-shots.spec.ts` (captures only when BGDD_SHOTS is set).

**Verified on the merged tree** (heavy.sh, node 22.23.5):
- design-tokens, design-qa, uiRatchet, composerUi, native-mac-guards: 74 pass, 0 fail (the 12 owned names; ratchet ceilings hold).
- `pnpm -C packages/desktop typecheck` (node and web configs): 0 errors after the import fix.
- `pnpm test:scoped --no-e2e`: 67 pass, 0 fail (run before the one-line import fix, which touches no test).
- Failure-without-fix: with Composer.tsx, GroupBubble.tsx, styles.css, stage.css, BookmarksBar.tsx, AddressBar.tsx, lib/toast.tsx, Markdown.tsx, MessageThumbs.tsx and composerUi.test.ts at fbb759c41, 6 fail (composer "+" Attach, literal durations, G-05, G-09, raw button, outside-press); restored with `git checkout HEAD --`, tree clean.

**Screenshots** (Playwright against the built Electron app, fake provider, isolated server): after only, in P/audit-1219/prs/BG-DD-shots/after/: composer-small-dark, composer-large-light, window-small-dark (+ -contrast, -reduced-motion), window-large-light (+ -contrast, -reduced-motion). Opened and checked: small window with Increase Contrast and large light window both lay out correctly, composer "+" is a round button with a focus ring.

**Left out**:
- Before shots: no second build of origin/build was made (the heavy queue admitted jobs 10+ minutes apart); the before state is origin/build, which the review can capture with the same spec.
- Reduce Transparency: Playwright has no emulation for it; not captured.
- The converted address bar, bookmarks bar, toast actions and PR rows are not in the shots (need a seeded browser tab and PR data); still verified by CSS specificity and the ratchet only.
- Full desktop suite not re-run; it runs in the integration check.

## Round 3

Review BG-DD-2 blocked on a duplicate useDismiss in GroupBubble, no screenshots of the converted surfaces, no 760x480 or Reduce Transparency shots, no before shots.

**Fixes**
- GroupBubble.tsx reverted to origin/build (25f30dff3). The round-1 claim "GroupBubble outside press fixed" is withdrawn: build already had `useDismiss`; the file has no diff against build now.
- `e2e/pr/bg-dd-shots.spec.ts` removed from the product tree. The capture specs live in audit-1219/prs/BG-DD-shots/spec/ (bgdd-capture.spec.ts, playwright.bgdd.config.ts); they were run from the worktree and then removed from it.
- Merged origin/build again (25 commits, clean, 2e839e868).

**Screenshots** (Playwright against built Electron, fake provider, throwaway server, window 760x480 dark = the app minimum in window.ts:98, plus 1600x1000 light; "before" = renderer of origin/build, "after" = this branch). Dirs: audit-1219/prs/BG-DD-shots/before/ and /after/, names `<surface>-<project>.png`, projects min-dark, min-dark-nokeys, large-light. Reduce Transparency is the CDP media feature prefers-reduced-transparency plus the glass-solid class main sets (`*-reduce-transparency-*.png`).
Captured (after, and before for the same names): address bar chip and star (address-bar-*), bookmarks bar (bookmarks-bar-large-light; at 760 the chat overlay covers the bar, so only large shows it), error toast with Dismiss (toast-error-with-dismiss-*), composer banner "No model provider" with Connect and dismiss, plus a toast beside it (composer-banner-window / banner-and-toast-window-min-dark-nokeys, with reduce-transparency variant), stash toast, stash button and stash menu (stash-*), reply chip (reply-chip-*, with reduce transparency), message thumbs (message-thumbs-*), image annotator swatches (image-annotator-swatches-*), sysline event line (event-line-sysline-*), commit sha chip in a code session (commit-chip-large-light), code session window and its reduce-transparency variant, Files view window.
**Not captured, and why:** PR list rows and PrDetail remove (the Pull requests panel needs gh data and the plugin enabled on a Bot; no e2e seeds it), Files file-viewer crumbs (the mock reaches the file list, not an open file), thread chip `.md-chip` (the mocked thread link did not parse as a thread link; it rendered as plain text), context ring (62% ring is not drawn in the mocked composer; it shows only in the Details Usage bar), ModelChip fallback link, `.ab-star` edit bubble. The code-session test at 760x480 fails in both before and after at the New tab "Start coding" click (not a regression); it ran at 1600x1000 only. These are still verified only by CSS specificity reading and the ratchet.
Before shots come from the origin/build renderer at the time of capture, which was a few commits newer than this branch's base; the four new build files it pulled in were removed again and the tree was restored (`git status` clean).

**Verified after the final merge** (heavy.sh, node 22.23.5): the 5 owned guard files 74 pass, 0 fail (log qa-tmp/bg-dd/t3.log); `pnpm -C packages/desktop typecheck` exit 0; `pnpm test:scoped --no-e2e` 67 pass, 0 fail. Failure without fix: with BookmarksBar.tsx, lib/toast.tsx and styles.css restored to origin/build, design-tokens and uiRatchet give 3 fail (4px grid, literal durations, raw button); restored with `git checkout HEAD --`, clean.

**Decisions**: the owner-visible changes review 2 listed are stated in the PR body. The microphone button in the shots is the TAB-5 composer control; composerUi's ban is on read-aloud and talk-mode controls and still passes.

## Round 4

Review BG-DD-3 blocked on four items.

**Fixes**
1. Message thumbnails clipped to 28px: `MessageThumbs.tsx` drops `size="sm"` (`.ui-btn.sm` height 28px tied with `.thumb-btn.ui-btn { height: auto }`). Shot after/message-thumbs-large-light.png now shows the picture above the caption.
2. Stash count widened the composer row at 760x480: `ComposerStash.tsx` adds class `cshell-stash`; `composer-shell.css` makes the count a corner badge (absolute, `--t-11`, `--radius-full`, 4px padding) so the button stays the 28px circle. Shot after/stash-toast-window-min-dark.png: row not wider, "2" on the corner.
3. Not-verified surfaces: seeded and captured with audit-1219/prs/BG-DD-shots/spec/bgdd-capture2.spec.ts and playwright.bgdd2.config.ts (mock gh data through a fetch override, mock transcript, mock context). New after shots: pr-rows-*, pr-detail-window-* and pr-detail-remove-* (the `.pr-link` remove x on labels and reviewers, large light shows them), sysline-*, thread-chip-*, context-ring-* (min-dark shows the ring), code-session2-window-large-light, files-crumbs-window-large-light, model-fallback-large-light.
4. Composer placeholder clipped mid-word: a textarea placeholder ignores `text-overflow`, so `ComposerField.tsx` now fits the placeholder to the box (canvas `measureText`, ResizeObserver) and ends with an ellipsis. Wide boxes keep the full text, so the e2e regexes on the placeholder still match. after/banner-and-toast-window-min-dark-nokeys.png shows "Enter q...".

**Tests**: `src/test/bgddLayout.test.ts` (3 tests: no size on the thumb button, stash badge CSS, placeholder fitting). First run of the owned guards after the badge CSS failed G-05 (font-size 10px) and G-13 (radius 7px); fixed with `--t-11` and `--radius-full`, and 4px padding for the grid. Failure proof: with the four source files checked out from parent 2e839e868, bgddLayout.test.ts gives 0 pass, 3 fail (log qa tmp b4fail.log in $TMPDIR); restored with `git checkout HEAD -- src/renderer`, tree clean. With the fix: bgddLayout, design-tokens, design-qa, uiRatchet, composerUi, native-mac-guards = 77 pass, 0 fail. `pnpm -C packages/desktop typecheck` exit 0; `pnpm test:scoped --no-e2e` exit 0 (run before the badge token fix; the token fix touches only CSS values).

**Not captured, honestly**: Files crumbs with an open file (the mock file list opens but the file did not open in the viewer, so the crumb row is not in the shot); the model fallback link is in the large session shot only if the mock session renders it (not confirmed in the picture); the `.ab-star` on and edit bubble (spec runs, the star needs a seeded browser tab; only the round-3 address-bar shots show it); the code-session scenarios at 760x480 (the New tab Start coding click times out in both before and after, as in round 3). The PR rows at 760x480 are shown at row scope (pr-rows-min-dark.png) because the filter column fills the stage.

**Hover and press (review minor)**: the converted controls take the shared `.ui-btn.ghost:hover` and `:active` fills, which tie or beat the package's own earlier hover rules for `.sysline.ui-btn`, thumbnails, `.pr-main`, `.ct-sha`, `.md-chip`, fallback links and the toast dismiss; this is intended (one hover language) and listed in the PR body.

## Round 5

Review main-5 (BG-DD-main5.md), four blocking items.

1. **Merge build.** Merged origin/build twice (24 commits, then 38 more; both clean, head 3465debac). No new build commit touched a converted file except the first merge (Composer, ComposerBanners, ComposerStash, composer-shell.css, ComposerField, MessageThumbs, toast, PrDetail, PullsTab, pulls.css, composerUi.test): clean auto-merge, guards and typecheck green on the merged tree.
2. **Placeholder keeps "Message <name>".** New `components/composer/fitPlaceholder.ts` (pure, takes a width function). `ComposerField` takes `placeholderKeep`; `Composer.tsx` passes `Message <name>`. Only the hint after the name is shortened or dropped; if the name alone is too wide it stays whole and clips. aria-label stays "Message" (specs and screen readers address the box by it); the full text is now always in `aria-description`. Decision: keeping aria-label unchanged because e2e uses getByRole('textbox', {name: 'Message'}).
   - Unit test: bgddLayout.test.ts "fitted placeholder never shortens..." (long 36-char name at about 22 chars of room stays whole; hint cut with ellipsis; wide box returns undefined). Parent proof: with Composer.tsx and ComposerField.tsx at the merge parent 426fe31d2, bgddLayout gives 2 fail, 2 pass; restored, tree clean.
   - e2e, project small-dark (760x480), fixture gives each test its own port, data root and user-data-dir: canvas.spec, genui.spec, fix-bot-midturn-like-claude-code.spec, fix-composer-narrow-placeholder.spec, fix-faster-queue-delivery.spec. First run showed the fitter cuts the busy hint at 760, which midturn read from the placeholder attribute: those assertions now read `aria-description` (7 lines in the spec). Result after the change: canvas, genui, narrow-placeholder pass (33 passed, 2 skipped, 2 failed across genui/midturn/narrow in the second run), midturn 4 of 5 pass. Two failures are not this package: midturn "Enter mid-turn..." (strict mode: "seq done" matches 2 elements) fails the same on an origin/build renderer (checked: build renderer plus unchanged spec, same error); fix-faster-queue-delivery fails at the "Start coding" click (stage.ts:36, ntp-start-coding), known to time out at 760 on build. genui:117 failed once under load and passed on re-run.
3. **Pictures.** Real shots (spec/bgdd-capture2 and capture3, after/): sysline and context ring in bot-chat-window-min-dark / large-light (opened), PR rows and PrDetail with remove chips (pr-rows-window-*, pr-rows-*, pr-detail-*; pr-rows-min-dark.png retaken, no longer empty), a real bookmarked page from a local http server: ab-star-off/ab-star-bubble/ab-star-on-window-* and ab-bubble-* (the star is on, edit bubble open, at both sizes). Probes (harness cannot reach): Files crumbs of an open file (the mock file list does not open the viewer) and the ModelChip fallback link (the chip is not in the layout the mock reaches): probe-crumbs-fallback-*.png and probe-fallback-hover-*.png, exact markup and class names, the repo's view.css and tab.css added verbatim (plugin CSS is lazy and 760x480 cannot open a code tab); computed values in probe-computed-*.json (crumb 13px, padding 0, no border, transparent; fallback link 12px, padding 0, no border).
   - Found while opening the probe: `.ct-fallback-use` text is white on the light theme (styles.css:1256 aliases `--accent-text` to `--accent-fg`). Same on origin/build (the old rule used the same variable), so left alone; reported as an owner item.
   - Found: at 760x480 the PR row title shrinks to "F..." beside the badges and Merge/Close. Same CSS structure on build (`.pr-title` span ellipsis, non-shrinking badges), not caused by the conversion; left alone.
4. **PR body** updated: per-control hover/press table, real shots vs probes.

**Verified** (heavy.sh, node 22.23.5): guards (bgddLayout, design-tokens, design-qa, uiRatchet, composerUi, native-mac-guards) 78 pass, 0 fail (log b5t2.log); `pnpm -C packages/desktop typecheck` exit 0 on 3465debac; test:scoped --no-e2e exit 0.

## Round 6

Review BG-DD-5, three blocking items.

1. **PR row title collapse.** pulls.css: `.pr-title` now `flex-wrap: wrap` (gap s-1 s-2); its first span has `flex: 0 1 auto; min-width: min(12ch, 100%); max-width: 100%` with the existing ellipsis, so the badges wrap under the title instead of squeezing it. Test: bgddLayout.test.ts "PR row title keeps a readable minimum...". Proof: pulls.css at 3465debac gives bgddLayout 4 pass, 1 fail (log /private/tmp/claude-501/b7proof.log); restored, tree clean. Shot: after/pr-rows-window-min-dark.png and pr-rows-min-dark.png show "Fix the toast dismiss overlap" whole with badges on a second line. At 760x480 the filter column leaves the row list only about 90px, so the row meta line is still below the visible list area (layout of the panel, not changed here).
2. **PrDetail chips pictured.** capture2 spec now scrolls to Labels and Reviewers and shoots the whole window: after/pr-detail-labels-window-{min-dark,large-light}.png and pr-detail-reviewers-window-{min-dark,large-light}.png (opened: "bug x", "ui x", "reviewer-one x" chips fit, no clipping).
3. **e2e at small-dark** (fixtures give each test its own port, data root and user-data-dir; heavy.sh HEAVY_SLOTS=2), canvas, genui, fix-bot-midturn, fix-composer-narrow-placeholder, fix-faster-queue-delivery: 35 passed, 2 skipped, 6 failed (log /private/tmp/claude-501/b7e2e.log). Failures are the same two already recorded as failing on origin/build: midturn "Enter mid-turn" ("seq done" strict mode) and the five fix-faster-queue-delivery steering tests ("Start coding" click at 760).

**Verified:** guards 79 pass, 0 fail (b7t.log); desktop typecheck exit 0; test:scoped --no-e2e 72 pass, 0 fail.
