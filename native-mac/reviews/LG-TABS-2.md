# LG-TABS review 2 (feat/lg-tabs, dee699318f12e4edb201cd28a9eb6cd1132ddf52)
Verdict: changes.

## Claims and review 1 blockers
Review 1 blockers: (1) no shots, (2) no e2e behaviour proof, (3) weak off-mode guard, (4) typecheck and suite not run, (5) proof tests fail without fix.

## Base
- git fetch origin; HEAD..origin/build = 0 commits behind; `git merge-tree --write-tree --name-only origin/build HEAD` is clean (printed only a tree sha). Fine.
- Diff vs build: liquid-tabs.css (75 lines), main.tsx import, design-tokens.test.ts (glassFiles), liquidTabs.test.ts, liquidTabsOff.test.ts, e2e/pr/feat-lg-tabs.spec.ts, fix-browser-theme-active-tab.spec.ts (glass branch). No scope creep. CSS read in full: every selector `html.glass`, no blur, no app-region, no container-type, rim `::after` is inset:0.

## Closed items
- Blocker 3 (off-mode guard): `liquidTabsOff.test.ts` exists; `liquidTabs.test.ts` + `liquidTabsOff.test.ts` pass in my scoped run (ok 31, ok 38 in /private/tmp/claude-501/lgt2-scoped.log).
- Blocker 2 partly: the e2e spec is written and covers the planned cases (by reading); I did not run it (see below).
- Minor from review 1 (focus ring over contrast outline): CSS now has `:focus-visible` variants for hi-contrast and prefers-contrast. Closed by reading.
- PR body exists at shots/LG-TABS/PR-BODY.md and states the behaviour change (pill, no separators, weight 500).

## Blocking items
1. **Not verified: typecheck.** `heavy.sh pnpm -C packages/desktop exec tsc --noEmit -p tsconfig.web.json` was never admitted in about 25 minutes ("cap reached, 6 slots busy" / "pressure not normal"). The node tsconfig was not run either. Never passing on a check I did not see finish. Fix direction: re-run when the machine is quiet.
2. **Not verified: the e2e spec and the existing browser e2e specs.** feat-lg-tabs.spec.ts, fix-browser-theme-active-tab and the seven existing strip specs were not run by me (no Playwright slot, same saturation). The fixer says six existing specs already fail in this environment with and without the CSS, which means LGT-3 (drag, close, overflow under glass) rests only on feat-lg-tabs.spec.ts, which I could not run. Also not verified: the "fails without the import" proof for that spec.
3. **Not verified: shots do not cover the smallest window or the other strips.**
   - Smallest window allowed is 760x480 (`src/main/window.ts:98`). The narrow shots are 900x600 CSS px (1800x1200), so the smallest size is missing. With three tabs, "Harbor Note" and "Docs: gettin" are already clipped at 900 wide; the 760 case, the new-tab and overflow chevron, and pinned/loading/audio tabs are not shown.
   - Missing surfaces the spec requires: coding Terminal tabs (capture failed, `after/_failed`), Bot editor sections, sheet tabs, Office sheet tabs (no shot at all). Those are rules in the CSS (`.ui-tab`, `.xl-tab`) with no visual evidence.
   - Reduce Transparency and Increase Contrast exist for glass-dark browser only, not glass-light and not stage tabs. In `after-reduce-transparency/browser__glass-dark.png` the selected "Pricing" tab is barely distinguishable from the strip (opaque --surface-2 on a near-identical dark ground, no outline). Selected state under Reduce Transparency depends on a very small fill difference; consider a keyline outline there.
   - Increase Contrast shot is a page screenshot, not the native window capture, and has no sidebar vibrancy context.
   - No shot of a group, a pinned tab, a loading tab, or a tab with the audio badge, and no shot of a banner state.
4. **Not verified: added tests fail without the fix.** I could not get a heavy.sh slot for my own run with the CSS moved away. By reading, `liquidTabs.test.ts` fails when the file is missing (it reads it); `liquidTabsOff.test.ts` passes both ways by design.

## Observations on the shots I did open (all after shots: browser dark/light, narrow dark/light, tab-menu light, stage-details dark, reduce-transparency, increase-contrast)
- Large browser glass-dark and glass-light: pill, new-tab circle and chevron are inside the strip, no clipping, no overlap. The dark selected pill is subtle (rim and keyline hardly show on the dark strip). Acceptable but weak.
- Narrow dark: the first tab ("Harbor Note") shows a pill-like wash with a filled close circle next to the selected "Pricing" pill; it looks like two selected tabs. Probably hover left by the capture; not proved. A hover wash that looks like selection is worth fixing or explaining.
- Tab-menu light: the hover card ("Harbor Notes ... In your bro...") overlaps the omnibox with truncated text; that is a pre-existing popover (same in `before/`), not this package.

## Minor items
- `margin-bottom: 7px` on the active pill is off the 4px grid, but toprail.css already uses 7px for `.bs-sep`, and design-tokens "4px grid" fails first on an unrelated `margin-bottom: 6px`, so it is masked. When that is fixed the 7px will show up.
- Scoped suite: 4 failures in design-tokens.test.ts (4px grid `margin-bottom: 6px`, durations `entry-leave 240ms`, composer, status shimmer). None names liquid-tabs.css; the spec records these as build failures. I did not run them on a clean build checkout.
- PR body says glass-off is guarded "by hash" and lists the e2e as passing; I could not confirm.

## Commands run
- `git fetch origin`; `git rev-list --count HEAD..origin/build` = 0; `git merge-tree --write-tree --name-only origin/build HEAD` clean.
- `HEAVY_SLOTS=3 heavy.sh pnpm test:scoped --no-e2e` (design-tokens, liquidTabs, liquidTabsOff, main tests): 62 tests, 58 pass, 4 fail (the four design-tokens failures above); liquidTabs and liquidTabsOff pass.
- `HEAVY_SLOTS=3 heavy.sh pnpm -C packages/desktop exec tsc --noEmit -p tsconfig.web.json`: never admitted (about 25 minutes), no result.
- Read every after shot listed above with the Read tool. No probe files written; git status unchanged.
