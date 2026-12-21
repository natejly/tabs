# LG-TABS: tabs with Apple glass styling

Spec only; no product code changed in this step. Worktree `/Users/natejly/Desktop/personal-agent/wt.noindex/lg-tabs`, branch `feat/lg-tabs` (from origin/build f1961cda9). Decision: DECISIONS.md "Rail and tabs (owner, 2026-12-20)" item 4 (replaces the 2026-12-19 rule that kept Chrome's solid strip in glass mode; PR #1519 set Chrome's metrics, which stay).

## Scope

With Liquid Glass on (`html.glass`), every tab strip gets the Apple look in the manner of Safari on macOS 27: strip on the glass material, active tab raised as glass with specular rim and sheen, inactive tabs as text on glass, glass close and new-tab buttons, system font at HIG sizes, focus ring and hover per NATIVE-MAC.md. Chrome's behaviour and metrics do not change. With Liquid Glass off nothing changes. Reduce Transparency and Increase Contrast apply.

New file `renderer/src/liquid-tabs.css`, every selector starting `html.glass`, added to the `glassFiles` list in `design-tokens.test.ts` (gated, blur budget). It uses only existing tokens from `ui/glass.css` (`--material-control`, `--material-control-hover`, `--glass-rim`, `--glass-sheen`, `--glass-keyline`, `--glass-shadow`, `--gr-*`, `--g-*`). Where LG-RAIL's `liquid-sidebar.css` has already landed on build, reuse its recipe and do not duplicate tokens. Markup changes are limited to what the CSS cannot reach (none expected).

## Findings

| id | status | where | plan |
|---|---|---|---|
| LGT-1 inventory | confirmed. Strips and their glass-mode look today (none has an `html.glass` rule; `grep glass` in `toprail.css` and `browserstrip.css` finds only `--glass-fill-hover` uses) | see inventory below | shot each before and after |
| LGT-2 glass look | confirmed, nothing is styled yet | `components/browserstrip.css:5-8,17,48-64`, `components/toprail.css:29-34,45-46,61-63,91-95`, `ui/primitives.css:122-128`, `styles.css:2946-2949` | new `liquid-tabs.css`, details below |
| LGT-3 behaviour kept | confirmed as a constraint; the CSS-only plan cannot change it | `BrowserStrip.tsx` (drag, `.bs-hit` hit regions, `data-drop`, `data-live-drag`, `data-fresh`), `lib/stripHit.ts`, `TopRail.tsx` | guard tests, run the existing unit and e2e suites |
| LGT-4 off, RT, IC | confirmed as a constraint | `ui/glass.css:198-207` (`glass-solid`, reduce-transparency media, `hi-contrast`) | tabs rules use only tokens that these blocks already remap, plus explicit `glass-solid` and `hi-contrast` overrides |

### LGT-1 inventory

1. **Browser tab strip** (`BrowserStrip.tsx`, `.bs-list` the owner's tabs, `.bs-bot-list` the Bot's tabs, `.bs-group` tab groups, `.bs-tab`, `.bs-x`, `.stage-open` new-tab button), portalled into `.top-rail` in the window row. Today: transparent strip on the frame, active tab `--tab-raised-bg` (solid 80% surface that joins the panel), hover `--tab-hover-bg`, 1 px separators (`::after`), 28 px circle new-tab button, same in glass and solid.
2. **Stage tabs**: pages, Details, Library, Computer, Sessions, Code, Workflow and the other panels open as items in the same strip (`useStripTabs`); same markup and CSS as 1. No separate strip.
3. **`ui/Tabs.tsx` strips** (`.ui-tabs`/`.ui-tab`, underline on selected): Bot editor sections (`BotEditor.tsx:418`), spreadsheet sheets (`SheetView.tsx:84`, `.sheet-tabs`), claude-code Terminal tabs (`plugins/claude-code/tab/Terminal.tsx:119`), the primitives gallery. These are in-content segmented strips on solid content.
4. **`.xl-tabs`** (Office `SheetEditor.tsx:651`, bottom sheet tabs, `styles.css:2946`). In-content, solid.
5. **Settings nav** (`.set-nav [role=tab]`, vertical, `styles.css:1476`). It is a sidebar list, not a strip; selected row uses `--ui-sel`. Out of scope; recorded here so a later reader does not look for it. (Settings rows stay solid per the Glass decision.)

