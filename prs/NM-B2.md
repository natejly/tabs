# NM-B2: selection and drag, motion, spinner and progress

Branch `feat/native-mac-nm-b2`, stacked on `feat/native-mac-nm-s2` plus `feat/native-mac-nm-s1` (round 5; S2 did not contain it) and origin/build `64e5c75a4`. Neither S1 nor S2 is in build yet: merge them first. Rows NM-011, NM-014, NM-015 (round 1 is partial, see "Not done").

## What changed and why
- **NM-011.** `html` is `user-select: none`; `img, a, svg` have `-webkit-user-drag: none`; `[draggable='true']` and `.selectable img` opt back in; one opt-in list (messages, markdown, tool output, code, fields, diffs, terminals, documents, `.selectable`) selects text with the I-beam. Labels, titles and banners no longer select.
- **NM-014.** `--spring-bouncy` aliases `--spring-snappy` (no overshoot on chrome; only the avatar sheet names it); `--dur-spring` 250 ms. Idle character loops (blinks, rowing, drifting waves, shimmer sweep) run only under `html[data-ambient]`. New setting Appearance > Character motion (`ambientMotion`, off by default).
- **NM-015.** One spoke spinner (12 spokes, `steps(12)`) for all six ring sites. New `ui/Progress.tsx` (6 px capsule, accent fill, barber-pole when indeterminate) replaces the hand-built bars and native `<progress>` in eight components. `Skeleton` now shows nothing for 400 ms and then the spinner; all skeleton CSS is gone.

## Finding ids
NM-011 (C-24, X-03, X-04), NM-014 (X-08, X-09, S-31), NM-015 (C-18, X-10, B-05).

## Tests, and proof they fail without the fix
- `packages/desktop/src/test/nm-b2.test.ts` (4 tests) and `native-mac-guards.test.ts` (G-11 and G-21 baselines now empty, G-12 73 to 40 with an allowlist). Run: `pnpm exec tsx --tsconfig tsconfig.web.json --test src/test/nm-b2.test.ts src/test/native-mac-guards.test.ts src/test/uiReference.test.ts` in `packages/desktop`: 32 pass, 0 fail.
- The failure proof is in the spec (NM-B2 Round 1) and the handoff note.

## Behaviour the owner will notice
- Text in labels, headings and banners cannot be selected any more; message text, code, fields and documents still can.
- The app is still when idle: Bots stop blinking and rowing unless Appearance > Character motion is on. Working Bots still move.
- Spinners are spoke spinners; progress bars are 6 px capsules; loading areas show nothing, then a spinner after 400 ms (no grey placeholder bars).

## Not done (next round)
Remaining bars (CcDetails, BotComputer, ChromeImportSheet, GenUi), the 134 `Skeleton` references, width/height transitions, capture probes and the before/after screenshots. Details in the spec.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
