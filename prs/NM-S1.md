# NM-S1: CSS value sweep (type scale, literal colours, hairlines, opacity dims, local outlines)

Branch `feat/native-mac-nm-s1`, stacked on NM-A2, NM-D1 and origin/build. Rows: NM-002, NM-007, NM-062.

## What changed and why

The sweep is a reproducible codemod, `scripts/nm-s1-sweep.mjs`. After any later merge that brings CSS, run `node scripts/nm-s1-sweep.mjs` instead of hand-merging (`--check` reports only). A test asserts the tree is already swept.

- **NM-002 type:** `--fs-*` and px/em sizes to `--t-*`; no weight 700; 600 only on titles, headers, strong/b and the selected row; buttons regular; tracking and uppercase removed.
- **NM-007 colour:** every literal in a declaration is a named token (`tokens-art.css`, `lib/artColors.ts`) or `color-mix` over one.
- **NM-062:** 1px borders and rings use `var(--hairline)`; opacity dims become label colours or `--fill-disabled`; local focus rings are gone (the global NM-006 ring applies); drop and selection outlines are the 3px ring in the accent, not `--info`.
- Guards G-04, G-05, G-06, G-08, G-09 and G-10 are at zero. Their allowlists live in the script and the guard imports them.

## Tests

- `scripts/nm-s1-sweep.test.mjs`: 11 pass (after round 2).
- `native-mac-guards.test.ts`: 27 pass. `design-tokens` and `design-qa` assertions on old values were rewritten on purpose.
- Typecheck of desktop (web and node): clean.
- `pnpm test:scoped --no-e2e`: the only failures are six design tests that fail the same way on origin/build (listed in the spec's Round 1).
- Proof that the tests fail without the change: parent stylesheets checked out over the swept ones make the sweep and guard tests fail (see the spec).

## Behaviour the owner will notice

- Type is one scale; fewer bold labels (rows, chips, tabs and buttons are regular).
- Disabled controls turn grey text on a faint fill instead of fading.
- Borders are 0.5 px hairlines on Retina.
- Drop targets and selections draw a 3px accent ring.
- On the solid theme's narrow icon rail, the memory-pressure notice is now a small warning pill (the icon and its menu). Its title and the list of the heaviest sessions are hidden there; the full text stays in Details. The wide glass sidebar still shows the whole notice.

## Round 2 (review NM-S1-1)

- **Codemod:** `!important` is set aside, rewritten and put back (the probe `.a { opacity: 0.5; color: red !important; }` now gives `color: color-mix(in srgb, red 50%, transparent) !important;`); the `font` shorthand gets the weight and size rules. Tests: `scripts/nm-s1-sweep.test.mjs`, 11 pass.
- **Proof the new tests fail without the fix:** committed first, then `git checkout a585ab6cd -- scripts/nm-s1-sweep.mjs`: 9 pass, 2 fail (the `!important` and the `font` shorthand tests); restored with `git checkout HEAD --`, tree clean. Log: `scratchpad/nms1-proof.log`.
- **Screenshots:** `shots/NM-S1/after-min/` and `before-min/` (760x480, the app minimum), `after-increase-contrast/`, `after-reduce-transparency/`, `after-solid-secondary/` (palette, confirm-delete-bot, toast in solid). Capture tool gained `--size` and `--secondary-all`.
- **Visible flaws checked against before:** the approval card edge and the coding-session header wrap ("Open in VS Code", truncated title) are in the before shots too; not caused by the sweep (details in the spec, Round 2). At 760x480 the Stage panel is squeezed off screen in both before and after, so coding-session is unreachable at that size in both.
- **NM-007 item 1:** an explicit split into package NM-S1b (see the spec); this PR claims NM-002, NM-062 and NM-007 items 3 and 4 only.

## Left out

NM-007 item 1 (status tokens become the system red, green, orange and blue; split to NM-S1b, needs every text use of `--bad/--ok/--warn/--info` moved to a `-text` variant). Destructive buttons are NM-029.

## Round 3 (review NM-S1-2)

- **Merged origin/build** (30 commits, 0 behind). One conflict, `stage.css`, kept both sides; the codemod re-run changed 1 file; `--check` reports 0.
- **Checks on the merged head:** sweep test 11 pass; desktop typecheck clean; `pnpm test:scoped --no-e2e` fails only the six design tests; codemod probes (font shorthand, `!important`, nested at-rules, idempotence) all as intended.
- **Failure proof re-run:** old script gives 9 pass, 2 fail (`!important`, font shorthand); restored, clean (`shots/NM-S1/logs/nms1-proof.log`).
- **Six design failures are on origin/build too:** `design-qa` and `design-tokens` on a pure build tree: 33 pass, 6 fail, the same six (`shots/NM-S1/logs/nms1-base-design.log`).
- **Shots:** new real banner state (Settings > Labs warn Banner); coding-session now reached at 760x480 (Cmd+O Full below 900 px); contrast and transparency sets cover chat-main, settings-general, labs banner and coding-session in glass and solid, light and dark. The solid sidebar's "Machine overloaded" pill is clipped at the left in coding-session shots: layout, not the sweep (only its hairline changed); for NM-B2.

## Round 4 (review NM-S1-3)

- **Layout fixes at 760 px (fixed in this PR):** the sidebar "Machine overloaded" pill no longer overflows the rail (`hostpressure.css`); the coding-session header keeps its controls whole, wraps below a 760 px header and keeps a title floor (`tab.css`); the settings sheet clears the traffic lights (`styles.css`).
- **Test:** `src/test/nm-s1-layout.test.ts` (3 pass; fails on the parent). Checks: sweep 11 pass, scoped 166 pass and the same six design failures as build.
- **Shots retaken:** `after-min`, `after-increase-contrast`, `after-reduce-transparency` under `audit-1219/native-mac/shots/NM-S1/`. The pill itself did not show in the retake (normal host load).
- **Owner will notice:** at narrow widths the session header wraps to two lines instead of overlapping; Settings opens below the window buttons.

## Round 5 (main-session note after review 4, `reviews/NM-S1-main5.md`)

- **Pressure notice at 760x480.** Forced by test tooling only: `capture.mjs --force-pressure` answers `GET /api/health/pressure` with a made-up "Low on memory" notice through `page.route` and records `getBoundingClientRect` of the notice, card and sidebar in each manifest entry. No product code changed for it. Ten shots in `shots/NM-S1/after-min-pressure/` (coding-session and chat-main in glass-light, glass-dark, solid-light, solid-dark) and `after-min-pressure-ic/` (Increase Contrast, glass-light). Boxes are in `shots/NM-S1/sheets/sheets.md`: in all ten runs the notice lies inside the sidebar on both sides (264 px glass rail: 0..264; 76 px solid rail: 0..76).
- **A real bug found and fixed.** The first forced run showed the notice on the solid theme's 76 px icon rail with its full text: 223 px of content in a 76 px box, running over the chat. The fix is `hostpressure.css`: `.hp` is an inline-size container and below 140 px the card shrinks to a warning pill (icon and Hide menu). Test: `nm-s1-layout.test.ts` (4 pass; on the parent `hostpressure.css` 3 pass, 1 fail, `shots/NM-S1/logs/nms1-r5-proof.log`). The 264 px rail is unchanged.
- **Every after shot is checkable.** 29 contact sheets (2x2, labelled by file name) in `shots/NM-S1/sheets/`, listed with their marks in `sheets.md`. All were opened. Six solid shots that showed the old clipped notice (`palette`, `confirm-delete-bot`, `toast`, solid dark and light; `after/` and `after-solid-secondary/`) were retaken on the fixed build.
- **Checks (heavy.sh; logs in `shots/NM-S1/logs/nms1-r5-*.log`).** Sweep test 11 pass; `--check` 0 files; `nm-s1-layout`, `native-mac-guards`, `design-tokens`, `design-qa` (70 tests): 64 pass, 6 fail = the six design tests that fail on origin/build too (mode labels use theme tokens; no focus rule uses accent, warn or bad; padding/margin/gap on the 4px grid; literal durations <=120ms; composer 48px; status pulses); desktop typecheck (node and web) clean; `pnpm test:scoped --no-e2e`: the same six only.

## Round 6 (integration note `reviews/NM-S1-int1226.md`)

- **Merged origin/build** (merge 00f36b2e3, clean, no conflicts; sweep `--check` 0 files after it).
- **REFERENCE.md regenerated** with `pnpm ui:ref`, in its own commit 15da7dc2a. The diff is only NM-S1's token change: `--fs-0..5` and `--t-28` gone; `--t-10`, `--t-26` and `--lh-10/11/12/13/15/17/22/26` added. `git grep` finds no `var(--fs-N)` or `var(--t-28)` anywhere in packages/ or scripts/ (only comments, the sweep test's input strings and appearance.test.ts object keys). uiReference.test.ts passes 3 of 3.
- **WIP snapshot commit 896fd2b85:** 43 CSS files, all this package's own sweep work. A scan of its added lines for secrets found only a CSS comment containing the word "token". Accepted; history is not rewritten.

