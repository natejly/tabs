NM-S1: CSS value sweep (type scale, colours, hairlines, dims)

Branch `feat/native-mac-nm-s1`, stacked on NM-A2, NM-D1 and build. Rows: NM-002, NM-007 (items 3 and 4), NM-062.

## Summary

- The sweep is a reproducible codemod, `scripts/nm-s1-sweep.mjs`. After any merge that brings CSS, run `node scripts/nm-s1-sweep.mjs` instead of hand-merging (`--check` only reports). A test asserts the tree is already swept.
- NM-002 type: `--fs-*` and px/em sizes become `--t-*`; no weight 700; 600 only on titles, headers, strong/b and the selected row; buttons regular; tracking and uppercase removed.
- NM-007 colour: every literal colour in a declaration is a named token (`tokens-art.css`, `lib/artColors.ts`) or `color-mix` over one.
- NM-062: 1 px borders and rings use `var(--hairline)`; opacity dims become label colours or `--fill-disabled`; local focus rings are gone (the global NM-006 ring applies); drop and selection outlines are the 3 px ring in the accent, not `--info`.
- Guards G-04, G-05, G-06, G-08, G-09 and G-10 are at zero. Their allowlists live in the script and the guard imports them.
- Review-driven fixes: the codemod handles `!important` and the `font` shorthand; layout at 760 px (sidebar pressure notice, coding-session header, settings sheet below the traffic lights); the pressure notice on the 76 px solid icon rail (round 5).
- Round 6 (integration finding INT-1226): `docs/ui/REFERENCE.md` was stale. It is regenerated with `pnpm ui:ref` in its own commit, 15da7dc2a. The diff shows only this package's token changes: it removes `--fs-0`, `--fs-00`, `--fs-1` to `--fs-5` and `--t-28`, and adds `--t-10`, `--t-26` and `--lh-10/11/12/13/15/17/22/26`. No removed token is still in use (`git grep` of `var(--fs-N` and `var(--t-28` in packages and scripts finds only sweep-test input strings). Round 6 changed no product code: it merged origin/build 64e5c75a4 (clean) and regenerated the file. From now on any diff to `styles.css` or `ui.tsx` needs `pnpm ui:ref` committed.
- The WIP snapshot commit 896fd2b85 (a backup made on 2026-12-20) holds 43 CSS files, all this package's own CSS work, and nothing else. A secret scan of its added lines found only a CSS comment that contains the word "token". History is not rewritten.
- NM-007 item 1 (status tokens become system colours) is split to NM-S1b; this PR does not claim it.

## Behaviour the owner will notice

- Type is one scale; fewer bold labels (rows, chips, tabs and buttons are regular).
- Disabled controls turn grey text on a faint fill instead of fading.
- Borders are 0.5 px hairlines on Retina.
- Drop targets and selections draw a 3 px accent ring.
- On the solid theme's 76 px icon rail, the memory-pressure notice is now a small warning pill (the icon and its Hide menu). Its title and the list of the heaviest sessions are hidden there; the full text stays in Details. The wide glass sidebar (264 px) still shows the whole notice.
- At narrow widths (760 px) the coding-session header wraps to two lines instead of overlapping, and Settings opens below the window buttons.

## Tests

- `scripts/nm-s1-sweep.test.mjs`: 11 pass. `node scripts/nm-s1-sweep.mjs --check` reports 0 files.
- `src/test/nm-s1-layout.test.ts`: 4 pass; on the parent `hostpressure.css` it gives 3 pass, 1 fail (the pill test). The older codemod tests fail on the pre-fix script (9 pass, 2 fail).
- `uiReference.test.ts` ("docs/ui/REFERENCE.md is current"): 1 pass on each of three runs on the round 6 head. Re-running `pnpm ui:ref` leaves `git status` clean. It failed on the round 5 head, which is what INT-1226 found.
- `native-mac-guards`, `design-tokens` and `nm-s1-layout` together: 57 pass, 4 fail (round 6). The four are on build too: the 4 px grid for padding, margin and gap; literal durations of 120 ms or less; composer 48 px; status pulses. `design-tokens` and `design-qa` assertions on old values were rewritten on purpose.
- Desktop typecheck (node and web): clean.
- `pnpm test:scoped --no-e2e` (round 6): 116 pass, 6 fail. The six are the four above plus two design-qa tests ("mode labels use theme tokens", "no focus rule uses accent, warn or bad"). All six fail on the older build tree f1961cda9 too; review 6 did not re-run them on 64e5c75a4 itself.

## Review

- `audit-1219/native-mac/reviews/NM-S1-1.md` to `NM-S1-4.md` (changes, with 7, 5, 3 and 3 blocking items), `NM-S1-main5.md` (main-session note and decisions), `NM-S1-5.md` (pass at eda13ce37), `NM-S1-int1226.md` (the INT-1226 finding and the round 6 brief) and `NM-S1-6.md` (pass at 15da7dc2a).
- The passing verdict is review 6 at 15da7dc2a, with no blocking items. It re-ran `pnpm ui:ref` (status stayed clean), found no removed token in use, and confirmed `git rev-list --count HEAD..origin/build` is 0 with a clean `git merge-tree`. The branch head `origin/feat/native-mac-nm-s1` is 15da7dc2a, so it equals the reviewed head.

