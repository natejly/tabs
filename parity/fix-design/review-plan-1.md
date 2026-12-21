# Parity plan review plan 1
Verdict: changes.

Reviewed at bf76608f6 from git objects only. I ran waves.mjs (155 packages, 15 waves, 137 gated; same output as PLAN.md) and plancov.mjs (0 rows and 0 change items not covered). I also checked by script that every package listing a composerParts, webtab or webparts file waits on or follows its precursor, that no package shares a hard file with another in the same wave, and that no waitsFor points at a package in the same or a later wave. All three checks were clean.

## Blocking

1. Settings registry is not soft: a hard-coded count in an existing test.
   - `packages/protocol/src/settings-registry.test.ts` lines 67 and 68 assert `SETTINGS_REGISTRY.length` equals 356 and the non-dev count equals 288. Each line has a long history comment that every row-adding package rewrote.
   - Thirteen packages add rows (PGR-13, PCO-17, PCO-22, PRS-5, 7, 8, 9, 10, 11, 14, 15, PAT-15, PCB-9). Each must change those same two lines, so any two of them conflict however well the rows are placed.
   - The e2e snapshot `packages/desktop/e2e/pr/settings-registry.snapshot.json` and `desktop/src/test/settingsRegistry.test.ts` (template matching, ios list) are also touched.
   - Only 3 sections name these files (PCB, PGR-13, and the PRS-T2 hold). None of the 13 plan.json `files` lists has them.
   - Fix: make the count assertion non-conflicting before the wave (a precursor that replaces the two literal counts with a derived check, or a rule that the main session bumps the counts once at merge). Either way, list the test files in each package, or mark the registry hard and serialise the 13 packages.

2. New settings keys need three shared edits, and most packages list none of them.
   - A new setting needs the `Settings` interface (`protocol/src/index.ts` near line 358), the defaults object (near line 776), and the zod schema in `packages/server/src/settings.ts` (near line 171).
   - Only PCO-2 and PBS-11 list `protocol/index.ts`. Only PCO-15, PCO-22 and PRS-7 list `server/src/settings.ts`. Yet PCO-22 (suggest-next-prompt global setting), PCO-15, PCO-17, PRS-7, PRS-10, PRS-11, PRS-14, PCB-9 and others add keys.
   - The soft-file note forbids shared type edits in `index.ts`, but adding an interface field is one, and neighbouring added lines in the interface and defaults conflict.
   - Fix: add a rule and a precursor-style hook: new settings keys go through a new protocol file plus one generic extension point, or list the three files in every package that adds a key and treat them as hard.

3. Precursor order is not behaviour-preserving as written.
   - All three precursors say `index.ts` loads every file in the folder with `import.meta.glob`. A glob loads in alphabetical order, but PRC-2 itself says hook order is behaviour. The module names (keys, menu, find, fullscreen, errors, siteinfo, loading, linkbubble, zoom) are not in the original effect order. The same applies to the listener order in PRC-3 and the hook composition order in PRC-1.
   - The tests do not prove order. PRC-2 checks an "effect order list exported by index.ts", which is a declared list, not the order the component runs. PRC-1 and PRC-3 characterise only pure helpers and the install list.
   - Fix: the precursor must keep an explicit ordered list in `index.ts` (new modules append at a named slot), and the test must record the actual order of effect and listener registration before and after the move, for example a render harness that logs hook order, and webContents listener names in registration order.
   - Also require a check that every cleanup function survives the move.

4. `components/Composer.tsx` (728 lines, 7 packages) has no precursor, and PLAN.md rule 9 and the "kept hard" line point at the wrong file.
   - PRC-1 splits only `claude-code/tab/Composer.tsx` (392 lines). No package lists that file. PCO-22, 6, 8, 11, 13, 14 and 20 list the general `components/Composer.tsx`.
   - Rule 9 ("work in composerParts, not in Composer.tsx") and the "Composer.tsx (until PRC-1)" hard line read as covering the 728-line file, which stays unsplit.
   - After PRC-1, packages that add a module under `composerParts/` still have to wire it into `tab/Composer.tsx` (a hook must be called by the component), but that file is in no `files` list. The wave tool cannot see this collision.
   - Fix: state which Composer each rule covers. Either add a precursor for `components/Composer.tsx` (it also has files with 6 or more packages in the list below) or serialise PCO-22, 6, 8, 11, 13, 14 and 20 and say so. Add `tab/Composer.tsx`, `WebTab.tsx` and `main/web.ts` to the `files` of every package that must wire a new module, or make the glob index a real registry so no wiring edit is needed.

