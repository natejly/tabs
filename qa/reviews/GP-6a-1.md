# GP-6a review 1 (feat/gp-6a-quiet-coding, a3048cd05)
Verdict: changes.

## Closed items
- Base: 0 commits behind origin/build; `git merge-tree --write-tree origin/build HEAD` is clean. (The diff against build still carries the stacked GP-2 / QF-E2 commits; GP-2 is not in build yet. Merge order matters.)
- Finding 2/3 (botHas, one rule): NewTabPage.tsx and OpenBox.tsx read `botHas(owner,'computer',true)` and `useCodingRows`. The core seam (lib/codingRows.ts) is a glob and names no plugin. No family name in openBox.ts, botPlugins.ts or appsList.ts.
- Finding 5 (three triggers) and the 10 s cache: pure model in inUseModel.ts, read through; codingInUse.test.ts passes.
- Finding 7 (`AppRow.optIn`): set generically in apps.ts `row()`. Proof: with apps.ts and palette.ts at parent 38094bbb0, `src/plugins/optin.test.ts` gives 11 pass, 1 fail (log r1-pf-opt.log); ccPalette.test.ts gives 0 pass, 2 fail (r1-pf-pal.log). Restored with `git checkout HEAD --`; git status clean.
- Typecheck, run by me: desktop tsconfig.web.json, server, protocol all exit 0 (r1-done.log).
- `pnpm test:scoped --no-e2e` from the worktree root: exit 0 (r1-scoped.log).
- Chord path: probe on the seeded roster showed ⌘⇧C opens the Sessions panel and the start box (`sessions-panel` and `ncs` both present).

## Blocking items
1. **The ⌘K row "Start a coding session…" is not found by its own title.**
   - Repro: probe at small-dark (the spec's own flow). Open ⌘K, type `Start a coding session` (the exact label, without the ellipsis). Rows: `Start a task` first, then `Ask Throwaway: Start a coding session`. `cc-start` is absent. Typing `coding` does list it, third (`Start a coding session…`, after `Coding` and `Template: Coding`).
   - Effect: on a fresh root, whose only entry is this row, Enter runs another row and no Coding pane opens. The new e2e spec `e2e/pr/feat-gp-6a-quiet-coding.spec.ts` test 1 fails at line 51 (`sessions-panel` not found). Run by me on small-dark and large-light: 2 failed, 2 passed (r1-e2e.log; test 2 passes).
   - Fix direction: find out why the palette filter drops the row for the full phrase. Probably the `…` in the label or the keyword/score logic. Make the label match, and rank it above `Start a task` and the Ask row for that query. Fix the spec so it asserts on the row (`cc-start`) it presses Enter on, not on a text that the Ask row also contains (line 49 passes on the wrong row).
2. **Not verified: after screenshots and the handoff's own admission.** The fixer never ran the e2e spec, and the PR body has no before or after pictures. The surface is UI (New tab rows, ⌘K). The smallest window (900x600) and large were not captured in any shot by the package. The failing spec above is the evidence that the unrun spec was wrong. Re-run it green at small and large before pass. Add shots of the quiet New tab, and of ⌘K showing the new row, at 900x600.
3. **Spec deviation not recorded as a PR-body behaviour note (scope).** The e2e fixtures.ts seeds every Bot with claude-code, instead of the spec's `markCodingInUse` calls. This is defensible and assertions are untouched, but all 13 specs of finding 8 now run in the "coding in use" state, so none exercises the quiet state. The new spec is the only guard. Fine once it passes. State this in prs/GP-6a.md.

## Minor
- `inUseCache` is never cleared: a project or session created in this window does not show the rows on a New tab opened within 10 s. The handoff records it as a decision; consider `inUseCache.clear()` when a session starts or a project is added.
- `useCodingRows` hook list is module-level, fine. The in-use read is a per-mount fetch; OpenBox mounts it per open, so cost is one cached request.
- Palette label is untranslated like its neighbours (checked: palette labels are not passed to t()).

## Commands
- Typecheck, scoped: `HEAVY_SLOTS=3 sh heavy.sh pnpm -C packages/{desktop,server,protocol} exec tsc --noEmit` and `pnpm test:scoped --no-e2e` (script /private/tmp/claude-501/s/466517303421/scratchpad/r1.sh; logs r1-tcd/tcs/tcp/scoped).
- E2E: electron-vite build (exit 0), then playwright for the new spec at small-dark and large-light (r1e.sh, r1-e2e.log).
- Probes: temporary spec e2e/pr/zz-probe-gp6a.spec.ts (rows for three queries, chord); deleted. Tree is clean at a3048cd05.
