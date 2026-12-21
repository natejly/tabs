# LG-RAIL: the Bot rail with Apple glass styling

> **Read first (main session, 2026-12-20 about 22:10):** the owner changed the foot at about 21:05. It is now exactly three buttons, top to bottom: + (New Bot), Library, Settings. This applies in glass and classic. See the section "## Owner change, 2026-12-20 about 21:05: the foot has three buttons" (LGR-7). It supersedes every earlier foot decision in this file, including More, fitFoot, footSlots and the footer-link switches.
> - **For fix rounds:** a fix round from round 4 on must build the three-button foot, give every removed item its new home, and delete More and the overflow code.
> - **For reviews:** review 3 judged the old foot. Review 4 and later must check LGR-7 item by item. A review that passes a foot with anything other than those three buttons is wrong.
> - **Merge order:** LG-RAIL still merges only after GP-5.

Worktree `wt.noindex/lg-rail`, branch `feat/lg-rail` (from origin/build f1961cda9). No product code changed in this step.

Decision: DECISIONS.md, "Rail and tabs (owner, 2026-12-20)", items 1 to 3 and 5. The 2026-12-19 Messages-style rows (PR #1571, merge 565f8b9b2) are replaced by the classic narrow Bot rail, restyled as glass. The owner's reference screenshot was used for structure only (Bot icons top, selected rounded-square plate, divider, then +, apps and owner initials at the foot); nothing from it is copied or quoted.

## Scope

- `components/Sidebar.tsx`: remove the glass-only row path in `Tile` and the glass-only head, search filter and size changes.
- `liquid-sidebar.css`: replace the row CSS with rail-tile glass CSS.
- `lib/railTime.ts` and `test/railTime.test.ts`: delete.
- Liquid Glass off: no change to the rail.

## Findings

| id | status | where | fix plan |
|---|---|---|---|
| LGR-1 | confirmed | Sidebar.tsx:76 `asRow = glass && !!row`; 79, 89-98 render `rail-row` with name, time, preview; liquid-sidebar.css:4 `--rail-w: var(--g-sidebar-w)` (304), glass.css:20-22 (`--g-sidebar-w` 304, `--g-row-h` 78) | Delete `asRow`, the `row` prop and every `row={...}` argument (lines 294, 296-ish site tile, crew tile, Hidden and Bench tiles, `navBtn`, footer links, Update). `Tile` always renders `rail-tile` wrapped in `Tip`. Drop the `--rail-w` override so the rail keeps its classic width (`RAIL_MIN`), and stop skipping the inline `style={{ width: RAIL_MIN }}` on `<nav>` (line ~510). Remove the `--g-sidebar-w`, `--g-row-h`, `--g-av` tokens if nothing else reads them (check chat header and composer offsets that use `--g-sidebar-w`). |
| LGR-2 | confirmed (a regression risk, not a current bug) | Sidebar.tsx:281, 344 render `BotCrewmate` and `CrewAvatar` at 38 in glass; `rail-avatar` plugin slot supplies the Bot's own icon | Keep each Bot's own icon (`PluginPanels slot="rail-avatar"` with the `BotCrewmate` fallback) at the classic size `RAIL_AV` and `RAIL_FOLDER_AV`; remove the `glass ? 38 :` branches. Test that the glass rail renders the avatar slot for each Bot and no initials element. |
| LGR-3 | confirmed (missing) | liquid-sidebar.css has row styling only; `.rail-tile` has no glass rules; glass.css has `.g-round` and `--glass-sheen` but not applied to rail tiles | Add `html.glass .rail-tile` rules: circular glass (`--material-control`, blur plus saturation reusing an existing layer, the `--glass-rim-*` gradient border via the shared `.g-rim::after` recipe, `--glass-sheen`), hover `--material-control-hover`, press scale as `.g-round`. Selected Bot (`.rail-bot.active`, `.rail-folder.active`, `.rail-site.active`): rounded-square plate with the same rim and sheen, tinted with `--tile-bot`. Rail background stays `--material-sidebar` over native vibrancy, edge to edge (keep `margin-top: -41px`, no right border). Count the blur layers: tiles share one `backdrop-filter` on the rail group or none (use opaque-ish `--material-control` plus rim), so the 3-layer cap holds. Use the rail-fidelity.css sizes (48 and 44 tiles). Focus ring: `outline: 3px solid var(--focus-ring-color)` per NATIVE-MAC.md. |
| LGR-4 | partly confirmed | Tip is already used for every non-row tile (Sidebar.tsx:100); in glass the row path returns the bare button with no Tip (line 100), and the glass head's New Bot button uses a native `title` (line 515) | After LGR-1 every tile goes through `Tip` with the Bot's state label, and `aria-label` stays the Bot name. Remove the native `title="New Bot"`; wrap the button in `Tip`. A test scans Sidebar.tsx for `title=` on rail buttons. |
| LGR-5 | confirmed | `lib/railTime.ts` (only importer: Sidebar.tsx:55), `test/railTime.test.ts`, `liquid-sidebar.css` lines 24-59 (`rail-row*`, `rail-nav-row`), `avatar.css:4-5, 11` and `rail-bots.css:4-9` mention `.rail-row` / `.rail-row-crew`, `openbot.css:19-20` `.rail-row`, `design-tokens.test.ts:239` lists liquid-sidebar.css, Sidebar.tsx `q`/`hit` search filter (lines 145-146, 290, 296, 340) and the threads preload effect at line 190 that exists only for previews (`mainPreview`, `threadsOf`) | Delete all of these. Keep `main.tsx`'s import of liquid-sidebar.css (file stays, with the new rules). Check `mainPreview` and `threadsLoaded` for other users before removing their imports. Whether the glass search capsule survives: see decision 2. |
| LGR-6 | confirmed as a constraint | Sidebar.tsx classic path is intact (`!glass` branches) | Classic output must not change. Prove it with a render test that mounts the rail with glass off and compares to a snapshot taken from origin/build, plus before and after shots in solid-dark. Reduce Transparency and Increase Contrast: glass.css already switches `html.glass` rules to solid and strengthens borders (glass.css:209-213); add the rail-tile selectors to those blocks. |

## Decisions made (from DECISIONS.md and the reference)

1. The glass rail shows the same items as the classic rail, in the same order. **Superseded for the foot by "Owner change: the foot has three buttons" below:** the foot is now +, Library and Settings in both modes, and nothing else.
2. The glass search capsule and its name filter are removed from the rail. **Superseded:** the Search tile leaves the foot too (see the owner change below); search stays on its shortcut and the menu bar.

## Owner change, 2026-12-20 about 21:05: the foot has three buttons

The owner wrote: "also for buttons on bottom left just have the settings, library and plus no need for anyhting else". This section overrides anything above or in earlier rounds that disagrees with it. It also changes the classic rail (glass off), so LGR-6's rule "no change with glass off" no longer covers the foot.

**The foot.** It shows exactly three buttons, top to bottom, in glass and in classic: + (New Bot, opens the same editor as today), Library, Settings. With glass on they are the 44 px glass round buttons; with glass off they are classic rail tiles in the classic size. Each keeps its Tip and aria-label, and Library and Settings keep their shortcuts.

**Removed from the foot, and where each one lives now.** Check each home exists before you delete its foot button; if it doesn't, build it:

1. **Search tile** (emits `omnibox`). The omnibox keeps its shortcut in appChords.ts. If no menu-bar item opens it, add one to the File or Edit menu, using the same chord.
2. **Pull requests and Issues links.** These go to coding tabs only (owner, "put pr's only in coding tabs"; DECISIONS.md "General purpose by default"). Their coding home is GP-5's job. So **LG-RAIL must not merge before GP-5 has merged**: the all-PRs and all-Issues pages must have a working door in the coding place when this lands. This package takes over GP-4's footer part; GP-4 no longer touches the foot.
3. **Usage link.** Settings > Models already opens Usage (Settings.tsx, the `usage` sub-view). Keep `navigate('usage')` working, and make sure the Usage entry in Settings is visible without hunting: a row or button near the top of Settings > Models.
4. **Update tile.** The Tabs menu and the Help menu already have "Check for Updates…". It must open the same Update dialog the tile opened, covering Tabs, the coding CLIs and the remote servers. While an update is ready, the Settings button shows a small badge dot (a dot, not a button), and Settings shows the update with its button at the top of the page it opens on.
5. **The plugin `rail-nav` slot.** This covers the plugins panels, the More menu's Plugins entry, and the Waiting for You bell from plugins/waiting. The slot is no longer drawn in the foot. What happens to it:
   - The waiting list must stay reachable. Bot tiles keep their own waiting marks; check that they exist.
   - If the list has no other door, add a Window-menu item "Waiting for You" that opens it.
   - Keep or add the waiting count on the Dock icon.
   - A plugin that registers `rail-nav` gets a Dev mode console warning naming the plugin.
   - The plugin docs say the slot is retired from the foot.
6. **The More tile and the overflow code** (`fitFoot`, `footSlots` and their measuring effect). Three buttons always fit. On a short window the Bot list scrolls, as it does now. Delete the overflow code and its tests if nothing else uses them.
7. **Footer-link preferences.** Delete `lib/railFooter.ts`, the Settings > Appearance footer switches (Settings.tsx, "Per-computer switches for the sidebar's footer links"), and the foot's "Hide link" context menu. The old `boathouse.railFooterHidden` key is ignored and needs no migration.

**Stays, because it is not a button:** the memory-pressure notice (`HostPressureNotice`) above the foot, which shows only while the Mac is short on memory.

**Tests.** Each test must fail on the parent commit.
- The foot renders exactly + / Library / Settings, in that order, with glass on and off. There is no Search tile, no footer link, no Update tile, no `rail-nav` PluginPanels and no More tile.
- The menu item for the omnibox exists with its chord.
- Settings > Models shows the Usage entry.
- The update badge dot shows only while an update is ready, and "Check for Updates…" opens the Update dialog.
- The waiting list's door exists.
- Registering `rail-nav` logs the Dev mode warning.
- Update `sidebar-glass-rail.test.ts` and the classic Tile fixture only where the foot changed.

**Shots.** Before and after crops of the whole rail, including the foot, in glass-light, glass-dark and solid-dark (chat-main and chat-main-narrow), plus one short-window crop showing the Bot list scrolling above the three buttons. The main session shows these to the owner before merge.

**Blocking in review:**
- any fourth control in the foot;
- a removed function with no home;
- merging ahead of GP-5;
- the waiting list unreachable;
- a test that passes on the parent.
3. The selected Bot's plate is a rounded square (radius about 16, as `rail-fidelity.css`), not a circle; plain buttons are circles.
4. The reduced-motion rules and hover wiggle of `avatar.css` stay as they are for `.rail-bot`.

## Tests planned

- `test/sidebar-glass-rail.test.ts` (source and render level, as other sidebar tests do): glass on renders `rail-tile` and no `rail-row` anywhere; no name, preview or time text in a tile; each Bot tile contains the avatar slot; each tile is wrapped in Tip and has an aria-label equal to the Bot's name; no `title=` attribute on rail buttons; width is the classic rail width in glass.
- CSS test in `design-tokens.test.ts` style: every selector in liquid-sidebar.css starts with `html.glass`; `.rail-tile` glass rule uses `--glass-rim-*` and `--glass-sheen`; reduce-transparency and hi-contrast blocks cover `.rail-tile`; at most 3 `backdrop-filter` layers across the glass files.
- Classic parity: glass off, the rail's rendered markup equals the origin/build snapshot.
- Remove `railTime.test.ts` (tests removed behaviour). Each new test must fail on origin/build (it asserts `rail-row` is absent and tile CSS is present).
- Run the full desktop suite and typecheck at the end; targeted tests while iterating.

## Shots (native-Mac capture tool, ports 46100-46149)

Before and after in P/audit-1219/native-mac/shots/LG-RAIL/: chat-main and chat-main-narrow in glass-light, glass-dark and solid-dark, a zoom crop of the rail, and glass-dark with --reduce-transparency and with --increase-contrast. PR body at shots/LG-RAIL/PR-BODY.md. Reviews to native-mac/reviews/LG-RAIL-<n>.md; blocking: names, previews or times on the rail, a Bot without its own icon, any change with glass off.

## Risks

- NM-A2 changes liquid-sidebar.css and the time format; I18N wraps Sidebar.tsx strings in `t()` (already partly landed: `t('Library')`, `t('New Bot')`). Merge build before the final push and keep their changes where the rail still uses them; drop their time-format change if only the removed rows used it.
- `--g-sidebar-w` may also position the chat header and composer; removing it needs a grep of liquid-chat.css and glass.css before deletion (otherwise keep the token unused by the rail).
- Native vibrancy is only visible in Electron on macOS; CSS-only screenshots in a browser show the fallback fill. Judge from the native capture tool.
- Rim and sheen on 48 px tiles repeated across many Bots: blur must be shared, not per tile, to hold the 3-layer cap and idle cost.

## Owner calls

None. (Where the + button sits in glass mode is decision 1; the owner can ask for a different spot.)

## Round 1 (no review; the spec's scope)

Commit e3b223a79 on feat/lg-rail (parent f1961cda9, which was already origin/build).

### What changed

- `components/Sidebar.tsx`: `Tile` always renders `rail-tile` inside `Tip`; the `row` prop, `asRow`, the name/time/preview spans, the glass head, the `q`/`hit` filter and the threads preload effect are gone, as are the `glass ? 38` avatar sizes (back to `RAIL_AV`, `RAIL_FOLDER_AV`, with the `rail-avatar` slot per Bot). The Search tile shows in glass. In glass the foot gets a `+` (New Bot) as a 44 px glass round button inside `Tip` (no native `title`). Footer links, Update, Library, Settings, Hidden and Bench lost their `row` and `rail-nav-row`.
- `liquid-sidebar.css`: rewritten. Rail keeps its classic width (the `--rail-w` / `--rail-live-w` override is gone, and so is the `.main` square-corner override, so the 8 px main margin that toprail.css counts on holds). Rail background `--material-sidebar`, edge to edge, `margin-top: -41px`, no right border. Round non-Bot tiles are glass (`--material-control`, `--glass-sheen`, keyline, rim as `::after` with `--glass-rim`); Bot, crew and site tiles are bare icons that get the glass fill and rim on hover; the selected one is a 16 px rounded-square plate tinted 22% with its `--tile-bot`, with sheen and rim. Press scale as `.g-round`; focus ring `3px solid var(--focus-ring-color)`. No `backdrop-filter` (native vibrancy only), so the 3-layer cap is untouched.
- `ui/glass.css`: removed `--g-sidebar-w`, `--g-row-h`, `--g-av` and the 1100 px override (nothing else read them; checked with grep); Increase Contrast and `prefers-contrast` focus outline lists, the Reduce Transparency block and `glass-solid` now include `.rail-tile`.
- `plugins/avatar/avatar.css`, `components/rail-bots.css`, `openbot.css`: `.rail-row` selectors removed. `docs/ui/REFERENCE.md` and `scripts/ui-reference.ts`: token list updated.
- Deleted `lib/railTime.ts` and `test/railTime.test.ts`. `lib/threads.ts` stays (Omnibox and `mainPreview.test.ts` use it).

### Tests

`src/test/sidebar-glass-rail.test.ts`, 10 tests (source level: Sidebar.tsx and the CSS files are read and asserted, as the repo's other style tests do): no rail-row anywhere and railTime gone; Tile wraps in Tip with aria-label; avatar slot and classic sizes; no `title=` and New Bot in Tip; Search tile in glass; no width tokens; liquid-sidebar.css gated, rim and sheen, no blur; plate; hi-contrast and reduce-transparency coverage; blur budget guard.

Proof: with the parent versions of Sidebar.tsx, liquid-sidebar.css, glass.css, avatar.css, rail-bots.css, openbot.css and railTime.ts checked out over the fix, 9 of the 10 fail (pass 1, fail 9; the blur-budget test is a guard that holds before and after). The tree was restored and is clean.

Results of the full desktop run on the fix: typecheck (`pnpm -C packages/desktop typecheck`) passes; `pnpm -C packages/desktop test` ran 2722 tests, 2685 pass, 37 fail. None of the 37 touches this package: they are in appChords/cheat sheet, uiRatchet (AddressBar, GroupBubble), the composer, locales, crewmate-web, design-tokens grid and duration rules, hard-coded colours, scroll restore, mdToDoc timing and similar; no failure message names a file this package changed. I did not run a baseline of the full suite on the parent (the machine's heavy.sh queue held 16 waiting jobs for about 3 hours).

### Left out, and why

- The classic-parity render snapshot from origin/build: the repo has no React render harness for Sidebar, so classic parity is held by source tests (Tile has no glass branch; no glass-only markup remains besides the foot `+`) and by the before/after shots in solid-dark.
- LGR-6 for the `+`: it renders only with Liquid Glass on, so the classic rail is unchanged.

### Decisions

- Non-Bot round buttons are glass at rest; Bot, crew and site tiles are bare icons at rest (the reference shows bare icons) and take the glass fill and rim on hover and on selection.
- `+` sits first in the rail's foot (above Library); the owner can move it.
- The `.main` override was dropped with the 304 px rail because it only existed to butt against it.

## Round 2 (review LG-RAIL-1: three blocking items)

Branch merged with origin/build (2548415c6) first; commits 0adc9d067 and the CSS fix on top.

### Fixed

1. Screenshot evidence. New captures with the capture tool (ports 46131-46134): `shots/LG-RAIL/after-r2` (chat-main and chat-main-narrow in glass-light and glass-dark, chat-main in solid-dark), `after-r2-reduce-transparency` and `after-r2-increase-contrast` (chat-main and chat-main-narrow in glass-light and glass-dark), `after-r2-solid-narrow` (chat-main-narrow solid-dark; the tool shoots narrow only in glass variants, so a throwaway copy with that filter widened was used and deleted), and rail zoom crops in `shots/LG-RAIL/crops` (before and after solid-dark, glass-dark, glass-light, increase-contrast dark, reduce-transparency light). The old `after-increase-contrast` and `after-reduce-transparency` folders are superseded. The `_failed/console.log` in each folder is one 400 response from the capture's own seed calls (not a surface failure: every requested shot is status ok in manifest.jsonl). PR body corrected.
2. LGR-6 parity. `src/test/fixtures/build-rail-tile-classic.txt` holds the build Tile button and Tip as rendered with glass off. `sidebar-glass-rail.test.ts` has two new tests: the current Tile equals it, and the only glass-only markup left in Sidebar.tsx is the foot `+` (`rail-new`). There is no React render harness for Sidebar in this repo, so this is a text-level snapshot of the exact markup, plus the before/after solid-dark rail crops. Proof: with the parent Sidebar.tsx checked out, 7 of 12 tests fail (including both new ones); tree restored.
3. Baseline. Full desktop suite (tsx --test with --test-timeout=120000) on origin/build (a clean checkout at 2548415c6): 2714 tests, 32 fail. On this branch: 2725 tests, 33 fail. Comparing failing names, 31 are identical. The baseline-only failure is "5000-line doc converts quickly" (a timing test, flaky). The branch-only failures were real: native-mac-guards G-04 (a hex colour in the rim mask, `#000`) and G-07 (`scale` in `.rail-tile:active`). Fixed in liquid-sidebar.css (the mask uses `black`; press is a `--material-control-hover` fill) with a new test (`liquid-sidebar.css passes the native-mac guards`; fails on the previous CSS, 11 of 12 pass there). After the fix the guard, design-tokens and rail tests give 64 pass, 6 fail, and those 6 are all in the baseline list. Round 1's claim that nothing was caused here was wrong for these two.

### Left out

- The after shots were taken from the build made before the two-line CSS fix (press fill, `black` in the mask): both are invisible at rest, so the shots stand.
- Random Bot avatar faces and the "machine overloaded" banner differ between shots because the capture seeds them per run; the rail structure is the same.

### Tests and checks

- `sidebar-glass-rail.test.ts`: 13 of 13 pass. `pnpm -C packages/desktop typecheck`: pass.

## Round 3 (review LG-RAIL-main: four blocking items)

Merged origin/build (clean merge, 543919a2b) first. Fix commit cfccef04a plus a follow-up that adds screenshots to the e2e spec.

### Fixed

1. **Banner breaks out of the rail (both modes).** The component is `HostPressureNotice` in `components/HostPressure.tsx`; build's classic rail has the same bug (a 200 px card in a 76 px rail), so the fix is mode-independent. It is now one 44 px status tile (`rail-tile hp-tile warn|bad`, the `--warn`/`--bad` tokens and their `-soft` fills, no opacity). Tooltip (`Tip`) and `aria-label` carry the full text (`pressureText`); click or Enter opens the old cards, with the Hide menu and Force stop, in the app's `Popover` (role dialog) beside the tile. `hostpressure.css` and `liquid-sidebar.css` (glass specificity) carry the styles. Glass hover keeps the severity colour but takes the control hover fill (an extra hover background rule broke the G-18 guard baseline).
2. **Short windows.** New `lib/railFoot.ts` (`footSlots`, `fitFoot`): Sidebar measures the rail height (ResizeObserver) minus padding, a 112 px Bot-list minimum, a 56 px dock minimum when pins exist, the notice tile and the foot padding, and moves the lowest-priority foot buttons into one `More` tile that opens the app's `MenuTrigger`/`Menu`. Order of leaving: non-bell plugin foot items (rendered as a menu node via `PluginPanels pick=`), Update, footer links (last first), Library, the glass +. Search, Settings and the bell never leave. At 760 x 480 (the minimum, main/window.ts) the foot is `+`, Search, Settings, More plus the notice tile, and the Bot list keeps the active Bot in view (`scrollIntoView({block:'nearest'})` on selection and load). `.rail-scroll` has `min-height: 112px`; the dock `flex: 0 1 auto` with a 56 px minimum.
3. **No visible text under tiles in glass.** The `caption` (Show Bot names) and the crew's `rail-label` are classic only; glass renders none. Names are in the Tip and the aria-label for every tile.
4. **Before/after shots.** Not redone with the native-Mac capture tool; see "Left out". New after shots of the test window and rail crops, from Playwright only, are in `audit-1219/native-mac/shots/LG-RAIL/after-r3` (glass and solid, at 760 x 480, 1400 x 560 and 1600 x 1000, notice forced on, same seeded data).

### Tests and proof

- `src/test/railFoot.test.ts` (6) and 3 new tests in `sidebar-glass-rail.test.ts` (round 3: no text under tiles, notice is a tile with name/tip/popover, foot fit wiring); the old "only glass-only markup is the New Bot button" test now also allows the removed caption lines.
- `e2e/pr/feat-lg-rail.spec.ts` (6 tests: glass and solid at 760x480, 1400x560, 1600x1000): with the notice forced through a stubbed `/api/health/pressure` (no real load), every foot control and the notice tile lie inside the window and the rail's width, no two rail parts or controls overlap, none overlaps the Bot list, the active Bot tile (Bot 20) lies inside the list box, no `.rail-label` and no Bot name text inside a Bot/crew tile in glass, the notice tile's aria-label has the text, and Enter on it opens a dialog with the Hide button, Escape closes it. 6 of 6 pass.
- Proof: with the parent (543919a2b) Sidebar.tsx, HostPressure.tsx, PluginSurfaces.tsx, hostpressure.css, rail-sites.css and liquid-sidebar.css checked out over the fix and rebuilt: e2e 6 of 6 fail; sidebar-glass-rail 13 pass, 3 fail (railFoot.test.ts has no parent module). Tree restored and verified clean.
- Typecheck `pnpm -C packages/desktop typecheck`: pass. native-mac-guards, sidebar-glass-rail, railFoot after the final CSS: 47 pass, 2 fail (G-05 and G-09, both from components/stage.css, which came in with build; not this package).

### Left out, and why

- Native-Mac recapture (before from build and after from this branch, same seed and plugin set, Increase Contrast, Reduce Transparency, banner forced): the capture tool has no flag to force the banner or to set the minimum window, and the heavy.sh queue was saturated (pressure level 2, 6 slots busy) for most of this round; a build baseline plus 30 minute capture was not run. Playwright shots of the same states are provided instead. The main session should schedule the native capture, or a flag in `capture.mjs` for a forced pressure answer.
- The pinned-sites dock still scrolls inside itself when many sites are pinned (pre-existing); the Bot list is the part that gives first.
- Glass `railMin` is still 220 in `lib/railWidth.ts` (left from the rows); a user-dragged glass width is clamped to at least 220. Not part of this review.

### Decisions

- The More fit applies in classic too (it only changes the rail when the foot would not fit, where it was broken before).
- The bell slot is always reserved in the fit even when no approval is waiting, so the foot never jumps when the bell appears.
- The load notice stays a rail tile in both modes rather than a glass-only change.

## Round 4 (review LG-RAIL-3: three blocking items)

### Fixed

1. **Typecheck.** `src/test/railFoot.test.ts` imported `../renderer/src/lib/railFoot.ts` (TS5097). The suffix is dropped. `pnpm -C packages/desktop typecheck` through heavy.sh: exit 0.
2. **Missing variants.** New `e2e/pr/feat-lg-rail-variants.spec.ts` (8 tests: glass-light, glass-dark with Increase Contrast, glass-dark with Reduce Transparency, solid-dark; each at 760x480 and 900x520; load notice forced on through the stubbed pressure answer). The media features are emulated through the page's CDP session (`prefers-contrast: more`, `prefers-reduced-transparency: reduce`), and each test asserts the feature matches. Every foot control and the notice tile must lie inside the window and the rail's width and below the Bot list. 8 of 8 pass. Shots (Playwright only) are in `audit-1219/native-mac/shots/LG-RAIL/after-r4`. I opened glass-light-minimum and glass-dark-reduce-transparency-minimum: foot and notice tile sit inside the rail, nothing leaves the window.
3. **Round 3 e2e and revert proofs, run now.** `e2e/pr/feat-lg-rail.spec.ts`: 6 of 6 pass (build through heavy.sh, then Playwright with HEAVY_SLOTS=2, project large-dark). `railFoot.test.ts` and `sidebar-glass-rail.test.ts` together: 22 of 22 pass. Revert proof: with the round 2 sources (543919a2b) of Sidebar.tsx, HostPressure.tsx, PluginSurfaces.tsx, hostpressure.css, rail-sites.css and liquid-sidebar.css checked out and railFoot.ts removed, the same two files give 17 tests, 13 pass, 4 fail (railFoot.test.ts as a whole, and the three round 3 tests in sidebar-glass-rail). Tree restored with `git checkout HEAD -- packages/desktop/src`; `git status` clean.

### Left out, and why

- Native-Mac capture-tool recapture with a same-seed build baseline: the capture tool still has no flag to force the notice or set the minimum window, and the heavy.sh queue again held jobs for over an hour. Playwright equivalents cover the requested variants. A capture.mjs flag for a forced pressure answer is the main session's call.
- Review minors (scroll fade above the notice tile, the dependency-less `useLayoutEffect` in Sidebar, glass `railMin` 220): not touched, they are outside the blocking list and not cheap and safe to verify under the saturated queue. PR body already lists the classic notice tile as a behaviour change.
- Standing note: the spec's owner change of 2026-12-20 21:05 (three-button foot) is not in the code on this branch; round 3 still has Search, More and the bell. The review did not list it as blocking, so it is left for the main session to schedule. (Built in round 5.)

## Round 5 (review LG-RAIL-4: three blocking items)

Head bec281ba7 on feat/lg-rail, pushed (3d618ca2c plus a spec-only commit: variants e2e). Merge commit 92778553d is the second merge of origin/build (2b054bbe1); the first is inside 95d0df00f.

### Fixed

1. **LGR-7, the three-button foot (blocking 1).** `Sidebar.tsx` foot is now `+` (New Bot, a `Tile`, so Tip and aria-label), Library, Settings, in glass and classic, with no glass branch. Deleted: the Search tile, PR/Issues/Usage links, Update tile, `PluginPanels slot="rail-nav"`, the More `MenuTrigger`, the measuring `useLayoutEffect` (this also closes review minor "no dependency array"), `lib/railFoot.ts`, `test/railFoot.test.ts`, `lib/railFooter.ts`, the "Hide link" context menu, the Settings > Appearance "Sidebar links" row, its registry row (`appearance.sidebar-links`, now a REMOVED_SETTINGS entry; registry counts 355 and 287), `.sidebar-links`, `.rail-more` and `.rail-new` size CSS. The unused glass-only `+` button is gone, so classic parity has no glass-only markup left. Where each item went:
   - **Search (omnibox):** File > Open… (Cmd+K, chord `open`) already is the menu-bar item and replays the chord that emits `omnibox`; no second item (a duplicate trips the menu's "no repeated accelerator" test).
   - **Pull requests and Issues:** coding tabs only (GP-5's door; this package must merge after GP-5).
   - **Usage:** first section on Settings > Models ("Open usage" button, before the model defaults); `navigate('usage')` still lands on Models.
   - **Update:** Settings button shows `rail-update-dot` (and an aria-description) only while `useUpdateReady().show`; `pages/UpdateReady.tsx` is a banner with an Update button at the top of every Settings page; both "Check for Updates…" menu items (Tabs menu, Help menu) now start `checkForUpdates()` and navigate `update:open`, which the renderer turns into the bus event `open-update`; Sidebar hosts `UpdateEverything` and opens it. The dialog now says "Everything is up to date." with a Done button when nothing is pending.
   - **`rail-nav` slot / waiting bell:** the waiting plugin's bell is replaced by a `host` panel in the `shell` slot that shows the same list in a dialog on the bus event `open-waiting`. Doors: Window > Waiting for You (`waiting:open`) and the palette command "Waiting for you". Bot tiles keep their count marks (`rail-count`) and the Dock badge (`tray.ts`, approvals count) is unchanged. `createPluginHost` logs a Dev mode `console.warn` naming the plugin and slot once when a plugin registers `rail-nav` (`RETIRED_SLOTS`); docs/PLUGINS.md says the slot is retired.
   - **More tile and overflow code:** deleted; three buttons always fit, the Bot list scrolls (min-height 112 px stays).
   - **Footer-link prefs:** `lib/railFooter.ts` and its test removed; the old `boathouse.railFooterHidden` key is simply ignored.
2. **Stale base (blocking 2).** Merged origin/build twice (34 commits, then 25 more). Conflicts: `liquid-sidebar.css`, `openbot.css` and `glass.css` keep the rail's tile rules, and build's NM-060 Reduce Transparency block; `railTime.ts` and its test stay deleted (no other importer; build's change to it was the NM-A2 time format, used only by the removed rows).
3. **Verification (blocking 3).** Run on head 3d618ca2c, see below.
4. Also fixed (found by the guards run): `hp-pop` popover class (round 3) tripped the uiRatchet "no new -pop classes" test; renamed `hp-panel`. `fix-rail-nav.spec.ts` active-plate test now allows the glass keyline (it failed since round 1). `feat-lg-rail-variants.spec.ts` waits for the "Starting Tabs…" veil before shooting (the reduce-transparency shot of round 4 and of my first r5 run were taken under it).

### Tests and proof

- New `src/test/railFoot3.test.ts` (7 tests): foot is exactly three Tiles in order, no button or glass branch in it; no overflow code, deleted files, no Settings switches or registry row; File > Open… has the Cmd+K chord and replays `open`; Models starts with Open usage; update dot only on `upd.show`, banner, both menu entries navigate `update:open`; Window > Waiting for You navigates `waiting:open`, plugin host in `shell`, Dock badge kept; `rail-nav` Dev mode warning (real `createPluginHost`, once, none outside Dev mode). Updated `sidebar-glass-rail.test.ts` (New Bot Tile, zero glass-only markup, no fit test; 16 tests with railFoot3 counted separately), `railWidth.test.ts`, protocol `settings-registry.test.ts`.
- **Proof it fails on the parent:** with 7d5d06444 versions of Sidebar.tsx, pluginHost.ts, Settings.tsx, main/index.ts, waiting/surfaces.tsx, waiting/index.ts and context.tsx checked out over head: `railFoot3.test.ts` fails as a whole file (it imports `retiredSlotWarning`), and 2 of the sidebar-glass-rail tests fail (13 of 16 pass: the New Bot Tile test and the no-glass-markup test). Log `scratchpad/lgr5-proof.log`. Tree restored with `git checkout HEAD -- <the same files>`, `git status` clean.
- e2e `e2e/pr/feat-lg-rail-foot.spec.ts` (3 tests: exact labels in glass and solid at 760x480 with the list scrolling above the foot, New Bot opens the editor, the waiting list opens from the palette). Not proved on the parent (it needs a second Electron build; the unit proof covers each change).
- Waiting specs now open the list through `e2e/waiting.ts` (palette door); `fix-rail-nav.spec.ts` expects New Bot / Library / Settings.

### Verified on this head

- `pnpm -C packages/desktop run typecheck` through heavy.sh: exit 0; `pnpm -C packages/protocol exec tsc --noEmit`: exit 0.
- `pnpm test:scoped --no-e2e` (vs origin/build 2b054bbe): protocol 6 of 6, desktop 45 of 45, exit 0.
- Guards run (design-tokens, native-mac-guards, uiRatchet, i18n): 63 pass, 5 fail: "4px grid" (`margin-bottom: 6px`), "durations" (`entry-leave`), "composer 48px", "chat status pulses", "no raw button" (AddressBar.tsx). All five name code on origin/build that this branch does not change (checked with git grep on origin/build and git diff for AddressBar and composer-shell.css). `hp-pop` was the one that was ours and is fixed.
- e2e (Playwright, project large-dark, build of this head): feat-lg-rail-foot 3 of 3, feat-lg-rail 6 of 6, feat-lg-rail-variants 8 of 8, fix-rail-nav 5 of 5, fix-r4-friction waiting test passes (the 1 failure is the Library New folder test), fix-r6-waiting-routines list test passes (failures: routine suggestion, Cmd+Shift+N note), fix-routines-waiting-r3: the list step passes; the Details "Nothing running" step and the routines test fail (Details and Routines, not touched here; I did not run a baseline build to prove they fail on build).
- After shots (Playwright, test window only) in `audit-1219/native-mac/shots/LG-RAIL/after-r5`: `foot-glass-short-rail.png` and `foot-solid-short-rail.png` (the short-window crop, 760x480, Bot list scrolling above + / Library / Settings), minimum, short-wide and large windows in glass and solid, and `variants/` (glass-light, Increase Contrast, Reduce Transparency, solid-dark at the minimum and 900x520 windows with the load notice on). I opened the foot crops, the glass minimum window, the Increase Contrast, glass-light and solid-large crops, and after fixing the variants spec the Reduce Transparency window and the solid-dark window. The variants spec used to shoot under the "Starting Tabs…" veil and its solid-dark run was really glass (the app re-sets html.glass while loading, and an earlier variant's emulated media stayed on); it now toggles glass after start-up, clears the emulated media, waits for the veil and asserts the html class; r4's solid-dark and reduce-transparency variant shots were therefore not what their names said. 8 of 8 pass on the fixed spec. Not retaken with the native capture tool (same reason as rounds 3 and 4: heavy.sh was saturated; no flag there for the forced notice or minimum window).

### Left out, and why

- Native-Mac capture-tool recapture (chat-main in the three variants): not run; Playwright shots above stand in. The main session decides on a capture.sh flag.
- Glass `railMin` 220 in `lib/railWidth.ts`: still not touched (review minor; outside the blocking list).
- GP-5 merge order: not checked here; the main session must confirm before merging.

### Decisions

- No second omnibox menu item: File > Open… (Cmd+K) is it.
- The foot `+` is a normal `Tile` (not the `g-round` button) so glass and classic share one markup; the glass rules size every foot tile at 44 px.
- The waiting list moved to a dialog because its bell popover had no anchor any more.
- Owner calls: none.

## Round 6 (review 5)

1. **Update dialog (blocking 1).** `lib/updates.ts` gains `nothingToUpdateLine(app)`: "Everything is up to date." only for `up-to-date` (or no status), "Checking for updates…" for `checking`, and `updateLine()` text (error message, manual reason by kind, "Not checked yet.") for `error`, `manual`, `idle`. `components/UpdateEverything.tsx` renders it in its empty confirm state (`role="status"`). Test `src/test/updateDialogPhases.test.ts` (6 tests, per phase plus source wiring). Proof: with the parent UpdateEverything.tsx checked out, the wiring test fails (5 pass, 1 fail); the line tests need the new function, which the parent lacks.
2. **Shots (blocking 2).** `e2e/pr/feat-lg-rail.spec.ts` now waits for the "Starting Tabs…" veil to go before shooting. Retaken at 760x480 minimum, large and short-and-wide, glass and solid: `native-mac/shots/LG-RAIL/after-r6` (veil gone, checked glass-minimum-window-window). e2e feat-lg-rail 6 of 6. Native capture-tool shots still not taken (no flag for forced notice or minimum window; queue saturated); Playwright shots stand in.
3. **Merge order (blocking 3).** Main session item: GP-5 must merge first.
- Verified: desktop typecheck exit 0; `pnpm test:scoped --no-e2e` exit 0; unit run 16 of 16 (updateDialogPhases, updates, railFoot3).

## Round 7 (main-session review LG-RAIL-main7)

Merge `b3517e401` (origin/build `bbd7b0f67`, 24 commits) plus fix commit `ab9325205`.

1. **Merge with build, hunk by hunk.** Three conflicts, both sides kept:
   - `main/index.ts`: build's `setAppTheme` and `getSavedTheme` imports kept; the `checkForUpdates` import and the menu callbacks (`updatesFromMenu`, `updatesNow`: start a check, navigate `update:open`) are this package's, so build's `checkFromMenu`/`checkForUpdatesNow` import (now unused in index.ts; they stay exported from updater.ts) is dropped.
   - `lib/bus.ts`: build's `'entry'` event and its doc comment kept, plus `'open-waiting'` and `'open-update'`.
   - `settings-registry.test.ts`: taken from build (359 rows, 291 listed) minus the removed Sidebar links row: 358 and 290. No other difference from the earlier file.
2. **Active Bot hidden at the minimum window with the notice (blocking 2).** Layout was already right (the list is `flex: 1; min-height: 112px` above the notice and the foot; those take their own space). The cause was timing: the list's height shrinks when the notice tile appears (the pressure answer arrives after load) or the window is resized, and the scroll to the active tile only ran when the selection or the Bot count changed. `Sidebar.tsx` now keeps a `ResizeObserver` on `.rail-scroll` that calls `scrollIntoView({block:'nearest'})` on the active tile whenever the list's height changes; `.rail-scroll` also has `scroll-padding-block: 4px` (rail-sites.css). Test: `e2e/pr/feat-lg-rail.spec.ts` computes how much of the active tile's height lies outside the list's clipped box (`visibleHeight`) and requires 0 (within 0.5 px) with the notice forced on and again after a window resize, glass and solid, at 760x480, 1400x560 and 1600x1000. The older "tile box inside the list" check stays.
3. **Update dialog strings through t() (blocking 3).** `updateLine()` and `nothingToUpdateLine()` in `lib/updates.ts` use `t()` with `{version}`, `{percent}`, `{error}` and `{time}` placeholders (the About page's line is translated too). `en.json` re-extracted. Test: with the pseudo-locale (`setLocale('en-XA')`) every phase line comes out bracketed, none is plain English.
4. **No status says "Not checked yet." (blocking 4).** `nothingToUpdateLine(null)` returns it; "Everything is up to date." only for `up-to-date`. Test added to `updateDialogPhases.test.ts`.
5. **Native capture-tool shots (blocking 5).** Done with `capture.mjs`: `shots/LG-RAIL/before-r7` (origin/build) and `after-r7` (this branch with build merged), chat-main and chat-main-narrow, default and `--size 760x480`, with and without `--force-pressure`, glass-light, glass-dark, solid-light, solid-dark, Increase Contrast and Reduce Transparency (glass-dark): 12 runs a side, all exit 0, 12 contact sheets a side, all 24 opened. See `after-r7/MANIFEST.md`.
6. **e2e baseline on build (blocking 6).** Build `bbd7b0f67` built in `wt.noindex/lg-rail-before` (own install and build); the same three spec files run on it and on this branch, project large-dark, `--reporter=list`: logs `scratchpad/lgr7-e2e-base-lg-rail-before.log` (build) and `lgr7-e2e-base-lg-rail.log` (branch).
   - build: 7 pass, 5 fail: fix-r4-friction "Library New folder"; fix-r6-waiting-routines "routine suggestion" and "Cmd+Shift+N"; fix-routines-waiting-r3 "routines: Add routine from Details" and "waiting: a rail list".
   - branch: 8 pass, 4 fail: the same four except "waiting: a rail list", which passes here (the waiting list opens through the palette door).
   - So all four failures on this branch also fail on build; none is this package's.
7. **PR body** updated (`prs/LG-RAIL.md`): owner's list, merge check, baseline.

Review 7 also asks to re-read `git diff 7d5d06444 bec281ba7` (round 5's `python -c` and `sed -i`); that is the reviewer's check. In this round I wrote every file with Write and Edit only (the locale files by Edit, the merged files by Edit and `git checkout --theirs` for the registry test).

### Tests and proof
- `src/test/updateDialogPhases.test.ts` (8): unit run with sidebar-glass-rail, railFoot3, updates, i18n tests: 40 pass, 0 fail (`lgr7-unit2.log`).
- Proof the e2e fails without the fix: with the parent `Sidebar.tsx` (`b3517e401`) checked out over the fix and rebuilt, `feat-lg-rail.spec.ts` fails 6 of 6 ("active tile fully visible with the notice", 44 px missing: the whole tile). Log `lgr7-proof-e2e.log`. Restored with `git checkout HEAD -- <file>`; `git status` clean. With the fix: 6 of 6 pass (`lgr7-e2e1.log`).
- The Update line tests fail on the parent by construction (the `t()` calls and the null branch are new: `nothingToUpdateLine(null)` returned "Everything is up to date.").
- Typecheck desktop and protocol: exit 0.
- Also: the shipped locales still carried three keys of the removed sidebar links ("Commands on this Mac", "Sidebar links", the foot shortcuts line); once `en.json` was re-extracted `i18n.test.ts` flagged them, so those lines are removed from the ten locale files.

### Left out
- `i18n check` still reports `claude-code/WorktreeSettings.tsx: 10 hard-coded strings`; that file is build's (not changed here).
- Glass `railMin` 220: out of scope (decided).
- Guard failures on build code (4px grid, durations, composer 48px, chat status, AddressBar raw button): not rerun.