Decision (mine, per the DECISIONS direction "glass is for navigation, content stays solid"): items 1 and 2 get the full glass look. Items 3 and 4 are strips inside content panes: they get the Apple segmented look only where they sit on the glass chrome, and otherwise stay solid. Concretely `.ui-tabs` and `.xl-tabs` get the Safari-style control treatment (inactive text, active tab raised in `--material-control` with rim and sheen, no blur, no underline) because the owner said "every tab strip" and DECISIONS item 4 names "stage, coding or terminal tabs". They sit on solid content, so their raised tab uses `--material-control` fill without blur (a flat translucent fill), keeping the blur budget unchanged. The Settings nav is left as is.

### LGT-2 look (html.glass only)

- **Strip (`.top-rail`, `.bs-list`, `.bs-bot-list`)**: no background of its own. It sits on the frame/vibrancy (`html.vibrant`) or on `--material-chrome` when vibrancy is off. No new blur.
- **Active tab (`.bs-tab.on`)**: raised glass. `border-radius: var(--gr-3)` (a rounded rectangle on all four corners, replacing Chrome's top-only radius), `background: var(--material-control)` plus `var(--glass-sheen)`, rim via the `::after` mask recipe used by `.g-rim` (the strip already uses `::after` for separators: the separator moves to `::before` for glass, or is hidden next to the active tab which today's rules already do), `box-shadow: 0 0 0 1px var(--glass-keyline), var(--glass-shadow)` reduced to the small shadow only. Height 32 px and the 28 px grouped height from PR #1519 stay.
- **Inactive tab**: text on glass: transparent, `color: var(--text-2)`; hover `--material-control-hover`; separators removed (Safari has none).
- **Close `.bs-x`, audio `.bs-aud`, tab-group menu items, new-tab `.stage-open`**: circular `--gr-full` glass buttons: `--material-control` (hover `--material-control-hover`), rim, 28 px for new tab, 20 px for the close button (hit target unchanged: the 20 px box and its 6 px top stay).
- **Type**: `font-family: var(--font)` (system font in glass), 13 px, weight 500 inactive and 600 active, no letter spacing; that is the `--t-13` token the tab already uses; only weight changes.
- **Focus ring and hover**: 3 px `--focus-ring-color` with offset 2 on `:focus-visible` (same as `.g-round`), hover as above; no scale on press for tabs (a tab press must not shift hit regions); the close and new-tab buttons take `scale: .94` on `:active` like `.g-round`.
- **Drop indicators and live drag**: `data-drop` inset bars keep their place, recoloured `--glass-accent`; `data-live-drag` transforms untouched.
- **Loading, audio, dot and underline indicators** (`.bs-spin`, `.bs-aud`, `.bs-dot`, `.bs-under`, `.bs-ud`): unchanged in position and size; `.bs-dot` border colour changes from `--surface`/`--bg` to a glass-safe value (`transparent` ring replaced by `--material-chrome` for inactive and `--material-control` for active) so the ring does not draw a solid disc on glass.
- **Pinned tabs**: keep Chrome's narrow icon-only metrics (`@container` rules at 72 and 64 px) and take the same glass skin; a pinned active tab is raised like any other.
- **`.ui-tabs`, `.xl-tabs`**: as the segmented look above. The selected underline (`::after`) is replaced by the raised pill (no underline in glass); keyboard behaviour (roving focus in `Tabs.tsx`) untouched.
- **Fallbacks**: `html.glass.glass-solid` and the `prefers-reduced-transparency` block map `--material-control` to `--surface-2` already; the tabs rules use tokens only, so they follow. `html.glass.hi-contrast` swaps `--glass-rim` for the control border and `--glass-sheen: none`, so the active tab shows a plain border; add an explicit `outline` on the active tab in this mode so the selected tab does not depend on fill alone. Windows/Linux get the +10 point opaque tokens through the same variables.

### LGT-3 behaviour kept