## Open items owned by later packages

None of these is caused by NM-S1 (a value sweep); each also shows in the before shots and is listed in the owner's section of NATIVE-MAC.md.

| Item | Before shot | After shot | Owner |
|---|---|---|---|
| Sidebar list clipped under the search field and by the footer ("Juniper" row under Library) | `shots/NM-S1/before-min/chat-main__glass-light.png`, `before-min/stage-details__glass-light.png` | `after-min/coding-session__glass-dark.png`, `after-min/stage-details__glass-dark.png` | NM-G1 |
| Right panel text cut where the chat pane overlaps it | `before-min/stage-details__glass-light.png` | `after-min/stage-details__solid-dark.png` | NM-G2 |
| Coding-session header in three rows at 760 px, chevron alone | `shots/before/coding-session__glass-light.png` (1600 px; no 760 px before exists, the parent's reach failed) | `after-min/coding-session__glass-light.png` | NM-J1 |
| Approval card's bottom edge cut at the end of the transcript | `before-min/chat-main__glass-light.png` | `after-min/chat-main__glass-light.png` | NM-H3 with NM-H1's scroll edge |
| Atlas peek card cut at the right edge, dashed box under it | `before-min/stage-details__glass-light.png` | `after-min/coding-session__glass-dark.png` | NM-E ("popovers stay inside the window"; it decides whether an edge-docked card is intended) |

## Reference lists for review

- **Dim to label mapping (G-08).** Opacity at or above .85 is dropped. From .5 up to .85 it becomes `--label-2` (so `opacity: .6` becomes `--label-2`); below .5 it becomes `--label-3`. On a neutral text colour the label replaces the colour; on a coloured one the colour is folded with `color-mix` at the same percentage; with no colour set, `color: <label>` is added. A disabled selector gets `--label-3` and, on a button, `--fill-disabled`; disabled checkboxes and radios get `accent-color`. A dim on an `opacity` transition becomes a `color` transition. Dots, waves, grips, pseudo-element fills, hit areas, image fades and `@keyframes` keep their opacity (`DECORATIVE_OPACITY_RE`).
- **G-05 font sizes.** Every `font-size` is `var(--t-N)`. The only other accepted forms are `var(--prompt-fs, var(--t-N))` (the composer, the user's own size setting), CSS keywords (`inherit`, `small` and the like) and `0`. A search of the renderer CSS at this head finds no `calc()` or `clamp()` font size left.
- **G-06 allowlist, three groups** (`keepsOutlineNone` in `scripts/nm-s1-sweep.mjs`, asserted by the guard): (1) a rule that is itself a `:focus` / `:focus-visible` replacement; (2) a text field inside a bordered or composite container (NM-F1 gives each a `:focus-within` ring on its container and then drops them from this list; keyboard navigation stays with NM-F2); (3) a scroll or key container that takes programmatic focus. Every other local outline was deleted.
- **Follow-up for status colours: NM-S1b** (NM-007 item 1: `--bad/--ok/--warn/--info` become system colours with `-text` variants). It runs after NM-K, at the end of the native-Mac chain (NATIVE-MAC.md section "NM-S1b").

## Screenshots

After (round 3, merged head): `audit-1219/native-mac/shots/NM-S1/after/` (chat-main, composer, settings-general, settings-labs-banner, stage-details, coding-diff, coding-session, browser, palette, confirm-delete-bot, toast; glass and solid, light and dark), `after-min/` (760x480, five surfaces), `after-increase-contrast/`, `after-reduce-transparency/`. Before: `audit-1219/native-mac/shots/before/` (taken before NM-A2 and NM-D1, so their changes show as well).

🤖 Generated with [Claude Code](https://claude.com/claude-code)
