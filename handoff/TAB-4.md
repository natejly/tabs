# TAB-4 handoff (round 4, feat/tab-4-engine-editors, product change in d974f941a, then merge of origin/build; see git log for the head)

Spec and rounds: audit-1219/qa/fix-TAB-4.md. PR body: audit-1219/prs/TAB-4.md. Shots: audit-1219/shots/TAB-4/ (900x600 ghost-*, composer-*; 760x480 ghost-wrap2-* and composer-ghost3-running-*-760x480, dark and light).

## Code (D = packages/desktop/src, R = D/renderer/src)
- Host: R/plugins/docs/FileEditor.tsx and R/components/composer/RichField.tsx (slot first; RichField consults R/lib/fieldKeyClaim.ts before the host onKeyDown); R/api.ts `req(..., opts)`.
- Plugin R/plugins/inline-complete/: engine.ts, client.ts, cm.ts, ghostState.ts, ghostClip.ts (round 4), settings.ts, words.ts, ghost.css, index.ts.
- Tests: D/test/inlineComplete*.test.ts (incl. inlineCompleteClip), pluginModules.test.ts; e2e/fakeComplete.ts, e2e/pr/tab-1-markdown-editor.spec.ts (7 tests).

## Round 4
- Review 3 blocker (composer ghost clipped at 760x480): `clipGhost` (ghostClip.ts) is called from a keyed `view.requestMeasure` in cm.ts `update`. It restores each ghost piece to its full text (WeakMap), truncates the first piece crossing min(scroller bottom, innerHeight) with an ellipsis, hides the rest. Draw-only.
- e2e composer test asserts no ghost piece ends below `.cm-scroller` at 760x480.
- Proof: cm.ts from parent -> composer e2e fails (Expected 0, Received 1); log scratchpad/t4r4-proof.log.
- Results: unit clip+cm 10 pass; typecheck ok; small-dark 7 pass (one first-run flake at the "Working" wait, logs t4r4-small-dark.log then t4r4-dark2.log), small-light 7 pass; scoped desktop 55/0; scoped server had 1 failure in plugins/inline-complete/strategy.test.ts (TAB-3 server, JSON parse of a request body in the test's own http client, log t4r4-scoped.log); rerun alone: log t4r4-strat.log.
- Merged origin/build (55 commits, clean).

## Commands (node PATH export first; via heavy.sh, HEAVY_SLOTS=2)
- `sh .../heavy.sh pnpm exec electron-vite build` in packages/desktop (needed after any renderer change; e2e runs out/). After a failure proof, rebuild before the next e2e.
- `BOATHOUSE_NO_FOCUS=1 BOATHOUSE_FAKE_PROVIDER=1 sh .../heavy.sh pnpm exec playwright test -c e2e/playwright.config.ts e2e/pr/tab-1-markdown-editor.spec.ts --project small-dark` (and small-light). Shots land in packages/desktop/test-results/screenshots/TAB-4/ and are wiped per run: copy them out.

## Left
- Minor review items (product code): sanitize first non-empty line with lines=one; paused answer with past `until` retry; programmatic doc changes call engine.changed(); undo of accept re-shows cached ghost; `}onPasteCapture=` spacing; source-text host-order tests; toDOM reads padding once.
- Clipped ghost shows no ellipsis when the cut falls between pieces.
- IME real composition; Liquid Glass; 23 unrelated desktop unit failures on the old base.

## Pitfalls
- In zsh a `H="env X=1 sh ..."` variable does not word-split. Check the build log exit.
- heavy.sh waits 5 to 25 minutes at pressure level 2; use background.
- The held-turn composer test can miss the "Working" status once under load (re-run passes).
- A dirty file blocks page.reload: the spec saves in afterEach. Markdown opens in Preview; the editor is behind the Source radio.