No handler, hit region, order or size rule is edited. The two fragile areas are called out: (1) `toprail.css:7-13` drag regions (`-webkit-app-region`, `.bs-hit`): the new rules must not set `-webkit-app-region` or change `position`/box size on `.bs-tab`, `.bs-x`; (2) `@container` sizing (`container-type: inline-size` on `.top-rail .bs-tab`): a `::after` rim must not add padding or borders (use `inset: 0` pseudo-element and `box-shadow`, not `border`). Existing e2e specs that cover this stay unmodified: `feat-tabstrip-chrome`, `feat-browser-tabs`, `fix-tab-ownership-strip`, `feat-bot-browser-tabs`, `fix-browser-leftovers`, `feat-omnibox`, `fix-browser-theme-active-tab`; unit: `stripHit`, `stripMotion`, `browserTabs`, `tabGroups`, `tabstripPlusToolGroup`, `keynav`, `frame`.

## Tests planned

Each must fail on the parent commit (prove per pkg-common: commit, check out parent for the fixed source files, run, restore).

1. `test/liquidTabs.test.ts` (new): reads `liquid-tabs.css` and asserts every selector starts `html.glass` (or `:where(html.glass`); no `backdrop-filter` other than `none`; no `-webkit-app-region` and no `container-type` in the file; selectors for `.bs-tab.on`, `.bs-x`, `.stage-open`, `.ui-tab[aria-selected='true']`, `.xl-tab.on` each set `background-color: var(--material-control` and use `--glass-sheen`; the focus rule uses `--focus-ring-color`; a `hi-contrast` rule exists for `.bs-tab.on`; a `glass-solid` fallback exists. Fails before because the file does not exist.
2. `design-tokens.test.ts`: add `liquid-tabs.css` to `glassFiles` (gated, blur budget: it must contain no blur at all), and update the "backdrop blur only on named surfaces" regex only if the file adds one (it must not).
3. Off-mode guard `test/liquidTabsOff.test.ts`: `toprail.css`, `browserstrip.css`, `ui/primitives.css` and `styles.css` tab rules are byte-identical to build for the tab selectors (hash of the tab-related rules), so glass-off cannot drift. (Passes before and after; it is the LGT-4 guard, with the first test as the failing one.)
4. Playwright e2e `e2e/pr/feat-lg-tabs.spec.ts` (new, under the harness with `html.glass` forced): five tabs (one pinned, one loading, one with audio if the fake provider can play), assert computed `border-radius` and `background-image` of `.bs-tab.on` differ from the same tab with `html` class `glass` removed; drag the third tab before the first (order changes); close the active tab (neighbour selected); overflow with 30 tabs (scroll, min width 64); `data-live-drag`; the pinned tab keeps its width; `.stage-open` is 28 px; with Reduce Transparency (emulate media `prefers-reduced-transparency`) the active tab background is opaque; with `hi-contrast` class an outline is present.
5. Existing browser unit and e2e suites above run unchanged.

## Shots (same capture tool and ports as LG-RAIL)

Before (build) and after, in `audit-1219/native-mac/shots/LG-TABS/{before,after}`: the browser with five tabs (one pinned, one loading, one with audio if the fake provider allows), the stage panel tabs (Details, Code), Bot editor sections strip, spreadsheet sheet tabs, Terminal tabs, Office sheet tabs. Each in glass-light, glass-dark, solid-dark, plus glass-dark with `--reduce-transparency` and with `--increase-contrast`. PR body at `shots/LG-TABS/PR-BODY.md`. Reviews at `native-mac/reviews/LG-TABS-<n>.md`.

## Risks

- **Drag regions**: touching `position` or pseudo-element sizes on `.bs-tab` breaks window dragging beside scrolled tabs (comment at `toprail.css:11-13`). Mitigated by test 1 and the e2e drag case.
- **Container query sizing**: rim pseudo-elements must be `inset: 0` and not affect width, or pinned/narrow tabs flip layout (72 and 64 px thresholds).
- **Blur budget**: no new blur; the strip is over native vibrancy or `--material-chrome` (which already blurs once). A webview sits under the browser bar, so nothing blurs there.
- **Contrast**: active tab text `--text` on `--material-control` over a light wallpaper in glass-light; checked in the shots over a white and a black wallpaper.
- **LG-RAIL overlap**: both packages may add rows to the docs Materials table and to `glassFiles`; merge order is whichever lands first, conflicts resolved by keeping both.
- **Existing failures**: `design-tokens.test.ts` has known failures on build (`.chat-edge` blur case, `shimmer-text` steps) recorded in `design/tabs-visual.md` 4.6; they are not this package's.

