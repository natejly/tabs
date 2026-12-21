# GP-5 after-r6 shots (head 354a3c65f: origin/build 05f2bb194 + NM-S1 eda13ce37 + GP-5 round 6)

Shots come from the e2e harness (Electron window of its own throwaway server, fake provider), not from the owner's app. Device scale 2x. large = 1600x1000, s760 = 760x480 (window minimum). Names: `<surface>__<size>-<theme>__<variant>[__crop].png`.
Probe data (not real): the session header carries a linked PR "PR #1234 open, checks failed", `12 pages`, a 76-character title and the machine label "Nates-MacBook-Pro-645.local" (page.route rewrites the session JSON). Increase Contrast and Reduce Transparency are set by emulated media plus the html classes main would set.

## Layout at 760x480 (records__s760-*.json, keys `*:cropCssWidth`)
- Every variant is shot in the same 760x480 window. Glass on, Increase Contrast and Reduce Transparency give a 488 css px panel (976 px crops).
- Glass off gives a 668 css px panel (1336 px crops) at the same window: the app's own layout, a wider panel without the glass rail. This is not a GP-5 choice. To compare the minimum case as well, `session-header__s760-{dark,light}__glass-off__panel488__crop.png` and `coding-pane__s760-*__glass-off__panel488__crop.png` pin the panel to 488 px (probe: inline width on the stage panel; `probe488Width` 488 in the records).

## Round 6 fixes visible here
- Machine label: in the 488 px glass-off crop the name sits whole on its own line with the "Open in VS Code" button; with a longer label it takes an ellipsis (e2e envCut check, label of 250 characters).
- Details panel, Pull requests: `details-prs__large-{dark,light}__glass-on__crop.png`: the linked PR's label, state, Watch and Unlink wrap on their own lines above the Link field; nothing overlaps.
- The word "Mac" after the machine name in the glass-off 668 px crop is the platform hint (`.hint`), not a cut label.

All other files repeat the round 5 set (header crops and full windows in 4 variants, light and dark, both sizes; coding pane crops).
