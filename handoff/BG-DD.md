# BG-DD handoff (round 6 + merge round, fix/bg-desktop-design, pushed head 0c97019ee; fix commit e9162a466)

## Merge round 2026-12-21 (no QA, owner instruction): merged origin/build acd7a00bc, head 0c97019ee
- Conflicts and resolution (NM-S1 tokens kept, BG-DD layout/ui-btn selectors kept):
  - bookmarksbar.css: .bmbar-btn.ui-btn with var(--t-12); .ab-star.ui-btn:disabled takes build's `color: var(--label-3)` instead of opacity .35.
  - tab.css: .ct-sha.ui-btn kept; its focus-visible rule dropped as build did (global focus ring).
  - styles.css (13 hunks): toast/sysline/reply-chip/ctx-btn/md-chip/img-annot-swatch keep BG-DD ui-btn selectors with build tokens (--t-*, --hairline, --label-2). xl-*, md-cite taken from build. pptx-exact and docx-pdf: build's --white plus BG-DD's var(--ease-out). .lib-lrow:has([aria-selected='true']) keeps BG-DD's no-focus-needed selector but uses build's neutral var(--fill-2) (was accent-soft); drop-over uses build's 3px outline. This is a judgement call: the PR body's "accent-soft fill" note is now fill-2.
  - design-qa.test.ts: both sides were identical apart from a comment; kept build's. design-tokens.test.ts: kept build's composer assertions, added BG-DD's no-border-color-on-focus-within assertion (with `const shell`). No assertion dropped.
- Checks: git grep for conflict markers = none; `node scripts/nm-s1-sweep.mjs --check` = 0 file(s) would change; `pnpm ui:ref` left REFERENCE.md unchanged; `heavy.sh pnpm -C packages/desktop typecheck` rc=0 (/private/tmp/claude-501/bgdd-tc.log); git diff --check origin/build HEAD clean. No tests, e2e or review run.
- Left: design-qa/design-tokens/selectedRows tests not run after the merge.

## State
- Round 6 closed review BG-DD-5: `.pr-title` wraps and its first span has min-width min(12ch,100%) (pulls.css); test in bgddLayout.test.ts; shots retaken (pr-rows-*), new pr-detail-labels-window-* and pr-detail-reviewers-window-* at both sizes; e2e small-dark recorded.
- Earlier rounds: thumb button without size sm, stash corner badge, placeholder fitting (fitPlaceholder.ts, aria-description), converted raw buttons (spec Rounds 1-5).

## Verified (node 22.23.5, heavy.sh)
- Guards in packages/desktop: `tsx --tsconfig tsconfig.web.json --test --test-timeout=120000 src/test/bgddLayout.test.ts design-tokens design-qa uiRatchet composerUi native-mac-guards` = 79 pass, 0 fail (/private/tmp/claude-501/b7t.log).
- Failure proof: pulls.css at 3465debac gives bgddLayout 4 pass, 1 fail (b7proof.log).
- `pnpm -C packages/desktop typecheck` exit 0; `pnpm test:scoped --no-e2e` 72 pass (b7tc.log, b7sc.log).
- e2e: `playwright test -c e2e/playwright.config.ts --project small-dark --workers 1 e2e/canvas.spec.ts e2e/genui.spec.ts e2e/pr/fix-bot-midturn-like-claude-code.spec.ts e2e/pr/fix-composer-narrow-placeholder.spec.ts e2e/pr/fix-faster-queue-delivery.spec.ts` = 35 pass, 2 skipped, 6 fail (b7e2e.log): midturn "Enter mid-turn" (seq done strict mode) and 5 fix-faster-queue-delivery tests ("Start coding" click at 760); same on origin/build.

## Screenshots
- Scripts: scratchpad shots6.sh (build + capture2) and shots7.sh (capture2 -g "pull requests" + e2e). Specs in audit-1219/prs/BG-DD-shots/spec/. Copy specs into packages/desktop/e2e/pr and e2e/, run, remove copies, check git status. Use TMPDIR=/private/tmp/claude-501 and run scripts with Bash run_in_background directly (a trailing & inside the command is killed on return).

## Left and pitfalls
- At 760x480 the PR filter column leaves about 90px for the row list, so a row's meta line stays below the fold; panel layout, not changed.
- Not this package: `.ct-fallback-use` white on light (styles.css:1256), stash toast truncation.
- heavy.sh queues ran 10-20 minutes. The e2e uses out/ (last electron-vite build), not src.