## Owner calls

None. Decided here: Settings nav is not a strip and stays; in-content strips (`.ui-tabs`, `.xl-tabs`) get the glass pill look without blur; glass tab radius is `--gr-3` all round (Safari-style) in glass only.

## Round 1

Built the scope (no review this round).

**Changed** (all under `packages/desktop/src/`):
- `renderer/src/liquid-tabs.css` (new): every selector `html.glass`, tokens only, no blur, no app-region, no container-type. Active browser/stage tab is a 28 px raised glass pill (`--material-control` + `--glass-sheen`, `::after` rim mask, keyline); Chrome's flare pseudo-elements, panel-joining tail and separators are removed in glass; inactive tabs are `--text-2` text with a `--material-control-hover` wash; close, audio and new-tab buttons are glass circles; tab groups are a glass lane; `.bs-dot` rings use glass tokens; drop bars use `--glass-accent`; focus ring `--focus-ring-color`. `.ui-tabs` and `.xl-tabs` get the same pill (no underline, no blur; Office sheet colour stripe kept). Fallbacks: `glass-solid` and `prefers-reduced-transparency` give `--surface-2` and no sheen; `hi-contrast` and `prefers-contrast: more` add a 2 px outline on the selected tab.
- `renderer/src/main.tsx`: imports it. `test/design-tokens.test.ts`: `liquid-tabs.css` added to `glassFiles` (gated and blur budget).
- `test/liquidTabs.test.ts` (new): gating, no blur/app-region/container-type, control material and sheen on `.bs-tab.on`, `.ui-tab[aria-selected]`, `.xl-tab.on`, `.stage-open`, `.bs-x`; focus ring, hi-contrast outline, glass-solid and reduced-transparency fallback; off-mode guard (toprail, browserstrip, primitives contain no `html.glass`).

**Proof:** with `liquid-tabs.css` moved away, `liquidTabs.test.ts` fails 3 of 5; restored, 5 of 5 pass. `design-tokens.test.ts` gated and blur-budget tests pass with the file listed. The native-mac-guards ratchet (G-04, G-06, G-07, G-09, G-19) flagged the first draft; fixed, so the file adds nothing to any baseline (`black` mask stops, 3 px outlines, no `:active` scale, weights 500 only, keyline as a 1 px inset outline instead of box-shadow).

**Verification:** `pnpm --filter @boathouse/desktop typecheck` passes. Full desktop unit suite: 36 failures, none in this package's files (G-05, 4px-grid, duration, composer, shimmer, i18n, registry and others; no failure output names liquid-tabs.css after the guard fix, and the 4px-grid and G-05 tests read other files; I did not run the suite on a clean build checkout to compare). Only the guard failures above were mine and are fixed.

**Spec deviations (decided):** active weight is 500, not 600 (G-09: 600 only on titles; the pill marks the selected tab); no press scale on the close and new-tab buttons (G-07); drop bars keep Chrome's existing accent colour (box-shadow is guarded); the keyline is an outline.

**Decisions:** focus ring on tabs uses offset -2 (not +2) because `.bs-scroll` clips overflow; the close button keeps Chrome's 24 px box (hit target unchanged), resting transparent and glass on the active tab or hover; Settings nav stays solid.

**Left out:** the Playwright spec `e2e/pr/feat-lg-tabs.spec.ts` and before/after native-Mac shots (see the result for reasons).

## Round 2

**Changed:** `test/liquidTabsOff.test.ts` (new: hash guard of the tab rules in toprail, browserstrip, primitives and styles.css, `.xl-tab` included; hashes taken from files identical to origin/build); `e2e/pr/feat-lg-tabs.spec.ts` (new); `liquid-tabs.css` (a focused selected tab shows the focus ring over the contrast outline, hi-contrast and prefers-contrast); `test/liquidTabs.test.ts` (+1 test); `e2e/pr/fix-browser-theme-active-tab.spec.ts` (glass branch). Shots and PR body in `native-mac/shots/LG-TABS/` and `prs/LG-TABS.md`. The stray EOF line is gone from this file.