## Notes

- Contact sheets: 29 contact sheets (2x2, labelled by file name) are in `audit-1219/native-mac/shots/NM-S1/sheets/` (`after-01.png` to `after-11.png`, `after-min-01.png` to `after-min-05.png`, `after-min-pressure-01.png`, `-02.png`, `after-min-pressure-ic-01.png`, `after-increase-contrast-01.png` to `-04.png`, `after-reduce-transparency-01.png` to `-04.png`, `after-solid-secondary-01.png`, `-02.png`), with their marks in `sheets/sheets.md` and the measured boxes in the same file. They are from round 5; the round 6 build merge touched only `addressbar.css` and `widgets.css`.
- Pressure notice at 760x480: ten shots in `shots/NM-S1/after-min-pressure/` and `after-min-pressure-ic/`. In all ten the notice lies inside the sidebar on both sides (264 px glass rail 0 to 264; 76 px solid rail 0 to 76). The notice is forced by test tooling only (`capture.mjs --force-pressure`); no product code changed for it.
- The pill is the only product change from the forced run: before it, the solid rail showed the full 223 px of text in a 76 px box. Minor: on the solid rail at 760x480 the pill (about 110 px tall) squeezes the session list, the same squeeze as the glass list under Search (NM-G1).
- Other screenshots: `shots/NM-S1/after/` (chat-main, composer, settings-general, settings-labs-banner, stage-details, coding-diff, coding-session, browser, palette, confirm-delete-bot, toast; glass and solid, light and dark), `after-min/` (760x480), `after-increase-contrast/`, `after-reduce-transparency/`, `after-solid-secondary/`. Before: `native-mac/shots/before/` (taken before NM-A2 and NM-D1, so their changes show too) and `shots/NM-S1/before-min/`.
- Review 6 minor, confirmed by the main session as owned by later packages: the sidebar's top list row is clipped under Search at 760x480; in the solid settings shot, text behind the page shows under the panel's bottom edge; the solid rail truncates a label ("Launch c...").
- The main session tests this head merged on build and lands it as a merge commit pinned to the reviewed head.

### Open items owned by later packages

None of these is caused by NM-S1 (a value sweep); each also shows in the before shots and is listed in the owner's section of NATIVE-MAC.md.

| Item | Before shot | After shot | Owner |
|---|---|---|---|
| Sidebar list clipped under the search field and by the footer ("Juniper" row under Library) | `shots/NM-S1/before-min/chat-main__glass-light.png`, `before-min/stage-details__glass-light.png` | `after-min/coding-session__glass-dark.png`, `after-min/stage-details__glass-dark.png` | NM-G1 |
| Right panel text cut where the chat pane overlaps it | `before-min/stage-details__glass-light.png` | `after-min/stage-details__solid-dark.png` | NM-G2 |
| Coding-session header in three rows at 760 px, chevron alone | `shots/before/coding-session__glass-light.png` (1600 px; no 760 px before exists, the parent's reach failed) | `after-min/coding-session__glass-light.png` | NM-J1 |
| Approval card's bottom edge cut at the end of the transcript | `before-min/chat-main__glass-light.png` | `after-min/chat-main__glass-light.png` | NM-H3 with NM-H1's scroll edge |
| Atlas peek card cut at the right edge, dashed box under it | `before-min/stage-details__glass-light.png` | `after-min/coding-session__glass-dark.png` | NM-E ("popovers stay inside the window"; it decides whether an edge-docked card is intended) |

### Reference lists for review

- **Dim to label mapping (G-08).** Opacity at or above .85 is dropped. From .5 up to .85 it becomes `--label-2` (so `opacity: .6` becomes `--label-2`); below .5 it becomes `--label-3`. On a neutral text colour the label replaces the colour; on a coloured one the colour is folded with `color-mix` at the same percentage; with no colour set, `color: <label>` is added. A disabled selector gets `--label-3` and, on a button, `--fill-disabled`; disabled checkboxes and radios get `accent-color`. A dim on an `opacity` transition becomes a `color` transition. Dots, waves, grips, pseudo-element fills, hit areas, image fades and `@keyframes` keep their opacity (`DECORATIVE_OPACITY_RE`).
- **G-05 font sizes.** Every `font-size` is `var(--t-N)`. The only other accepted forms are `var(--prompt-fs, var(--t-N))` (the composer, the user's own size setting), CSS keywords (`inherit`, `small` and the like) and `0`. A search of the renderer CSS at this head finds no `calc()` or `clamp()` font size left (the `calc()`/`clamp()` allowlist entries remain, by decision).
- **G-06 allowlist, three groups** (`keepsOutlineNone` in `scripts/nm-s1-sweep.mjs`, asserted by the guard): (1) a rule that is itself a `:focus` / `:focus-visible` replacement; (2) a text field inside a bordered or composite container (NM-F1 gives each a `:focus-within` ring on its container and then drops them from this list; keyboard navigation stays with NM-F2); (3) a scroll or key container that takes programmatic focus. Every other local outline was deleted.
- **Follow-up: NM-S1b** (NM-007 item 1: `--bad/--ok/--warn/--info` become system colours with `-text` variants). It runs after NM-K, at the end of the native-Mac chain (NATIVE-MAC.md section "NM-S1b"). Destructive buttons are NM-029.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