5. PRS-9's section still contains the work that moved to PAT-15 (double-build risk).
   - `remote-settings.md` lines 259 to 282: the header says the scope chain and default permissions moved, but "Covers" still lists settings-misc-03.
   - "Sub-items (all build)" still lists 03a, 03b, 03c (scope selector, chain order, repo-file layer) and 26b (default permissions). The Files line still lists `projectDefaults.ts`, `ProjectDefaults.tsx` and `P/index.ts`.
   - The tests still name "chain resolves project, environment, repo file" and "default permissions is in the key list". waitsFor still lists MOS-8, which PLAN.md says was removed everywhere.
   - plan.json (files and waitsFor) is correct. A fix agent reading the section will build the scope chain a second time on top of PAT-15.
   - Fix: rewrite the section so sub-items, Files, Tests and waitsFor match plan.json. Grep every group file for stale waitsFor lines that mention MOS ids (remote-settings.md lines 155, 209, 255, 282, 303 and 326 do).

6. The rules block in PLAN.md lacks the test isolation and merge rules past rounds needed.
   - The repo CLAUDE.md requires each package's tests and dev runs to use its own `PORT`, its own `BOATHOUSE_DATA_ROOT` and `--user-data-dir`, a per-package TMPDIR, and never port 4000 or `~/.boathouse` or `~/.grokbot-clone`. None of this is in rules F.
   - Missing too: merge `origin/build` into the branch before review and before the final test run; run `pnpm test:scoped` and add the package's `e2e/pr/` spec for UI work; never run `pnpm package`; never push to `main` or `build`; a check that all 10 locale files (de, es, fr, ja, ko, pl, pt-BR, ru, sv, zh-Hans) carry the same key set. Rule 3 only says "10 locales".
   - No reference to the RULES.md safety rules (no heredocs, tool guard) either.
   - Fix: add these as rules 10 to 15.

## Non-blocking

- Files with 6 or more packages and no precursor, besides the Composer item above: `toprail.css` (10), `browserstrip.css` (9), `NewTabCoding.tsx` (7), `BrowserStrip.tsx` (7), `main/window.ts` (7), `git.ts` (6), `runner.ts` (6), `SettingsVoice.tsx` (6), `webGuard.ts` (6), `Stage.tsx` (6), `addressbar.css` (6). The CSS and runner.ts declines have reasons. For `BrowserStrip.tsx`, `window.ts`, `NewTabCoding.tsx`, `SettingsVoice.tsx` and `webGuard.ts` a mechanical split looks possible and none is argued. They are serialised by the tool, which is why the tail is 15 waves. Worth a note in PLAN.md saying why not.
- PRC-1 creates empty placeholder modules for areas with no code yet. That is harmless, but "an area with no code yet gets an empty module" means PRC-1 writes files six later packages edit. State that they remain hard files (they do in plan.json).
- PCV-T1b asserts chrome-visual-016 (flare radius). The row note says the code has 10 and Chrome has 12. A test package that finds this must build the radius change and name it, per rule 4. Make sure the package section says so, and that it does not just assert the current 10.
- chrome-behavior-018 is in alreadyFixed and also owned by PCB-T1 (red test). Consistent, but the alreadyFixed note should name PCB-T1.
- PAT-10 (move to roomy computer, remote-devices-23) reads the load data that PRS-3 (computer_load) adds, and they share `machines.ts` and `balance.ts`. They are ordered by the hard-file overlap only. Add a logical wait on PRS-3 so a later file-list change does not break it.
- Spot-check of 15 random rows (threads-projects-56, settings-misc-51, settings-misc-52, threads-projects-25, chrome-visual-015, -016, -032, composer-chat-32, browser-preview-21, desktop-shell-23, -03, chrome-behavior-018, -020, -064, automation-24): each is claimed by a package whose title and test or build scope match the row's missing part. No mismatches found.
- Coverage: 16 keys are covered only by a non-package list (alreadyFixed, notApplicable and so on). All 16 have reasons in plan.json.