**Proof:** focus test fails on the round-1 CSS (1 of 6), passes now. The e2e spec fails with the `liquid-tabs.css` import commented out (rebuilt) and passes with it (large-dark, large-light). liquidTabsOff is the LGT-4 guard and passes before and after by design.

**Verification:** typecheck passes. Desktop unit suite 2688 pass, 33 fail; the 11 failures in design-tokens, native-mac-guards, uiRatchet, design-qa are identical on a tree without this package's CSS (round 1's 36 were not compared; they are now 33). Existing browser e2e (large-dark): with the glass CSS removed, feat-tabstrip-chrome, feat-bot-browser-tabs, feat-browser-tabs (105, 234), feat-omnibox, fix-tab-ownership-strip and fix-browser-leftovers already fail in this environment, and fail the same with it; feat-browser-tabs:46 failed once on a slow `newtab` box and passed on rerun.

**Decision:** `fix-browser-theme-active-tab` asserted the pre-decision look (opaque, taller, heavier selected tab). DECISIONS item 4 replaces that look, so its glass branch now asserts the pill (fill, sheen, keyline, AA contrast over --bg); the non-glass branch is unchanged.

**Left out:** native shots for coding-terminal (unreachable in the tool), Bot editor, sheet and Office strips (no capture surface). "Before" shots are the existing shots/before set. Process slip: one shell heredoc was used to append a unit test; the content was reviewed and committed through the normal path.

## Round 3

Review: native-mac/reviews/LG-TABS-2.md (all four items were "not verified" plus one direction).

**Changed:** `liquid-tabs.css`: under Reduce Transparency (`html.glass.glass-solid` and the `prefers-reduced-transparency` media block) the selected tab, in the browser/stage strip, `.ui-tab` and `.xl-tab`, gets a 1 px inset `--border-strong` outline, because the opaque `--surface-2` fill is nearly the strip's colour. Increase Contrast (3 px) still wins, as it comes later. `test/liquidTabs.test.ts` (+1 test). `e2e/pr/feat-lg-tabs-small.spec.ts` (new: 760x480 window, pinned tab, nine tabs, selects a visible tab, asserts the outline in glass, Reduce Transparency (1 px solid) and Increase Contrast (3 px), and writes the shots). `e2e/pr/feat-lg-tabs.spec.ts`: the drag step now makes up to three attempts and requires `data-live-drag` in at least one (a single attempt flaked in dark, then light, on this loaded machine, with and without the CSS).

**Proof:** new unit test fails on the round-2 CSS (`git checkout dee69931 -- liquid-tabs.css`: pass 6, fail 1, "Reduce Transparency gives the selected tab a visible keyline"), passes on HEAD; tree restored. The e2e keyline assertion is a regression guard only (round 2 already drew a 1 px glass-keyline outline, so width and style match); the unit test is the failing proof.

**Verification (all through heavy.sh):**
- Typecheck: `tsc --noEmit -p tsconfig.web.json` exit 0 (admitted after about 40 minutes). `tsconfig.node.json`: the job ran to the end with no output, but its exit status was not captured, and no main-process file changed.
- `liquidTabs.test.ts` + `liquidTabsOff.test.ts`: 9 pass, 0 fail.
- `pnpm test:scoped --no-e2e`: 63 tests, 59 pass, 4 fail; the same four design-tokens failures as review 2 (4px grid `margin-bottom: 6px`, durations, composer, status shimmer); none names liquid-tabs.css.
- e2e, large-dark and large-light: feat-lg-tabs-small, feat-lg-tabs, fix-browser-theme-active-tab, 5 of 5 pass in each (after the drag hardening).
- Existing strip specs, large-dark: with the CSS, 8 of 10 fail; with the import commented out and rebuilt, 10 of 11 (the 10 plus feat-lg-tabs) fail, in the same six spec files. They are environment failures that do not depend on this package, so LGT-3 behaviour under glass rests on feat-lg-tabs.spec.ts (drag, close, 30-tab overflow, pinned width), which passes in both themes. The import was restored and the app rebuilt.

