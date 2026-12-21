# LG-TABS review 5 (feat/lg-tabs, 09e706da2)
Verdict: pass.

## Claims
Round 5 claims: guard by construction (liquidTabsOff), `.bs-ug > .bs-tab.on` pill fix, 4px grid margin (8px), surfaces e2e with shots (browser, group, bubble, Bot editor, Office sheet, Terminal, sheet probe), glass-off poll fix. Review 4 blockers: no shots for other strips/states, no shots on the merged tree.

## Closed items
- Review 4 blocker 1 (other strips and states unshot): after-r5/lg-tabs-surfaces has browser-loading-audio, browser-focus, tab-group, group-bubble (menu over strip), bot-editor-sections, office-sheet-tabs, sheet-tabs-probe, terminal-tabs, each in glass, reduce-transparency, increase-contrast, solid, light and dark. Not shot and stated in MANIFEST: split pair `.bs-group`, real SheetView (identical-markup probe used). Accepted.
- Review 4 blocker 2 (shots on merged tree): after-r5 shots exist, with a 760x480 set in glass, Reduce Transparency, Increase Contrast, and a keyboard-focus shot.
- Opened shots (small x6, large x2, tab-group x3, group-bubble x2, browser-focus, loading-audio x2, bot-editor, terminal, office sheet, native browser/narrow/stage-details): no text clipped by the strip edge, nothing overruns its neighbour, selected tab visible in every variant (Reduce Transparency keyline, Increase Contrast 3px outline, focus ring), group pill now raised. Only the small-window tooltip over the omnibox (pre-existing popover) and tab-title fade under the close button in the narrow native shot (pre-existing truncation).
- Unit: liquidTabs + liquidTabsOff, 12 of 12 pass (my run, heavy.sh).
- Fails without fix: with liquid-tabs.css from 4d302b16a, 11 pass 1 fail ("the selected tab of one of your own tab groups (.bs-ug > .bs-tab.on) is a raised glass pill too"); HEAD restored, git status clean.
- Guard by construction: every selector in liquid-tabs.css is html.glass-scoped (parser test with @media and negative cases), imported once (main.tsx). Read the whole CSS: no unscoped rule, no blur, no app-region, no container-type.
- Typecheck `tsc --noEmit -p tsconfig.web.json` via heavy.sh: exit 0.
- `pnpm test:scoped --no-e2e` (finished): 66 tests, 62 pass, 4 fail: 4px grid (`margin-bottom: 6px`, not in liquid-tabs.css), durations, composer, status shimmer. Same four on build per reviews 3 and 4.
- Scope: diff vs build is the CSS, one import, one design-tokens list entry, 2 unit tests, 4 e2e specs. No other styling files touched.

## Blocking items
None.

## Minor items
- Branch is 24 commits behind origin/build; `git merge-tree --write-tree` is clean (tree sha only). Main session should merge build before the PR; only openbot.css and tabKeep.test.ts of the new commits are near this surface.
- e2e not re-run by me this round (heavy.sh pressure level 2 stalled jobs; unit, tsc and scoped took about 30 minutes). Shots were opened and the earlier round-4 e2e passed; the css change this round is limited to `.bs-ug` and margin.
- Four design-tokens failures exist on build.

## Commands
- git fetch origin; rev-list HEAD..origin/build = 24; merge-tree clean.
- heavy.sh tsx --test liquidTabs liquidTabsOff: 12 pass (scratchpad r5-unit.log).
- same on old CSS: 11 pass 1 fail (r5-proof.log); restored.
- heavy.sh tsc web: exit 0 (r5-tsc.log).
- heavy.sh pnpm test:scoped --no-e2e: 62/4 (r5-scoped.log).
- Worktree git status clean; no commit or push.