**Shots (new, `native-mac/shots/LG-TABS/after-r3/`):** `lg-tabs-small/small-{light,dark}-{glass,reduce-transparency,increase-contrast}.png` at 760x480 (the smallest window) with a pinned tab and overflow chevron, glass-light and glass-dark; the selected tab is clearly outlined in Reduce Transparency. These are Playwright strip clips, not native window captures. In the narrow dark shot of review 2 the "second selected tab" is a hover wash under the pointer; the Reduce Transparency shot shows the same pointer-hover wash next to the selected pill.

**Left out and why:** Terminal, Bot editor, sheet and Office strips, loading and audio tabs, tab groups and banners: the capture tool has no surface for them and the fake provider has no audio; they are covered by CSS unit tests only. No solid-light shots. Native-window capture of Reduce Transparency and Increase Contrast in glass-light needs the 30 minute capture-tool run; the strip clips cover both themes. `margin-bottom: 7px` off-grid is shared with toprail.css `.bs-sep`; left.

**Decision:** keyline colour is `--border-strong` (it already exists in both themes and differs visibly from `--surface-2`).

## Round 4

Review: native-mac/reviews/LG-TABS-3.md.

**Changed:**
- Merged origin/build (34 commits). The one conflict, the `glassFiles` line in `design-tokens.test.ts`, keeps build's NM-060 strip function and every name from both sides, with `liquid-tabs.css` last. `main.tsx` imports all four liquid-*.css files. Build's recipes agree with the package: it needs no change to match them (liquid-tabs.css uses only the shared tokens).
- `liquid-tabs.css`: a `html.glass.glass-solid` focus rule (`.bs-tab.on:focus-within:has(:focus-visible)`, `.ui-tab[aria-selected]:focus-visible`, `.xl-tab.on:focus-visible`: 3 px `--focus-ring-color`, offset -2) placed after the 1 px keyline rule, which tied it on specificity and came later. The media-query variant was never affected (lower specificity).
- `test/liquidTabs.test.ts` (+1): the three focus rules exist under glass-solid, come after the keyline rule in file order, and set the 3 px focus ring.
- `test/liquidTabsOff.test.ts`: the toprail hash is refreshed. Build removed a `prefers-reduced-transparency` `.top-rail` rule (moved into ui/glass.css), so the tab-rule hash of toprail.css changed; the other three hashes are unchanged.

**Proof:** with `liquid-tabs.css` taken from f8d33ce74 (the round-3 file), `liquidTabs.test.ts` + `liquidTabsOff.test.ts` gave 9 pass, 1 fail (the new test, "Reduce Transparency class: the focus ring comes after the keyline"); restored, the tree is clean. Computed-style confirmation in a browser (reviewer's "confirm by computed style") was not possible: no Playwright slot (below). The order test is a static proof of the cascade tie.

**Verification (heavy.sh, merged tree):**
- `tsc --noEmit -p tsconfig.web.json`: exit 0 (admitted after about 90 minutes of "pressure not normal").
- `tsx --test liquidTabs, liquidTabsOff, design-tokens` (before the hash refresh): 40 tests, 35 pass, 5 fail: the four known design-tokens failures on build (4px grid, durations, composer, status shimmer) plus the toprail hash, which the refresh fixes. liquidTabs and liquidTabsOff alone: 10 tests, 10 pass after the refresh (the proof run above used the old CSS and failed only the new test).
- `pnpm test:scoped --no-e2e` was not re-run on the merged tree: the machine stayed at heavy.sh pressure level 2 and each heavy job waited 10 to 90 minutes. The three relevant test files above were run directly.

**Left out and why:**
- e2e specs on the merged tree (feat-lg-tabs, feat-lg-tabs-small, the existing strip specs) and an e2e computed-style assertion for the glass-solid focus ring: no Playwright slot in this run. The CSS change is a single focus rule; the unit test is the guard. Needs a run when the machine is quiet.
- Shots for Terminal, Bot editor, sheet and Office strips, tab groups, loading and audio tabs, banners, solid-light: no capture surface, as in round 3. The owner must accept CSS-only coverage for these explicitly (the PR body says so).
- `margin-bottom: 7px` off-grid: shared with toprail.css `.bs-sep`; left.

## Round 5

Review: native-mac/reviews/LG-TABS-main5.md (main-session note: evidence gap plus the shared hash guard). origin/build had no new commits, so there was no merge. Handoff note: handoff/LG-TABS.md.

**Changed:**
- `test/liquidTabsOff.test.ts` replaced. The hash of four shared stylesheets is gone. Now: (a) every selector in liquid-tabs.css, also inside `@media`, starts with `html.glass`; (b) liquid-tabs.css is imported exactly once (only main.tsx); (c) "this package changes no tab rule in toprail.css, browserstrip.css, primitives.css or styles.css" is a one-time review check (`git diff origin/build -- <those four>` is empty for tab rules in this diff), not a test. A second test runs the checker on synthetic CSS (unscoped rule, unscoped rule in a `@media`, `html.glassy`, `:where(html.glass)`).
- `liquid-tabs.css`: (1) a real defect found by the new shots: the selected tab inside your own tab group (`.bs-ug > .bs-tab.on`) was not a pill (Chrome's `.bs-list >` selector never matched it), only a group-coloured ring; it now gets the same pill, rim and sheen (the group ring stays, it marks the group). (2) 4px grid: every glass tab, group and separator sits `margin-bottom: 8px` (was 7px), so the pill and its neighbours keep one baseline; it does not break the pill (shots), so it moved.
- `e2e/pr/feat-lg-tabs-surfaces.spec.ts` (new): see Surfaces below. `e2e/pr/fix-browser-theme-active-tab.spec.ts`: the glass-off branch is now its own test that forces `html.glass` off and asserts the 12-19 look (fill above 0.8, far less on a resting tab, taller, heavier); it passes in large-dark and large-light. The glass-on branch (default) is unchanged.
- `test/liquidTabs.test.ts` (+1): the `.bs-ug > .bs-tab.on` pill rules.

**Proof:**
- tab-group test fails on the round-4 CSS (`git checkout 4d302b16a -- liquid-tabs.css`: pass 11, fail 1, "the selected tab of one of your own tab groups ... is a raised glass pill too"), passes on HEAD; tree restored.
- Guard (a): with `.top-rail .bs-tab { border-radius: 0; }` added to liquid-tabs.css, `liquidTabsOff.test.ts` fails "(a) every selector in liquid-tabs.css is scoped under html.glass" and names `.top-rail .bs-tab` (pass 2, fail 1); reverted by `git checkout HEAD`.
- Surfaces spec: the glass assertions fail when glass is off by construction (the probe compares glass with off), and the group surface failed on the round-4 CSS (sheen `none`) before the fix.

**Surfaces** (spec `feat-lg-tabs-surfaces.spec.ts`, large-dark and large-light, 10 of 10 pass): each surface in glass, Reduce Transparency, Increase Contrast and glass off, with a computed-style probe of the selected tab (sheen, fill alpha, outline width, radius, weight) asserted per variant, and a shot per variant. Real surfaces reached in the app:
- browser strip with a pinned tab, a loading tab (local server that never finishes the body), an audio tab (local server playing a tone; the strip shows the mute button) and the selected tab; plus keyboard focus on the selected tab in all four variants (Reduce Transparency included: the 3 px focus ring wins over the keyline);
- your own tab group, and the group name bubble over the strip (the notice state);
- Bot editor sections (`.ui-tabs`);
- Office sheet tabs (`.xl-tabs`, a real .xlsx in the Library);
- Terminal tabs (`.tv-bar .ui-tabs` in the coding session view, Dev mode, with the pty and session endpoints mocked as in coding-live-cli.spec.ts).
- **Not reachable, covered by a computed-style probe of identical markup:** `.sheet-tabs` (SheetView): it draws tabs only for a file with two or more sheets, and every .xlsx opens in the Office editor, so no file reaches it. The strip is `ui/Tabs.tsx` plus a class that has no CSS of its own, the same component as the Bot editor and Terminal strips (real shots above). The spec injects that exact markup into the running app (`sheet-tabs-probe__*`) and asserts the same skin. The split pair `.bs-group` (Split tabs) was not shot: the harness has no short route to a split; its rules are covered by liquidTabs.test.ts only.
- Known limit: the loading spinner ends within a second or two on a loaded machine; in some variants (for example glass-light) the loading tab has already finished by the shot (its title shows the address). The dark shots catch the spinner; the spec asserts the spinner was visible before the first shot.

**Shots:** `native-mac/shots/LG-TABS/after-r5/` (manifest at `after-r5/MANIFEST.md`): `lg-tabs-surfaces/` (new, plus `manifest.jsonl` with each probe), `lg-tabs/`, `lg-tabs-small/`, `tabstrip-chrome/` (the existing shot specs re-run on the new head, both themes), `native/` (native window captures of browser, browser-narrow, browser-tab-menu, stage-details in glass-light, glass-dark, solid-light, solid-dark).

**Verification (heavy.sh):**
- `tsc --noEmit -p tsconfig.web.json` exit 0.
- `tsx --test liquidTabs.test.ts liquidTabsOff.test.ts`: 12 tests, 12 pass.
- `pnpm test:scoped --no-e2e`: 66 tests, 62 pass, 4 fail: the four known design-tokens failures on build (4px grid `margin-bottom: 6px` in another file, durations, composer, status shimmer).
- e2e large-dark and large-light: surfaces 10 of 10; feat-lg-tabs 2 of 2; feat-lg-tabs-small 2 of 2; fix-browser-theme-active-tab 8 of 8 (4 tests per theme, including the new glass-off one). `feat-tabstrip-chrome` fails in both themes ("chips moved"): it is one of the environment failures recorded in rounds 2 and 3, which fail identically with the glass CSS removed.

**Decisions:** group ring kept on the grouped pill (it is the group's colour marker); glass tabs on the 8 px grid line; spinner timing recorded as a limit rather than slowing the page.

**Merge:** a later fetch showed 25 new commits on origin/build; merged clean (6cbf73ab2). On the merged head: tsc exit 0; test:scoped --no-e2e 62 of 66 (same 4 known); e2e large-dark and large-light: surfaces, feat-lg-tabs, feat-lg-tabs-small and fix-browser-theme-active-tab pass (the glass-off test flaked once at fill alpha 0.745 mid colour-transition; it now polls, then 2 of 2 full runs 8 of 8); feat-tabstrip-chrome fails as before. Native captures re-taken on the merged head into after-r5/native. Shots in after-r5/lg-tabs-surfaces were taken before the merge (the merge touches no tab CSS; the surfaces spec passed again after it).

**Heavy.sh waits:** the first electron-vite build waited about 10 minutes; Playwright runs were admitted in under 10 minutes each; the surfaces runs themselves took 2 to 4 minutes.

## Round 6

Review: native-mac/reviews/LG-TABS-int1226.md. Handoff: handoff/LG-TABS.md (cause analysis and run logs).

**Changed (e2e spec only; no CSS, so no new shots):** merged origin/build 64e5c75a4. `e2e/pr/feat-lg-tabs-surfaces.spec.ts`:
- Terminal test: the failure was a 900px window where Split (⌘I) puts the chat over the Stage as a drawer (`stage.css` `.cs-chat.over`), covering `ntp-start-coding`. The test now presses Full (⌘O) and asserts the drawer is gone before opening the New tab. Not an LG-TABS animation or layout loop; the "not stable" lines were the New tab's brief entrance, and the click then failed on interception.
- Browser-strip test flakes seen on a loaded machine: Pin tab menu retried until visible; audio autoplay retry now blurs before reload and opens a fresh tone tab on later tries.
**Proof:** before the fix small-dark failed the Terminal test 3 of 3 runs (logs in the handoff). After: small-dark 15 of 15 and large-dark 15 of 15 (3 repeats each).
**Left out:** boundingBox polling and a scratch build tree (the cause is in stage.css, untouched by this package). **Decision:** fix the test, not the app: the drawer is intended narrow-window behaviour.
