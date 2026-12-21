# NATIVE-MAC: build spec for a Tabs that looks and behaves like a native Mac app

Written 2026-12-20 from the native-Mac audit. Owner request: "I also want UI fixes so it looks like a native Mac app." Base: origin/build 7bc2d5f89 (`wt.noindex/nm-shots`), Electron 45.3.4 (Chromium 156), macOS 27.3 on the audit Mac.

Path shorthand used below: `R/` is `packages/desktop/src/renderer/src/`; `main/`, `shared/`, `preload/` and `D/` are under `packages/desktop/src/` (`D/test/` is `packages/desktop/src/test/`). Card ids A-nn and B-nn are in `cards-A.json` and `cards-B.json`; lens ids are W (window), T (type and colour), C (controls), S (surfaces), X (web-app tells). `cards.html` shows every card with its screenshot and the NM row it maps to.

## 0. Inputs and what was missing

All inputs were present: the five lens files (`lens-window.md`, `lens-type-colour.md`, `lens-controls.md`, `lens-surfaces.md`, `lens-tells.md`), `REFERENCE-HIG.md`, `cards-A.json` (44 cards), `cards-B.json` (33 cards), `shots/before/INDEX.md` (122 images), `DECISIONS.md`, `docs/ui/REFERENCE.md`, `docs/ui-rules.md` and `audit-1219/design/liquid-glass-spec.md`.

Limits that shape this spec:

- `lens-window.md` and `lens-type-colour.md` were written before `REFERENCE-HIG.md` existed. Their numbers are marked "confirm"; every number in this file comes from REFERENCE-HIG (measured on this Mac) or is labelled a design decision. Where a lens and the HIG file disagree the HIG file wins (22 pt controls and 38 x 22 switches in the lenses are 24 pt and the measured switch sizes here).
- The "before" captures are of an unfocused window (traffic lights grey, selection in the inactive state) and native menus, context menus and popovers are separate windows that a window capture does not contain. Acceptance therefore uses a forced-key hook (NM-005), DOM fallbacks and template dumps where a native surface is involved.
- Three cards missed their subject and need a recapture: A-09 (message context menu absent), A-30 (tooltip absent) and A-33 (the Attach menu was not open). They are folded into NM-025, NM-027 and NM-044.
- A red team reviewed this file on 2026-12-20 (`REDTEAM.md`). Its findings are applied: rows NM-053 to NM-061 are its missing rows, NM-062 to NM-066 come from its package changes, 17 wrong rows are fixed in place and the impossible ones are settled in the row text and in the closing section 'Changes after red team'. Source ids RT-M1..M9 (missing rows), RT-W1..W17 (wrong rows), RT-I1..I5 (impossible rows) and RT-P1..P12 (package changes) number the items of that file's sections 1 to 4 in order.
- The tree does not build or run the coding surfaces as committed (five source bugs, INDEX caveat): row NM-052.
- Unknowns that REFERENCE-HIG section 14 lists (focus ring thickness, tooltip delay, menu radius, sheet and popover metrics, overlay scroller thickness, default sidebar width, motion timings) are decided here as design values and each row says so; a builder who measures such a value off-screen (the AppKit measurement of NM-009 item 5; the run rules forbid capturing any window except the test window) replaces the decision and records the number in the PR.

## 1. Principles

### 1.1 What "native" means for Tabs

Someone who lives in Finder, Messages, Mail, Notes, Xcode and System Settings cannot tell from looks or behaviour that Tabs is a web app. Nine rules follow from the audit; every NM row serves one.

1. **System type, system colour.** SF through `system-ui`, 13 pt chrome, label colours as alphas, neutral surfaces, the user's accent. No bundled fonts, no ink buttons, no beige.
2. **Native sizes and shapes.** Controls are 24 pt (20 small), rounded rectangles at 6.5 pt, capsules at 28 pt and above; rows are 24, 32 or 40; hairlines are one device pixel.
3. **The window has a state.** Key and inactive look different: grey selection and grey accent controls, no ring, subdued materials.
4. **The pointer and the keyboard behave.** Arrow everywhere except links and text; chrome is not selectable or draggable; native overlay scrollbars; Return, Esc and ⌘. in alerts; standard menu items and shortcuts.
5. **Menus and alerts are system objects.** Context menus, pop-up menus, the menu bar and confirmations use `Menu.popup`, `Menu.setApplicationMenu` and `dialog.showMessageBox` (a sheet when a parent window is passed). A DOM popover remains only where it holds rich content.
6. **Quiet motion.** 150 to 250 ms ease-in-out, no overshoot, no ambient loops, no scale on press.
7. **Content is solid, chrome is material.** Unchanged from G1: Liquid Glass is an option; with it off Tabs is still native.
8. **Native behaviours outside the web view**: title-bar double-click, close and full screen, Dock menu, About panel, file drops, notification actions, restoration.
9. **No web tells**: no hover fill on rows, no underlined buttons, no skeletons, no hand cursor, no ring spinner, no toast for success.

### 1.2 Reconciliations with DECISIONS

DECISIONS "Native Mac look" says Liquid Glass stays an option on by default; with it off Tabs is still native; the browser area keeps Chrome's layout, metrics and behaviour drawn with macOS materials and type; Settings keep T3's structure and modal route drawn natively; shortcuts stay in `appChords.ts`; public Electron APIs only. Where a row contradicts an earlier decision it says so. The earlier decisions that move:

| Earlier decision | What changes | Rows |
|---|---|---|
| G1 item 1: with the switch off "today's look stays exactly as it is" | Superseded for type, colour, controls and the sidebar structure. Glass-off keeps its solid materials but is native (source-list sidebar, system accent, SF). The "exactly" clause is retired by the Native Mac look decision ("with it off, Tabs is still native"). | NM-001..009, NM-037 |
| G1 item 2: popovers, menus, palette and toasts are glass with about 90 percent fill (DOM) | Context and pop-up menus become `NSMenu` (the system draws the glass). Popovers with rich content, the palette and the error toast stay DOM glass. Success and info leave toasts. | NM-025, NM-045 |
| G1 accent and the deliberate ink buttons (REFERENCE "colour is for the ring") | System accent drives controls, selection and links in every mode; ink survives as the user-picked "Graphite (ink)" accent. | NM-004, NM-029 |
| S1 item 4: Settings metrics nav 240, content 896, section 16/600, row 14/500 | Structure, route, pages, order, search, reset and deep links stay. Type, row heights and control sizes become native and the width tokens take new values; the tests that pin the old values change on purpose. | NM-047, NM-002 |
| REFERENCE rules: controls radius 8, no pill; 32 px buttons; menus radius 16 and 32 px items; dialogs 400/520/720; "never native `title`" | Controls follow HIG 5.2/5.3; menus are NSMenu; alerts follow NSAlert; in-page `Modal` forms keep their widths. The `title` ban stays (tooltips are restyled, not replaced). REFERENCE is regenerated with `pnpm ui:ref`. | NM-008, 009, 025, 026, 027, 029 |
| Chrome parity defaults (232 px tabs, 34 px toolbar, PR #1519 title bar) | Kept. Row height stays 40 pt (HIG unified compact) rather than 52 so the tab strip keeps Chrome's metrics. Page scrollbars, focus ring, cursors, type, colours and menus follow macOS. | NM-012, 038, 051 |
| Chrome window chords that collide with app chords are context-sensitive (appChords.ts) | ⌘W follows the same rule: Browser tab focus closes the tab, a closable thread or tab closes it, otherwise it closes the window. Hold-to-quit (a Chrome app behaviour, not browser-area layout) becomes a setting, off by default. | NM-017 |
| "Sidebar resize removal" cut and "Match T3 fully" (owner answer 2) | Resize, snap-collapse and persisted width return. | NM-037 |
| Avatar and character presence (memory, not DECISIONS) | Ambient idle loops are off by default; characters still react while a run works or waits. A setting restores them. | NM-014 |
| `ui-rules.md` rule 1 (no gradients or glow) | Unchanged. The Liquid Glass rim and sheen exception stays. | none |

### 1.3 Where the lenses disagree and what wins

| Question | Lens positions | Decision |
|---|---|---|
| Style the scroll thumb or leave it | T-21 and B-32 say style `::-webkit-scrollbar`; W-06, C-03, S-03, X-02 say leave the native overlay | Leave native. HIG 11.5 [P]: any `::-webkit-scrollbar` rule turns overlay scrolling off. Guard G-02. |
| Mono stack | T-07 says `ui-monospace` is correct | HIG 1.4 [P]: `ui-monospace` and `'SF Mono'` do not resolve in Chromium 156; the stack ends in Menlo, AppKit's fixed-pitch default. |
| Font stack head | `-apple-system` (S-01, T-01) vs `system-ui` | `system-ui` (HIG 1.4 [P]: `-apple-system` as a family is not recognised). |
| Control height 22 or 32 | C-22, S-32, X-13 give 22; the current app uses 32 | HIG 5.2 [M] on macOS 27.3: medium 24, small 20, large 28 capsule. |
| Switch 38 x 22 (C-07, B-21) | fittingSize values are 20 x 44 (small) and 24 x 54 (medium) | Use the HIG sizes; confirm the drawn track against a System Settings capture (HIG 14). |
| Window corner radius | G1 spec: 10; AppKit window: about 21 pt | The OS draws the corner; web content draws concentric inner radii; NM-008 measures the real Tabs window. |
| Tooltips: native `title` (C-12 a, X-12) or restyled `Tip` (C-12 b) | | Restyled `Tip`; `title` ban kept because HIG 11.6 leaves the Chromium tooltip look unverified. |
| Toolbar 52 (S-12) vs the 40 pt row | | Keep 40 pt (HIG unified compact: lights at x 12, y 13). Chrome's tab strip lives in that row. |
| Chat text size | S-02 keeps 15 for transcripts | 13/20 in chat and the composer; 15/22 stays for Library viewers and `.md` documents (`--t-reading`). One token flips it back if the owner objects. |
| Hold-to-quit | W-10 | Off by default, setting kept (NM-017). |
| Tab order | C-23 reduces keyboard reach | Follow `AppleKeyboardUIMode` with a switch to override (NM-036). |

### 1.4 Target numbers

Source tags: [A Sn] Apple HIG page n; [M] measured by AppKit on this Mac (macOS 27.3, SDK 27.3); [P] Electron 45 probe; [E] Electron docs; [D] design decision in this spec because HIG is silent ([U]). Full detail and the URL list are in `REFERENCE-HIG.md`.

**Type (HIG 1.1 [A S1], confirmed [M])**

| Style | Web weight | Size / line | CSS token |
|---|---|---|---|
| Large Title | 400 | 26 / 32 | `--t-26` |
| Title 1 | 400 | 22 / 26 | `--t-22` |
| Title 2 | 400 (600 emphasised) | 17 / 22 | `--t-17` |
| Title 3 | 400 (600) | 15 / 20 | `--t-15` |
| Headline | 600 (AppKit Bold; Tabs never uses 700) | 13 / 16 | `--t-13` + weight |
| Body | 400 | 13 / 16 (chat 13 / 20 [D]) | `--t-13` |
| Callout | 400 | 12 / 15 | `--t-12` |
| Subheadline | 400 | 11 / 14 | `--t-11` |
| Footnote, Caption | 400 | 10 / 13 | `--t-10` |
| Tool tip | 400 | 11 / 14 [M `toolTipsFont`] | `--t-11` |
| Mono | 400 | 12 / 16 [D]; Menlo 11 is AppKit's default [M] | `--mono` |

Family `system-ui` [P]; no `letter-spacing` on system-ui [P]; minimum 10 pt, no Light/Thin/Ultralight [A S1].

**Colour (HIG 2.2, 2.3 [M], sRGB; light / dark)**

| Role | Light | Dark | Token |
|---|---|---|---|
| Label | #000 a .847 | #FFF a .847 | `--label` |
| Secondary label | #000 a .498 | #FFF a .549 | `--label-2` |
| Tertiary label (placeholder, disabled) | #000 a .259 | #FFF a .247 | `--label-3` |
| Quaternary label | #000 a .098 | #FFF a .098 | `--label-4` |
| Separator | #000 a .10 | #FFF a .12 | `--sys-separator` |
| Fills 1-5 | #000 a .098 / .078 / .047 / .027 / .008 | #FFF same alphas | `--fill-1..5` |
| Window / content background | #FFFFFF | #1E1E1E | `--sys-window`, `--sys-content` |
| Under-page background | #F6F6F6 | #282828 | `--sys-under` |
| Accent (multicolor, blue) | #007AFF | #007AFF | `--accent-sys` |
| Selection, key window | #0064E1 | #0059D1 | `--sel-bg` |
| Selection, inactive | #DCDCDC | #464646 | `--sel-bg-inactive` |
| Selected text background | #B3D7FF | #3F638B | `::selection` |
| Link | #0068DA | #419CFF | `--link` |
| Focus ring colour | accent a .498 | accent a .498 | `--focus-ring-color` |
| systemRed / Orange / Yellow / Green / Blue | #FF383C #FF8D28 #FFCC00 #34C759 #0088FF | #FF4245 #FF9230 #FFD600 #30D158 #0091FF | `--bad --warn-fill --ok --info` |

Accent options are listed in HIG 2.3 (graphite is grey, not blue). The window background of a real window with a toolbar may composite a material under it (HIG 2.2 note): sample a live capture before copying.

**Controls (HIG 5.2, 5.3 [M], points)**

| Control | Mini | Small | Medium | Large | Extra large |
|---|---|---|---|---|---|
| Push, pop-up, pull-down, segmented | 16 | 20 | **24** | 28 | 36 |
| Text field | 19 | 22 | **24** | 24 | 24 |
| Search field | 16 | 22 | **24.5** | 28 | 36 |
| Stepper height (width) | 16 (13) | 20 (17) | **24 (20)** | 28 (23) | 36 (30) |
| Switch height (width) | 16 (36) | 20 (44) | 24 (54) | 28 (64) | 36 (80) |
| Checkbox, radio | 12 | 14 | **16** | 18 | 18 |
| Slider | 12 | 14 | 16 | 20 | 20 |
| Progress bar / spinner | 12 / 10 | 12 / 16 | 20 / 32 | 20 / 32 | 20 / 32 |
| Text size | 9 | 11 | 13 | 13 | 13 |
| Corner radius (push) | 4.25 | 5.5 | **6.5** | capsule (14) | capsule (18) |

Default hit target 28, minimum 20 [A S19]. Dense chrome uses small; grouped form rows use the mini switch [A S8].

**Toolbar, title bar and sidebar (HIG 4.1-4.3 [M])**

| Item | Value |
|---|---|
| Window corner | OS-drawn continuous curve, about 21 pt; web inner radii concentric |
| Titlebar-only height / lights | 32 pt; lights 14 x 14, x 9 / 32 / 55, y 9 |
| Unified compact toolbar row | 40 pt; lights x 12 / 35 / 58, y 13; platter 24 pt. **Tabs uses this** (row 40, Chrome tab strip) |
| Unified toolbar row | 52 pt; lights x 19 / 42 / 65, y 19; item platter 36 pt (circle 36), separator 1 x 28 |
| Window title / subtitle | 13 pt bold / 11 pt secondary (Headline / Subheadline) |
| Sidebar row (small / medium / large) | 24 / 32 / 40 pt; indent 12 pt per level; minimum 144, 1 pt divider |
| Inspector width | 270 pt fixed (Xcode style) |
| Tabs sidebar [D] | default 240, min 200, max 380, snap closed under 160, auto-collapse under 960 px window width. With Liquid Glass on, the Bot list stays the narrow icon rail too: the Messages-style rows (304 wide, 78 tall) are withdrawn (owner, 2026-12-20; DECISIONS "Rail and tabs") |

**Menus, alerts, scrollers, pointer**

| Item | Value |
|---|---|
| Menu row / separator / padding / font | 24 / 11 / 5 / SF 13 [M] (DOM fallback uses the same numbers) |
| Alert | 260 wide, 64 pt icon, 28 pt buttons, 16 pt margins; default button trailing; Cancel never default; Esc and ⌘. cancel [A S13] |
| Sheet scrim [D] | 12 percent black light, 32 percent dark, no blur |
| Tooltip [D] | 11/14, 4 px radius, hairline, no shadow, 1000 ms first show |
| Scroll bars | native overlay, follows System Settings [P]; never styled |
| Cursor | arrow except links (pointing hand), text (I-beam), splitters (resize), draggable content (hand) [A S17] |
| Motion [D] | 150 to 250 ms ease-in-out, menus fade 100 ms, no overshoot, nothing animates idle |
| Focus ring [D, thickness [U]] | 3 px, offset 0, accent a .5, radius follows the control |

### 1.5 Severity and effort

Severity is the highest of the merged sources: **high** = an immediate "this is a web app" tell or a broken surface; **medium** = visible on inspection; **low** = polish. Effort: S under half a day, M about a day, L several days or touching many files. Package size below counts S=1, M=2, L=4.


## 2. Rows

Every lens finding and every card id appears in exactly one or more Sources lines below (coverage check: 0 missing of 212; rows NM-053 to NM-066 were added after the red team and cite its ids). A row lists all merged ids; a duplicate is any id listed in more than one row only where the finding spans two concerns.

### NM-001 The UI font is the system font (SF), not Inter or Space Grotesk

- **Sources:** T-01, T-02, S-01, X-15, B-31, T-07
- **Severity / effort / package:** high / S / NM-A1
- **Evidence:** `--font` is `'Inter', -apple-system, ..., 'Segoe UI', system-ui` (R/styles.css:113), so the `-apple-system` entry is never reached and every control, menu and row is Inter. `lib/appearance.ts:6-8` swaps the meaning of the Settings options ("System" renders Inter, "Inter" renders the system stack). Space Grotesk (`--font-display`, `@font-face` at styles.css:190) is used by `editor-fidelity.css:4,18` and `Crewmate.tsx:46` only. `--font-mono` and `--font-sans` are used 15 times and defined nowhere (`SettingsShortcuts.tsx:72` is invalid CSS). `MermaidBlock.tsx:31` sets `sans-serif`. `-webkit-font-smoothing: antialiased` at styles.css:198. Cards: B-31 (all UI text is Inter at 13-15 px, not SF).
- **Native target:** `font-family: system-ui` (REFERENCE-HIG 1.4 [P]: resolves to the `.SF NS` variable font with the optical-size axis; `-apple-system` as a family and `ui-monospace`/`'SF Mono'` are not recognised in Chromium 156). Tracking comes from CoreText: no manual `letter-spacing` (HIG 1.3 [P]). Form controls need `font: inherit` (default is 13.333 px Arial). Mono: a stack ending in Menlo, AppKit's fixed-pitch default (HIG 1.2 [M]).
- **Change:** 1. `--font: system-ui, sans-serif`; `--mono: Menlo, monospace` (`'SF Mono'` and `SFMono-Regular` are dead entries in Chromium 156, only Menlo resolves; REDTEAM note to NM-001); define `--font-mono: var(--mono)` and `--font-sans: var(--font)` once or replace the 15 uses. 2. Delete both `@font-face` rules, `--font-display`, and `assets/fonts/inter-latin-wght-normal.woff2` and `space-grotesk-latin-wght-normal.woff2`. 3. `lib/appearance.ts` `FONTS`: `system` is the system stack; keep a legacy `inter` value only as a migration alias to `system`; drop the New York serif option if it has no user (check `settings` enum in `packages/protocol`; a persisted value must still validate). 4. `editor-fidelity.css:4,18` use `var(--font)` at 17/600 (Title 2 emphasised); `Crewmate.tsx:46` uses `system-ui` at 600. 5. Mermaid theme `fontFamily` reads `--font` at render. 6. Delete `-webkit-font-smoothing: antialiased` and `text-rendering: optimizeLegibility` after a before/after pixel compare shows no change on Retina (both are no-ops for grayscale text since macOS 10.14; they only matter as a web tell in code review). 7. Remove `Segoe UI` from the stack and from `SheetEditor.tsx`; keep a Windows/Linux fallback through `html[data-platform]` only if the Windows build still ships (the `--font` default for non-mac is `system-ui, 'Segoe UI', sans-serif`). 8. `pages/Settings.tsx:223` labels follow.
- **Files:** `R/styles.css (token block, @font-face, line 198)`; `R/lib/appearance.ts`; `R/pages/Settings.tsx (font option)`; `R/components/editor-fidelity.css`; `R/components/crewmate/Crewmate.tsx`; `R/components/MermaidBlock.tsx`; `R/pages/SettingsShortcuts.tsx`; `R/widgets/widgets.css`; `R/plugins/claude-code/diff.css`; `R/plugins/claude-code/tab/tab.css`; `R/assets/fonts/ (delete)`; `packages/protocol settings enum (alias only)`
- **Acceptance:** Retake `chat-main`, `settings-general`, `browser`, `composer` (glass-light, glass-dark, solid-light, solid-dark where captured). They must show SF glyph shapes (single-storey `a` is not used by SF; the digits `1`, `3` and the `⌘` glyph match Finder), no Inter. Assertions (guard G-03): no `font-family` value outside `var(--font)`, `var(--mono)`, `inherit`; `--font` contains no `Inter`, `Space Grotesk` or `Segoe UI`; no `@font-face`; `appearance.ts` maps `system` to `system-ui`. A Playwright-free probe in the capture tool reads `getComputedStyle(body).fontFamily` and checks `document.fonts` has no loaded face.
**Contradiction / reconciliation:** Contradicts REFERENCE 'Type' table (`--font` starts with Inter). Applies the DECISIONS 'Native Mac look' rule: with Liquid Glass off Tabs still uses system type.


### NM-002 One type scale, 13 pt body, whole-pixel sizes, HIG line heights

- **Sources:** S-02, T-03, T-04, T-05, T-06, X-16, B-20, X-15
- **Severity / effort / package:** high / M / NM-S1
- **Evidence:** Body is 15 px (`openbot.css:9`, `--fs-3`); two token families exist (`--fs-*` 353 uses in 15 files, `--t-*`). 170 literal `font-size: Npx` in 22 files (styles.css 31, stage.css 25, firstrun.css 17, chromeimport.css 17), 12 fractional or em sizes (12.5, 13.5, 11.5, 10.5, 0.88em, 0.94em), 28 px once. Settings uses 16/14 (`--set-sec-title`, `--set-row-title`, styles.css:127). Line heights 20/18/16 and unitless 1.3-1.6. 130 `font-weight: 600`, 3 at 700 (`workitem.css:35`, `tab/view.css:59,60`); `.btn` is 500. Tracked letter-spacing in styles.css (`.lib-badge`, `.lib-wave b`, `.lib-fallback b`) and `workitem.css:35`, uppercase at `tab/view.css:100`. Card B-20: Settings section titles are 22 px bold where System Settings uses 13 px semibold headers.
- **Native target:** Type styles (HIG 1.1 [A S1], confirmed by `NSFont.preferredFont` [M]): Body 13/16, Callout 12/15, Subheadline 11/14, Footnote 10/13, Headline 13/16 (web weight 600), Title 3 15/20, Title 2 17/22, Title 1 22/26, Large Title 26/32. Minimum 10. Weights: regular for rows, buttons, menu items, sidebar rows and fields; 600 only for window/sheet titles, section headers and the selected-row emphasis (HIG 1.1, section 12).
- **Change:** 1. Tokens: `--t-10`, `--t-11`, `--t-12`, `--t-13`, `--t-15`, `--t-17`, `--t-22`, `--t-26` with paired `--lh-*` (13/16, 12/15, 11/14, 10/13, 15/20, 17/22, 22/26, 26/32). Remove `--t-28`. 2. Codemod `var(--fs-N)` to the `--t-*` it aliases (353 sites), then make `--fs-*` removed; replace each of the 170 literals by the nearest step (14 to 13 or 15, 12.5 to 12, 13.5 to 13, 11.5 to 11 or 12, 16 to 15 or 17, 18/19/20 to 17 or 22, 9/10 to 10). Exceptions: spreadsheet grid 14.67 (`styles.css:2876`) and code `em` sizes become `var(--t-12)`. 3. `body { font: 400 var(--t-13)/var(--lh-13) var(--font) }`; chat transcript, owner bubbles and the composer field are 13/20 (decision, see NM-040); `--t-reading` 15/22 stays for Library document viewers and `.md` docs. 4. `--set-sec-title: var(--t-15)`, `--set-row-title: var(--t-13)`; row descriptions Callout 12. 5. `.btn`/`.ui-btn` weight 400 (`.btn:327` is 500). Drop 700 to 600. Remove the five tracked rules and the uppercase on `.tm-group`; keep the pairing-code spacing in `SettingsDevices.tsx:138`. 6. Line-height 1.45-1.6 stays only on `.md`, docs and viewers. 7. Add the guards G-05, G-09, G-10.
- **Files:** `R/styles.css`; `R/openbot.css`; `R/components/stage.css`; `R/components/onboarding/firstrun.css`; `R/plugins/chromeimport/chromeimport.css`; `R/components/entries/approval-fidelity.css`; `R/components/workitem.css`; `R/widgets/widgets.css`; `R/components/steerplan.css`; `R/components/addressbar.css`; `R/plugins/boathouse-browser/handoff.css`; `R/components/chat-fidelity.css`; `R/plugins/claude-code/tab/view.css`; `R/plugins/genui/genui.css`; `R/components/modelpicker.css (all CSS files carrying `--fs-*` or px sizes: 22 files)`; `D/test/design-tokens.test.ts (update 'type tokens are whole px', Settings type tests on purpose)`
- **Acceptance:** Retake `chat-main`, `composer`, `settings-general`, `stage-details`, `palette` in glass-light and solid-dark. Each must show 13 px chrome text (measure a sidebar row, a button, a menu item in the screenshot: cap height of 'H' about 9.4 px at 13 px) and no row taller than its HIG row. Assertions: G-05 (no `font-size: <n>px` outside token definitions, no `var(--fs-*)`), G-09 (no weight 700, 600 only on allowlisted selectors), G-10 (no non-zero `letter-spacing` except `.pairing-code`). `design-tokens.test.ts` 'type tokens' assertions are rewritten to the new scale.
**Contradiction / reconciliation:** Contradicts DECISIONS S1.4 (Settings row title 14/500, section title 16/600) for type only; structure, route and pages stay (reconciliation in 'Native Mac look'). Contradicts REFERENCE 'UI 13/20 ... reading 15/22' only by giving chat 13/20.


### NM-003 Neutral macOS surfaces, alpha label colours, separators and 0.5 pt hairlines

- **Sources:** T-08, T-09, T-17, T-18, T-22, T-23
- **Severity / effort / package:** high / S / NM-A1
- **Evidence:** Light surfaces are beige (`--surface #f0eee9`, `--border #e4e2dc`, frame `#f6f5f2`, red channel 6-12 above blue) and light text is blue-tinted (`--text #1a1a22`); dark `--bg #171717` sits below any system content colour (`#1e1e1e`). Nothing reads `systemPreferences.getColor` (0 hits). Labels are three opaque hexes with no quaternary, so placeholder, disabled and secondary are the same grey. Every field and button has a 3:1 outline (`--control-border #727272` / `#838388`). 407 `border: 1px` declarations and no 0.5 px hairline. 96 `opacity: .N` dims (styles.css 47, timeline.css 11, view.css 6). The macOS accent on white 13 px text is 4.0:1 (T-23).
- **Native target:** Light/dark measured sRGB (HIG 2.2 [M]): label rgb(0 0 0 / .847) / rgb(255 255 255 / .847); secondary .498 / .549; tertiary .259 / .247; quaternary .098 / .098; separator .10 / .12; windowBackground #FFFFFF / #1E1E1E; underPage #F6F6F6 / #282828; fills systemFill .098 down to quinary .008. Hairline = one device pixel. Disabled = tertiary label colour, not opacity. Buttons and fields have a bezel, not a 3:1 outline; 3:1 outlines return only under `prefers-contrast: more` (HIG 2.4: Increase Contrast).
- **Change:** 1. New `main/systemPrefs.ts` (extends the pattern of `main/accent.ts`): on start, on `nativeTheme 'updated'`, on window focus and on `AppleColorPreferencesChangedNotification` it sends the colours `systemPreferences.getColor` can name (`label`, `secondary-label`, `tertiary-label`, `quaternary-label`, `separator`, `window-background`, `control-background`, `under-page-background`, `selected-content-background`, `unemphasized-selected-content-background`, `selected-text`, `link`, `keyboard-focus-indicator`; the 45.3.4 type list has these names and returns `#RRGGBBAA`). `getColor` has no fill colours (systemFill to quinary): fills and, unless a spike shows the label colours come back with their alpha, the label alphas stay constants from the HIG 2.2 table keyed on light and dark (REDTEAM RT-W17). The test fakes only names that exist; `lib/appearance.ts` writes them as `--sys-*` custom properties. 2. `--bg/--surface/--surface-2/--border/--text/--text-2/--text-3` default to the `--sys-*` values with the HIG table as the fallback (Windows, Linux, tests); the theme palettes in `packages/protocol/src/themes.ts` that are not 'System' keep their own colours but lose the beige and blue tints (light `--surface #f5f5f5`, `--border` is `--sys-separator`). 3. Add `--label`, `--label-2`, `--label-3`, `--label-4` (alpha) and `--fill-1..5`; alias `--text*` to them. Placeholder and disabled use `--label-3`. 4. (Moved to NM-062, REDTEAM RT-P2.) The 96 `opacity` dims become `--label-3/4` or `--fill-disabled`. 5. Define the token `--hairline: 1px; @media (min-resolution: 2dppx) { :root { --hairline: 0.5px } }` here; replacing the 407 `1px` borders and `0 0 0 1px` rings is NM-062 (verify 0.5 px renders on this Mac first, record in the PR). 6. Controls: border replaced by a `--fill-control` face plus a `0 0 0 var(--hairline) var(--sys-separator)` bezel; `@media (prefers-contrast: more)` restores `--control-border`. 7. Text on the accent fill keeps the 4.5:1 darkening (NM-004); add the 4.5:1 check to `themes.test.ts` for every `--*-text` token.
- **Files:** `main/systemPrefs.ts (new)`; `main/index.ts (one line: start it)`; `R/main.tsx`; `R/lib/appearance.ts`; `R/styles.css (token blocks)`; `packages/protocol/src/themes.ts`; `R/ui/primitives.css (colour tokens only)`; `D/test/themes.test.ts`
- **Acceptance:** Retake `chat-main`, `settings-general`, `stage-details`, `coding-session`, `browser` in glass-light, glass-dark, solid-light, solid-dark. Light panels must read neutral grey/white (sample pixels: no channel spread above 2) and 0.5 pt hairlines must show on the Retina capture. Assertions: unit test feeds a fake `getColor` map and expects the `--sys-*` properties; a test that `themes.ts` light and dark neutrals have max channel spread of 2.
**Contradiction / reconciliation:** Contradicts REFERENCE ('Never dim text with opacity' is kept; 'control-border 3:1 outline' is removed) and the earlier a11y choice of a 3:1 control outline (themes.ts `controlBorder`); Increase Contrast keeps it.


### NM-004 The system accent colour drives controls, selection and links in every mode

- **Sources:** C-01, T-10, W-20, T-13, S-34, C-16, T-23
- **Severity / effort / package:** high / M / NM-A1
- **Evidence:** `--accent` is near-white ink (`#ececec`) in dark and near-black (`#1a1a22`) in light (styles.css:43,146); primary buttons, checked controls, progress and `accent-color` on range and checkbox inputs are ink. The system accent reaches the renderer only as `--glass-sys-accent` (R/main.tsx:45) for the selected Bot row and the owner bubble under Liquid Glass; `glassAccent()` darkens it until white text passes 4.5:1, and graphite or multicolour falls back to `TABS_BLUE #0b6cdb`, which is not `controlAccentColor`. Text selection uses `--accent-soft` (7% wash). Links use `--accent` (ink): `a:hover` underlines (styles.css:205-207, openbot.css:28). `AppleHighlightColor` is never read.
- **Native target:** `controlAccentColor` #007AFF (multicolor and blue), per-accent table in HIG 2.3 [M] (purple #953D96/#A550A7 ... graphite #989898/#8C8C8C). List selection in a key window is `selectedContentBackgroundColor` (#0064E1 / #0059D1 for blue), not the raw accent (HIG 2.3). Text selection `selectedTextBackgroundColor` (#B3D7FF / #3F638B). Links `linkColor` #0068DA / #419CFF (HIG 2.2). Graphite is grey. Multicolor is not distinguishable from blue by `getAccentColor()`: use `getUserDefault('AppleAccentColor', 'string')` (HIG 13 item 10). CSS `AccentColor` is Chromium's own and must not be used (HIG 11.2). White 13 px text on #007AFF is 4.02:1, accepted by the platform for default buttons (HIG/T-23); text that is not a button label keeps the 4.5:1 rule.
- **Change:** 1. `main/accent.ts` and `shared/glassAccent.ts` send `{accent, selectedContent, selectedText, link, highlight, graphite}` in all modes, on the existing `desktop:glassAccent` channel plus `AppleColorPreferencesChangedNotification` (rename the channel to `desktop:systemAccent`, keep a deprecated alias for one release). 2. Renderer: `--accent-sys` (control accent), `--sel-bg` (selectedContent), `--sel-bg-text`, `--link`. Default `settings.accent` becomes `system`: `--accent = --accent-sys`, `--accent-fg` white (ink on yellow). The hand-picked swatches in `themes.ts:9-16` stay as explicit user choices; add 'Graphite (ink)' for the old look. 3. Primary `.ui-btn`, `.btn.primary`, checked `.ui-check`, `.ui-track`, `.progress`, `accent-color` on `input[type=range|checkbox|radio]` read `--accent`. 4. `::selection { background: var(--sys-selected-text) }`. 5. `a`, `.md a` use `--link`; underline only inside prose (`.md a`, `.bubble a`); chrome 'link buttons' are NM-034. 6. The 4.5:1 darkening is kept for `--accent-text` (accent used as text colour) only. 7. Update the Colour comment in REFERENCE (`pnpm ui:ref`) and the design-tokens assertions that pin `--accent` to ink.
- **Files:** `main/accent.ts`; `shared/glassAccent.ts`; `R/main.tsx`; `R/lib/appearance.ts`; `R/styles.css (token block, a, ::selection, range/checkbox)`; `R/openbot.css (links)`; `R/ui/primitives.css (accent consumers)`; `R/ui/glass.css (`--glass-accent`)`; `packages/protocol/src/themes.ts (accent options, default)`; `D/test/design-tokens.test.ts, themes.test.ts`
- **Acceptance:** Retake `settings-appearance` (accent row), `composer` (send button), `confirm-delete-bot`, `chat-main` in glass-light, glass-dark, solid-light, solid-dark; the test window is multicolor so the default button must be #007AFF-based. Assertions: with `getAccentColor` stubbed to red, graphite and multicolor the `--accent` property is #E0383E-family, grey, #007AFF; `a` colour equals `--link`; no `accent: var(--text)` ink on `.ui-btn.primary`.
**Contradiction / reconciliation:** Contradicts DECISIONS G1 item 2 (system accent only for the selected Bot row and owner bubble) and the deliberate ink buttons in REFERENCE. Applies 'Native Mac look': with Liquid Glass off Tabs still uses the system accent.


### NM-005 Key and inactive window states: grey selection and grey accent controls when the window is not key

- **Sources:** T-11, C-11, S-09, B-28, A-15
- **Severity / effort / package:** high / M / NM-A2
- **Evidence:** `html.blurred` is set on blur (R/App.tsx:83) but only pauses animation and drops glass blur (styles.css:2399, ui/glass.css:217); `rg ':window-inactive|unemphasized'` finds nothing. The selected Bot row stays saturated accent in an unfocused window (cards A-15, B-28). Selected rows in solid mode use `--accent-soft`/`--surface-2` (`.doc-list li.on`, `.ftree-row.on`, `.lib-row[aria-current]`). All captures are of an inactive window (INDEX caveat), so no focused shot exists.
- **Native target:** Key window: selection `selectedContentBackgroundColor` with white text. Inactive: `unemphasizedSelectedContentBackgroundColor` #DCDCDC / #464646 with normal text; selected text `unemphasizedSelectedTextBackgroundColor`; default button and checked controls become grey; focus ring hidden; materials subdued (HIG 2.2 [M], 3.1 [A S6]: inactive windows do not use materials).
- **Change:** 1. Tokens `--ctl-accent` (= `--accent-sys` key, grey when blurred), `--sel-bg`, `--sel-fg`, `--sel-bg-inactive`, `--sel-fg-inactive`. 2. Under `html.blurred` redefine them; every accent consumer (NM-004 list) reads `--ctl-accent`; every selected row class (`.rail-row.active`, `.rail-tile.active`, `.set-nav [aria-selected]`, `.palette li.sel` when the palette is open in a blurred window, `.doc-list li.on`, `.ftree-row.on`, `.lib-row[aria-current]`, sessions rows, tab selection) reads `--sel-*`. 3. Hide `:focus-visible` rings and the text caret colour changes under `html.blurred`. 4. Confirm that the renderer `blur`/`focus` events fire for BrowserWindow focus changes (they do when the page has focus; if a Stage `<webview>` holds focus the event may not fire): add `win.on('blur'|'focus')` to `desktop:windowKey` in `main/window.ts` only if the capture shows the renderer misses it, and then add it with a one-line change (owner of window.ts is NM-D1; coordinate through the channel name `desktop:windowKey`). 5. Test hook: `html[data-force-key=false]` lets the capture tool shoot the inactive state without stealing focus.
- **Files:** `R/styles.css (selected-row rules, html.blurred)`; `R/App.tsx (blurred class, force-key hook)`; `R/liquid-sidebar.css`; `R/openbot.css`; `R/components/stage.css`; `R/ui/primitives.css`; `R/ui/glass.css`; `R/liquid-overlay.css (palette selection)`
- **Acceptance:** New capture with the `--force-key=true|false` flag that NM-066 adds to `tools/capture.mjs`: on `chat-main`, `settings-general`, `palette`, `coding-sessions-list` in glass-light and glass-dark: key = accent fill and white text, inactive = grey (#DCDCDC / #464646 family) and normal text, no ring. Assertion: with `html.blurred`, computed `background-color` of `.rail-row.active` equals `--sel-bg-inactive`; G-class test lists every selected-row selector and fails if one reads `--accent` directly.

### NM-006 One system focus ring: accent at 50 percent, drawn on fields on mouse focus too

- **Sources:** T-12, C-02, S-33, X-05, A-23
- **Severity / effort / package:** high / S / NM-A1
- **Evidence:** Three focus looks: a grey 2 px outline (`styles.css:213`), an indigo `--info` ring (`ui/primitives.css:20-26`, `openbot.css:35-36`, `liquid-overlay.css:25,60`) and border-colour-only replacements. 103 `outline: 2px` declarations in 27 files, 55 `outline: none|0` in 17 files, 49 `box-shadow: 0 0 0 Npx` rings. Text fields draw no ring (styles.css:366-368). `--info` (#4750c4 / #8d97ff) matches no system colour. Cards: A-23 (composer indigo 2 px rectangle), A-06, B-12, B-16 (omnibox, new tab search).
- **Native target:** `keyboardFocusIndicatorColor` = accent at alpha 0.498 (HIG 2.2, 5.5 [M]). Thickness, offset and corner treatment are [U] in the HIG file (no focused AppKit capture); decision: 3 px ring, 0 offset, radius follows the control, drawn for keyboard focus on buttons and for any focus on text and search fields, hidden when the window is inactive. Chromium's `outline: auto` is a dark ring (HIG 11.3 [P]) and must not be used.
- **Change:** 1. `--focus-ring-color: color-mix(in srgb, var(--accent-sys) 50%, transparent)`; `--focus-ring: 0 0 0 3px var(--focus-ring-color)`. 2. One rule in `styles.css`: `:focus-visible { outline: 3px solid var(--focus-ring-color); outline-offset: 0 }`; text fields, search fields and `select`: `:focus` (any focus) with the same ring; rows and list items draw it inset (`outline-offset: -3px`). 3. Delete `--ui-focus` and the `--info` overrides (`openbot.css:35-36`, `liquid-overlay.css:25,60`, `stage.css:276`, `tab.css:113,145,147`). The 103 local `outline: 2px` and 55 `outline: none|0` declarations in the other 27 files are deleted by the sweep NM-062, which depends on this one rule (keep `outline: none` only where a custom ring is drawn by this row's token). 4. Sidebar rows and palette rows show selection, not a ring. 5. Under `html.blurred` and `prefers-contrast: more` use `--text` at 100% ring colour. 6. Update the REFERENCE 'Focus' section and the uiRatchet note.
- **Files:** `R/styles.css`; `R/ui/primitives.css`; `R/openbot.css`; `R/liquid-overlay.css`; `R/liquid-sidebar.css`; `R/components/stage.css`; `R/plugins/claude-code/tab/tab.css`; `R/widgets/widgets.css`
- **Acceptance:** Retake `composer`, `popover-model-picker`, `browser`, `settings-search`, `palette` glass-light and glass-dark with the field focused. The ring must be a 3 px translucent accent band hugging the control radius. Assertion G-06: no `outline: 2px`, no `outline: none|0` without a `:focus-visible`/`:focus` replacement that sets `var(--focus-ring-color)`; zero `--info` uses as an outline colour.

### NM-007 Status, destructive and literal colours come from the system set or named tokens

- **Sources:** T-14, T-15
- **Severity / effort / package:** medium / M / NM-S1
- **Evidence:** Status tokens are custom (`--bad #f57a75`/`#b0242a`, `--ok`, `--warn`, `--info` indigo). Destructive buttons are a filled red slab (`ui/primitives.css:9-11,42`). Hex literals outside token blocks: 103 declarations in 17 CSS files (styles.css 55, toprail.css 10, ui/glass.css 10), 29 `rgb()/rgba()`, and 108 hex strings in 21 renderer TS/TSX files (TermView 37, AvatarParts 33, Pebble 10). Fallbacks such as `#d23`, `#c00`, `#d9534f`, `#2fa36b`, `#888`, GitHub alert and syntax palettes, Google Sheets blue `#1a73e8` x7.
- **Native target:** System colours measured (HIG 2.2 [M]): red #FF383C/#FF4245, orange #FF8D28/#FF9230, yellow #FFCC00/#FFD600, green #34C759/#30D158, blue #0088FF/#0091FF, indigo #6155F5/#6D7CFF, gray #8E8E93/#98989D. UI chrome uses semantic colours only; document paper, terminal themes, brand marks and Chrome-faithful tab-group colours may stay literal as named tokens (HIG 2.1).
- **Change:** 1. `--bad/--ok/--warn/--info` map to systemRed/Green/Orange/Blue for fills, dots and icons; the darkened values remain as `--*-text` where text needs 4.5:1. 2. Destructive buttons (NM-029): neutral face, red label (`--bad-text`), red fill only while pressed or when it is the sole default action in an alert. 3. Keep `--paper`, `--term-*`, `--tg-*`, brand marks and avatar art as named tokens in one `tokens-art.css`; convert the rest (`#282828/#2e2e2e/#323232` stage fallbacks, `#f4c64e`, `#d23/#c00/#d9534f/#2fa36b/#888`, `#0B0B10`, `#3b45c9`, `#fbf9f4`, `#7a766b`, `#15121c`, the GitHub alert palette) to tokens. 4. Guard G-04 with an allowlist for the art files; the package that adds it fixes the listed violations first.
- **Files:** `R/styles.css`; `R/ui/primitives.css`; `R/ui/glass.css`; `R/components/toprail.css`; `R/components/stage.css`; `R/components/quicklook.css`; `R/components/botweb.css`; `R/components/rail-sites.css`; `R/plugins/botcomputer/botcomputer.css`; `R/tokens-art.css (new)`; `packages/protocol/src/themes.ts`; `D/test/design-tokens.test.ts or the new native-mac-guards.test.ts`
- **Acceptance:** Retake `chat-main` (error card, waiting approval), `confirm-delete-bot`, `coding-diff`, `toast` glass-light and glass-dark. Status dots and icons must sample as system colours. Assertion G-04: hex and `rgb()` literals appear only in custom-property definitions and the art allowlist.

### NM-008 Radii follow the HIG controls and the window corner; shadows only on floating surfaces

- **Sources:** T-19, T-20, X-18
- **Severity / effort / package:** medium / M / NM-A1
- **Evidence:** Radii: `--radius-sm 8, md 12, lg/xl/panel/bubble 16`, glass `--gr-*` base 10, literals off-scale (3, 5, 7, 9, 13, 14: 32 literals). `box-shadow` with a visible value in about 20 files (styles.css 78, glass.css 21, stage.css 13); `--shadow-2: 0 12px 40px` used 20 times; `.btn:active { transform: translateY(.5px) }` (styles.css:331). `liquid-glass-spec.md` takes the window radius as 10 from the Messages screenshot while an AppKit window measures about 21 pt on macOS 27.3.
- **Native target:** Push buttons: mini 4.25, small 5.5, medium 6.5 radius; large 28 and extra large 36 are capsules (HIG 5.3 [M], about 0.5 pt error). Toolbar platters are capsules. Window corner: the OS draws it (continuous curve starting about 21 pt from the corner, HIG 4.1 [M]); web content draws no outer radius and inner radii are concentric: inner = outer minus inset (HIG 13 item 13). Shadows belong to windows, menus, popovers, sheets and floating glass bars; cards, rows, tabs and chips are flat; buttons darken on press and never move.
- **Change:** 1. Tokens `--r-mini 4`, `--r-small 6`, `--r-control 6.5` rounded to `6px`, `--r-capsule 999px`, `--r-card 10` (grouped list, System Settings), `--r-panel` = `calc(var(--window-r) - var(--frame-gap))` with `--window-r: 21px` from the capture check; `--gr-*` re-derived from `--window-r` and recorded in liquid-glass-spec.md. 2. Map literals 3/5/7/9/13/14 to the scale. 3. `--shadow-2` and `--glass-shadow-pop` only on `[role=menu]`, popover, dialog, toast; remove shadows on cards, tab strips, chips and the composer; delete the `translateY` press rule. 4. REFERENCE rules 'controls radius 8, no pill' and 'menus radius 16' are rewritten with `pnpm ui:ref`; `design-tokens.test.ts` radius tests change on purpose. 5. Verify the window corner on a real Tabs capture and write the measured value into the PR.
- **Files:** `R/styles.css`; `R/ui/primitives.css`; `R/ui/glass.css`; `R/glass.css`; `R/components/stage.css`; `R/components/browserstrip.css`; `R/openbot.css`; `R/components/editor-fidelity.css`; `docs/ui/REFERENCE.md (generated)`; `docs/ui-rules.md`; `D/test/design-tokens.test.ts (radius tests)`; `audit-1219/design/liquid-glass-spec.md (radius note)`
- **Acceptance:** Retake `chat-main`, `stage-details`, `confirm-delete-bot`, `settings-general` glass-light and solid-dark: panel corners are concentric with the window corner (inner radius = outer minus inset, check the bottom-left of the main panel against the window corner in a zoom), no shadow on cards or tab strips. Assertion G-13: `border-radius` literals only from the scale; G-17: `box-shadow` allowed only on the overlay selectors list.
**Contradiction / reconciliation:** Contradicts REFERENCE 'controls radius 8, no pill' and 'Cards 12, panels 16' (HIG medium control 6.5, capsule at large); the Liquid Glass `--gr-*` base of 10 is re-derived, not removed (G1 item 5 says the scale derives from the window radius, so the rule is kept and the base is corrected).


### NM-009 Control size and shape tokens: mini, small, medium, large, extra large

- **Sources:** C-22
- **Severity / effort / package:** medium / S / NM-A1
- **Evidence:** Only two sizes exist: `md` 32 and `sm` 28 (`ui/Button.tsx`), legacy `.btn.sm` 26, `.chip` 30 and 26, menu rows 32, fields 32, segmented 32, palette rows 38, glass field 36 and bars 35. No 24, 20 or 16 px size, no `--ctl-h-*` tokens.
- **Native target:** Heights in points (HIG 5.2 [M], SDK 27.3): push button, pop-up, pull-down, segmented 16 / 20 / 24 / 28 / 36 (mini, small, medium, large, extra large); text field 19 / 22 / 24 / 24 / 24; search field 16 / 22 / 24.5 / 28 / 36; checkbox and radio 12 / 14 / 16 / 18; slider 12 / 14 / 16 / 20; stepper 16 / 20 / 24 / 28 / 36 high; switch 16x36 / 20x44 / 24x54 / 28x64 (fittingSize only; the drawn track is measured off-screen, item 5); menu row 24, separator 11, padding 5; default hit target 28, minimum 20 (HIG 4.5 [A S19]). Text sizes 9 / 11 / 13 / 13 / 13. Mini to medium are rounded rectangles, large and extra large are capsules (5.1).
- **Change:** 1. Define `--ctl-h-mini 16px`, `--ctl-h-small 20px`, `--ctl-h-medium 24px`, `--ctl-h-large 28px`, `--ctl-h-xl 36px` and the matching `--ctl-r-*` in `styles.css`. 2. Policy only here; the TSX `size` prop is added by the skin rows NM-029 to NM-033 so this package and NM-F1/NM-F3 never edit the same component (REDTEAM RT-P4). `Button`, `Field`, `Select`, `SegmentedControl`, `Switch`, `Checkbox` take `size: 'mini'|'small'|'medium'|'large'`; default medium (24). Dense chrome (Settings rows, popovers, sidebars, inspectors) uses small (20). Toolbars use large capsule items (28) except the browser toolbar, which keeps Chrome's 32 metric (DECISIONS Chrome parity). 3. Hit areas stay 28 minimum through padding on the pseudo-element (`ui-hit`), not by enlarging the control. 4. Update the REFERENCE rule '32px buttons'. The skins that consume the tokens are NM-029 to NM-033. 5. Measure off-screen, not against System Settings (REDTEAM RT-W7: the run rules forbid capturing any window but the test window): `tools/hig-measure/ctl.swift` renders `NSSwitch`, `NSPopUpButton`, `NSSegmentedControl` and `NSSlider` at each control size into an `NSBitmapImageRep` with `cacheDisplay(in:to:)` and prints the alpha bounds (flag `--appkit-sizes`, built by NM-066); the drawn sizes go to REFERENCE-HIG section 5 and are used instead of `fittingSize`, which the HIG file notes can differ.
- **Files:** `R/styles.css (token block)`; `docs/ui/REFERENCE.md (generated)`; `D/test/design-tokens.test.ts`
- **Acceptance:** Retake `settings-general`, `composer`, `confirm-delete-bot` in glass-light: a default button measures 24 pt (48 px on the 2x capture) and a Settings select 20-24 pt. Assertion G-20: `height` of `.btn`, `.ui-btn`, `.ui-field`, `.ui-seg`, `.ui-menu-item` is a `--ctl-h-*`/`--row-h-*` token, not a px literal (8 violations today: `.btn` 32, `.btn.sm` 26, `.ui-btn` 32 and 26, `.ui-btn.sm` 28, `.ui-menu-item` 32, `.ui-field` 32, `.ui-seg` 32).
**Contradiction / reconciliation:** Contradicts REFERENCE 'Dialogs ... 32px buttons' and 'Menus items 32px tall'; DECISIONS 'Native Mac look' says native-sized controls.


### NM-010 Buttons, rows, tabs and menu items keep the arrow cursor; the hand is for links

- **Sources:** C-04, S-04, X-01
- **Severity / effort / package:** high / M / NM-S2
- **Evidence:** `button { cursor: pointer }` (styles.css:209) and 184 `cursor: pointer` rules in 24 CSS files (styles.css 102, stage.css 12, widgets.css 12, tab.css 7, browserstrip.css 6) plus inline `cursor: 'pointer'` in `BotEditor.tsx:450`. `not-allowed` appears 8 times in 2 files. Glass rows already use `cursor: default` (liquid-sidebar.css:25).
- **Native target:** HIG 8.1 [A S17]: standard (buttons, tabs, rows, toolbar items, controls) arrow; pointing hand only for links; I-beam on editable or selectable text; open/closed hand on draggable content; resize cursors on dividers; not-allowed means operation not allowed, never a disabled button.
- **Change:** 1. `html { cursor: default }`; delete `button { cursor: pointer }`; delete the 184 declarations. 2. One rule in `ui/primitives.css`: `a[href], .link, .link-btn, .md a { cursor: pointer }`. 3. Keep `text` on fields and editable content, `col-resize`/`row-resize` on the four splitters (`.splitter`, `.stage-divider`, `.cd-grip`, `.fv-grip`), `grab` only on canvases. 4. Disabled controls keep the arrow (`not-allowed` removed). 5. Browser strip tabs and toolbar buttons also keep the arrow (Chrome on macOS does). 6. Add guard G-01.
- **Files:** `R/styles.css`; `R/components/stage.css`; `R/widgets/widgets.css`; `R/plugins/claude-code/tab/tab.css`; `R/components/browserstrip.css`; `R/components/entries/approval-fidelity.css`; `R/components/modelpicker.css`; `R/components/onboarding/firstrun.css`; `R/components/workitem.css`; `R/plugins/genui/genui.css`; `R/components/BotEditor.tsx`; (24 CSS files in total)
- **Acceptance:** Retake `chat-main`, `settings-general`, `browser`, `stage-library` glass-light. Capture tool hover pass: move the pointer over a button, a sidebar row, a tab and a menu item and record `getComputedStyle(el).cursor` in manifest.jsonl (all `default`); over an `<a>` in markdown it is `pointer`. Assertion G-01: `cursor: pointer` appears only in link selectors (184 violations today; list in section 3).

### NM-011 Chrome is not selectable or draggable; content is

- **Sources:** C-24, X-03, X-04
- **Severity / effort / package:** high / M / NM-B2
- **Evidence:** The only chrome rule is `openbot.css:126` (`button, [role=tab], ... .rail, .chat-head ... { user-select: none }`); `user-select` appears on 27 lines in 15 files, all local. Page titles, settings labels, banners, empty states and sidebar text outside `.rail` are selectable with an I-beam. No `-webkit-user-drag` rule exists; 39 of 45 `<img>` elements have no `draggable={false}`.
- **Native target:** NSTextField labels are not selectable; only content (messages, documents, fields, file names while renaming) selects. Icons and thumbnails do not drag; files and items do (HIG 8.1: open hand for draggable content).
- **Change:** 1. `html { user-select: none; -webkit-user-select: none; cursor: default }`. 2. Opt-in `:is(.md, .bubble, .prose, .tool-out, input, textarea, [contenteditable], pre, code, .selectable, .ip-pm, .fr-ta, .cm-content, .xterm, .term, .cd-line, .doc-body) { user-select: text; cursor: auto }`; audit chat transcript, tool output, Library file text, diff bodies, doc viewers, terminal, settings descriptions that a user copies (API paths, ids) and add `.selectable`. 3. `img, a, svg { -webkit-user-drag: none }`; opt-in `[draggable=true], .selectable img { -webkit-user-drag: element }` for Library thumbnails and chips that really drag. 4. Add guard G-21 (positive assertion that the root rules exist) and one e2e-style check in the capture tool: select-all inside a chat sentence copies text, drag across a Settings heading selects nothing.
- **Files:** `R/openbot.css`; `R/styles.css`; `R/ui/primitives.css`; (15 CSS files with local user-select)
- **Acceptance:** Capture tool selection probe (flag `--selection-probe`, NM-066) on `chat-main` and `settings-general`: triple-click a transcript sentence (selected text length > 0) and a Settings section title (length 0); screenshot both states glass-light. Assertion G-21: `html` has `user-select: none`; `img` has `-webkit-user-drag: none`.

### NM-012 Native overlay scrollbars everywhere, in the app and inside web pages

- **Sources:** W-06, T-21, C-03, S-03, X-02, B-04, B-09, B-32
- **Severity / effort / package:** high / S / NM-S2
- **Evidence:** `* { scrollbar-width: none }` and `::-webkit-scrollbar { display: none }` (styles.css:215-216) hide every scrollbar; local repeats in browserstrip.css:3-4, rail-sites.css:17-18, toprail.css:36-40, styles.css:545-546 and 2992; `.codeblock pre` forces a thin classic bar (styles.css:928). `main/webGuard.ts:7 NO_SCROLLBAR_CSS` injects `*::-webkit-scrollbar { display: none !important }` into every guest page, so web pages in the browser area have no scrollbar either. Cards: B-04 (diff clipped with no scroller), B-09 (terminal no scrollbar), B-32 (Settings long pages).
- **Native target:** Chromium on macOS draws the system overlay scrollers and follows System Settings 'Show scroll bars' (HIG 11.5 [P]: gutter 0 by default; styling `::-webkit-scrollbar` turns overlay scrolling off; `scrollbar-width` and `scrollbar-color` are supported). Chrome never hides page scrollbars. Legacy scroller 17 pt (HIG 5.6 [M]) appears with a mouse or 'Always'.
- **Change:** 1. Delete the two global rules and every `scrollbar-width: none` except the horizontal strips that Chrome also hides: `.bs-list`, `.bs-bot-list`, `.top-rail .bs-scroll`, `.rail-sites-dock`, `.lib-pane-actions .lib-chips` (allowlist in G-02). `.rail-scroll` (styles.css:545) scrolls vertically and gets a native bar. 2. Delete `NO_SCROLLBAR_CSS`, its `insertCSS` call (`main/web.ts`) and the assertion in `webGuard.test.ts:158`. 3. Delete the `.codeblock pre` override. 4. Never add `::-webkit-scrollbar` rules (this supersedes the lens suggestion in T-21 and B-32 to style a thin thumb: it would switch the native overlay off). 5. Check layouts that relied on zero-width bars: `scrollbar-gutter: auto` on panes with `overflow: auto`, and re-check the edge-fade masks in chat and Library. 6. Diff and terminal bodies (`overflow-x: auto`) show the native horizontal scroller.
- **Files:** `R/styles.css`; `R/components/browserstrip.css`; `R/components/rail-sites.css`; `R/components/toprail.css`; `main/webGuard.ts`; `main/web.ts`; `main/webGuard.test.ts`; `R/plugins/claude-code/diff.css`; `R/components/stagepanels.css`
- **Acceptance:** Retake `chat-main`, `settings-keybindings`, `coding-diff`, `coding-terminal`, `browser` glass-light, plus one capture with a long local page in the browser tab. The legacy scroller ('Show scroll bars: Always') is a spike, not a given (REDTEAM RT-W16, I5): Chromium takes the scroller style from `NSScroller.preferredScrollerStyle`, which the OS sets from the system preference and a notification, so an argument-domain `AppleShowScrollBars` may not flip it. The PR tries it once; if the style does not flip, the capture is dropped, the acceptance is layout only (`scrollbar-gutter: auto` panes keep their width) and the legacy style is recorded as device-untested and in LIMITS.md (NM-061). Assertions: G-02 (no `::-webkit-scrollbar`, `scrollbar-width: none` only on the allowlist); `webGuard.test.ts` asserts the injected CSS no longer exists.
**Contradiction / reconciliation:** Browser-area constraint: page scrollbars follow Chrome (DECISIONS 'Native Mac look').


### NM-013 No hover fill on rows or cards, no press movement; buttons darken while pressed

- **Sources:** C-25, X-06, S-31, T-20
- **Severity / effort / package:** medium / M / NM-S2
- **Evidence:** 277 `:hover` rules in 40 CSS files; 39 set a background on a row, item, card or tile selector (styles.css 18, ui/primitives.css 3); 11 raise an input border on hover. 17 `:active` rules apply `transform` or `scale` in 9 files (`.btn`, `.chip`, `.rail-tile`, `.g-round`, `.lib-card`, `.dp-row`). `.btn:active { transform: translateY(.5px) }`, `.g-round:active { scale: .94 }`.
- **Native target:** AppKit buttons have no hover state (toolbar items show a bezel on hover; menu items fill with the selection colour); rows have none either, only pressed and selected. Buttons darken instantly while the mouse is down and never move (HIG section 8, source-list rows in Finder/Mail/Messages).
- **Change:** 1. Keep hover only on toolbar icon buttons (`.ui-btn.icon`, `.g-round` in toolbars), menu items and reveal-on-hover controls inside a row. 2. Delete `:hover` backgrounds on the 39 row/card/tile rules and the 11 input hover borders; selected state stays. 3. `:active` darkens (`--fill-press`), `transition: none` on press; delete all `transform/scale` on `:active`. 4. Reveal-on-hover trays use `:focus-within` as well. 5. Sidebar row hover is NM-037. 6. Guards G-07 (no `:active` transform) and G-18 (hover backgrounds ratchet).
- **Files:** `R/styles.css`; `R/ui/primitives.css`; `R/glass.css`; `R/ui/glass.css`; `R/openbot.css`; `R/components/rail-bots.css`; `R/components/rail-sites.css`; `R/plugins/claude-code/tab/details.css`; `R/components/*.css (36 files with a hover background)`
- **Acceptance:** Retake `chat-main`, `stage-library`, `coding-sessions-list`, `settings-general` glass-light with the pointer over a row/card (capture tool hover pass) and while pressed: no fill change on rows, no scale. Assertions G-07 (17 violations today) and G-18 (39 today). Tool flags: `--hover` (built by NM-066).

### NM-014 Motion is quiet: no overshoot on chrome, no idle loops, 150-250 ms ease

- **Sources:** X-08, X-09, S-31
- **Severity / effort / package:** medium / M / NM-B2
- **Evidence:** `--spring-bouncy` (4.6 percent overshoot) is used by `.crew-ava`, `.approval.settled`, `.greet-ava`, avatar rows (5 uses in 4 files); `rail-bots.css:9` and `avatar.css:5` squash and stretch on press. 73 `animation: ... infinite` in 12 files (styles.css 59): status dots, `shimmer-text` (2 s steps(30)), Bot character blink, glance, breathe, rower, `.bhm` idle. Chat chevrons and cards transition `width/height` in four places.
- **Native target:** AppKit/SwiftUI default transitions are critically damped (no visible bounce), about 150 to 250 ms ease-in-out; menus fade in about 100 ms; macOS apps are still when idle; only genuine work shows motion (spinner, progress). Numbers are design values, not measured (HIG [U], 'motion').
- **Change:** 1. `--spring-bouncy: var(--spring-snappy)`; `--dur-spring` max 250 ms. 2. Gate decorative loops (`.pb` idle/blink, `.rower.st-idle`, `.mow-*`, `.bhm`, `shimmer-text`) behind `html[data-ambient]`, default off; keep one status pulse (`dot-pulse`) for rows that are actually running; under `prefers-reduced-motion` only the spinner remains. A Settings > Appearance 'Character motion' switch (registry setting, default off) sets the attribute. 3. Convert the four width/height transitions to `transform` or `clip-path`. 4. Guards G-11 and G-12.
- **Files:** `R/motion.css`; `R/styles.css`; `R/components/rail-bots.css`; `R/components/rail-sites.css`; `R/plugins/avatar/avatar.css`; `R/components/browserstrip.css`; `R/components/chat-fidelity.css`; `R/plugins/claude-code/tab/view.css`; `R/openbot.css`; `packages/protocol settings registry (ambient switch)`
- **Acceptance:** Capture tool idle probe (flag `--idle-probe`, NM-066): 3 s with nothing running, count `document.getAnimations()` with `iterations === Infinity` (target 0 on `chat-main` idle). Retake `chat-main`, `crew-chat` glass-light (static). Assertions G-11 (`--spring-bouncy` only in `avatar.css`), G-12 (infinite animations only on the allowlist: spinner, `dot-pulse`; 73 today).
**Contradiction / reconciliation:** Touches the avatar-presence behaviour (memory: avatar PR #500, interactive avatar): characters still react while a run is working or waiting; only the ambient idle loops go. Reported as a decision made.


### NM-015 One spinner and one progress bar: spoke spinner, 6 pt capsule bar, no skeletons

- **Sources:** C-18, X-10, B-05
- **Severity / effort / package:** medium / M / NM-B2
- **Evidence:** Seven border-ring spinners (`.spinner`, `.btn[aria-busy]::after`, `.plan-spin`, `.ui-spin`, `.bs-spin`, `.sp-ico.run::before`, `.dl-ring.spin`), 47 references in 38 files. 65 `<Skeleton>` uses in 41 files and `.gu-skel` opacity pulse. 11 progress bars: native `<progress>` in 3 files, role=progressbar divs in 9 (`.progress` 6 px pill, `.dl-bar` 3 px with a sliding chunk, `.plan-bar-track` hatched). Card B-05: green/grey bar in the inspector.
- **Native target:** NSProgressIndicator: indeterminate spinner of spokes (10 / 16 / 32 pt for mini / small / regular, HIG 5.2 [M]); determinate bar a capsule with accent fill, grey when the window is inactive; indeterminate bar barber-pole. No skeleton placeholders in system apps.
- **Change:** 1. One `Spinner` primitive (`ui.tsx`): 12-spoke SVG, `steps(12)` rotation, sizes 16 and 32; used by all seven sites. 2. One `Progress` primitive in `ui/`: 6 px capsule, `--ctl-accent` fill (grey when blurred), track `--fill-2`; indeterminate barber-pole (reduced motion: static 40 percent). Replace the nine hand-built bars and the three `<progress>` styles. 3. Delete `.skeleton*` and `.gu-skel`; loading states show the plain empty state or the spinner after 400 ms. 4. Update `Skeleton`/`SkeletonList` docs in REFERENCE.
- **Files:** `R/ui.tsx (Spinner, Skeleton)`; `R/ui/Progress.tsx (new)`; `R/ui/primitives.css`; `R/styles.css`; `R/components/downloads.css`; `R/components/planbars.css`; `R/components/steerplan.css`; `R/components/browserstrip.css`; `R/plugins/genui/genui.css`; (9 progress call sites: PlanBars, DownloadsButton, SetupChecklist, SettingsContext, Usage, BotComputer, ChromeImportSheet ...)
- **Acceptance:** Retake `stage-details` (disk bar), `settings-models`, `onboarding`, `chat-main` while a run shows the spinner, glass-light and glass-dark. Spoke spinner and 6 pt bars visible. Assertion: `rg 'border-top-color'` finds no ring spinner; `Skeleton` import count 0 outside the gallery.

### NM-016 The application menu is built explicitly and holds every command

- **Sources:** W-01, W-02, W-03, W-08, W-11, W-12, W-23, S-07, W-30
- **Severity / effort / package:** high / L / NM-C
- **Evidence:** `main/index.ts:264-321` appends to Electron's default menu: View still ships Reload, Force Reload and Toggle Developer Tools in production, plus a second Hard Reload; there is no Help menu (the two `role === 'help'` appends are dead code); `Paste as Text` duplicates Paste and Match Style and Find sits after Speech; Settings... has no separator after it and the About panel has only a name and credits; the labels read 'Boathouse' until `menuTpl.ts` regexes them. `APP_CHORDS` has 50 chords and about a quarter appear in menus (no New chat, Open, Stop, Stage, Thread, Layout, Bot 1-9, Sections). 'Toggle Sidebar' is ⌘B with no ⌃⌘S, 'Toggle Full Screen' does not flip, nothing is enabled or checked by state. No `NSWindowAllowsAutomaticTabbing` opt-out (Window menu may gain tab items).
- **Native target:** App menu: About Tabs, separator, Settings... ⌘,, separator, Services, separator, Hide Tabs ⌘H, Hide Others ⌥⌘H, Show All, separator, Quit Tabs ⌘Q. File: New ... ⌘N, Open ⌘O, Close ⌘W, Print ⌘P. Edit: Undo, Redo, Cut, Copy, Paste, Paste and Match Style ⌥⇧⌘V, Delete, Select All, Find >, Spelling > (hand-made, one checkbox: Check Spelling While Typing), Substitutions > (the four roles), Speech > (`startSpeaking`, `stopSpeaking`), Emoji & Symbols (`app.showEmojiPanel()`); Start Dictation is injected by the system. The Spelling and Grammar panel, Transformations and AutoFill have no Electron role: reason 2, evidence in Change item 5 (REDTEAM I1). View: Show/Hide Sidebar ⌃⌘S, Enter/Exit Full Screen ⌃⌘F. Window: Minimize ⌘M, Zoom, Bring All to Front, window list. Help last, with the system search field. Always show the same items, disable instead of hiding; title-style capitalisation; an ellipsis when more input is needed (HIG 6.1 [A S11, S10]).
- **Change:** 1. New `main/appMenu.ts`: explicit template, labels 'Tabs' (no regex). Roles for system items. `app.setName` keeps 'Boathouse' for the data root; the menu title uses the product name. 2. Generate the command items from `APP_CHORDS` plus a label table in the same file: File (New Chat, Open..., New Bot, Pop Out, Close, Print...), View (Show/Hide Sidebar, Show/Hide Stage, Layout submenu with check marks, Enter/Exit Full Screen), Go (Back, Forward, Bot 1-9, Sections 1-3, Reopen Closed Thread), Window (Minimize, Zoom, Bring All to Front). Items use `registerAccelerator: false` and send the existing IPC (`appKeys.ts applyChords` already remaps on rebind and is reused). 3. Remove `reload`, `forceReload`, `toggleDevTools` roles and the duplicate Hard Reload; 'Reload This Page' ⌘R is enabled only with an owner Browser tab in front (chord stays `OWNER_TAB_CHORDS.reload`). Developer submenu (DevTools, Dev mode) shows only when `getDevMode() || !app.isPackaged`. 4. Help menu: `role: 'help'` with Tabs Help, Keyboard Shortcuts, Report an Issue..., Reveal Logs. Delete the two dead blocks. 5. Edit menu as in the target; one Paste and Match Style (⌥⇧⌘V; ⌘⇧V alias as a hidden accelerator only if a chord needs it); Spelling > hand-made (Check Spelling While Typing checkbox bound to `session.spellCheckerEnabled`), Substitutions and Speech from roles. Reason 2 for the Spelling and Grammar panel, Transformations and AutoFill (REDTEAM I1): `MenuItemConstructorOptions.role` in Electron 45.3.4 (`electron.d.ts:23422`) has `toggleSpellChecker`, `showSubstitutions`, `toggleSmartQuotes`, `toggleSmartDashes`, `toggleTextReplacement`, `startSpeaking`, `stopSpeaking` and no spelling-panel, transformation or autofill role, and a web view is not an NSTextView, so a first-responder role does nothing for Chromium text. Workaround examined: Make Upper/Lower Case and Capitalize through `wc.insertText` needs the selection text from the page (`executeJavaScript`) and breaks undo grouping, so they are left out; the PR records the result of one spike before closing this as reason 2 (LIMITS.md, NM-061). 6. `setMenuState({canBack, canForward, hasBrowserTab, hasThread, sidebar, stage, layout, fullscreen, closeTarget})` fed by a throttled `desktop:menuState` IPC; `apply(state)` mutates `getMenuItemById`; labels flip (Show/Hide Sidebar, Enter/Exit Full Screen); the menu is never rebuilt for state. 7. `shared/appChords.ts`: add `sidebar2: 'Ctrl+Mod+S'` (`parse` at `appChords.ts:29` reads only the first token, so `Ctrl+Mod+S` would parse as ctrl alone: add the two-modifier case and a row in `appChords.test.ts` in the same PR, REDTEAM RT-W4; ⌘B stays the primary alias, see decision below), `fullscreen` shown as ⌃⌘F. 8. `app.setAboutPanelOptions` adds `applicationVersion`, `version`, `copyright`, `iconPath`. 9. Tabbing is a spike (REDTEAM RT-W2): write `NSWindowAllowsAutomaticTabbing` with `systemPreferences.setUserDefault(..., 'boolean', false)` before the first window and keep it only if the live Window menu in the test window then has no 'Show Tab Bar'; otherwise build explicit Window items and never use the `windowMenu` role. The write itself is unverified.
- **Files:** `main/appMenu.ts (new)`; `main/menuTpl.ts`; `main/menuLogic.ts`; `main/index.ts (menu section removed)`; `main/appKeys.ts`; `shared/appChords.ts`; `preload/index.ts (one channel)`; `main/ipc.ts (one handler)`; `R/App.tsx (menu state hook)`; `R/lib/shortcuts.ts, R/lib/railHidden.ts, R/components/KeyNav.tsx (⌃⌘S)`; `D/test/appChords.test.ts, menuTpl.test.ts`
- **Acceptance:** No window screenshot can show the menu bar. Evidence is the capture tool's `Menu.getApplicationMenu()` dump written to `shots/after/menu.json` plus, for the visual check, a `screencapture -R` of the menu-bar region is NOT allowed (full-screen rule), so the check is the JSON. `Menu.getApplicationMenu()` is dumped before AppKit injects the Window and Help system items, so 'no Show Tab Bar' and 'Help has a search field' cannot pass from the JSON: assert the template only and list the system-injected items as device-untested (REDTEAM RT-W3). Flag `--menu-dump` (NM-066). Assertions G-22: packaged template has no reload/forceReload/toggleDevTools; every `APP_CHORDS` id has a menu item or is on the exempt list in the test; labels read 'Tabs'; File has Close with ⌘W; Help exists with `role: 'help'`.
**Contradiction / reconciliation:** Constraint check: shortcuts stay in `appChords.ts`; ⌘B stays (a Bold collision happens only in rich text editors, which Tabs does not have in chat) and ⌃⌘S is added as the macOS binding shown in the menu. Contradicts nothing earlier; DECISIONS 'standard macOS menu items and shortcuts are added wherever they do not collide'.


### NM-017 ⌘W closes the window when nothing else is closable; ⌘Q quits at once

- **Sources:** W-09, W-10
- **Severity / effort / package:** medium / S / NM-D1
- **Evidence:** `menuLogic.ts:3 CLOSE_WINDOW_ACCEL = 'CmdOrCtrl+Shift+W'`; `appChords.close: 'Mod+W'` closes the open chat thread, never the window. `windowLifecycle.ts:52-55 holdToQuit` (Chrome's hold-to-quit) shows a hint and quits on a second press; wired at `index.ts:318`, gated by `state.warnBeforeQuit`.
- **Native target:** ⌘W closes the front window or tab; ⌥⌘W closes all; ⇧⌘W is Safari's window close when tabs exist. ⌘Q quits immediately, with a sheet only for unsaved work (Finder, Messages, Notes; HIG 6.1, 8.2 [A S11, S18]).
- **Change:** 1. Context-sensitive ⌘W (DECISIONS 'Chrome window chords ... context-sensitive'): focus in an owner Browser tab: close that tab (Chrome meaning); a closable thread or Stage tab: close it; otherwise close the window (hide, per NM-019). File menu shows 'Close Tab'/'Close Thread'/'Close Window' by state and keeps 'Close Window' ⇧⌘W. Ownership (REDTEAM RT-W5, RT-P5): this row is NM-D1's because it edits `windowLifecycle.ts` and `index.ts`. `closeFrontTarget()` lives in `windowLifecycle.ts`; NM-C only supplies the File-menu label table from `menuState.closeTarget` (NM-016) and routes the Close item through the same path as the ⌘W chord, so C and D1 share no function and C can merge first. 2. `warnBeforeQuit` default off; the existing running-Bots sheet (`confirmQuitRunning`) stays; Settings > General switch 'Warn before quitting' (registry) re-enables hold-to-quit. 3. Update the `close` chord handler in the renderer.
- **Files:** `main/windowLifecycle.ts`; `main/index.ts`; `R/App.tsx or R/components/KeyNav.tsx (close chord)`; `packages/protocol settings registry (default)`; `D/test/windowLifecycle.test.ts`
- **Acceptance:** Unit tests only (menu behaviour has no window shot): `windowLifecycle.test.ts` asserts a single ⌘Q press quits when `warnBeforeQuit` is false; NM-C's `appMenu.test.ts` asserts the Close item's label per `closeTarget` and `windowLifecycle.test.ts` asserts the target per state.
**Contradiction / reconciliation:** Chrome's hold-to-quit is an app-level Chrome behaviour, not browser-area layout or metrics, so the Chrome parity default does not apply to it; it stays available as a setting.


### NM-018 Text-field, link and page context menus carry the system items

- **Sources:** W-16, W-22, W-32
- **Severity / effort / package:** medium / M / NM-C
- **Evidence:** `main/webMenu.ts:61-71` builds only the web menu items (Undo, Redo, Cut, Copy, Paste, 'Paste as text', 'Select all' in sentence case, spelling suggestions, 'Check spelling while typing', Writing direction, Emoji); the menu returns nothing on blank space (`:67`); no Look Up, Share, Services, Substitutions, Transformations or Speech. The browser-page menu (`installWebMenu`, `:75-114`) has no Look Up or Share. Chromium text fields do not apply macOS text replacements or smart quotes.
- **Native target:** NSTextView menu: spelling suggestions, Learn Spelling / Ignore, separator, Look Up, Translate, Search with Google, separator, Cut, Copy, Paste, Paste and Match Style, separator, Spelling > (Check Spelling While Typing), Substitutions >, Speech >, separator, Services >, Share >, in Title Case (HIG 6.3 [A S12]; Messages, Notes). The spelling panel, Transformations and AutoFill have no Electron role (reason 2, NM-016 item 5). The browser area keeps Chrome's list (DECISIONS) and adds Look Up and Services as Chrome does on macOS.
- **Change:** 1. App windows: Title Case roles (`cut`, `copy`, `paste`, `pasteAndMatchStyle`, `selectAll`, `delete`), `Look Up "<word>"` via `wc.showDefinitionForSelection()`, `role: 'services'`, a Share submenu from `new ShareMenu({ texts: [selection] }).menu`, Speech (`startSpeaking`/`stopSpeaking`), Substitutions. 2. Browser page menu: after the Search entry add Look Up and a Share submenu on selection or link, nothing else changes. 3. Text replacement polyfill: read `systemPreferences.getUserDefault('NSUserDictionaryReplacementItems', 'array')` and apply on word boundary in the composer and in prose fields that opt in with `data-text-replace` (Bot editor instructions, notes; never code, path, URL or search fields) (W-32). Reason 2 for smart quotes and dashes, and for text replacement in every other Chromium field (REDTEAM I2): the `toggleSmartQuotes`, `toggleSmartDashes` and `toggleTextReplacement` roles (`electron.d.ts:23422`) set flags on the first-responder NSTextView and a Chromium text field is not one; the polyfill is the workaround and covers prose fields only. The PR states the result of one spike (type `(c)` in a field with that replacement set). The red team called all other fields impossible; the opt-in prose fields stay in scope because a delegated `input` handler is a public workaround. 4. Pass `params.frame` to `Menu.popup` so Writing Tools work (HIG 10.3).
- **Files:** `main/webMenu.ts`; `main/webMenuLogic.ts`; `R/components/Composer.tsx (replacement pass)`; `R/lib/textReplace.ts (new)`; `D/test/webMenuLogic.test.ts`
- **Acceptance:** Unit tests on `webMenuLogic` (the item order and labels for editable, selection, link and blank cases). Native `Menu.popup` menus are not in a window capture, so the visual check is `menu.json`-style dump of the built template. Reason 2 is named for smart quotes and for fields that do not opt in.

### NM-019 Title bar, close, full screen, restore, zoom and theme behave like AppKit

- **Sources:** W-04, W-19, W-21, W-26, W-28
- **Severity / effort / package:** high / M / NM-D1
- **Evidence:** No handler for a title-bar double-click (`AppleActionOnDoubleClick` is never read); the top strip is `-webkit-app-region: drag` (toprail.css:2, openbot.css:136). The main window `close` is prevented and `win.hide()` runs even when full screen (leaves an empty Space); `showMain()` calls `app.focus({ steal: true })` on every Dock click. `nativeTheme.themeSource` is set only when the renderer reports the theme (ipc.ts:121), so a Light theme on a dark Mac opens with the wrong material for the first frames; `windowBg()` has two colours. Window restoration saves bounds and maximized only (no full screen). The main window has no zoom guard (pinch or ⌘-scroll can scale the chrome).
- **Native target:** Double-click on the title bar runs System Settings 'Double-click a window's title bar to' (Zoom, Minimize or nothing; value read from `AppleActionOnDoubleClick`, measured as 'Maximize' on this Mac, HIG 4.1 [P]). Red button and ⌘W close the window and leave the app running; closing a full-screen window leaves full screen first; Dock click reopens. Windows restore bounds, Space and full-screen state. The app UI never scales with pinch.
- **Change:** 1. Spike first (REDTEAM RT-W1): with `titleBarStyle: 'hiddenInset'` the window keeps its titled NSWindow style and Electron's drag regions may already forward a double click to the system action for `AppleActionOnDoubleClick`; a second handler would toggle twice, and the evidence above is a grep, not a test. In the capture window send two `webContents.sendInputEvent` `mouseDown` events (`clickCount` 1 then 2) at a drag-region point and watch `win.isMaximized()` and `isMinimized()`. Only if nothing happens, add the handler: a `mousedown` count (2 within the system double-click interval) on `.top-rail, .window-row, .main-drag` through a preload `titlebarDouble()` -> `desktop:titlebarDouble`; main maps `Maximize|unset` to the zoom toggle, `Minimize` to `win.minimize()`, `None` to nothing; and guard it so only one of the two ever runs. 2. `close`: if full screen, `win.once('leave-full-screen', () => win.hide()); win.setFullScreen(false)`; `activate` calls `show()` without `steal` (steal only for `second-instance` and `open-url`). 3. Persist the theme id in `local-settings`; set `nativeTheme.themeSource` and `backgroundColor` (from `themeById(id).bg`) before `open()`. 4. Save and restore `fullscreen`. 5. `webContents.setVisualZoomLevelLimits(1, 1)` and a `zoom-changed` reset on the main window; Browser guests keep their own limits. 6. Window menu lists the hidden window through `minimize` instead of `hide` if the capture shows Mission Control cannot reach it (reason 2 otherwise).
- **Files:** `main/window.ts`; `main/windowLifecycle.ts`; `main/windowLifecycleLogic.ts`; `main/ipc.ts (one handler)`; `preload/index.ts`; `main/local-settings.ts`; `main/index.ts`; `R/components/TopRail.tsx (mousedown count hook, only if the spike needs it)`; `D/test/windowLifecycleLogic.test.ts`
- **Acceptance:** The spike result (what a double click did without the handler) is written in the PR. Capture tool (flags `--system-appearance` and `--first-frame`, NM-066) runs a light-theme window on a dark system appearance and screenshots frame 1 (`chat-main` glass-light with `--system-appearance dark`): no dark flash. Unit tests for the double-click mapping per default value, the close-from-full-screen sequence and the restore of `fullscreen`. Electron-only behaviour (double-click zoom, full screen exit) is verified through the capture tool's own window; if a behaviour cannot be driven without focus, the PR states it as 'device-untested'.

### NM-020 Traffic lights are placed from the measured geometry, not Big Sur constants

- **Sources:** W-13
- **Severity / effort / package:** medium / S / NM-D1
- **Evidence:** `frame.ts:6-27`: `TRAFFIC_BUTTON 14`, `TRAFFIC_PITCH 20`, `TRAFFIC_INSET 14`, `TRAFFIC_Y 13`; `darwinFrame` sets `titleBarStyle: 'hiddenInset', trafficLightPosition: {x: 14, y: 13}`; `RAIL_MIN = 76` derives from them. `getWindowButtonPosition` is never read. INDEX caveat: the window is never focused, so lights are grey and unmeasured.
- **Native target:** Traffic lights are 14 x 14, 23 pt pitch, 9 pt gap; unified compact row (40): x 12 / 35 / 58, y 13; unified (52): x 19 / 42 / 65, y 19; titlebar only (32): x 9, y 9 (HIG 4.1 [M]). The current row is 40 with the lights centred (`TRAFFIC_Y` 13), which already equals the compact y; x and pitch differ. Electron may shift the lights when building against the macOS 26 SDK (HIG 10.6, check after each bump).
- **Change:** 1. After `ready-to-show`, main reads `win.getWindowButtonPosition()` and publishes `--traffic-x`, `--traffic-cy`, `--traffic-w` to the renderer on `desktop:chromeMetrics`; rail, toolbar and the first sidebar row use them; the constants remain the fallback. 2. Set `trafficLightPosition: { x: 12, y: 13 }` and record the measured pitch from a capture in `frame.ts` comments (23 is AppKit's; Electron sets the origin only, so the pitch is whatever it measures, REDTEAM I3). Reason 2 if it is not 23: `trafficLightPosition` and `setWindowButtonPosition(position: Point)` (`electron.d.ts:4048`) set an origin and no spacing; `setWindowButtonPosition` is the workaround tried and gives the same result. 3. `RAIL_MIN` becomes `TRAFFIC_CLUSTER + 2 * inset`. 4. Row height stays 40 (see NM-038 for why 52 is not adopted).
- **Files:** `main/frame.ts`; `main/window.ts`; `R/lib/appearance.ts (apply vars)`; `R/openbot.css`; `D/test/frame.test.ts`
- **Acceptance:** New capture `chrome-metrics` (zoom crop of the top-left 160 x 60 pt of `chat-main` glass-light and solid-dark): lights centred on the 40 pt row (centre y 20 pt = 40 px on the 2x capture) and the first sidebar row's left edge aligned to the avatar column. Assertion: `frame.test.ts` pins `{x: 12, y: 13}` and `TOP_RAIL_H / 2 === TRAFFIC_Y + TRAFFIC_BUTTON / 2`.

### NM-021 Pop-out, helper and splash windows share the main window chrome and colours

- **Sources:** W-14, W-24, W-31, X-17
- **Severity / effort / package:** medium / M / NM-D1
- **Evidence:** `popout.ts:36-40` builds a default-frame window with no `backgroundColor` (white flash in dark), no vibrancy, no `titleBarStyle` or `trafficLightPosition`, around a renderer drawn for the unified chrome. Hard-coded whites: `popups.ts:91 '#ffffff'` with `title: 'Popup'`, `snapShot.ts:26 '#ffffff'`; `pageDialogs.ts:86` and `permHelper.ts:34` set none; helper HTML pages hard-code fonts and colours (`popups.ts:70` font 12.5 px with Segoe UI, `permHelper.ts:43` `#2b2b2e`/`#f5f5f7`, `pageDialogs.ts:64`, `exportDoc.ts:48` Helvetica Neue). `startupWindow.ts:19` is a bare 320x120 frame.
- **Native target:** Auxiliary windows of one app share chrome (Notes pop-out note, Messages conversation window): same title-bar treatment, material, light inset and a Window-menu entry. Windows paint the system window background and follow the appearance. Setup and progress UI is a standard window or HUD (`vibrancy: 'hud'`, `roundedCorners: true`, `hasShadow: true`).
- **Change:** 1. `baseWindowOptions()` in `window.ts` (frame, vibrancy, `backgroundColor`, `nativeTheme` sync) reused by `createWindow` and `popout.ts`; viewers (doc, canvas, file) keep a native title bar with `titleBarStyle: 'default'` and `backgroundColor: windowBg()`. 2. `windowBg()` is exported and used by `popups.ts`, `snapShot.ts`, `pageDialogs.ts`, `permHelper.ts`; popups take the page background after load. 3. Helper HTML uses `color-scheme: light dark`, `Canvas`/`CanvasText`/`AccentColor`-free system keywords, `font: 13px system-ui`, no `Segoe UI` (the dialog-like ones become `dialog.showMessageBox` in NM-026). 4. Splash: `vibrancy: 'hud'`, `visualEffectState: 'active'`, `roundedCorners`, `hasShadow` like `permHelper`. 5. Guard G-15 (no hard-coded white `backgroundColor` in main).
- **Files:** `main/popout.ts`; `main/window.ts`; `main/popups.ts`; `main/snapShot.ts`; `main/permHelper.ts`; `main/startupWindow.ts`; `lib/exportDoc.ts (print stack)`; `D/test/popout.test.ts`
- **Acceptance:** Capture tool pop-out shot (`chat-main` popped out, own window id only) in glass-dark and solid-light: unified title bar, no white flash on the first frame (first-frame capture 50 ms after `ready-to-show`). Assertion G-15: `rg "backgroundColor: '#fff" main` returns 0 (2 today: popups.ts, snapShot.ts). Tool flags: `--first-frame` (built by NM-066).

### NM-022 Quick entry is a non-activating vibrancy panel

- **Sources:** A-01, A-02, S-26, W-25
- **Severity / effort / package:** high / S / NM-D2
- **Evidence:** `quick-entry.ts:23-34` is a frameless always-on-top window; `show()` calls `app.focus({ steal: true })` first, which raises Tabs over the app the owner was in. The non-glass branch is `transparent: true, hasShadow: false` with a CSS blur that shows nothing; the glass branch has vibrancy but an inner square `.quick-card` with its own radius, a rectangular focus ring and a glossy Bot chip (cards A-01, A-02: three nested greys, placeholder about 3:1).
- **Native target:** Spotlight and Quick Note: one rounded vibrancy HUD panel with the OS corner and shadow, a single search field with no inner box, 22 pt text, no focus ring (caret only), small key hints; non-activating panel that appears over full-screen Spaces (HIG 3.1, REFERENCE-HIG 10.1/10.2; placeholder at least 4.5:1 = `--label-2` on vibrancy).
- **Change:** 1. `type: 'panel'` on macOS, drop `app.focus({steal})` when the panel can become key (verify typing still works), and `win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })` so it appears over a full-screen Space; without `skipTransformProcessType` Electron changes the process type and the Dock icon flickers (`VisibleOnAllWorkspacesOptions`, `electron.d.ts` near 25445; REDTEAM RT-W14). 2. Both modes use the glass branch window options (`vibrancy: 'popover'` or `'hud'`, `roundedCorners`, OS shadow); delete the CSS blur and the 1 px border. 3. `.quick-card` is transparent and padding-free; the window is the only surface; the window height follows the content; field text 22/26, focus is the caret; Bot chip is an icon chip (28 pt, no gloss); placeholder `--label-2`. 4. Styles for `.quick-*` move to `R/quick.css` (removed from liquid-overlay.css and styles.css so NM-G1 and NM-H2 do not conflict).
- **Files:** `main/quick-entry.ts`; `R/components/QuickEntry.tsx`; `R/quick.css (new)`; `R/liquid-overlay.css (only `.quick-*` rules)`; `R/styles.css (only `.quick-*` rules)`; `R/glass.css (only `.quick-*` rules)`
- **Acceptance:** Retake `quick-entry` glass-light, glass-dark, solid-light, solid-dark (its own window id): one rounded panel, no inner rectangle, no ring, placeholder contrast at least 4.5:1 (sample). Assertion: `quick-entry.test.ts` pins `type: 'panel'` on darwin, the absence of `steal` and the `setVisibleOnAllWorkspaces` option object.

### NM-023 Real app icon, Dock menu, About panel, tray and file drops

- **Sources:** W-07, W-17, W-29, W-27
- **Severity / effort / package:** high / M / NM-D2
- **Evidence:** `mac.icon: 'build/icon.icns'` with no `.icon` bundle or `Assets.car`, so macOS 26 and later draws the app inside a grey plate (the 'icon jail'); `afterPack.mjs` only flips fuses. No `app.dock.setMenu`. Tray menu items 'Stop all agents', 'Resume', 'Open Tabs', 'Quit' (no product name) and `tray.setTitle(count)` repeats the Dock badge. A file dropped outside a drop zone is blocked (`window.ts:79-92`); `open-file` accepts only `.html`; `fileAssociations` only html and htm.
- **Native target:** Icon Composer `.icon` compiled to `Assets.car` with `CFBundleIconName`; Dock menu lists windows and app commands (Messages: New Message; Mail: New Message, Get New Mail); status items are optional, 'Quit Tabs', no duplicate counters; files dropped on the window attach to the composer; dropped on the Dock icon they attach to the front chat (HIG 9, Apple Icon Composer guidance).
- **Change:** 1. Author `build/Tabs.icon` from `icon.svg` layers; `afterPack.mjs` runs `xcrun actool Tabs.icon --compile <app>/Contents/Resources --app-icon Tabs --platform macosx --minimum-deployment-target 26.0 --output-partial-info-plist ...`; `mac.extendInfo.CFBundleIconName = 'Tabs'`; keep `icon.icns` for older systems. Needs a packaged build: build and compile it, mark 'device/packaged-untested', never run `pnpm package` here (reason 3). 2. `app.dock.setMenu` (New Chat, Stop All Agents, Resume, Settings...) refreshed beside `setBadge` in `tray.ts`. 3. Tray: relabel 'Quit Tabs', make the menu-bar item opt-in (Settings > General, default off), drop `setTitle`. 4. Renderer window-level `dragover/drop` routes any file drop to the composer attach path; `open-file` for other types attaches to the front chat; extend `fileAssociations` with `rank: 'Alternate'`. 5. About panel options (shared with NM-016).
- **Files:** `build/Tabs.icon (new)`; `build/afterPack.mjs`; `electron-builder.config.mjs`; `main/tray.ts`; `main/index.ts`; `main/window.ts (drop handling)`; `R/App.tsx (drop handler)`; `packages/protocol settings registry (tray default)`
- **Acceptance:** Unit test for the Dock menu template. The icon check is a compile check of the `.icon` with `actool` (output `Assets.car` exists) and is reported 'packaged-untested'. Capture `chat-main` after a file drop onto the window: attachment chip appears in the composer (glass-light).

### NM-024 Notifications carry actions and group per Bot

- **Sources:** W-18
- **Severity / effort / package:** medium / M / NM-D2
- **Evidence:** `notify.ts:21` creates `new Notification({ title, body, silent })` only; approvals need the app opened to answer; the approval dock bounce is `critical` (bounces until activated).
- **Native target:** Banners carry actions (Messages: Reply; Calendar: Accept/Decline) and stack per thread (HIG 7 [A S16]; Electron `Notification` `actions`, `hasReply`, `groupId` on macOS 45, HIG 10.5). A notification is for time-sensitive information while the app is not frontmost; errors use an alert.
- **Change:** 1. Approval banners get `actions: [{type:'button', text:'Approve'}, {type:'button', text:'Deny'}]`; `action` events call the existing approval endpoint (through the same gate as the card). 2. Chat messages use `groupId` per Bot. 3. Only approvals bounce `critical`; other news bounces `informational`. 4. Needs a signed app to show banners, and action buttons show only under the Alerts style or when the banner is expanded, as the user chose in System Settings (reason 3 for live verification); unit-test the action routing.
- **Files:** `main/notify.ts`; `main/logic.ts`; `D/test/notify.test.ts`
- **Acceptance:** Unit test: an `action` event with index 0 calls the approve handler with the approval id; `groupId` equals the Bot id. Live banner: 'packaged-untested' (unsigned binaries emit `failed`, HIG 10.5).

### NM-025 Context menus and pop-up menus are NSMenu, drawn by the system

- **Sources:** W-05, C-13, X-11, S-28, A-07, A-08, A-09, B-14, T-16
- **Severity / effort / package:** high / L / NM-E
- **Evidence:** 33 `onContextMenu` handlers in 22 files and 70 `ContextMenu`/`Menu`/`MenuTrigger` uses in 48 files render `ui/Menu.tsx` (`.ui-pop` radius 16, padding 8, `.ui-menu-item` 32 px, radius 8, hover grey; accent only under `html.glass`). 16 legacy `-pop`/`-menu` classes remain. No IPC pops a native menu; only text and page menus are native (`webMenu.ts`). Cards: A-07 (Bot row menu: 32 px rows, 15 pt text, 315 px wide with large icons), A-08 (right-clicked row has no target ring), A-09 (the message context menu did not appear in the capture), B-14 (browser three-dot menu: 14 px card, shortcut chips, 18 items).
- **Native target:** NSMenu: row 24, separator 11, padding 5, 13 pt text, selection fill with white text, check marks in a leading column, key equivalents as plain right-aligned glyphs, one level of submenu, they extend beyond the window and carry the system material and shadow (HIG 6.2 [M], 6.3, 6.4 [A S10, S12]). Few items, unavailable items hidden, shortcuts shown in the menu bar not the context menu. The right-clicked row shows a rounded accent outline while its menu is open (Finder).
- **Change:** 1. `main/menuPopup.ts` (new): IPC `desktop:popupMenu(items, {x, y})` builds a `Menu` from the serialisable `MenuEntry[]` (label, id, checked, enabled, `submenu`, separators, SF-style `createMenuSymbol` icons only where the group has icons for all items, `danger` is a plain item), `popup({ window, x, y, callback })`, resolves the chosen id. 2. `ui/Menu.tsx`: `ContextMenu` and trigger menus call it on macOS and fall back to the DOM panel on Windows, Linux and under an `?e2e=dom-menus` flag for tests. Entries with React nodes (usage meters, search fields, sliders) stay DOM popovers. 3. The 33 call sites change only if they pass `node` entries. 4. Delete or migrate the 16 legacy classes and lower the uiRatchet baseline. 5. `.ctx-target` state (accent ring, transparent fill) on the row while its menu is open (`Sidebar.tsx`). 6. Browser three-dot menu (B-14): same item set and order as Chrome, drawn as an NSMenu, no shortcut chips, no icons except check marks (DECISIONS: Chrome layout, system drawing). Chrome's app menu has a zoom row (minus, 100 percent, plus, full screen) that is a custom view, which an NSMenu built from `MenuItemConstructorOptions` cannot host: the row becomes three items, Zoom In, Zoom Out and Actual Size, with enabled and checked state inside the NSMenu (REDTEAM RT-W9). Any other menu with a slider, meter or search field stays DOM at the fallback metrics, like the `node` entries of item 2. 7. A-09: find why `contextmenu` on a message bubble opened nothing in the capture (`Chat.tsx`, `ChatMenu.tsx`, `BubbleWrap.tsx`) and fix the handler; the menu has Copy, Select All, Look Up, Share. 8. Materials (T-16): write the role to material table in REFERENCE (sidebar `sidebar`, toolbar `header`/`titlebar`, menus `menu`, popovers `popover`, sheets `sheet`, tooltips `tooltip`) and name each `--material-*` after it; light sidebar uses `sidebar` once the plain-popover wash is checked on a live capture (`frame.ts:39`); on blur keep fills and drop saturation like `followWindow`. Popovers that must leave the window (usage, model picker) become frameless child windows with their own vibrancy only if the DOM popover fails the placement test in NM-028; otherwise they stay in-page (reason 2: one more window layer per popover costs focus handling for no visible gain).
- **Files:** `main/menuPopup.ts (new)`; `main/ipc.ts (one handler)`; `preload/index.ts (one channel)`; `R/ui/Menu.tsx`; `R/ui/legacy.tsx`; `R/components/Sidebar.tsx`; `R/components/BotPillMenu.tsx`; `R/components/Chat.tsx, ChatMenu.tsx, entries/BubbleWrap.tsx`; `R/ui/primitives.css (DOM fallback look: 24 px rows, 13 pt, accent hover)`; `D/test/uiRatchet.baseline.json (lowered)`; `docs/ui/REFERENCE.md (generated)`
- **Acceptance:** Native menus are separate windows and do not appear in the window capture (INDEX caveat). Acceptance therefore uses the DOM fallback screenshots (`ctx-bot-row`, `ctx-message`, `browser-menu`, `browser-tab-menu`, glass-light and glass-dark with `?e2e=dom-menus`: 24 px rows, 13 pt, accent hover with white text) plus a unit test that `ContextMenu` on darwin calls `desktop:popupMenu` with the entry list and returns the id to `onSelect`. The capture tool also records `Menu` template dumps. Assertion: uiRatchet `-pop`/`-menu` class list shrinks (16 today). The DOM fallback shots prove only the fallback; the unit test on `desktop:popupMenu` and the template dump (flag `--menu-dump`, NM-066) are the real gate for the NSMenu.
**Contradiction / reconciliation:** Contradicts DECISIONS G1 item 2 (menus are glass with about 90 percent fill, DOM) for context and pop-up menus: NSMenu already is the system glass on macOS 26 and later. DOM popovers with rich content stay glass.


### NM-026 Confirmations and sign-in are alerts and sheets attached to the window

- **Sources:** C-14, C-15, C-28, A-28, A-29, W-15, C-27, X-17
- **Severity / effort / package:** high / M / NM-E
- **Evidence:** `askConfirm`/`ConfirmHost` (ui.tsx:223-246) render a centred in-page `Dialog` with a close x, left-aligned text and a red pill; the scrim is a grey-lilac wash that changes the selection blue to purple (A-29). `Dialog` handles only Escape: no Return default, no ⌘. cancel; widths 400/520/720. Main prompts are sheets (`showMessageBox(parent, ...)`) but four of five default to Cancel (`['Leave','Stay'] defaultId 1`, `['Open','Cancel'] 1`, `['Quit','Cancel'] 1`, `['Allow','Cancel'] 1`) and pass `title`. The HTTP sign-in sheet (`pageDialogs.ts:63-86`) and `permHelper` are bare HTML windows with default Chromium buttons and hard-coded fonts and colours.
- **Native target:** NSAlert: 260 pt wide, 64 pt icon, centred bold title (at most two lines), informative text, up to three buttons 28 pt, 16 pt margins, default button accent and trailing, Cancel leading and never default, Esc and ⌘. cancel, no close x, destructive style only when the action was not the explicit request (HIG 5.4, 7, 12 [A S13, S14]). A sheet slides from the title bar and dims only the window content lightly (about 12 percent, design value). 'Cancel' is always titled Cancel; verbs, not OK.
- **Change:** 1. `askConfirm` with a string body goes to `desktop:confirm` -> `dialog.showMessageBox(win, { type, message, detail, buttons, defaultId, cancelId, noLink: true })`; ReactNode bodies keep the in-page `Alert` variant of `Dialog` (new): centred icon, bold title, centred text, equal-width buttons 28 pt, no close x, slide-down sheet motion (200 ms ease), default button accent answering Return even from a text field (not from a textarea), Esc and ⌘. cancel. 2. `Dialog`: `defaultAction` prop and `data-default` on the primary; scrim `rgba(0,0,0,.12)` light and `.32` dark, no blur, not covering the traffic lights. 3. Main prompts: affirmative first and default (`defaultId: 0`) unless destructive; destructive uses `type: 'warning'` with Cancel default; remove `title`; files `pageDialogs.ts`, `ipc.ts:128`, `meetings.ts`, `botDownloads.ts`. 4. HTTP sign-in and permission helpers: use `dialog.showMessageBox` for text and buttons; where a field is needed keep a small window carrying the shared tokens (`color-scheme: light dark`, system fonts, accent default button, `vibrancy: 'sheet'`, `setSheetOffset`). Reason 2 is named for the missing text-field accessory in `showMessageBox`.
- **Files:** `R/ui.tsx (askConfirm, ConfirmHost)`; `R/ui/Dialog.tsx`; `R/ui/primitives.css (dialog and scrim)`; `R/components/Sidebar.tsx (delete-Bot confirm)`; `main/pageDialogs.ts`; `main/permHelper.ts`; `main/ipc.ts`; `main/meetings.ts`; `main/botDownloads.ts`; `preload/index.ts`; `D/test/pageDialogs.test.ts`
- **Acceptance:** Retake `confirm-delete-bot` glass-light, glass-dark (and one alert variant shot): centred, no x, equal 28 pt buttons, Cancel not default for the destructive case, light scrim that leaves selection blue blue. Assertions: Dialog test presses Return and the `defaultAction` runs; `pageDialogs` tests assert `defaultId` and no `title`.
**Contradiction / reconciliation:** In-page `Modal` form dialogs keep the REFERENCE widths; only alerts change.


### NM-027 Tooltips are one help-tag style, close on any key or pointer move, stay in the window

- **Sources:** C-12, X-12, A-30, A-39, B-15, A-41
- **Severity / effort / package:** medium / S / NM-E
- **Evidence:** `ui/Tooltip.tsx:40` `delay = 400`; `.ui-tip` has a border, shadow, weight 500 and a 200 ms slide; 102-105 `<Tip>` uses beside 136 JSX elements with a native `title=` (88 files; REFERENCE forbids it). Cards: A-30 (a stuck 'Attach' tip stays after the slash menu opened), A-39 (a bordered capsule 40 px from the card), A-41 (the 'Full ⌘⌥3' tip is clipped by the 900 px window corner), B-15 (the browser tab hover card covers the omnibox and the open tab menu).
- **Native target:** NSToolTip: SF 11 pt (HIG 1.2 [M], tool tips font), small rounded label on a material, no border or slide, appears after a dwell and disappears on pointer move or key press. Show delay and bubble metrics are [U] in HIG 7; decision: 1000 ms first show, 0 ms while another is visible, 4 px radius, 11/14, hairline, no shadow beyond the system one. Chrome keeps its own tab hover card (DECISIONS), drawn in the same material.
- **Change:** 1. Restyle `.ui-tip` (11 px/14, weight 400, `--r-mini`, `--sys-separator` hairline, no shadow, no transition) and `Tooltip.tsx` (delay 1000, no slide; `card` variant kept for the browser strip only). 2. Close on keydown, scroll, pointer-leave and when any popover or menu opens (`hasOpenLayer`); never open while a menu is open (B-15). 3. Placement uses `computePosition` with 8 px collision padding so it never leaves the window (A-41); under the tab strip for the browser hover card. 4. `Tip` shows the shortcut as `Name  ⌘K` in secondary colour; add guard G-16 (ratchet on `title=` on DOM elements, baseline by NM-066). The migration of the 136 DOM `title=` to `Tip` is NM-063 in NM-K, run last (REDTEAM RT-P7). 5. Alternative considered and rejected: native `title` everywhere, because HIG 11.6 [U] leaves Chromium's tooltip look unverified and REFERENCE bans it; revisit if a native-vs-Chromium capture shows they match.
- **Files:** `R/ui/Tooltip.tsx`; `R/ui/primitives.css (.ui-tip)`; `R/ui/hooks.ts (hasOpenLayer)`; `R/components/Stage.tsx, R/components/stage.css (browser hover card)`; `R/components/TopRail.tsx`; `D/test/uiRatchet.test.ts`
- **Acceptance:** Retake `tooltip` (the Before shot missed its subject: the capture must hover the toolbar button 1.1 s and then shoot; flag `--hover`, NM-066), `stage-library` (hovered card), `chat-main-narrow`, `browser-tab-menu` glass-light and glass-dark. Tip is 11 pt with no border, inside the window, and absent while a menu is open. Assertions: `Tooltip` test for delay 1000, close on keydown and on popover open; G-16 ratchet.

### NM-028 Popovers stay inside the window, point at their trigger and use one column

- **Sources:** A-05, A-32
- **Severity / effort / package:** high / S / NM-E
- **Evidence:** The `Popover` primitive has no collision handling: the model picker's Effort column and 'Reset to Bot default' are clipped at the window edge (A-05) and the context-usage popover is placed 380 px above and 270 px left of its trigger with no arrow, covering the transcript (A-32).
- **Native target:** NSPopover: arrow pointing at the anchor, always inside the window (collision padding 8 pt), non-modal, closes on an outside click, never nested (HIG 7 [A S15]); arrow and radius metrics are [U].
- **Change:** 1. `Popover`/`usePlacement` flip and shift with 8 px padding and `max-width: calc(100vw - 16px)`; `computePosition` tested for the four edges. 2. Optional arrow (8 px, `--sys-separator` hairline) on trigger-anchored popovers, off for menus. 3. The layouts that need change (model picker, usage) are NM-044. Guard: none (behavioural, covered by the placement unit test).
- **Files:** `R/ui/Popover.tsx`; `R/ui/hooks.ts (usePlacement, computePosition)`; `R/ui/primitives.css`; `D/test/placement.test.ts`
- **Acceptance:** Retake `popover-model-picker` and `popover-attach` at 1600x1000 and 900x600 glass-light: the popover is fully inside the window and the arrow touches the trigger. Assertion: placement test places a 520 px popover anchored 40 px from the right edge fully inside a 900 px viewport.

### NM-029 Push buttons: 24 pt, regular weight, accent default button, grey when inactive

- **Sources:** C-05, S-32, B-24
- **Severity / effort / package:** high / M / NM-F1
- **Evidence:** `.ui-btn` 32 px, weight 500, ink primary, secondary with a 1 px `--border-strong` border (ui/primitives.css:29-42); legacy `.btn` (styles.css:323-348) the same with a 3:1 border, `translateY(.5px)` on active and a CSS spinner; 1,241 `<Button>` uses and 24 `className="btn"`. Card B-24: three button styles side by side on Settings > Models (near-black 'Sign in', grey 'Check again').
- **Native target:** Medium push button 24 pt, 6.5 pt radius; small 20 / 5.5; large 28 capsule (HIG 5.2, 5.3 [M]); 13 pt regular text; one default (accent fill, white label) answering Return, at most one or two prominent per view; the destructive style is a role, not a red slab (HIG 5.4 [A S7, S13]); a button that opens another view ends in an ellipsis; inactive window: default turns neutral.
- **Change:** 1. Reskin `.ui-btn`: secondary = `--fill-control` face + hairline bezel, weight 400, height `--ctl-h-medium`, `.sm` = small; `.primary` = `--ctl-accent` fill and white text; ghost/plain = text only; destructive = neutral face and `--bad-text` label (red fill while pressed). 2. Press = `--fill-press` instantly, no transform (NM-013). 3. Fold the 24 `.btn` users into `Button`; delete `.btn` after (styles.css:323-348). 4. Dialog footers use `size=medium` with the default button trailing. 5. Mark one `variant="default"` per view; Settings > Models uses accent for 'Sign in' and bordered for the rest. Takes the `size` prop ('mini'|'small'|'medium'|'large', default medium) from the NM-009 tokens (moved here from NM-009, REDTEAM RT-P4).
- **Files:** `R/ui/primitives.css`; `R/ui/Button.tsx`; `R/styles.css (.btn block, lines 323-348)`; (24 `.btn` users); `R/pages/SettingsEngines.tsx`; `R/components/ModelSelect.tsx`
- **Acceptance:** Retake `settings-models`, `confirm-delete-bot`, `settings-general`, `composer` glass-light and solid-dark: one default accent button per view, 24 pt buttons, no outline. Assertions: G-20 (no 32/28/26 literals), `rg 'className="btn'` returns 0.

### NM-030 Text, search and number fields: bezeled 24 pt, capsule search with clear button, stepper

- **Sources:** C-09, C-17, A-16, B-10, B-25
- **Severity / effort / package:** high / M / NM-F1
- **Evidence:** `input` base rule (styles.css:351-370) 32 px, 1 px 3:1 border, hover raises the border, focus swaps border colour only; 18 `type=search` inputs in 17 files use the same box with a separately added magnifier; `<input type=number>` in 9 files with Chromium's hover spin buttons. Cards: A-16 (56 px search capsule with outline), B-10 (coding list 'Search' is bare text), B-25 (Keybindings search with a 1 px white border).
- **Native target:** Bezeled text field 24 pt (small 22), placeholder `--label-3`/secondary, focus ring (NM-006) on any focus; search field 24.5 pt (28 large) capsule or rounded with leading magnifier, trailing clear (x) when non-empty, Esc clears first (HIG 5.2, 5.3 [M]); stepper 20 x 24 (HIG 5.2). No hover change.
- **Change:** 1. `.ui-field` and `input` base: height `--ctl-h-medium`, radius `--r-control`, face `--fill-field`, hairline bezel, no hover rule, ring on focus. 2. New `ui/SearchField.tsx` (capsule, magnifier, clear, Esc) replaces the hand-built search boxes in the 17 files and the sidebar search (sizes per NM-037). 3. New `ui/NumberField.tsx` (text field + stacked chevron stepper, arrows step 1, Shift 10, hides spin buttons) in the 9 files. 4. Raw `<input>` styling stays only in `ui/`. Takes the `size` prop ('mini'|'small'|'medium'|'large', default medium) from the NM-009 tokens (moved here from NM-009, REDTEAM RT-P4).
- **Files:** `R/ui/primitives.css`; `R/styles.css (input block)`; `R/ui/SearchField.tsx (new)`; `R/ui/NumberField.tsx (new)`; (17 search files, 9 number files); `R/pages/SettingsShortcuts.tsx`; `R/components/NewTabCoding.tsx`
- **Acceptance:** Retake `settings-search`, `settings-keybindings`, `coding-sessions-list`, `palette`, `stage-library` glass-light and glass-dark with the field focused and with text typed (clear button visible). Assertions: SearchField test (Esc clears, then blurs); no `:hover` rule on `input` (G-18).

### NM-031 Pop-up buttons: native select with an up-down chevron pair, auto-sized

- **Sources:** C-06, X-13, B-24
- **Severity / effort / package:** high / M / NM-F1
- **Evidence:** 100 `<select>` in 36 files with `appearance: none`, two CSS gradients as one caret and a hover border (styles.css:359-367); 151 `Select`/`Combobox` uses open an HTML listbox. Card B-24: select text clipped under the chevron ('Claude Opus 5.5 (not connected', 'Automatic (matches your provid'), two selects of different widths (340 and 390), and B-03 full-width web dropdowns.
- **Native target:** NSPopUpButton: same height as a push button (24), up-down chevron pair at the trailing edge, sized to its content, the menu opens over the control with the current item checked (HIG 5.2 [M], 12). Whether Chromium's `<select>` popup is a native Cocoa menu on macOS 27 is [U] (HIG 10.3) and a capture cannot settle it: the popup is a separate window that a capture of the test window never contains (REDTEAM RT-W8, I4), so the rule is decided statically.
- **Change:** 1. Static decision: `Select` renders a native `<select>` (CSS face and the chevron pair as an inline SVG, `font: inherit`) for fixed option sets of 8 or fewer entries; Chromium on macOS shows that popup through its native menu runner and it follows `nativeTheme.themeSource` (the red team's claim; the closed-control look is the gate either way). `Combobox` stays for searchable or longer lists (DECISIONS 'select, not type'). 2. Auto-size to the longest item with `field-sizing: content`, min 140, ellipsis in the middle; fix the 340/390 mismatch. 3. Add guard G-17 (ratchet on raw `<select>`, baseline by NM-066). The migration of the 100 raw selects to `ui/Select` is NM-064 in NM-K, run last (REDTEAM RT-P7). Takes the `size` prop ('mini'|'small'|'medium'|'large', default medium) from the NM-009 tokens (moved here from NM-009, REDTEAM RT-P4).
- **Files:** `R/ui/Select.tsx`; `R/ui/primitives.css`; `R/styles.css (select block)`; `R/components/ModelSelect.tsx`; `R/pages/SettingsEngines.tsx`; `R/plugins/claude-code/CodeDiff.tsx`
- **Acceptance:** Retake `settings-models`, `settings-general`, `coding-diff` glass-light and glass-dark (closed controls only: an open `<select>` popup is not in a window capture). Assertions: G-17 ratchet (100 today); `Select` test for auto width and ellipsis.

### NM-032 Switch, checkbox, radio and slider use the system sizes and a white thumb

- **Sources:** C-07, C-08, C-16, B-21, B-22
- **Severity / effort / package:** high / S / NM-F3
- **Evidence:** `.ui-track` 32x20 with a grey `--text-2` thumb and ink on-colour; 97 `<Switch>` uses. Checkbox and radio 16 px with `--accent` ink fill and an SVG check; legacy inputs at styles.css:385-394. Two range inputs use `accent-color: var(--accent)` (ink). Cards: B-21 (off switch is a charcoal pill with a dark knob, reads as on or disabled), B-22 (two switch renderings in one page, a stray reset arrow, accent swatches with no check).
- **Native target:** Switch heights 16 / 20 / 24 / 28 (widths 36 / 44 / 54 / 64), grouped form rows use the mini switch (HIG 5.2 [M], 5.4 [A S8]; drawn track measured off-screen by `hig-measure`, NM-009 item 5); thumb white with a soft shadow, off = neutral fill, on = accent, grey when inactive. Checkbox and radio 14 pt in a 22 pt row (small) or 16 (medium); accent fill with a bold white tick, dash for mixed; radios for 2 to 5 options. Slider: filled accent track, round white thumb, no skinning.
- **Change:** 1. Restyle `.ui-track`: off `--fill-2`, thumb `#fff` token `--thumb` with `0 1px 2px rgb(0 0 0 / .3)`, on `--ctl-accent`, thumb stretches 2 px while pressed; sizes by token (mini in grouped rows, small elsewhere); one component for both renderings seen in B-22. 2. `.ui-check`/`.ui-radio`: `--ctl-r-mini`, accent fill, bold tick path, no hover border colour. 3. `accent-color: var(--accent)` on native range inputs, nothing else. 4. Settings accent swatches get a check glyph inside and a distinct first swatch; the reset arrow shows on row hover or focus only. Takes the `size` prop ('mini'|'small'|'medium'|'large', default medium) from the NM-009 tokens (moved here from NM-009, REDTEAM RT-P4).
- **Files:** `R/ui/primitives.css`; `R/ui/Checkbox.tsx`; `R/styles.css (385-394, 395)`; `R/pages/Settings.tsx (accent row)`; `R/pages/settingRow.tsx`; `R/plugins/genui/GenUi.tsx`
- **Acceptance:** Retake `settings-appearance`, `settings-general`, `settings-chat` glass-light, glass-dark, solid-dark: off switches read light grey with a white thumb, the same renderer everywhere. Assertions: computed thumb `background-color` white; switch height equals `--ctl-h-small`.

### NM-033 Segmented control: raised selected segment, hairline dividers, 24 pt

- **Sources:** C-10
- **Severity / effort / package:** medium / S / NM-F3
- **Evidence:** `.ui-seg` 32 px with a 4 px padded track and a bordered selected pill (ui/primitives.css:115-122); legacy `.seg` (styles.css:398-401) 26 px buttons; 40 uses (22 icon-only). Card B-22: in dark the selected segment is not raised.
- **Native target:** NSSegmentedControl 24 pt (small 20), selected segment raised (white in light, rgb(255 255 255 / .16) in dark) with a soft shadow, a hairline between unselected segments, 13 pt regular, arrow keys only when focused, grey when inactive (HIG 5.2 [M]).
- **Change:** Restyle `.ui-seg`/`.ui-seg-item` to the target, height by token, no border on the selected item; delete `.seg`; icon-only variant 28 pt wide items. Diff/Terminal/Files in coding and the Stage segments use it (NM-050). Takes the `size` prop ('mini'|'small'|'medium'|'large', default medium) from the NM-009 tokens (moved here from NM-009, REDTEAM RT-P4).
- **Files:** `R/ui/primitives.css`; `R/ui/SegmentedControl.tsx`; `R/styles.css (.seg)`; (`.seg` users)
- **Acceptance:** Retake `settings-appearance` solid-dark, `stage-library`, `coding-diff` glass-light and glass-dark: selected segment raised. Assertion: `rg '\.seg\b' R` returns 0.

### NM-034 Disabled state, badges, chips, disclosure triangles and text actions

- **Sources:** C-19, C-20, C-21, X-07
- **Severity / effort / package:** medium / M / NM-F3
- **Evidence:** Two disabled looks: `.btn:disabled { opacity: .45 }`, inputs `.5`, checkbox `.45` vs `color: var(--text-3)` with `not-allowed` in the primitives. `.badge` 18 px with a 1 px border; `.chip` defined twice (30 and 26 px, `text-transform: capitalize`); the rail count badge is a warn square. 21 `<details>` use `list-style: none` and a rotating chevron. Underlined text buttons: `.approval-undo`, `.approval-preview-more`, `.approval-open`, `.web-pop-link`, `.link-btn`, `.ct-*` (six), `.gu-link`.
- **Native target:** Disabled: shape unchanged, text `disabledControlTextColor` (label at .247), arrow cursor. Count badges: red capsule, white 11 pt bold, minimum 18; status labels are dots or secondary text; tokens are rounded pills in the accent tint, no 1 px borders. Disclosure: small right-pointing triangle or chevron rotating 90 degrees, label is the click target. In-app actions are buttons or plain accent text without underline; underline only in running text (HIG 2.2, 5.4; AppKit).
- **Change:** 1. One disabled rule (`--label-4` text, no opacity). 2. `.badge` count variant red capsule (`--bad`), status badges drop the border; one `.chip` definition as a capsule. 3. `ui/Disclosure.tsx` (10 px chevron, 150 ms rotate) replaces `<details>/<summary>` styling in the 21 files. 4. `.ui-btn.plain` (accent text, no underline, no hover underline) for every underlined chrome action listed; `a:hover` underline scoped to `.md a, .bubble a`. 5. Guard G-08 covers the opacity rules.
- **Files:** `R/ui/primitives.css`; `R/ui/Disclosure.tsx (new)`; `R/styles.css (.badge, .chip, disabled rules)`; `R/components/entries/approval-fidelity.css`; `R/components/stage.css`; `R/components/onboarding/firstrun.css`; `R/plugins/claude-code/tab/tab.css`; `R/plugins/genui/genui.css`; (21 `<details>` files)
- **Acceptance:** Retake `chat-main` (approval links), `coding-sessions-list` (chips), `stage-details` (disclosure), `settings-keybindings` glass-light. Assertions: `rg "opacity: \.4" R/styles.css` returns 0; no `text-decoration: underline` outside `.md a`/`.bubble a`.

### NM-035 Raw buttons migrate to Button; icons share one weight and no glyph stands in for an icon

- **Sources:** C-26, X-14, A-17
- **Severity / effort / package:** medium / M / NM-F1
- **Evidence:** 222 raw `<button>` in 112 files (BrowserTab 18, EmailComposer 7, BrowserStrip 7, reactions 6, EntryView 6) frozen by the uiRatchet baseline; each draws its own radius, hover, cursor and focus. One emoji icon (`ReposSettings.tsx:164`) and text glyphs as icons in 7 files (`>x<`, `>+<`, `>...<`); inline SVG `strokeWidth` takes 40 different values in about 20 files. Card A-17: the toolbar has mixed glyph weights (thick plus left, thin plus right).
- **Native target:** One button class per role; SF Symbols at regular weight, one optical stroke per control row, toolbar glyphs 13 to 15 pt (HIG 13 gap 14: symbols are not available to web content, so the aim is parity, not exactness).
- **Change:** 1. `Button` gets a `bare` toolbar variant (icon-only, hover bezel only) so chrome icon buttons can migrate. The migration of the 222 raw buttons in 112 files, in order of visibility (Composer, BrowserStrip, EntryView, ThreadSection, BotEditor, BrowserTab), is NM-065 in NM-K, run last (REDTEAM RT-P7). 2. Replace the seven glyph spans with `Icon` names and the emoji option with icon-set names. 3. `--icon-stroke: 1.4` consumed in `icons.tsx`; normalise the inline SVGs.
- **Files:** `R/ui/Button.tsx`; `R/components/icons.tsx`; `D/test/uiRatchet.baseline.json`
- **Acceptance:** Retake `chat-main`, `composer`, `browser` toolbar glass-light: icons share a stroke. Assertion: `rg 'strokeWidth' R` distinct values at most 3 (the raw `<button>` ceiling is lowered by NM-065).

### NM-036 Tab order follows the macOS keyboard-navigation setting

- **Sources:** C-23
- **Severity / effort / package:** medium / M / NM-F2
- **Evidence:** Every button, link and 54 `autoFocus` uses are Tab stops; nothing reads `AppleKeyboardUIMode`; `lib/inputMode.ts` only sets `data-input` for animation.
- **Native target:** With Full Keyboard Access off (default) Tab moves between text fields and lists only; with it on (System Settings > Keyboard > Keyboard navigation, or Ctrl-F7) every control is reachable; arrow keys move inside lists, segmented controls and radio groups; Minimize and Zoom stay reachable through the Window menu (HIG 8.3 [A S11, S18]).
- **Change:** 1. `main/systemPrefs.ts` (NM-003) also pushes `AppleKeyboardUIMode` (integer, bit 1) as `data-fka` on `<html>`. 2. `getFocusable`/`useFocusTrap` skip buttons, checkboxes and pop-ups unless `data-fka` is set; dialogs always trap and always allow Tab between their own buttons (sheet rule). The rule applies only inside app chrome outside `.stage-web`, `.bs-*` and `.omnibox`: the browser area keeps Chrome's Tab behaviour through every web control whatever Full Keyboard Access says, and Browser guest pages are untouched (REDTEAM RT-W10). 3. Composer, fields and lists keep Tab. 4. Decision recorded because it reduces keyboard reach: an Appearance switch 'Tab to all controls' (registry, default follows the system) overrides it, and screen-reader users get all controls through the accessibility tree regardless. `desktop:a11y` already exists.
- **Files:** `R/ui/hooks.ts`; `R/lib/inputMode.ts`; `main/systemPrefs.ts`; `packages/protocol settings registry`; `D/test/focusable.test.ts`
- **Acceptance:** Unit test: with `data-fka` absent `getFocusable(root)` returns only fields and list roots in app chrome and still returns every control inside `.stage-web`, `.bs-*` and `.omnibox`; with it set it returns every control; the Appearance override is pinned too. No screenshot (behavioural); one capture with the ring visible on a segmented control in FKA mode.
**Contradiction / reconciliation:** Reduces keyboard reach versus today by design: this is the macOS default and a switch restores full Tab order.


### NM-037 The sidebar is a source list in both modes: rows, sections, resize, collapse

- **Sources:** S-05, S-06, S-08, S-10, S-11, A-14, A-15, A-16, A-08, B-29, A-41, B-17, B-23
- **Severity / effort / package:** high / L / NM-G1
- **Evidence:** With Liquid Glass off the sidebar is a 76 px rail of 48 px tiles (`--rail-w`, styles.css:125; `Sidebar.tsx:480`) with no Bot names and a truncated 'Launch ...' label (cards A-14, B-29); the glass sidebar is a 304 px list (`--g-sidebar-w`, ui/glass.css:20; 264 under 1100 px). Width persistence was deleted (`Sidebar.tsx:121`); no col-resize on the rail. Rows highlight on hover (`liquid-sidebar.css:31`, `openbot.css:20`, `styles.css:551`). Pinned, Crews, Bots and Pinned sites are `role=group` blocks with no visible header (`liquid-sidebar.css:21` hides it). Reordering gives no insertion line. Selected row is a 118 px slab that stays saturated in an inactive window (A-15, NM-005); the search capsule is 56 px with a border and a 90 px empty band follows the crew row (A-16). At 900 px the sidebar keeps 58 percent of the window (A-41, B-17).
- **Native target:** Source list: row 32 (small 24, large 40), 12 pt indent per level, at most two levels, minimum 144, a 1 pt divider only with Liquid Glass off (G1 item 2: the glass sidebar runs edge to edge with no divider line), sections with 11 pt semibold secondary headers and a disclosure chevron on hover, no hover fill, selection `selectedContentBackgroundColor` (grey when inactive), drag insertion line in accent; macOS 27: edge to edge, no inset float (HIG 4.3 [M], [A S5]). Messages reference (liquid-glass-spec 1.1): 304 wide, rows 78 with name and preview, capsule search 36, selected row inset 8 radius 10. Width design values: glass on 304 default, clamp 240-380 (G1 item 2, the Messages reference); glass off 240 default, clamp 200-380 (HIG [U]); snap closed under 160; below 960 px window width the sidebar collapses to icons (Mail).
- **Change:** 1. Glass on: keep the Messages row layout (G1); apply NM-005 selection and remove hover fill and the avatar halo ring; search capsule 36 (`SearchField`, NM-030), no spacer under the crew row. 2. Glass off: the same `RailRow` structure, compact medium row (32: avatar 20, 13 pt name, trailing time or count) on the opaque sidebar material (system `sidebar` vibrancy where the window has it, solid `--sys-window` otherwise); the 76 px icon rail remains only as the collapsed state and under 960 px. 3. Section headers (Pinned, Crews, Bots, Pinned sites) when more than one group is non-empty: 11 pt semibold `--label-2`, 24 pt tall, chevron on hover, collapsed state stored. 4. 6 px grab zone on the right edge with `col-resize`, width in `localStorage` (px), clamp 240-380 with glass on and 200-380 with glass off, defaults 304 and 240, snap under 160 (REDTEAM RT-W11), 200 ms ease to the end state, double-click toggles. 5. Insertion line (2 px accent, round cap) and row-snapshot drag image in `Sidebar.tsx`. 6. `.ctx-target` ring while a context menu is open (NM-025). 7. Auto-collapse under 960 px window width.
- **Files:** `R/components/Sidebar.tsx`; `R/liquid-sidebar.css`; `R/glass.css (rail rules)`; `R/openbot.css (rail rules)`; `R/styles.css (rail rules)`; `R/components/rail-bots.css`; `R/components/rail-fidelity.css`; `R/lib/railHidden.ts`; `R/ui/glass.css (`--g-sidebar-w`)`; `D/test/glassFrame.test.ts`
- **Acceptance:** Retake `chat-main`, `chat-main-narrow`, `coding-files`, `settings-appearance` (solid), `browser-narrow` in glass-light, glass-dark, solid-light, solid-dark, plus `--force-key=false`: the solid variants show the wide source list (names visible), no hover fill in the hover pass, section headers, grey selection when forced inactive; at 900 px the sidebar is collapsed. Assertions: unit test for clamp/snap math; `Sidebar` renders names in both modes; no `:hover` background on `.rail-row`. Tool flags: `--force-key`, `--hover` (built by NM-066).
**Contradiction / reconciliation:** Contradicts DECISIONS G1 item 1 ('With the switch off, today's look stays exactly as it is') for the sidebar structure; applies the 'Native Mac look' reconciliation (Tabs is native with Liquid Glass off). Restores the 'sidebar resize removal' that owner answer 2 ('Match T3 fully') reopened.


### NM-038 The window row is a native-sized toolbar with a real title and grouped actions

- **Sources:** S-12, S-13, S-14, A-37, A-35, B-23
- **Severity / effort / package:** medium / L / NM-G2
- **Evidence:** `TOP_RAIL_H = 40`, `.top-rail { height: 40px; -webkit-app-region: drag }`; the chat name is a 28 px pill button (`.tr-chat .chat-id`); the window has no title (`win.setTitle`), so Mission Control, the Window menu and ⌘` list nothing useful. Toolbar buttons are 28 px ghost icons with a bare ring (toprail.css:31) or 30 px glass rounds. Full-screen state is derived from `innerWidth === screen.width` as well as the main event (`railHidden.ts:49`) and hides the chat pill. In split view the Bot pill sits at the left of the window, not centred over the chat column (A-37). Card B-23: in solid mode a darker band sits under the traffic lights.
- **Native target:** Unified toolbar 52 pt (compact 40) with the lights centred, title 13 pt bold (SF Headline) and optional subtitle 11 pt secondary, items grouped in 24 pt (compact) or 36 pt (unified) capsule platters, 8 pt apart; the toolbar slides in under the menu bar in full screen and keeps its height (HIG 4.2 [M], 4.4). Decision: keep the 40 pt compact row because the browser tab strip lives in this row and Chrome's metrics win there (DECISIONS Chrome parity, PR #1519); NM-020 positions the lights at the compact geometry.
- **Change:** 1. `BrowserWindow.setTitle` follows the front Bot (name) for the Window menu, Mission Control and ⌘`; the subtitle (status, model) is drawn in the toolbar. `setRepresentedFilename` is dropped: with a hidden title bar the proxy icon is not drawn (REDTEAM RT-W15). 2. Chat pill becomes a centred title (13/16 semibold) with an 11/14 subtitle, not a button, centred over the chat column (use `--chat-col-centre`), 12 px gap to the action group. 3. Right-hand actions grouped in one capsule platter with hairline dividers (Stage, Files, Terminal), items 28 px, glyph weight per NM-035; browser rows keep Chrome's 32/34 metrics. 4. Full screen uses only the main-process `desktop:fullscreen` event; the chat title stays visible; the 76 px lead gap for the lights is removed in full screen. 5. Solid mode: one continuous material from the lights to the toolbar (no separate band).
- **Files:** `R/components/TopRail.tsx`; `R/components/toprail.css`; `R/openbot.css`; `R/lib/railHidden.ts`; `R/ui/glass.css (`--g-h-bar`)`; `main/window.ts (title IPC only, order after NM-D1)`; `preload/index.ts (title channel)`
- **Acceptance:** Retake `chat-main`, `stage-details`, `coding-session`, `browser` glass-light and solid-dark at 1600x1000 and `chat-main` at 900x600: title centred over the chat column, actions in one capsule, lights centred. Assertions: `document.title` equals the Bot name; unit test for title and subtitle formatting.
**Contradiction / reconciliation:** Does not adopt the 52 pt unified row for the reason in 'native target'; the HIG 40 pt compact row is native.


### NM-039 Content frame, dividers and the inspector seam are hairlines

- **Sources:** S-15, S-20, S-21
- **Severity / effort / package:** medium / S / NM-G2
- **Evidence:** `.main { margin: 0 8px 8px; border-radius: 16px }` in solid mode (openbot.css:14-17), a centre card with an 8 px gap on three sides; glass mode flattens it. Dividers are a 2 px accent bar on hover (`.splitter::after`, styles.css:1000-1008), `.stage-divider` is invisible until hover (`stage.css:9-14`), `.cd-grip` 5 px, `.fv-grip`. The Stage width is a ratio (`Stage.tsx:194`), the toggle is ⌘I and an icon only.
- **Native target:** Content fills the window with a sidebar beside it and a 1 pt `separatorColor` divider always visible, a 6 to 8 pt hit zone with the resize cursor, no accent on hover; inspector 270 pt fixed (HIG 4.3 [M]); concentric inner corner where the panel meets the window (NM-008); a View menu item with a check mark for Show Inspector.
- **Change:** 1. Solid mode: panel margin 0 on the sidebar side and bottom, inner radius concentric (`--r-panel`), 1 px (0.5 pt) separator on the sidebar edge; glass mode unchanged. 2. One divider style for `.splitter`: visible hairline, 8 px grab area, no hover colour (accent on keyboard focus only). The same style is applied to `.stage-divider` by NM-048 (NM-I2) and to `.cd-grip` and `.fv-grip` by NM-050 (NM-J1), which own those files (REDTEAM RT-P8). 3. The Stage width in px (default 320, min 270) moves to NM-048; the View menu 'Show/Hide Stage' check is NM-016.
- **Files:** `R/openbot.css`; `R/styles.css (.splitter)`; `R/liquid-sidebar.css (panel rules)`
- **Acceptance:** Retake `chat-main`, `settings-general` glass-light and solid-dark: visible 0.5 pt dividers, panel corners concentric. Assertion: computed `width` of the divider pseudo element is the hairline token; `.splitter:hover::after` has no background.

### NM-040 Chat transcript: Messages bubbles, calm scroll edge, quiet typing indicator

- **Sources:** S-16, S-17, S-18, A-10, A-11, A-12, A-13, A-43, A-44, A-42
- **Severity / effort / package:** high / L / NM-H1
- **Evidence:** Glass: the scroll-edge strip under the header is a smeared blurred blob that clips the first line and bleeds the bubble colour as a blue glow (cards A-10, A-11, A-43); the edge exists only in glass mode and is limited by the 3-layer blur budget (S-18). Owner bubbles are a saturated flat pill with no tail in glass but a pale grey-blue (#dce3ea) in solid (A-12, A-13). Column 960, user bubble max 70 percent, radius 16 (`--radius-bubble`). Typing indicator: 6 px dots hopping with ease-in-out (styles.css:2375-2377). Markdown tables have black 1 px gridlines and loose 'Copy table / Save table' links (A-44). A-42: crew message shows the model's prompt scaffolding and bare 'Failed' lines (fake-provider capture; verify with the real provider).
- **Native target:** Messages: bubble radius about 18, padding 7 x 12, maximum about 75 percent of the column, tail on the last bubble of a run, accent fill with white text (4.5:1) for the owner, grey fill for others; typing indicator three 8 pt dots pulsing in opacity then the bubble shrinks away in about 250 ms (spec 1.1 and 5.4; HIG 3.2 scroll edge: one effect per view, uniform, no colour). Notes/Mail tables use hairline separators, a rounded outer border and copy controls on hover. Chat text is 13/20 (decision, NM-002).
- **Change:** 1. `.g-edge`: a uniform progressive blur with a mask-image gradient from the toolbar bottom, `saturate(1)`, no colour bleed, same height as the toolbar; glass-off shows a 1 px separator under the header only when `scrollTop > 0` (`animation-timeline: scroll()`, as styles.css:2266 does) and the 168 px bottom fade is removed. 2. One bubble treatment for both variants driven by `--accent`/`--ctl-accent` (owner: accent fill, tail on the last of a run, radius 18, padding 7/12; Bot replies stay unbubbled on the solid content area per G1). 3. Reading column 720 for prose, wide blocks keep 960. 4. Typing indicator: 8 px dots, opacity/scale pulse, no vertical movement, bubble tail. 5. Markdown tables: separator-colour gridlines, copy and save in a hover toolbar. 6. Crew message prompt scaffolding: confirm whether the real provider emits it; if only the fake script does, say so in the PR (reason 1: not a Tabs UI issue) and still add an error detail line to 'Failed' rows.
- **Files:** `R/liquid-chat.css`; `R/ui/glass.css (edge)`; `R/components/chat-fidelity.css`; `R/components/entries/BubbleWrap.tsx`; `R/components/GroupBubble.tsx`; `R/components/Markdown.tsx`; `R/styles.css (typing, transcript rules)`
- **Acceptance:** Retake `chat-main`, `chat-main-top`, `crew-chat`, `empty-bot` glass-light, glass-dark, solid-light, solid-dark: no colour bleed or smear under the header (sample the strip for hue spread), same bubble in glass and solid, tail on the last bubble. Assertions: owner bubble text contrast at least 4.5:1 against `--accent`; `typing-dot` keyframes contain no `translateY`; `.g-edge` backdrop-filter has `saturate(1)`.

### NM-041 The composer is one container in both modes with a single focus ring

- **Sources:** S-19, A-21, A-22, A-24, B-06
- **Severity / effort / package:** high / M / NM-H3
- **Evidence:** Glass: the composer grows upward as separate controls (a + circle, an outline 'Act on its own' pill, the field with a 2 px blue rectangle, 'New request' and send), the field and controls misalign (A-21); solid: one rounded card with a different layout (A-22). The field is 15 px, buttons 32 px, model/effort/context chips are always visible without glass. 'Act on its own' and the model look like static text. The hint above the composer is a 12 pt grey pill at 3.9:1 (A-24). Coding composer: 40 px pill beside the Atlas composer with a different height, 'Skip permissions' a red-outlined pill, the queue line floats unanchored (B-06).
- **Native target:** Messages composer: one capsule 30 to 36 pt that grows to about six lines inside one container, round + at the left, round send at the right shown only when there is text or a run to stop; the container takes the focus ring, the field has none; mode and model are pop-up buttons with a chevron (HIG 5.2, spec 1.1).
- **Change:** 1. One layout for glass and solid (`ComposerShell`): container with the field growing inside, + button left, accent send right (hidden until text or Stop while running); glass supplies the material, solid the 0.5 pt border. 2. Mode and model chips are pop-up buttons (label and up-down chevron). 3. Container focus ring only (NM-006). 4. Hint banner: `--label-2`, aligned to the composer's left edge. 5. Coding composer shares the height token; 'Skip permissions' is a quiet pop-up with a small warning glyph; the queue line becomes a header row inside the container. 6. Field text 13/20 (NM-002).
- **Files:** `R/components/ComposerShell.tsx`; `R/components/composer-shell.css`; `R/components/composer-fidelity.css`; `R/components/Composer.tsx`; `R/components/ComposerMode.tsx`; `R/components/ComposerModel.tsx`; `R/components/ComposerBanners.tsx`; `R/liquid-chat.css`; `R/plugins/claude-code (coding composer)`
- **Acceptance:** Retake `composer`, `coding-session`, `popover-slash`, `chat-main` glass-light, glass-dark, solid-light, solid-dark: the same structure in all four, one ring on the container, send hidden when empty. Assertion: composer test (DOM structure identical with `html.glass` on and off).

### NM-042 Approval card and tool or status rows read as a system alert, not a web card

- **Sources:** A-18, A-19, A-20, B-27
- **Severity / effort / package:** medium / M / NM-H3
- **Evidence:** The approval card has a heavy 4 px left bar, a white code well, four text sizes, a near-black default button in dark and a bare-text 'Allow for this chat' (A-18). The pending verb is coloured red (#b3403a on dark, 3.2:1) beside a yellow dot, which reads as an error (A-19); 'Made a file' is olive-brown at 4.2:1, durations sit 1400 px from the label, a different wrench stroke (A-20, B-27).
- **Native target:** Mail sheet or NSAlert pattern: accent default button, equal buttons, no coloured side bar; pending actions in secondary label colour with a neutral spinner, red only for failures; status glyph first, time right-aligned next to the label within a text column of at most 600 pt; error glyph `exclamationmark.circle` in systemRed (spec target, HIG 2.2).
- **Change:** 1. Approve is the accent default button, 'Not now' standard, 'Allow for this chat' a pop-up button with a chevron; replace the left bar by a small warning icon; one text size ladder (13 body, 11 secondary). 2. Pending verb `--label-2`, spinner (NM-015), failures `--bad`. 3. Tool rows: status glyph at the left on a 16 px grid, label, duration right-aligned within the 600 px column; text at 4.5:1; failed uses a filled exclamation glyph; the timer gets a tip.
- **Files:** `R/components/entries/ApprovalCardView.tsx`; `R/components/entries/approval-fidelity.css`; `R/components/chat-fidelity.css`; `R/components/BotMessages.tsx`; `R/openbot.css`
- **Acceptance:** Retake `chat-main` (waiting approval, tool and Failed rows) and `coding-session` glass-light and glass-dark, solid-dark: accent Approve, no side bar, contrast at least 4.5:1 (sample verb and label colours). Assertions: no `border-left: 4px` on `.approval`; verb colour is `--label-2` while pending.

### NM-043 The command palette is a Spotlight-style panel with grouped results

- **Sources:** S-25, A-25, A-26, A-27
- **Severity / effort / package:** medium / M / NM-H2
- **Evidence:** `.palette` 560 px, border `--border-strong`, radius 16, field 52 px with an underline focus (styles.css:575-588), rows 38 px; filter chips as web tabs, ⌘2-⌘5 pills, a three-row keyboard legend, one sparkle glyph for five result kinds, row 4 at a different x offset (A-25). The palette is anchored left of centre and the scrim dims the sidebar and title bar, turning the selection blue grey-lilac (A-26). With an empty query the list mixes New Bot/Crew/Routine, a coding session and files with no headers (A-27).
- **Native target:** Spotlight: wide single field, 22 pt query text with a magnifier, no underline or ring, results grouped under 11 pt secondary headers with kind icons, 36 pt rows with 28 pt icon tiles, selection in accent with 8 pt rounded corners, Return opens and ⌘Return reveals, floats at about a quarter of the height, centred horizontally, no window scrim.
- **Change:** 1. Width 680, field 22/26 with magnifier and no focus underline, rows 36 with kind icons (Bot avatar, file, folder). 2. Section headers (Create, Recent, Bots, Files, Sessions); empty-query shows Create and Recent only. 3. Scope chips become a segmented control (or Tab-to-scope); legend hidden after first use; fix the row-4 offset. 4. Remove the full-window scrim; centre horizontally in the window. 5. Selection uses `--sel-bg` in both themes (NM-005).
- **Files:** `R/components/OpenBox.tsx`; `R/lib/palette.ts`; `R/styles.css (.palette)`; `R/liquid-overlay.css`; `R/glass.css`
- **Acceptance:** Retake `palette`, `palette-empty` glass-light and glass-dark: centred panel, headers, no scrim over the sidebar or title bar. Assertion: palette test lists section headers for an empty query.

### NM-044 Model picker, slash menu, attach and context popovers: narrow, single column

- **Sources:** A-06, A-31, A-33, A-05, A-32
- **Severity / effort / package:** medium / M / NM-H2
- **Evidence:** Model picker: three columns, a heavy 2 px indigo search ring, radio circles plus star outlines, a hard-bordered selected provider chip (A-05, A-06). Slash menu: a 1450 px wide sheet of 19 rows in two monospace columns with a cut-off bottom row and 48 px rows (A-31). The `popover-attach` capture shows the context-usage popover instead of the Attach menu (A-33); the usage popover has bars with differing track colours (A-32).
- **Native target:** Pop-up menu or popover that stays inside the window; single column; rows 24 with a trailing check for the selected item; selection in accent; the slash list is narrow (about 320-360 pt, at most 8 rows then scroll) with system-font command names; effort becomes a submenu or a segmented control under the model row.
- **Change:** 1. Model picker: provider list on the left kept, models single column, selection by trailing check (no radios), search via `SearchField`, effort as a segmented control in the footer; width at most 520. 2. Slash menu: width 360, rows 28, scroll after 8, system font names with secondary descriptions, accent selection. 3. Usage popover: one progress style (NM-015), arrow anchored to its trigger (NM-028). 4. Recapture the Attach menu after clicking +.
- **Files:** `R/components/ModelPicker.tsx`; `R/components/modelpicker.css`; `R/components/Composer.tsx`; `R/components/composer-shell.css`; `R/components/ComposerBanners.tsx`; `R/glass.css (slash rules)`
- **Acceptance:** Retake `popover-model-picker`, `popover-slash`, `popover-attach` (must show the Attach menu), glass-light and glass-dark at 1600x1000 and 900x600. Assertions: slash list max-width 360 and max 8 visible rows; model picker contains no `input[type=radio]`.

### NM-045 Toasts are for errors only, opaque enough to read, and quiet

- **Sources:** S-27, A-03, A-04
- **Severity / effort / package:** high / M / NM-H2
- **Evidence:** Toasts are Sileo cards (`R/lib/toast.tsx:4`; styles.css:486-499: bottom, 380 px wide, 20 px padding, 14 px description) and the translucent fill lets the transcript show through the title and buttons (cards A-03, A-04: text on text). Toasts also carry success and info messages; heavy pill buttons.
- **Native target:** macOS has no in-window toasts: transient state goes to a banner notification when the window is inactive and to inline status (a sheet footer, a row badge, a button label swap) when active; errors that need action are alerts or sheets (HIG 7 [A S16]). A banner never reveals content behind its text (regular material, about 0.92 floor).
- **Change:** 1. The PR starts with the list of every success and info toast call site (`git grep -n 'toast' R/`) and gives each one an in-place confirmation (a button label swap such as 'Copied' for 1.5 s, a row badge) or nothing, because Mac apps give no feedback for most successes. There is no 'status channel', and NM-038's toolbar subtitle stays the Bot's status line (REDTEAM RT-W12). The `notify.ts` route stays for the inactive window. 2. Errors keep a visual toast: 340 px, 13 pt, material with an opaque floor (backdrop blur plus at least 0.92 alpha), top right under the toolbar, no slide or bounce, small bordered `Button`s. 3. `clearComposers()` stays.
- **Files:** `R/lib/toast.tsx`; `R/lib/toastText.ts`; `R/styles.css (toast rules)`; `R/liquid-overlay.css (toast)`; `main/notify.ts (inactive routing, order after NM-024)`
- **Acceptance:** Retake `toast` glass-light and glass-dark with the error toast over a chat row: no underlying text visible through it (sample the title area). Assertion: toast fill alpha at least .92; every success and info call site on the PR's list is converted or removed (a test pins the remaining count of success-kind toast calls).
**Contradiction / reconciliation:** Contradicts DECISIONS G1 item 2 ('toasts are glass with about 90 percent fill') only by raising the floor and by moving success/info out of toasts.


### NM-046 Empty states, banners and Library thumbnails follow native patterns

- **Sources:** S-30, A-34, A-40, X-18, A-38
- **Severity / effort / package:** medium / M / NM-H2
- **Evidence:** `.empty-icon` is a tinted 44 px square, title 15 px 600 (styles.css:475-478). A Bot with no messages is a blank pane with only the composer (A-34); the Computer panel shows a dashed 100 px box (A-40); `<Banner>` (141 uses in 74 files) is a coloured 40 px bar with a border. Library thumbnails are bright cream pages (#faf8f3) on a dark panel and the toolbar differs between glass and solid (A-38).
- **Native target:** Mail/Notes/Finder: centred title 17-22 pt in secondary label colour, optional 13 pt hint, optional 32 px symbol without a tile; inline notices are a quiet one-line message or a sheet; Finder icon view: previews respect the appearance.
- **Change:** 1. `EmptyState`: no tile, 32 px icon `--label-3`, title 17 regular, description 13 `--label-2`; add it to empty Bot chats (avatar 72, name, one-line hint, 2-3 suggestion chips) and the Computer panel (symbol, line, 'Start a coding session' button); delete the dashed border. 2. `Banner`: one-line row, `--label-2` text, inline action, tint only the leading icon, `--r-card`. 3. Library thumbnail pages use a dark page tone in dark mode; the same icon toolbar in glass and solid.
- **Files:** `R/ui/EmptyState (ui.tsx)`; `R/components/Chat.tsx`; `R/components/chat-fidelity.css`; `R/components/StagePanels.tsx`; `R/components/stagepanels.css`; `R/ui/Banner (ui.tsx)`; `R/styles.css (.empty-*, .banner)`
- **Acceptance:** Retake `empty-bot`, `stage-computer`, `stage-library`, `chat-main` (banner) glass-light and glass-dark, solid-dark: centred empty states, no dashed box, dark thumbnails in dark. Assertion: `.empty-icon` has no `background`.

### NM-047 Settings keep T3 structure and the modal route, drawn like System Settings

- **Sources:** S-24, B-18, B-19, B-20, B-22, B-25, B-26, B-32, T-04
- **Severity / effort / package:** high / L / NM-I1
- **Evidence:** `.settings-modal` is 80rem x 60rem (styles.css:1423-1424) with a 1 px border and a 20 px radius, nav 240 with 32 px rows, content 896, section titles 16 (22 px bold in B-20), row titles 14, a breadcrumb 'Settings > General' and a text 'Restore defaults' link in the header. At 900x600 the modal overlaps and clips the traffic lights, the sidebar highlight leaks out under the modal and the last nav item is cut (B-18, B-26). Rows are cards with 1 px separators and web 'Open' buttons; one row ('Bot tabs open on') breaks the label-left layout (B-20). The Keybindings page repeats an 'Always (no condition)' field and an 'Unassign' text button per row (B-25). No scroll hairline under the header (B-32). Card B-19: the nav lacks a Tools icon.
- **Native target:** System Settings: sidebar 215 pt of 28 pt rows with 20 pt coloured rounded icon tiles, capsule search at the top, title in the toolbar (no breadcrumb), grouped inset sections with a 10 pt radius, 13 pt row titles with 12 pt descriptions, label left and control right, 24 pt controls (20 in rows), 13 pt semibold secondary section headers, separators inset to the label (HIG 4.3, 5.2 [M]). A sheet starts below the title bar and never covers the traffic lights; the parent dims lightly (about 25 percent black, no blur).
- **Change:** 1. Keep T3's route, pages, groups, order, search with deep-link pulse, per-row reset and Restore defaults (DECISIONS S1). Restyle: modal `min(900px, 100% - 48px)` x `min(640px, 100% - 64px)` (token values change, tests updated), top inset 44 px so the lights stay uncovered; nav 220 (token `--set-nav-w`) with 28 px rows and 20 px icon tiles (add the Tools icon), accent/grey selection (NM-005); header: the existing breadcrumb restyled as the page title (13 pt semibold, the 'Settings' crumb in `--label-2`), 'Restore defaults' stays a visible plain button in the header (label and confirm unchanged; DECISIONS S1 and `settingsFreeze` pin this structure), and the close x is replaced by a default 'Done' button as the trailing close control, Esc kept (REDTEAM RT-W13); content sections as inset grouped lists, row title 13/16, description 12/15, rows min 44 with hairline separators inset to the label, section header 13 semibold `--label-2`; every row uses the one label-left/control-right layout. 2. Scrim `rgba(0,0,0,.25)`, no blur; nav and header keep `--material-chrome`; inert the sidebar behind so its selection cannot leak. 3. Keybindings: condition field behind a row disclosure, Unassign on hover, each shortcut as plain glyph text from the `Shortcut` primitive (NM-055; a capsule only while recording in `ShortcutField.tsx`, replacing the 'fixed-width key chips' of the first draft which NM-055 forbids), a conflict marker when a chord matches `RESERVED_COCOA` (NM-058), `SearchField`. 4. Header hairline appears when the body scrolls (`animation-timeline: scroll()`). 5. Update the S1a assertions on purpose: nav 240, row 14, section 16, content 896 become the new tokens (design-tokens.test.ts 'Settings metrics are tokens').
- **Files:** `R/pages/Settings.tsx`; `R/pages/settingRow.tsx`; `R/pages/common.tsx`; `R/pages/SettingsShortcuts.tsx`; `R/pages/ShortcutField.tsx`; `R/pages/SettingsSearch.tsx`; `R/pages/SettingsGetStarted.tsx`; `R/styles.css (settings block 1423+, --set-*)`; `R/ui/Dialog.tsx (inset prop only, after NM-E)`; `R/lib/nav.ts (Tools icon)`; `D/test/design-tokens.test.ts` (on purpose; `settingsFreeze.test.ts` stays untouched because the breadcrumb and the header buttons stay)
- **Acceptance:** Retake all 14 `settings-*` surfaces (`settings-general`, `-appearance`, `-chat`, `-models`, `-keybindings`, `-search`, `-about`, `-advanced`, `-archive`, `-connections`, `-labs`, `-safety`, `-serving`, `-tools`) glass-light and glass-dark, plus `settings-general-narrow`: lights uncovered at 900x600, grouped lists, no breadcrumb. Assertions: `settingsFreeze` page/id/label/order tests still pass untouched; the modal's top inset is at least 44 px; the Keybindings row has no visible Unassign until hover.
**Contradiction / reconciliation:** Contradicts DECISIONS S1 item 4 (nav 240, content 896, section 16/600, row 14/500) for metrics and type; keeps the structure and the modal route as the 'Native Mac look' reconciliation says ('Settings keep T3's structure and modal route, drawn natively').


### NM-048 Stage panels: one tab strip, grouped Details, Finder-like Library

- **Sources:** A-35, A-36, A-38, B-05, B-02, B-08, A-40
- **Severity / effort / package:** high / L / NM-I2
- **Evidence:** The Stage tab strip stretches tabs across 1400 px with large gaps, a taller active pill and always-visible close buttons; its baseline is 4 px off the chat pill (A-35). Coding panes stack a second title row with its own close x under the strip (B-02) and four orphaned icon-only tabs sit at the strip's left (B-08). Details is a long web form: bold headings, full-width bordered selects, a dashed 'Nothing running' box, a black 'Add routine' button, a clipped last row (A-36); the coding Details inspector has a bordered select, an input with a ghost 'Link' button and a green/grey bar, in a floating card (B-05). Library: cream thumbnails on dark (A-38, with NM-046).
- **Native target:** Safari/Xcode tab bar: equal-width tabs capped at 240 pt, close on hover or active, active tab the strip's height, one title per pane; tools live in the toolbar with tips. Inspector: grouped inset form sections, 11 pt secondary headers, controls right-aligned at one width, hairline dividers, flush panel (Xcode, Keynote). The browser tab strip keeps Chrome's metrics (NM-051).
- **Change:** 1. Cap tab width, align baselines with the toolbar, close on hover/active. 2. Remove the second pane title row when the tab is in the strip (keep it for split panes only); overflow scroll arrows instead of a fade. 3. Move the four utility icons into the stage toolbar. 4. Details and the coding inspector use the Form group primitive (label left, value right, `Select` small), no dashed border, bottom padding so the last row is not clipped, flat inspector surface with hairline dividers, one `Progress` (NM-015). 5. Library: icon toolbar with tips in both modes, bare ellipsis button, dark page previews. 6. `.stage-divider` takes the NM-039 divider style (visible hairline, 8 px grab area, no hover colour) and the Stage width is stored in px (default 320, min 270); moved here from NM-039 with the Stage files (REDTEAM RT-P8).
- **Files:** `R/components/Stage.tsx`; `R/components/StageGrid.tsx`; `R/components/stage.css`; `R/components/tabKinds.tsx`; `R/components/StagePanels.tsx`; `R/components/stagepanels.css`; `R/plugins/claude-code/CodeAppView.tsx`
- **Acceptance:** Retake `stage-details`, `stage-library`, `stage-computer`, `coding-session`, `coding-files` glass-light, glass-dark, solid-light, solid-dark: one strip, no second title row, grouped Details. Assertion: no `.stage-pane-title` rendered when its tab is in the strip.

### NM-049 Onboarding is a centred sheet with a default Continue button

- **Sources:** S-29, B-33
- **Severity / effort / package:** low / M / NM-I2
- **Evidence:** `.setup-shell` is a full-window fixed layer with 24 x 4 px step bars (firstrun.css:2,12) and 12 px radius cards; the wizard buttons are the same grey web buttons as Settings, so no action is primary (B-33).
- **Native target:** Setup Assistant or Mail Add Account: a centred sheet about 480 pt with a 64-128 pt icon, 28 pt title, 13 pt body, accent Continue (default, trailing), Back as plain text at the left, a '2 of 4' text counter in 11 pt secondary, no step bars.
- **Change:** Restyle to a centred 480 pt card on a sheet scrim; Continue is the default `Button` (Return answers it); Back is `plain`; step counter text. Content and flow unchanged.
- **Files:** `R/components/onboarding/firstrun.css`; `R/components/onboarding/Connect.tsx`; `R/components/onboarding/*.tsx`
- **Acceptance:** Retake `onboarding` glass-light and glass-dark: accent Continue, no bars. Assertion: the wizard's primary button has `data-default`.

### NM-050 Coding surfaces: one toolbar, Xcode-style diff, navigator and sessions list

- **Sources:** B-01, B-03, B-04, B-07, B-09, B-10, B-11, B-30, S-22
- **Severity / effort / package:** high / L / NM-J1
- **Evidence:** The session header is an overflowing flex row: a lone '-' glyph, chevrons that wrap, 'Open in VS Code' floating above the Diff/Terminal/Files labels (B-01). The diff controls are a plain-text segment row, four large checkboxes in a ragged wrap, full-width selects and a wrapping Commit button; file headers truncate to 's...' (B-03). Diff lines are cut mid-token with no scroller and the gutter font differs from code (B-04). Files: a bare list with thin '>' chevrons, generic icons, a boxed search (B-07). Terminal: proportional white text on grey, wraps mid-word, no cursor or scrollbar (B-09). Sessions list: bare 'Search' and 'Import' text, a boxed sort select, a black send button, a 9 px 'Idle' chip at 2:1 and 15 px titles (B-10, B-11). Diff add/remove colours at 1.6:1 (B-30). Hover trays on session rows (S-22).
- **Native target:** Xcode/Finder: one 40-52 pt toolbar with icon buttons on one baseline, a segmented control for Diff/Terminal/Files, overflow in a ... menu; source-control inspector with a segmented control and a single-column Form of checkboxes; Terminal.app: opaque pane, mono 12, block cursor, overlay scrollbar, accent selection; navigator rows 24 with disclosure triangles and file-type icons; Mail list rows 13/16 with a status dot, selection in accent; one syntax palette across chat code and diff.
- **Change:** 1. Header: one non-wrapping row (`min-width: 0`), drop the stray '-', `SegmentedControl` for Diff/Terminal/Files, overflow menu (NM-025). 2. Diff: `SegmentedControl` and `Select` (auto width), options as one column of 14 pt checkboxes, `flex: 1; min-width: 0` file names with a leading ellipsis, `overflow-x: auto` with native scroller (NM-012), gutter font equal to code (12 px mono), Wrap on by default under 700 px, add/remove gutter bars at 3:1 with +/- glyphs, one shared syntax token set. 3. Files: `Tree` row 24 with a rotating disclosure (NM-034), icons by extension, `SearchField`. 4. Terminal: terminal token background, `overflow-wrap: anywhere` only for long tokens, block cursor, native scroller. 5. Sessions list: `SearchField`, bordered `Import` button, compact sort `Select`, accent send, status dot plus tip, title 13/16, secondary at 4.5:1, rows 24-32 without hover trays (actions in the context menu, Return opens, ⌘⌫ removes). 6. `.cd-grip` and `.fv-grip` take the NM-039 divider style (visible hairline, 8 px grab area, no hover colour); moved here from NM-039 with `diff.css` and `tab/view.css` (REDTEAM RT-P8).
- **Files:** `R/plugins/claude-code/app.tsx`; `R/plugins/claude-code/CodeAppView.tsx`; `R/plugins/claude-code/surfaces.tsx`; `R/plugins/claude-code/CodeDiff.tsx`; `R/plugins/claude-code/diff.css`; `R/components/BotFiles.tsx`; `R/plugins/claude-code/CodeLog.tsx`; `R/components/CodeTab.tsx`; `R/components/NewTabCoding.tsx`; `R/components/newtabcoding.css`; `R/plugins/claude-code/sessions/SessionsPanel.tsx`; `R/plugins/claude-code/sessions/sessions.css`; `R/plugins/claude-code/tab/view.css`; `R/plugins/claude-code/tab/details.css`
- **Acceptance:** Retake `coding-session`, `coding-diff`, `coding-files`, `coding-terminal`, `coding-sessions-list` glass-light, glass-dark, solid-light, solid-dark: single-baseline header, controls aligned, no clipped names, visible scroller, contrast at least 3:1 on diff bars. Assertions: header row has `flex-wrap: nowrap`; diff gutter and code `font-size` equal; no `.ss-acts` hover tray.

### NM-051 Browser area keeps Chrome metrics and takes macOS materials, type, rings and cursors

- **Sources:** S-23, B-12, B-13, B-15, B-16, B-17
- **Severity / effort / package:** high / L / NM-J2
- **Evidence:** Tab strip: `.top-rail .bs-tab { flex: 0 1 240px; height: 28px; border-radius: 8px }`, close 24 px (S-23); six `cursor: pointer` in browserstrip.css. Omnibox focus is a 2 px indigo ring, the URL selected with a blue web highlight, suggestions are a separate narrower card with 'Switch to tab' at 4:1 (B-12). Close glyphs are 9 px; tab strip height differs from Chrome's; the web view bottom is not clipped to the window corner (B-13). The tab hover card covers the omnibox and an open tab menu, truncated mid-word (B-15). The new tab page has an indigo search ring, bare lists, 20-26 px headings and a left-aligned column (B-16). At 900x600 tab titles collapse to 'Harbor Note', the Bot dock handle bleeds off the edge and the sidebar keeps 58 percent (B-17). Guest pages carry no scrollbars (NM-012).
- **Native target:** Chrome on macOS: 34-41 px tab strip, rounded active tab merging into the toolbar, 16 px favicon, close on hover, address bar 28-34 px, arrow cursors on tabs and toolbar, I-beam in the omnibox; suggestions attached under the field at the field's width with menu material; hover card below the strip. Safari Start Page: centred favourites grid, 13 pt bold secondary headings. Chrome metrics win over native metrics here (DECISIONS); everything drawn, typed, coloured and focused follows NM-001 to NM-006.
- **Change:** 1. Tab strip and toolbar: Chrome tokens per PR #1519 (no change to sizes), arrow cursors, close hit target 16 px with a hover disc, active tab and toolbar share one material, web view clipped to the concentric corner (NM-008). 2. Omnibox: system focus ring (NM-006), native selection colour (NM-004), suggestions attached with matching width and corners, 'Switch to tab' at `--label-2`. 3. Hover card never shows while a menu is open and sits under the strip (NM-027). 4. New tab page: column centred at 640, 13 pt bold `--label-2` headers, `Stop` as a mini bordered `Button`, system ring. 5. Narrow: tabs shrink to a 36 px favicon minimum and ellipsise, the dock handle hides under 1000 px, sidebar collapse per NM-037. 6. The three-dot menu is NM-025; guest page scrollbars NM-012.
- **Files:** `R/components/browserstrip.css`; `R/components/toprail.css (browser strip rules, order after NM-G2)`; `R/components/addressbar.css`; `R/components/Omnibox.tsx`; `R/components/AddressSuggest.tsx`; `R/components/NewTabPage.tsx`; `R/components/NewTabTab.tsx`; `R/components/stage.css`; `R/components/WebTab.tsx`
- **Acceptance:** Retake `browser`, `browser-omnibox-suggest`, `browser-newtab`, `browser-tab-menu`, `browser-narrow`, `browser-menu` glass-light and glass-dark, `browser` solid-light and solid-dark: Chrome-sized strip with macOS ring, type and cursors; hover pass cursor `default` over tabs. Assertions: omnibox focus ring equals `--focus-ring-color`; `.bs-tab` height and flex unchanged from the PR #1519 tests.
**Contradiction / reconciliation:** Chrome metrics are kept deliberately (DECISIONS 'the browser area keeps Chrome's layout, metrics and behaviour, drawn with macOS materials and type').


### NM-052 Capture blockers: five source bugs on origin/build found while shooting

- **Sources:** INDEX-1, INDEX-2, INDEX-3, INDEX-4, INDEX-5
- **Severity / effort / package:** high / S / NM-0
- **Evidence:** From `shots/before/INDEX.md`: `tools/build.sh` repairs five problems in memory because origin/build 7bc2d5f89 does not build as committed on macOS: (1) a `//` comment at `pulls/PrDetail.tsx:80` swallows the rest of the line; (2) `ThreadFind.tsx` imports `* as api` where `{ api }` is exported; (3) `./SideChat` resolves to `sideChat.ts` instead of `SideChat.tsx` on a case-insensitive disk; (4) `NewTabCoding.tsx` lost the `extras` and `onExtra` props of `EnginePicker`, so the Start coding page crashes; (5) `reviewComments.ts load()` returns a new empty array on every read, looping `useSyncExternalStore` (React error 185) and crashing every coding session tab with no comments.
- **Native target:** A tree that builds, runs and shows the coding surfaces without repair; the capture tool's 'no-ops once fixed' message (`build.sh`).
- **Change:** Fix the five in their source files with the smallest change each (rename the file or import, restore the props, return a frozen shared empty array); delete the matching in-memory repairs from `build.sh` in the same PR. If a parity package already fixed one, the row is closed with its PR number (reason 4).
- **Files:** `R/plugins/pulls/PrDetail.tsx`; `R/plugins/pulls/ThreadFind.tsx (or its folder)`; `R/components/SideChat.tsx / sideChat.ts`; `R/components/NewTabCoding.tsx`; `R/plugins/claude-code/tab/reviewComments.ts`; `audit-1219/native-mac/tools/build.sh`
- **Acceptance:** `native-mac/tools/build.sh` prints 'no repairs needed'; `coding-session` and `coding-sessions-list` capture without the `_failed` fallback; `pnpm typecheck` shows no new errors. Assertion: a unit test that `reviewComments.load()` returns the same reference twice.
**Contradiction / reconciliation:** Not a native-look row: it is a precondition for every package that shoots coding surfaces. Anyone who finds it fixed on origin/build marks it done.


### NM-053 The sidebar footer is source-list rows; the approvals bell becomes a row badge, not a floating icon

- **Sources:** RT-M1, A-14, B-29
- **Severity / effort / package:** medium / S / NM-G1
- **Evidence:** The approvals bell is the `waiting` plugin's `WaitingBell` panel in the `rail-nav` slot (`R/plugins/waiting/surfaces.tsx:64-86`, `R/plugins/waiting/index.ts:9`): in `chat-main` glass-light a bare outline icon at x 33 with a black count dot floating on its corner, aligned to nothing; the glass-off rail shows the same bell above Settings (cards A-14, B-29 show that rail). Library and Settings in the same corner are rows. No Mac app has a standalone bell with a corner badge inside the window; a count belongs to a row (Mail's Inbox count) or to the Dock badge.
- **Native target:** A footer group of 24 pt source-list rows (icon 16, label 13 regular). Pending approvals show as a trailing red capsule count (white 11 pt, min 18) on the Bot's row and on a 'Needs you' row only while the count is above zero. No floating corner badge anywhere (REFERENCE-HIG 5.x badge, NM-034).
- **Change:** 1. `WaitingBell` stops drawing a corner dot: with `count > 0` the panel renders a 'Needs you' source-list row with the capsule, and nothing at zero. 2. The Bot's own row gets the same capsule for its pending count. 3. The collapsed rail shows the capsule on the footer icon row, not a corner dot. 4. The Dock badge stays (NM-023).
- **Files:** `R/plugins/waiting/surfaces.tsx`; `R/plugins/waiting/index.ts`; `R/components/Sidebar.tsx`; `R/liquid-sidebar.css`; `R/components/rail-bots.css`
- **Acceptance:** Retake `chat-main` glass-light and solid-dark with one pending approval and with none: no standalone bell, the count is a capsule trailing a row, absent at zero. Unit test: the panel renders nothing at count 0 and a capsule at 1 and at 12.


### NM-054 Markdown content: code blocks, inline code, blockquotes and literal names in rows

- **Sources:** RT-M2, A-19, A-20, A-44
- **Severity / effort / package:** medium / M / NM-H1
- **Evidence:** `chat-main` glass-light and `stage-library` glass-dark. `Markdown.tsx:141-151` renders a `.codeblock-head` with the language label and always-visible Wrap, Save and Copy text buttons (a beige header bar, doc-site icons; `MermaidBlock.tsx:73-74` repeats it); inline code is a bordered pill; the blockquote is a thick grey bar; tool rows set file names (`report.txt`) in Menlo in the middle of a sentence ('Write report.txt on Bot's computer', cards A-19, A-20). NM-040 covers tables only and NM-042 status colours only. In Notes and Xcode docs a code block is a flat fill with controls on hover, inline code is a fill only, and file names in prose stay in the UI font.
- **Native target:** Code block: `--fill-3` face, radius `--r-card`, no header bar; the language label 11 pt `--label-3` top-left; Copy (and Save, Wrap behind an overflow `...`) appear on hover or focus-within as small icon buttons, with a 'Copied' label swap for 1.5 s. Inline code: `--fill-3` face, 4 pt radius, no border, 12 pt mono. Blockquote: 3 px `--sys-separator` bar, text `--label-2`. File names and paths inside status rows use the UI font at the row's size; mono only inside code, terminals and diffs.
- **Change:** 1. `Markdown.tsx` and `MermaidBlock.tsx`: drop the header bar, show the language as a label and the actions on hover or focus-within. 2. CSS for `.codeblock`, inline `code` and `blockquote` as in the target. 3. The status-row renderer stops wrapping file names in mono.
- **Files:** `R/components/Markdown.tsx`; `R/components/MermaidBlock.tsx`; `R/styles.css (.codeblock, inline code, blockquote rules)`; `R/components/chat-fidelity.css`; `R/components/entries/EntryView.tsx (status-row file names)`
- **Acceptance:** Retake `chat-main-top` and `chat-main` glass-light and glass-dark: no header bar, no border on inline code, no mono in the 'Write ... on Bot's computer' row. Assertion: `.codeblock-head` has no background; hover reveals the actions (unit test on the rendered markup).


### NM-055 Key-cap chips become plain shortcut text

- **Sources:** RT-M3, A-18, A-41, B-14
- **Severity / effort / package:** medium / M / NM-F3
- **Evidence:** The approval card shows 'Tab or [⇧⌘A] jumps here' with the shortcut in a bordered capsule (card A-18); the browser three-dot menu (B-14), tooltips (A-41), Settings > Keybindings and the palette legend use the same chips. `git grep kbd` finds 16 CSS lines in 7 files (`R/styles.css`, `R/ui/primitives.css`, `R/openbot.css`, `R/components/stage.css`, `R/components/browserstrip.css`, `R/components/entries/approval-fidelity.css`, `R/widgets/widgets.css`) and `<kbd` in 14 TSX files (25 uses). macOS shows shortcuts as bare glyphs right-aligned in `--label-2` (menus, Spotlight, System Settings keyboard pane). NM-025 removes chips from NSMenus only.
- **Native target:** A shortcut is a glyph string (⇧⌘A) in `--label-2`, no border, no fill, no radius, system font; the Keybindings page keeps an editable capsule only while recording.
- **Change:** One `Shortcut` primitive (glyph text) replaces `kbd` chips everywhere; the recording field in `ShortcutField.tsx` keeps its own state style (that file belongs to NM-047). Guard G-25.
- **Files:** `R/ui/Shortcut.tsx (new)`; `R/ui/primitives.css (kbd rules)`; `R/styles.css (kbd rules)`; `R/openbot.css (kbd rules)`; `R/components/stage.css (kbd rules)`; `R/components/browserstrip.css (kbd rules)`; `R/components/entries/approval-fidelity.css`; `R/widgets/widgets.css (kbd rules)`; `R/components/entries/ApprovalCardView.tsx`; `R/components/Omnibox.tsx`; `R/components/OpenBox.tsx`; `R/components/ShortcutHints.tsx`; `R/components/ShortcutList.tsx`; `R/ui/Tooltip.tsx`; `R/ui/Menu.tsx`
- **Acceptance:** Retake `chat-main` (approval card), `palette` and `settings-keybindings` glass-light: no bordered key caps. Assertion (guard G-25): no `border` or `background` declaration on `kbd` selectors outside the `ShortcutField` recording state.


### NM-056 Two-finger scroll swipe goes Back and Forward in the browser area

- **Sources:** RT-M4 (evidence corrected)
- **Severity / effort / package:** low / S / NM-J2
- **Evidence:** The red team said no swipe handler exists (`git grep "'swipe'"` finds nothing). It does: `main/window.ts:132` has `win.on('swipe', ...)` mapping left to Back and right to Forward through `web:nav`, and `win.on('app-command')` for the mouse buttons. What is true is narrower. Electron documents that `BrowserWindow` `'swipe'` fires only when System Settings > Trackpad > More Gestures > 'Swipe between pages' is 'Swipe with two or three fingers' (`electron.d.ts` above `on(event: 'swipe'`), and the macOS default is 'Scroll left or right with two fingers', which never emits it. On a default Mac the two-finger swipe does nothing in a Browser tab, where Chrome goes Back.
- **Native target:** Chrome's behaviour in the browser area: a two-finger horizontal scroll that overscrolls the page edge goes Back or Forward, on the default setting too, and only when the system default `AppleEnableSwipeNavigateWithScrolls` is true. Chats and the Library do not navigate by swipe (Messages and Mail do not).
- **Change:** 1. New `main/swipe.ts`: a pure function `swipeFromWheel(events, {enabled, atEdgeX})` that accumulates horizontal `mouseWheel` deltas (phase began to ended) and returns `'back' | 'forward' | null` past a threshold (about 100 px) when the page cannot scroll further in that direction; the guest `webContents` `'input-event'` listener (`electron.d.ts:18167`) feeds it and sends `web:nav`. 2. `enabled` is `systemPreferences.getUserDefault('AppleEnableSwipeNavigateWithScrolls', 'boolean')`, read by `main/systemPrefs.ts` (NM-059). 3. The existing `'swipe'` handler stays and is pinned by a test. 4. Spike: confirm that `input-event` delivers `deltaX` and `phase` for guest pages; if not, record it in LIMITS.md (NM-061) and keep only item 3.
- **Files:** `main/swipe.ts (new)`; `main/web.ts (guest listener)`; `D/test/swipe.test.ts (new)`
- **Acceptance:** Unit tests: `swipeFromWheel` returns back and forward past the threshold, null when the page can still scroll, null when `enabled` is false; the existing `'swipe'` mapping is pinned. Live gesture: device-untested (a synthetic window cannot be swiped).


### NM-057 Library and attachment items behave like Finder items: Quick Look, Reveal, Open With, drag out

- **Sources:** RT-M5
- **Severity / effort / package:** medium / M / NM-I2
- **Evidence:** `stage-library`: file cards have a hover '...' button and nothing else visible; `main/ipc.ts:273-321` already supports `startDrag` for tree rows only; `previewFile` is never used (`git grep previewFile` finds nothing) although `win.previewFile(path, displayName)` is public on macOS (`electron.d.ts:3556`); `components/quicklook.css` and `lib/quicklook.ts` are a hand-built overlay. In Finder, Space previews the selected item, Return renames, ⌘⌫ trashes, and a drag leaves the window.
- **Native target:** Space on a selected Library card or row opens system Quick Look (`win.previewFile`; the in-app viewer stays for non-files); the context menu (NM-025) has Open, Open With >, Quick Look, Reveal in Finder (`shell.showItemInFolder`), Copy, Share >, Rename, Move to Trash; cards and attachment chips drag to Finder and other apps through the existing `desktop:startDrag`.
- **Change:** 1. `main/quickLook.ts (new)`: IPC `desktop:quickLook(path)` calls `win.previewFile`. 2. Space on the selected item calls it; the menu entries above; drag-out on cards and chips. 3. Items without a file path keep the in-app overlay.
- **Files:** `main/quickLook.ts (new)`; `main/ipc.ts (one handler)`; `preload/index.ts (one channel)`; `R/components/StagePanels.tsx`; `R/components/stagepanels.css`; `R/lib/quicklook.ts`; `D/test/quickLook.test.ts (new)`
- **Acceptance:** Unit tests: Space calls `desktop:quickLook` with the path of the selected item; the menu template dump lists the items in the order above (flag `--menu-dump`, NM-066). Live Quick Look: device-untested.


### NM-058 App chords never steal Cocoa text-editing or system chords

- **Sources:** RT-M6
- **Severity / effort / package:** medium / S / NM-C
- **Evidence:** `shared/appChords.ts` claims `Ctrl+1..N` (line 13), `Ctrl+Tab`, `Ctrl+PageUp/Down` and about 40 `Mod+...` chords, and `WEB_CHORDS` uses `Mod+ArrowLeft/Right` for the browser's Back and Forward; NM-016 adds `Ctrl+Mod+S`. Chromium on macOS gives text fields the Cocoa bindings: ⌃A/E/K/Y/F/B/N/P/O/T/D/H, ⌥←/→/⌫, ⌘←/→/⌫, ⌃⌘Space (Emoji), ⌃⌘Q (Lock). Nothing asserts that the chord table avoids them.
- **Native target:** While a text field or the composer has focus, none of those chords is intercepted by the app; app chords on the reserved list (⌘H, ⌘M, ⌘Q, ⌘,, ⌘`, ⌃⌘F, ⌃⌘Space) are not remapped.
- **Change:** 1. `RESERVED_COCOA` in `shared/appChords.ts`. 2. A test that every default chord and every user rebind is rejected or flagged if it matches, with an explicit allowlist for chords that already ship and match (`webback`/`webforward` are Chrome's, active only when no editable element has focus). 3. The rebind validator (`R/lib/shortcuts.ts`) rejects a match; the Keybindings page shows the conflict (that display is NM-047).
- **Files:** `shared/appChords.ts`; `D/test/appChords.test.ts`; `R/lib/shortcuts.ts`
- **Acceptance:** `appChords.test.ts` iterates `APP_CHORDS` and `WEB_CHORDS` against `RESERVED_COCOA`; the add-chord path rejects ⌃A in the editor. No screenshot.


### NM-059 Times and dates follow the system 12/24-hour and region settings

- **Sources:** RT-M7
- **Severity / effort / package:** low / M / NM-A2
- **Evidence:** Every sidebar row shows '3:11 AM' from `Intl` with the Chromium locale; Chromium ignores System Settings > General > Date & Time '24-hour time' and the region's first weekday, while Mail, Messages and Notes use the system choice. `git grep` finds 39 `toLocaleTimeString`, `toLocaleDateString` and `DateTimeFormat` lines in 26 renderer files and no `hour12`.
- **Native target:** Time strings follow `AppleICUForce24HourTime` (boolean user default, read with `getUserDefault`; when it is unset the locale's own default stands) and `app.getPreferredSystemLanguages()`; relative days follow Messages (time today, 'Yesterday', weekday this week, short date older).
- **Change:** 1. `main/systemPrefs.ts` (NM-003) also publishes `hour12`. 2. One `formatTime` and `formatDay` helper in the existing `R/lib/msgTime.ts` and `R/lib/format.ts` (no third module), using `Intl.DateTimeFormat(locale, { hour12 })`. 3. Call sites that show a time to the user move to it (the 26 files; stamps that are stored or logged stay). 4. Guard G-23.
- **Files:** `main/systemPrefs.ts`; `R/lib/msgTime.ts`; `R/lib/format.ts`; `R/lib/appearance.ts (apply hour12)`; the 26 renderer files with raw locale time calls (`R/components/entries/EntryView.tsx`, `R/components/LibraryList.tsx`, `R/components/CalendarGallery.tsx`, `R/pages/Settings.tsx`, `R/pages/Health.tsx`, `R/pages/UsageLimits.tsx`, `R/plugins/claude-code/CodeDiff.tsx`, `R/plugins/google/cal.tsx` and the rest of the `git grep` list)
- **Acceptance:** Unit test with `hour12` true and false and a Yesterday case; guard G-23 (no raw `toLocaleTimeString`, `toLocaleDateString` or `DateTimeFormat` outside the helper files, ratchet from 39).


### NM-060 Reduce Transparency and Increase Contrast cover every blur layer, not only the window

- **Sources:** RT-M8
- **Severity / effort / package:** medium / M / NM-A2
- **Evidence:** DECISIONS G1 item 3 requires both to apply live. `window.ts` `wantVibrancy` checks `nativeTheme.prefersReducedTransparency`, but the renderer has 7 `prefers-reduced-transparency` rules against 32 `backdrop-filter` declarations. NM-003 only mentions Increase Contrast, and NM-040, NM-043 and NM-045 add more blur or alpha floors.
- **Native target:** With Reduce Transparency on, every `backdrop-filter` is `none` and every `--material-*` is its opaque floor; with Increase Contrast, separators and the focus ring go to full label colour and the control bezel returns (NM-003 item 6).
- **Change:** One `@media (prefers-reduced-transparency: reduce)` block in `R/ui/glass.css` that sets `--material-*` to opaque and `backdrop-filter: none` on the shared glass classes; remove the 7 per-file rules; guard G-24: every `backdrop-filter` declaration sits in a class that block lists.
- **Files:** `R/ui/glass.css`; `R/styles.css (the per-file rules)`; `R/glass.css (the per-file rules)`; `R/liquid-overlay.css (the per-file rules)`; `R/liquid-sidebar.css (the per-file rules)`; `R/components/browserstrip.css (the per-file rules)`
- **Acceptance:** Capture with `--reduce-transparency` and `--increase-contrast` (flags built by NM-066: `Emulation.setEmulatedMedia` through `webContents.debugger`, own window only): sample the toast, palette and popover fills, all opaque, and the separator colour at full label colour. Guard G-24 passes.


### NM-061 Known-limits register (documentation row, no code)

- **Sources:** RT-M9
- **Severity / effort / package:** low / S / NM-0
- **Evidence:** The spec records unfixable items inside rows ('reason 2') but there is no single list, so a reviewer cannot tell a skipped row from an impossible one.
- **Native target:** One file, `audit-1219/native-mac/LIMITS.md`, with one entry per reason-2 item: the API named, the workaround tried, the result.
- **Change:** Create `LIMITS.md` with the entries known today: inner scrollers do not rubber-band (Chromium elastic overscroll applies to the root frame only); SF Symbols are not available to web content except as `Menu` icons (`nativeImage.createMenuSymbol`, `createFromNamedImage`); system Text Replacement and smart quotes in plain Chromium fields (NM-018, REDTEAM I2); the Spelling and Grammar panel, Transformations and AutoFill roles (NM-016, I1); traffic-light pitch (NM-020, I3); the legacy-scroller capture (NM-012, I5, if the spike fails); the System Settings switch and slider drawing beyond what `hig-measure` reports; Writing Tools outside `Menu.popup({frame})`; the open `<select>` popup and any native menu in a window capture (I4).
- **Files:** `audit-1219/native-mac/LIMITS.md (new)`
- **Acceptance:** `LIMITS.md` exists and each 'reason 2' in a PR links an entry.


### NM-062 Mechanical sweep: 0.5 pt hairline borders, opacity dims and local focus outlines

- **Sources:** RT-P2 (split from NM-003 items 4 and 5 and NM-006 item 3; their lens ids stay with those rows)
- **Severity / effort / package:** medium / L / NM-S1
- **Evidence:** 96 `opacity: .N` dims in 18 files (G-08), 407 `border: 1px` declarations and `0 0 0 1px` rings (NM-003), 103 `outline: 2px` in 27 files and 55 `outline: none|0` in 17 files (G-06). All are mechanical edits across the same CSS files that the later packages edit, so they run once, alone, before those packages open branches (REDTEAM RT-P2).
- **Native target:** Disabled and placeholder text uses `--label-3/4` or `--fill-disabled`, not opacity; borders are one device pixel through `--hairline`; focus is the one global rule of NM-006.
- **Change:** 1. Replace the 96 opacity dims (keep opacity inside `@keyframes` and for image fades; allowlist in G-08). 2. Replace the 407 `1px` borders and `0 0 0 1px` rings with `var(--hairline)` (after the PR verifies 0.5 px renders on this Mac). 3. Delete the 103 local `outline: 2px` and 55 `outline: none|0` declarations once the NM-006 rule is in. Zero G-06 and G-08.
- **Files:** `R/styles.css`; `R/plugins/claude-code/tab/timeline.css`; `R/plugins/claude-code/tab/view.css`; `R/components/stage.css`; `R/components/onboarding/firstrun.css`; `R/components/browserstrip.css`; `R/plugins/claude-code/tab/tab.css`; `R/widgets/widgets.css`; `R/components/newtabcoding.css`; `R/plugins/boathouse-browser/browsertab.css`; (the other CSS files with those declarations)
- **Acceptance:** Retake `chat-main`, `settings-general`, `stage-details`, `coding-session`, `browser` in glass-light and glass-dark: 0.5 pt hairlines show on the Retina capture, placeholders and disabled controls keep their contrast, focus rings look the same as before the sweep. Guards G-06 and G-08 at zero.


### NM-063 Migrate native `title=` attributes to `Tip`

- **Sources:** RT-P7 (split from NM-027 item 4)
- **Severity / effort / package:** medium / M / NM-K
- **Evidence:** 136 JSX elements in 88 files carry a native `title=` (REFERENCE forbids it); the mass edit touches hundreds of files and conflicts with every Wave 3 package, so it runs last on one branch.
- **Native target:** One help-tag style (NM-027).
- **Change:** Codemod each intrinsic-element `title=` to `Tip` (the shortcut as `Name  ⌘K`), lower the G-16 baseline to its final value.
- **Files:** (88 files with `title=`); `D/test/uiRatchet.test.ts`; `D/test/native-mac-guards.baseline.json`
- **Acceptance:** Guard G-16 at or near zero; retake `chat-main` and `browser` glass-light: tips look the same everywhere.


### NM-064 Migrate raw `<select>` to `ui/Select`

- **Sources:** RT-P7 (split from NM-031 item 3)
- **Severity / effort / package:** medium / M / NM-K
- **Evidence:** 100 raw `<select>` in 36 files (`BotEditor` 11, `SettingsAdvanced` 4, `SettingsSafety` 3, `SettingsContext` 3, `Settings` 3).
- **Native target:** One pop-up button skin (NM-031) through `ui/Select` or `Combobox` by the 8-option rule.
- **Change:** Migrate each raw select; lower the G-17 baseline to zero.
- **Files:** (36 files with raw `<select>`); `D/test/native-mac-guards.baseline.json`
- **Acceptance:** Guard G-17 at zero; retake `settings-models` and `settings-general` glass-light: selects share one height and chevron.


### NM-065 Migrate raw `<button>` elements to `Button`

- **Sources:** RT-P7 (split from NM-035 item 1)
- **Severity / effort / package:** medium / L / NM-K
- **Evidence:** 222 raw `<button>` in 112 files frozen by the uiRatchet baseline (BrowserTab 18, EmailComposer 7, BrowserStrip 7, reactions 6, EntryView 6).
- **Native target:** One button class per role (NM-035).
- **Change:** Migrate in order of visibility (Composer, BrowserStrip, EntryView, ThreadSection, BotEditor, BrowserTab) and lower the uiRatchet ceiling each time.
- **Files:** `R/components/Composer.tsx`; `R/components/BrowserStrip.tsx`; `R/components/entries/EntryView.tsx`; `R/components/ThreadSection.tsx`; `R/components/BotEditor.tsx`; `R/plugins/boathouse-browser/BrowserTab.tsx`; (112 files over time); `D/test/uiRatchet.baseline.json`
- **Acceptance:** uiRatchet raw `<button>` ceiling lowered for each migrated file; retake `chat-main`, `composer`, `browser` glass-light.


### NM-066 Test tooling: capture flags, guard file with baselines, off-screen AppKit sizes

- **Sources:** RT-P1, RT-W6
- **Severity / effort / package:** high / L / NM-0
- **Evidence:** 20 rows name capture features that exist nowhere: `--force-key`, `html[data-force-key]`, a hover pass, a selection probe, an idle probe, `--system-appearance`, first-frame capture and menu dumps. `tools/capture.mjs` takes only `--worktree --port --data-root --out --site-port --variants --only`. `D/test/native-mac-guards.test.ts` does not exist. Nobody owned any of it, and with five packages writing the guard file in parallel it would conflict (REDTEAM RT-W6, RT-P1).
- **Native target:** Every acceptance line names a tool flag that exists on day one.
- **Change:** 1. `tools/capture.mjs` flags: `--force-key=true|false` (sets `html[data-force-key]`), `--hover <selector> [--hover-ms 1100]` (pointer move by `sendInputEvent`, then wait), `--first-frame` (`capturePage()` 50 ms after `ready-to-show`), `--system-appearance light|dark` (a spike: launch the test process with the `-AppleInterfaceStyle` argument-domain default and confirm `nativeTheme.shouldUseDarkColors` flips, else device-untested), `--selection-probe`, `--idle-probe` (3 s, count of running animations), `--menu-dump` (the application menu and the `desktop:popupMenu` templates to `shots/after/menu.json`), `--reduce-transparency` and `--increase-contrast` (`Emulation.setEmulatedMedia` through `webContents.debugger`, own window only), `--appkit-sizes` (runs `tools/hig-measure/ctl.swift`, extended with `cacheDisplay` and alpha bounds). 2. `D/test/native-mac-guards.test.ts` with every guard G-01 to G-25 in ratchet form at today's counts and `D/test/native-mac-guards.baseline.json`; a hard guard is a ratchet whose owning package sets the baseline to zero. 3. The README of `tools/` lists the flags.
- **Files:** `audit-1219/native-mac/tools/capture.mjs`; `audit-1219/native-mac/tools/README.md`; `audit-1219/native-mac/tools/hig-measure/ctl.swift`; `D/test/native-mac-guards.test.ts (new)`; `D/test/native-mac-guards.baseline.json (new)`
- **Acceptance:** `node --test` on the guard file passes at the baseline and fails when a guard's count rises; `capture.mjs --help` lists every flag; one `chat-main` capture with `--force-key=false` shows `document.documentElement.dataset.forceKey === 'false'`. Heavy runs go through `HEAVY_SLOTS=4 sh audit-1219/tools/heavy.sh`.


## 3. Guard tests

One new test file, `D/test/native-mac-guards.test.ts`, beside `design-tokens.test.ts` (same `node:test` style, no framework, reads the tracked CSS and TS files). It follows `uiRatchet.test.ts`: a **hard** guard asserts zero violations; a **ratchet** guard asserts the count per file is at most the committed baseline in `D/test/native-mac-guards.baseline.json`, prints "can be tightened" when it drops, and is rewritten with `UPDATE_NM_GUARDS=1`. Every guard is created by NM-066 (package NM-0) in ratchet form at today's counts, so five packages never write the guard file in parallel (REDTEAM RT-P1); a guard marked hard is a ratchet whose owning package sets the baseline to zero. The package in the 'Zeroed by' column deletes the violations and lowers the baseline in the same PR. Counts below were measured on origin/build 7bc2d5f89 with the same parser the test uses (a rule parser over comment-stripped CSS: selector, declarations; custom-property declarations `--x:` are token definitions and are skipped), so a builder can reproduce them. They can differ by a few from the lens counts because the lenses used `rg` over text.

Shared helper (all guards use it):

```ts
// D/test/native-mac-guards.test.ts (sketch)
const SRC = new URL('../renderer/src/', import.meta.url).pathname
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
type Rule = { f: string; line: number; sel: string; decls: string[] }
function rules(f: string): Rule[] { // flat rules only; @media/@keyframes bodies are scanned by the same regex
  const s = strip(readFileSync(join(SRC, f), 'utf8')), out: Rule[] = []
  for (const m of s.matchAll(/([^{}@;][^{}]*)\{([^{}]*)\}/g))
    out.push({ f, line: s.slice(0, m.index).split('\n').length, sel: m[1]!.trim(), decls: m[2]!.split(';').map((d) => d.trim()).filter(Boolean) })
  return out
}
const decls = (re: RegExp, skip?: (r: Rule) => boolean) =>
  allRules.flatMap((r) => (skip?.(r) ? [] : r.decls.filter((d) => !d.startsWith('--') && re.test(d)).map((d) => ({ f: r.f, sel: r.sel, d }))))
// example hard guard (zeroed by NM-S2)
test('cursor: pointer only on links', () => {
  const link = /(^|[\s,>+~(])a(\[|:|\.|,|\s|$)|\.link\b|link-btn|ext-link|\.md a/
  const bad = decls(/^cursor\s*:\s*pointer/).filter((x) => !x.sel.split(',').every((s) => link.test(s.trim())))
  assert.deepEqual(bad.map((x) => `${x.f}: ${x.sel}`), [], 'arrow cursor on controls (NM-010)')
})
// example ratchet guard (zeroed by NM-S1)
test('font-size is a --t-* token', () => ratchet('font-size-literal', countByFile(decls(/^font-size\s*:\s*[\d.]+(px|em|rem)\b/)), 'use var(--t-N) (NM-002)'))
```

| Guard | Asserts | Rows | Zeroed by | Kind | How it detects | Violations today | Fix first (the adding package) |
|---|---|---|---|---|---|---|---|
| G-01 | No `cursor: pointer` outside links | NM-010 | NM-S2 | hard | `cursor: pointer` declarations whose selector is not a link selector (`a`, `.link`, `.link-btn`, `.md a`); also inline `cursor: 'pointer'` in TSX | 184 declarations in 24 CSS files (`R/styles.css` 102; `R/components/stage.css` 12; `R/widgets/widgets.css` 12; `R/plugins/claude-code/tab/tab.css` 7; `R/components/browserstrip.css` 6; `R/components/entries/approval-fidelity.css` 4) and `BotEditor.tsx:450` | Delete all of them and the global `button { cursor: pointer }` |
| G-02 | No `::-webkit-scrollbar` rule and no `scrollbar-width: none` except on the horizontal-strip allowlist | NM-012 | NM-S2 | hard | Any selector containing `::-webkit-scrollbar` in CSS or in a TS string (`NO_SCROLLBAR_CSS`); `scrollbar-width: none` outside `.bs-list`, `.bs-bot-list`, `.top-rail .bs-scroll`, `.rail-sites-dock`, `.lib-pane-actions .lib-chips` | 5 `::-webkit-scrollbar` rules (`R/styles.css` 2; `R/components/browserstrip.css` 1; `R/components/rail-sites.css` 1; `R/components/toprail.css` 1) and `main/webGuard.ts` `NO_SCROLLBAR_CSS`; 7 `scrollbar-width: none` (`R/styles.css` 3; `R/components/toprail.css` 2; `R/components/browserstrip.css` 1; `R/components/rail-sites.css` 1; the `*` rule and `.rail-scroll` must go) | Delete the global rules, `NO_SCROLLBAR_CSS` and its test |
| G-03 | `font-family` comes only from `var(--font)`, `var(--mono)` or `inherit`; `--font` names no Inter, Space Grotesk or Segoe UI; no `@font-face`; no `assets/fonts/*.woff2` | NM-001 | NM-A1 | hard | CSS `font-family` declarations; TS `fontFamily`; `font:` shorthands in `main/*.ts` HTML strings; the `--font` token value | 13 CSS declarations in 6 files (`R/plugins/claude-code/tab/tab.css` 5; `R/styles.css` 3; `R/components/editor-fidelity.css` 2; `R/components/stage.css` 1; `R/plugins/claude-code/diff.css` 1; `R/widgets/widgets.css` 1: Space Grotesk x3, Inter x1, undefined `--font-mono`/`--font-sans` x4, `var(--mono, ...)` fallbacks x5); 8 TS (`Mermaid`, `Crewmate`, `Settings`, `SettingsShortcuts`, `TermView`, `InspectView`, `cm.ts`, `SheetEditor`); 3 main HTML strings (`pageDialogs.ts`, `permHelper.ts`, `popups.ts`); `Segoe UI` in `styles.css`, `lib/appearance.ts`, `SheetEditor.tsx`, `main/popups.ts` | Tokens first (NM-001); the `appearance.ts` font options may keep user-chosen families through a CSS variable written at runtime, which the guard allows (`font-family: var(--font-user)`) |
| G-04 | No hard-coded colours outside custom-property definitions (allowlist: `tokens-art.css`, avatar and terminal art files) | NM-007 | NM-S1 | ratchet to zero | Hex and `rgb()/rgba()/hsl()` literals in CSS declarations that are not `--x:` definitions; hex string literals in renderer TS/TSX | 103 hex declarations in 17 CSS files (`R/styles.css` 55; `R/components/toprail.css` 10; `R/ui/glass.css` 10; `R/components/quicklook.css` 4; `R/liquid-overlay.css` 4; `R/components/botweb.css` 3; `R/components/rail-sites.css` 3; `R/components/stage.css` 3); 29 `rgb()` literals (`R/styles.css` 13; `R/components/stage.css` 4; `R/components/botweb.css` 2; `R/components/quicklook.css` 2; `R/liquid-sidebar.css` 2; `R/components/pinnedworkspace.css` 1); 108 hex strings in 21 TS/TSX files (`R/plugins/coding/TermView.tsx` 37; `R/components/AvatarParts.tsx` 33; `R/components/Pebble.tsx` 10; `R/components/CalendarGallery.tsx` 3; `R/lib/botColor.ts` 3; `R/lib/mock.ts` 3; `R/components/crewmate/Crewmate.tsx` 2; `R/lib/appearance.ts` 2; art files `AvatarParts`, `Pebble`, `TermView`, `CalendarGallery` are the allowlist) | Convert the non-art ones per NM-007; the allowlist file list is itself asserted |
| G-05 | `font-size` is a `--t-*` token; no px, em, fractional or `--fs-*` | NM-002 | NM-S1 | ratchet to zero | `font-size:` declarations not of the form `var(--t-N)` | 170 px literals in 22 files (`R/styles.css` 31; `R/components/stage.css` 25; `R/components/onboarding/firstrun.css` 17; `R/plugins/chromeimport/chromeimport.css` 17; `R/components/entries/approval-fidelity.css` 11; `R/components/workitem.css` 11; `R/widgets/widgets.css` 8; `R/components/steerplan.css` 7); 353 `var(--fs-*)` in 15 files (`R/styles.css` 256; `R/plugins/genui/genui.css` 19; `R/widgets/widgets.css` 19; `R/components/stage.css` 18; `R/openbot.css` 12; `R/components/modelpicker.css` 8); 12 fractional or `em` (`R/components/stage.css` 6; `R/styles.css` 6) | Codemod `--fs-*`, map literals (NM-002); canvas, spreadsheet-grid and SVG text are allowlisted by selector |
| G-06 | Focus: no `outline: 2px`; no `outline: none|0` without a `:focus`/`:focus-visible` replacement that uses `--focus-ring-color`; no `--info` as a ring | NM-006, NM-062 | NM-S1 | ratchet to zero | `outline` declarations; the replacement check pairs the rule with the same selector plus `:focus-visible` | 103 `outline: 2px` in 27 files (`R/styles.css` 46; `R/widgets/widgets.css` 8; `R/plugins/claude-code/tab/tab.css` 6; `R/ui/primitives.css` 6; `R/components/stage.css` 3; `R/components/browserstrip.css` 2); 55 `outline: none|0` in 17 files (`R/styles.css` 26; `R/components/stage.css` 5; `R/components/newtabcoding.css` 3; `R/plugins/boathouse-browser/browsertab.css` 3; `R/plugins/claude-code/tab/tab.css` 3; `R/components/onboarding/firstrun.css` 2) | One global rule (NM-006) then delete the locals |
| G-07 | No `transform`/`scale` inside an `:active` rule | NM-013 | NM-S2 | hard | Rules whose selector contains `:active` with a `transform` or `scale` declaration | 17 rules in 9 files (`R/glass.css` 4; `R/motion.css` 4; `R/styles.css` 2; `R/ui/glass.css` 2; `R/components/rail-bots.css` 1; `R/components/rail-sites.css` 1: `.btn`, `.chip`, `.rail-tile`, `.g-round`, `.lib-card`, `.dp-row`, `.selection-quote`) | Replace with the press fill (NM-013) |
| G-08 | No opacity dimming on text or controls | NM-062, NM-034 | NM-S1 | ratchet | `opacity: .N` declarations outside `@keyframes`, image fades and the allowlist of fade selectors | 96 in 18 files (`R/styles.css` 47; `R/plugins/claude-code/tab/timeline.css` 11; `R/plugins/claude-code/tab/view.css` 6; `R/components/stage.css` 5; `R/components/onboarding/firstrun.css` 4; `R/plugins/claude-code/tab/tab.css` 4) | Replace with `--label-3/4` and `--fill-disabled` (NM-003, NM-034) |
| G-09 | No font weight of 700 or more; weight 600 only on the title allowlist | NM-002 | NM-S1 | hard (700) / ratchet (600) | `font-weight` declarations | 3 at 700 (`R/plugins/claude-code/tab/view.css` 2; `R/components/workitem.css` 1) plus `Crewmate.tsx` and `SheetEditor.tsx` (correct there: spreadsheet bold); 130 at 600 in 31 files (`R/styles.css` 52; `R/components/stage.css` 12; `R/components/onboarding/firstrun.css` 7; `R/components/workitem.css` 5; `R/plugins/boathouse-browser/browsertab.css` 5; `R/plugins/genui/genui.css` 5) | Drop 700 to 600; audit 600 on rows, chips, tabs and buttons (NM-002) |
| G-10 | No non-zero `letter-spacing` and no `text-transform: uppercase` in chrome | NM-002 | NM-S1 | hard | `letter-spacing` other than `0` or `normal`; `text-transform: uppercase` | 2 rules in `R/styles.css` (`.lib-badge`, `.lib-wave b`, `.lib-fallback b`), `workitem.css:35`, `tab/view.css:100` uppercase; the pairing code in `SettingsDevices.tsx` is allowlisted | Delete (NM-002) |
| G-11 | `--spring-bouncy` appears only in the avatar stylesheet | NM-014 | NM-B2 | hard | Declarations that reference `--spring-bouncy` outside `plugins/avatar/avatar.css` | 5 uses in 4 files (`R/motion.css` 2; `R/components/rail-bots.css` 1; `R/components/rail-sites.css` 1; `R/plugins/avatar/avatar.css` 1) | `--spring-bouncy` aliases `--spring-snappy` (NM-014) |
| G-12 | `animation: ... infinite` only on the allowlist (spinner, `dot-pulse` for a running row, ambient behind `html[data-ambient]`) | NM-014 | NM-B2 | ratchet | `animation` declarations containing `infinite` | 73 in 12 files (`R/styles.css` 59; `R/components/browserstrip.css` 3; `R/components/downloads.css` 2; `R/components/chat-fidelity.css` 1; `R/components/stage.css` 1; `R/components/steerplan.css` 1) | Gate decorative loops behind `html[data-ambient]` (NM-014) |
| G-13 | Border radius literals come from the scale (0, 4, 6, 8, 12, 16, 999px, 50%) or `--r-*` tokens | NM-008 | NM-A1 | ratchet to zero | `border-radius: <n>px` literals | 32 literals off the scale: 14 px x7, 3 px x5, 1 px x5, 10 px x4, 2 px x3, 9 px x2, 7 px x2, 18 px x2, 13 px, 5 px (`styles.css:2572,2593,2618`, `stage.css:78` and others) | Map to the scale (NM-008) |
| G-15 | No hard-coded white `backgroundColor` in main-process windows | NM-021 | NM-D1 | hard | `backgroundColor: '#fff...'` in `main/*.ts` (transparent `#00000000` allowed) | 2: `main/popups.ts:91`, `main/snapShot.ts:26` | Use `windowBg()` (NM-021) |
| G-16 | No new native `title=` attribute on DOM elements; existing ones shrink | NM-027, NM-063 | NM-K | ratchet | `title=` on intrinsic JSX elements (`button`, `div`, `span`, `a`, `img`, `svg`, `li`, `label`, `summary`), per file | about 136 in 88 files (lens count; the test computes its own baseline) | Migrate to `Tip` (NM-027) |
| G-17 | No new raw `<select>` outside `ui/` | NM-031, NM-064 | NM-K | ratchet | `<select` in renderer TSX outside `ui/` | 100 in 36 files (`BotEditor` 11, `SettingsAdvanced` 4, `SettingsSafety` 3, `SettingsContext` 3, `Settings` 3) | Migrate to `ui/Select` (NM-031) |
| G-18 | No `:hover` background on row, item, card or tile selectors; no `:hover` on `input` | NM-013, NM-030 | NM-S2 (input hover: NM-F1) | ratchet | Rules with `:hover` in the selector, a `background` declaration, and a selector matching `row|item|li|card|tile`; `input|select|textarea` hover border | 39 row/card hover backgrounds in 18 files (`R/styles.css` 18; `R/ui/primitives.css` 3; `R/liquid-overlay.css` 2; `R/plugins/claude-code/tab/details.css` 2; `R/components/addressbar.css` 1; `R/components/browserstrip.css` 1); 11 input hover borders | Delete (NM-013) |
| G-19 | `box-shadow` only on overlay selectors | NM-008 | NM-A1 | ratchet | Non-`none` `box-shadow` in a selector not matching `overlay|menu|pop|dialog|toast|modal|palette|quick|tooltip|.g-` | 110 in 26 files (`R/styles.css` 55; `R/components/stage.css` 7; `R/liquid-overlay.css` 6; `R/components/browserstrip.css` 5; `R/components/quicklook.css` 3; `R/plugins/boathouse-browser/browsertab.css` 3). Heuristic; focus rings use `outline` after NM-006, so the many `0 0 0 Npx` rings disappear | NM-008 removes shadows from cards, tab strips, chips, composer |
| G-20 | Control heights are `--ctl-h-*` tokens | NM-009, NM-029 | NM-F1 (NM-F3 for `.ui-seg`) | hard | `height` of `.btn`, `.ui-btn`, `.ui-field`, `.ui-seg`, `.ui-menu-item`, `.input`, `.select` is `var(--ctl-h-*)` or `var(--row-h-*)` | 8: `.btn` 32, `.btn.sm` 26, `.btn.icon.pane-close` 26, `.ui-btn` 32 and 26, `.ui-btn.sm` 28, `.ui-menu-item` 32, `.ui-field` 32, `.ui-seg` 32 | NM-009 then the skins (NM-029..033) |
| G-21 | Root rules exist: `html { user-select: none; cursor: default }`, `img { -webkit-user-drag: none }`, opt-in list for selectable content | NM-011 | NM-B2 | hard (positive) | The rules are present in `openbot.css`/`styles.css` | 0 of 3 present | Add them (NM-011) |
| G-22 | The application menu has no `reload`, `forceReload` or `toggleDevTools` role in a packaged build, has a Help menu (`role: help`), labels read "Tabs", every `APP_CHORDS` id has a menu item or an entry on the exempt list | NM-016 | NM-C | hard | Unit test on `buildAppMenu(state)` in `main/appMenu.ts` with `isPackaged: true` | fails: 3 dev roles shipped, no Help menu, about 12 of 50 chords have items, labels need regex repair | NM-016 |
| G-23 | No raw `toLocaleTimeString`, `toLocaleDateString` or `DateTimeFormat` outside the helper files | NM-059 | NM-A2 | ratchet | `git grep` over renderer TS/TSX outside `R/lib/msgTime.ts` and `R/lib/format.ts` | 39 lines in 26 files (`git grep -n`, not the rule parser) | One helper that reads `hour12` (NM-059); stamps that are stored or logged are allowlisted |
| G-24 | Every `backdrop-filter` declaration sits in a class that the single `prefers-reduced-transparency` block in `R/ui/glass.css` lists | NM-060 | NM-A2 | ratchet to zero | `backdrop-filter` declarations in CSS paired against the class list in that media block | 32 declarations against 7 per-file `prefers-reduced-transparency` rules (`git grep`) | Delete the per-file rules, add the one block (NM-060) |
| G-25 | `kbd` selectors have no `border` or `background` outside the `ShortcutField` recording state | NM-055 | NM-F3 | ratchet to zero | Rules whose selector contains `kbd` and a `border` or `background` declaration | 16 `kbd` lines in 7 CSS files (`R/styles.css`, `R/ui/primitives.css`, `R/openbot.css`, `R/components/stage.css`, `R/components/browserstrip.css`, `R/components/entries/approval-fidelity.css`, `R/widgets/widgets.css`) | `Shortcut` primitive (NM-055) |

Existing tests that pin the old look and must change on purpose in the package that moves the value (each PR says so):

| Test (`D/test/design-tokens.test.ts` unless noted) | Pins | Changes in |
|---|---|---|
| 'radius tokens are 8px and 16px (#737)', 'controls are radius 8 (buttons, inputs), menus and dialogs 16', 'radius scale: xl and panel are 16, bubbles 16' | radii | NM-A1 (NM-008) |
| 'type tokens are whole px and the column is 960', Settings type tests ('Settings type uses whole-px --t-* sizes') | type scale and column | NM-S1 (NM-002), NM-I1 |
| 'Settings metrics are tokens (T3 Code teardown): nav 240, content 896, section 16, row 14, controls 160/224/208, pulse 650 ms' | Settings metrics | NM-I1 (NM-047) |
| 'buttons: primary is weight 500; splitters have a focus ring; small controls keep a 24px hit area' | button weight, splitter ring | NM-F1 (NM-029), NM-G2 (NM-039) |
| 'composer: 48px, radius 16, flat, neutral focus border, 32px radius-8 buttons' | composer metrics | NM-H3 (NM-041) |
| 'bubbles: owner 14% Bot tint, Bot raised with no border, radius 16, 2px runs' | bubbles | NM-H1 (NM-040) |
| 'chat float buttons are 32px with a 16px glyph; slash rows are 32px' | slash rows | NM-H2 (NM-044) |
| 'approval card: 720 wide, radius 12, 3px amber bar, 32px footer, neutral Approve' | approval card | NM-H3 (NM-042) |
| 'glass: no highlight, one overlay shadow layer, neutral selected-row overlay' | selected row | NM-A2 (NM-005) |
| 'rail: the active tile is a soft Bot-tinted square, never a ring, glow or bar' | rail tile | NM-G1 (NM-037) |
| 'no tracked-uppercase labels outside Settings, the Bot editor and file/badge tags' | uppercase | NM-S1 (NM-002) |
| `D/test/uiRatchet.baseline.json` (raw `<button>`, `-pop`/`-menu` classes) | ceilings | lowered by NM-E, NM-F1, NM-K |
| `main/webGuard.test.ts:158` (NO_SCROLLBAR_CSS) | injected scrollbar hiding | NM-S2 (NM-012) |
| `D/test/frame.test.ts`, `glassFrame.test.ts` | traffic-light and rail constants | NM-D1, NM-G1 |

New unit tests that are not guards: `appMenu.test.ts` (NM-016), `windowLifecycleLogic.test.ts` (NM-019), `placement.test.ts` (NM-028), `focusable.test.ts` (NM-036), `notify.test.ts` (NM-024), `webMenuLogic.test.ts` (NM-018), `appChords.test.ts` rows for the two-modifier chord (NM-016) and `RESERVED_COCOA` (NM-058), `swipe.test.ts` (NM-056), `quickLook.test.ts` (NM-057), the `hour12` cases of the time helper (NM-059).


## 4. Packages

Twenty-three packages for parallel builders (ten in the first draft; the red team's twelve package changes plus five splits made here (A, S, F1, G, H1) because five packages were still above the 8-point ceiling, see 'Changes after red team'). Sizes use S=1, M=2, L=4 effort points; the ceiling is 8 points. Order rule for shared files: a later package in the merge order rebases onto earlier ones and touches only its own selectors and blocks; append-only files (`ipc.ts`, `preload/index.ts`, `index.ts`) take one new `main/*.ts` module per package. NM-S1 and NM-S2 are the only packages allowed to edit many CSS files at once; each merges alone, and every package that touches CSS opens its branch off their result.

### 4.1 Package table

| Package | Title | Rows | Size | Depends on | Wave |
|---|---|---|---|---|---|
| NM-0 | Foundation: capture flags, guard file with baselines, capture blockers, limits register | NM-052, NM-061, NM-066 | 6 | none | Wave 0 |
| NM-A1 | Tokens: system font, neutral surfaces and labels, accent, focus ring, radii, control sizes | NM-001, NM-003, NM-004, NM-006, NM-008, NM-009 | 8 | NM-0 | Wave 1 |
| NM-C | Application menu, text and page menus, reserved chords | NM-016, NM-018, NM-058 | 7 | NM-0 | Wave 1 |
| NM-A2 | Key-window state, system time format, Reduce Transparency and Increase Contrast | NM-005, NM-059, NM-060 | 6 | NM-A1 | Wave 1b |
| NM-D1 | Window behaviour: close and quit, title bar, traffic lights, auxiliary windows | NM-017, NM-019, NM-020, NM-021 | 6 | NM-0, NM-A1, NM-C, NM-A2 | Wave 1b (after A2) |
| NM-S1 | CSS value sweep: type scale, colour literals, hairlines, opacity dims, local outlines | NM-002, NM-007, NM-062 | 8 | NM-0, NM-A1, NM-A2, NM-D1 | Wave 1c (alone) |
| NM-S2 | CSS behaviour sweep: cursor, scrollbars, hover and press | NM-010, NM-012, NM-013 | 5 | NM-S1 | Wave 1c (alone, after S1) |
| NM-B2 | Selection and drag, motion, spinner and progress | NM-011, NM-014, NM-015 | 6 | NM-S2 | Wave 2 |
| NM-E | Native menus, alerts and sheets, tooltips, popover placement | NM-025, NM-026, NM-027, NM-028 | 8 | NM-A1, NM-S2, NM-D1, NM-B2 | Wave 2 (after B2) |
| NM-F1 | Controls: push buttons, fields, pop-up buttons, icon weight | NM-029, NM-030, NM-031, NM-035 | 8 | NM-A1, NM-S2, NM-B2, NM-E | Wave 2 (after E) |
| NM-F3 | Controls: switch, checkbox, segmented, badges and disclosure, shortcut text | NM-032, NM-033, NM-034, NM-055 | 6 | NM-A1, NM-S2, NM-B2, NM-E, NM-F1 | Wave 2 (after F1) |
| NM-F2 | Keyboard navigation setting | NM-036 | 2 | NM-A1, NM-A2, NM-E | Wave 2 |
| NM-D2 | Quick entry panel, Dock and About, notifications | NM-022, NM-023, NM-024 | 5 | NM-A2, NM-S2, NM-D1 | Wave 3 |
| NM-G1 | Sidebar source list and footer | NM-037, NM-053 | 5 | NM-A1, NM-A2, NM-S2, NM-E, NM-F1, NM-F3, NM-D2 | Wave 3 |
| NM-G2 | Toolbar, title, content frame and splitter | NM-038, NM-039 | 5 | NM-G1, NM-D1, NM-F1 | Wave 3 |
| NM-I2 | Stage panels, onboarding, Library Finder behaviour | NM-048, NM-049, NM-057 | 8 | NM-S2, NM-E, NM-F1, NM-F3, NM-G2 | Wave 3 |
| NM-I1 | Settings | NM-047 | 4 | NM-S2, NM-C, NM-E, NM-F1, NM-F3, NM-G2 | Wave 3 |
| NM-H1 | Chat transcript and markdown content | NM-040, NM-054 | 6 | NM-A1, NM-S2, NM-E, NM-F1, NM-G2 | Wave 3 |
| NM-H3 | Composer and approval card | NM-041, NM-042 | 4 | NM-H1, NM-E, NM-F1, NM-F3 | Wave 3 |
| NM-H2 | Overlays and empty states: palette, popovers, toasts, empty states | NM-043, NM-044, NM-045, NM-046 | 8 | NM-H3, NM-D2, NM-E, NM-F1, NM-G2, NM-I2 | Wave 3 |
| NM-J1 | Coding surfaces | NM-050 | 4 | NM-G2, NM-I2, NM-E, NM-F1, NM-F3, NM-H3 | Wave 3 |
| NM-J2 | Browser area and swipe navigation | NM-051, NM-056 | 5 | NM-J1, NM-G2, NM-E, NM-F1 | Wave 3 |
| NM-K | Mass migrations: title= to Tip, raw selects, raw buttons | NM-063, NM-064, NM-065 | 8 | NM-E, NM-F1, NM-F3, NM-G1, NM-G2, NM-H1, NM-H2, NM-H3, NM-I1, NM-I2, NM-J1, NM-J2 | Wave 4 (last, one branch) |

"Depends on" means merges after: builders may open branches together and rebase onto each merge, but a package never merges before its dependencies.

Merge order (a linear order that respects every dependency): NM-0 > NM-A1 > NM-C > NM-A2 > NM-D1 > NM-S1 > NM-S2 > NM-B2 > NM-E > NM-F1 > NM-F3 > NM-F2 > NM-D2 > NM-G1 > NM-G2 > NM-I2 > NM-I1 > NM-H1 > NM-H3 > NM-H2 > NM-J1 > NM-J2 > NM-K.

Row count check: 66 rows, each in exactly one package (the table above lists every row once); the dependency graph is acyclic (a depth-first walk over the table finds no back edge).

### 4.2 Packages in detail

#### NM-0 Foundation: capture flags, guard file with baselines, capture blockers, limits register

- **Rows:** NM-052 Capture blockers: five source bugs on origin/build found while shooting, NM-061 Known-limits register (documentation row, no code), NM-066 Test tooling: capture flags, guard file with baselines, off-screen AppKit sizes
- **Size / wave:** 6 points / Wave 0
- **Depends on:** none.
- **Files owned:** `R/plugins/pulls/PrDetail.tsx`; `R/plugins/pulls/ThreadFind.tsx (or its folder)`; `R/components/SideChat.tsx / sideChat.ts`; `R/components/NewTabCoding.tsx`; `R/plugins/claude-code/tab/reviewComments.ts`; `audit-1219/native-mac/tools/build.sh`; `audit-1219/native-mac/LIMITS.md (new)`; `audit-1219/native-mac/tools/capture.mjs`; `audit-1219/native-mac/tools/README.md`; `audit-1219/native-mac/tools/hig-measure/ctl.swift`; `D/test/native-mac-guards.test.ts (new)`; `D/test/native-mac-guards.baseline.json (new)`
- **Before/after screenshots:** retake coding-session, coding-sessions-list, chat-main from `shots/before/<surface>__<glass|solid>-<light|dark>.png` with `tools/capture.mjs` (flags in NM-066) and attach before and after side by side to the PR; each row's Acceptance names what must change.

#### NM-A1 Tokens: system font, neutral surfaces and labels, accent, focus ring, radii, control sizes

- **Rows:** NM-001 The UI font is the system font (SF), not Inter or Space Grotesk, NM-003 Neutral macOS surfaces, alpha label colours, separators and 0.5 pt hairlines, NM-004 The system accent colour drives controls, selection and links in every mode, NM-006 One system focus ring: accent at 50 percent, drawn on fields on mouse focus too, NM-008 Radii follow the HIG controls and the window corner; shadows only on floating surfaces, NM-009 Control size and shape tokens: mini, small, medium, large, extra large
- **Size / wave:** 8 points / Wave 1
- **Depends on:** NM-0.
- **Files owned:** `R/styles.css (token block, @font-face, line 198)`; `R/lib/appearance.ts`; `R/pages/Settings.tsx (font option)`; `R/components/editor-fidelity.css`; `R/components/crewmate/Crewmate.tsx`; `R/components/MermaidBlock.tsx`; `R/pages/SettingsShortcuts.tsx`; `R/widgets/widgets.css`; `R/plugins/claude-code/diff.css`; `R/plugins/claude-code/tab/tab.css`; `R/assets/fonts/ (delete)`; `packages/protocol settings enum (alias only)`; `main/systemPrefs.ts (new)`; `main/index.ts (one line: start it)`; `R/main.tsx`; `R/styles.css (token blocks)`; `packages/protocol/src/themes.ts`; `R/ui/primitives.css (colour tokens only)`; `D/test/themes.test.ts`; `main/accent.ts`; `shared/glassAccent.ts`; `R/styles.css (token block, a, ::selection, range/checkbox)`; `R/openbot.css (links)`; `R/ui/primitives.css (accent consumers)`; `R/ui/glass.css (`--glass-accent`)`; `packages/protocol/src/themes.ts (accent options, default)`; `D/test/design-tokens.test.ts, themes.test.ts`; `R/styles.css`; `R/ui/primitives.css`; `R/openbot.css`; `R/liquid-overlay.css`; `R/liquid-sidebar.css`; `R/components/stage.css`; `R/ui/glass.css`; `R/glass.css`; `R/components/browserstrip.css`; `docs/ui/REFERENCE.md (generated)`; `docs/ui-rules.md`; `D/test/design-tokens.test.ts (radius tests)`; `audit-1219/design/liquid-glass-spec.md (radius note)`; `R/styles.css (token block)`; `D/test/design-tokens.test.ts`
- **Before/after screenshots:** retake chat-main, settings-general, browser, composer, stage-details, coding-session, settings-appearance, confirm-delete-bot, popover-model-picker, settings-search, palette from `shots/before/<surface>__<glass|solid>-<light|dark>.png` with `tools/capture.mjs` (flags in NM-066) and attach before and after side by side to the PR; each row's Acceptance names what must change.

#### NM-C Application menu, text and page menus, reserved chords

- **Rows:** NM-016 The application menu is built explicitly and holds every command, NM-018 Text-field, link and page context menus carry the system items, NM-058 App chords never steal Cocoa text-editing or system chords
- **Size / wave:** 7 points / Wave 1
- **Depends on:** NM-0.
- **Files owned:** `main/appMenu.ts (new)`; `main/menuTpl.ts`; `main/menuLogic.ts`; `main/index.ts (menu section removed)`; `main/appKeys.ts`; `shared/appChords.ts`; `preload/index.ts (one channel)`; `main/ipc.ts (one handler)`; `R/App.tsx (menu state hook)`; `R/lib/shortcuts.ts, R/lib/railHidden.ts, R/components/KeyNav.tsx (⌃⌘S)`; `D/test/appChords.test.ts, menuTpl.test.ts`; `main/webMenu.ts`; `main/webMenuLogic.ts`; `R/components/Composer.tsx (replacement pass)`; `R/lib/textReplace.ts (new)`; `D/test/webMenuLogic.test.ts`; `D/test/appChords.test.ts`; `R/lib/shortcuts.ts`
- **Before/after screenshots:** none beyond the evidence each row's Acceptance names (unit tests, guard counts, template dumps).

#### NM-A2 Key-window state, system time format, Reduce Transparency and Increase Contrast

- **Rows:** NM-005 Key and inactive window states: grey selection and grey accent controls when the window is not key, NM-059 Times and dates follow the system 12/24-hour and region settings, NM-060 Reduce Transparency and Increase Contrast cover every blur layer, not only the window
- **Size / wave:** 6 points / Wave 1b
- **Depends on:** NM-A1.
- **Files owned:** `R/styles.css (selected-row rules, html.blurred)`; `R/App.tsx (blurred class, force-key hook)`; `R/liquid-sidebar.css`; `R/openbot.css`; `R/components/stage.css`; `R/ui/primitives.css`; `R/ui/glass.css`; `R/liquid-overlay.css (palette selection)`; `main/systemPrefs.ts`; `R/lib/msgTime.ts`; `R/lib/format.ts`; `R/lib/appearance.ts (apply hour12)`; the 26 renderer files with raw locale time calls (`R/components/entries/EntryView.tsx`, `R/components/LibraryList.tsx`, `R/components/CalendarGallery.tsx`, `R/pages/Settings.tsx`, `R/pages/Health.tsx`, `R/pages/UsageLimits.tsx`, `R/plugins/claude-code/CodeDiff.tsx`, `R/plugins/google/cal.tsx` and the rest of the `git grep` list); `R/styles.css (the per-file rules)`; `R/glass.css (the per-file rules)`; `R/liquid-overlay.css (the per-file rules)`; `R/liquid-sidebar.css (the per-file rules)`; `R/components/browserstrip.css (the per-file rules)`
- **Before/after screenshots:** retake chat-main, settings-general, palette, coding-sessions-list from `shots/before/<surface>__<glass|solid>-<light|dark>.png` with `tools/capture.mjs` (flags in NM-066) and attach before and after side by side to the PR; each row's Acceptance names what must change.

#### NM-D1 Window behaviour: close and quit, title bar, traffic lights, auxiliary windows

- **Rows:** NM-017 ⌘W closes the window when nothing else is closable; ⌘Q quits at once, NM-019 Title bar, close, full screen, restore, zoom and theme behave like AppKit, NM-020 Traffic lights are placed from the measured geometry, not Big Sur constants, NM-021 Pop-out, helper and splash windows share the main window chrome and colours
- **Size / wave:** 6 points / Wave 1b (after A2)
- **Depends on:** NM-0, NM-A1, NM-C, NM-A2. Why: A1, C and A2 first: `main/index.ts` and `R/lib/appearance.ts` are edited by A1 (one line), C (menu section removed), A2 (hour12) and then D1; `R/openbot.css` by A2 (selection) and then D1 (traffic variables).
- **Files owned:** `main/windowLifecycle.ts`; `main/index.ts`; `R/App.tsx or R/components/KeyNav.tsx (close chord)`; `packages/protocol settings registry (default)`; `D/test/windowLifecycle.test.ts`; `main/window.ts`; `main/windowLifecycleLogic.ts`; `main/ipc.ts (one handler)`; `preload/index.ts`; `main/local-settings.ts`; `R/components/TopRail.tsx (mousedown count hook, only if the spike needs it)`; `D/test/windowLifecycleLogic.test.ts`; `main/frame.ts`; `R/lib/appearance.ts (apply vars)`; `R/openbot.css`; `D/test/frame.test.ts`; `main/popout.ts`; `main/popups.ts`; `main/snapShot.ts`; `main/permHelper.ts`; `main/startupWindow.ts`; `lib/exportDoc.ts (print stack)`; `D/test/popout.test.ts`
- **Before/after screenshots:** retake chat-main from `shots/before/<surface>__<glass|solid>-<light|dark>.png` with `tools/capture.mjs` (flags in NM-066) and attach before and after side by side to the PR; each row's Acceptance names what must change.

#### NM-S1 CSS value sweep: type scale, colour literals, hairlines, opacity dims, local outlines

- **Rows:** NM-002 One type scale, 13 pt body, whole-pixel sizes, HIG line heights, NM-007 Status, destructive and literal colours come from the system set or named tokens, NM-062 Mechanical sweep: 0.5 pt hairline borders, opacity dims and local focus outlines
- **Size / wave:** 8 points / Wave 1c (alone)
- **Depends on:** NM-0, NM-A1, NM-A2, NM-D1. Why: every Wave 1 package that touches CSS has merged, so the sweep rebases nothing and everything after rebases once.
- **Files owned:** `R/styles.css`; `R/openbot.css`; `R/components/stage.css`; `R/components/onboarding/firstrun.css`; `R/plugins/chromeimport/chromeimport.css`; `R/components/entries/approval-fidelity.css`; `R/components/workitem.css`; `R/widgets/widgets.css`; `R/components/steerplan.css`; `R/components/addressbar.css`; `R/plugins/boathouse-browser/handoff.css`; `R/components/chat-fidelity.css`; `R/plugins/claude-code/tab/view.css`; `R/plugins/genui/genui.css`; `R/components/modelpicker.css (all CSS files carrying `--fs-*` or px sizes: 22 files)`; `D/test/design-tokens.test.ts (update 'type tokens are whole px', Settings type tests on purpose)`; `R/ui/primitives.css`; `R/ui/glass.css`; `R/components/toprail.css`; `R/components/quicklook.css`; `R/components/botweb.css`; `R/components/rail-sites.css`; `R/plugins/botcomputer/botcomputer.css`; `R/tokens-art.css (new)`; `packages/protocol/src/themes.ts`; `D/test/design-tokens.test.ts or the new native-mac-guards.test.ts`; `R/plugins/claude-code/tab/timeline.css`; `R/components/browserstrip.css`; `R/plugins/claude-code/tab/tab.css`; `R/components/newtabcoding.css`; `R/plugins/boathouse-browser/browsertab.css`; (the other CSS files with those declarations)
- **Before/after screenshots:** retake chat-main, composer, settings-general, stage-details, palette, confirm-delete-bot, coding-diff, toast, coding-session, browser from `shots/before/<surface>__<glass|solid>-<light|dark>.png` with `tools/capture.mjs` (flags in NM-066) and attach before and after side by side to the PR; each row's Acceptance names what must change.

#### NM-S2 CSS behaviour sweep: cursor, scrollbars, hover and press

- **Rows:** NM-010 Buttons, rows, tabs and menu items keep the arrow cursor; the hand is for links, NM-012 Native overlay scrollbars everywhere, in the app and inside web pages, NM-013 No hover fill on rows or cards, no press movement; buttons darken while pressed
- **Size / wave:** 5 points / Wave 1c (alone, after S1)
- **Depends on:** NM-S1. Why: same files as S1; it needs S1 merged first.
- **Files owned:** `R/styles.css`; `R/components/stage.css`; `R/widgets/widgets.css`; `R/plugins/claude-code/tab/tab.css`; `R/components/browserstrip.css`; `R/components/entries/approval-fidelity.css`; `R/components/modelpicker.css`; `R/components/onboarding/firstrun.css`; `R/components/workitem.css`; `R/plugins/genui/genui.css`; `R/components/BotEditor.tsx`; (24 CSS files in total); `R/components/rail-sites.css`; `R/components/toprail.css`; `main/webGuard.ts`; `main/web.ts`; `main/webGuard.test.ts`; `R/plugins/claude-code/diff.css`; `R/components/stagepanels.css`; `R/ui/primitives.css`; `R/glass.css`; `R/ui/glass.css`; `R/openbot.css`; `R/components/rail-bots.css`; `R/plugins/claude-code/tab/details.css`; `R/components/*.css (36 files with a hover background)`
- **Before/after screenshots:** retake chat-main, settings-general, browser, stage-library, settings-keybindings, coding-diff, coding-terminal, coding-sessions-list from `shots/before/<surface>__<glass|solid>-<light|dark>.png` with `tools/capture.mjs` (flags in NM-066) and attach before and after side by side to the PR; each row's Acceptance names what must change.

#### NM-B2 Selection and drag, motion, spinner and progress

- **Rows:** NM-011 Chrome is not selectable or draggable; content is, NM-014 Motion is quiet: no overshoot on chrome, no idle loops, 150-250 ms ease, NM-015 One spinner and one progress bar: spoke spinner, 6 pt capsule bar, no skeletons
- **Size / wave:** 6 points / Wave 2
- **Depends on:** NM-S2.
- **Files owned:** `R/openbot.css`; `R/styles.css`; `R/ui/primitives.css`; (15 CSS files with local user-select); `R/motion.css`; `R/components/rail-bots.css`; `R/components/rail-sites.css`; `R/plugins/avatar/avatar.css`; `R/components/browserstrip.css`; `R/components/chat-fidelity.css`; `R/plugins/claude-code/tab/view.css`; `packages/protocol settings registry (ambient switch)`; `R/ui.tsx (Spinner, Skeleton)`; `R/ui/Progress.tsx (new)`; `R/components/downloads.css`; `R/components/planbars.css`; `R/components/steerplan.css`; `R/plugins/genui/genui.css`; (9 progress call sites: PlanBars, DownloadsButton, SetupChecklist, SettingsContext, Usage, BotComputer, ChromeImportSheet ...)
- **Before/after screenshots:** retake chat-main, settings-general, crew-chat, stage-details, settings-models, onboarding from `shots/before/<surface>__<glass|solid>-<light|dark>.png` with `tools/capture.mjs` (flags in NM-066) and attach before and after side by side to the PR; each row's Acceptance names what must change.

#### NM-E Native menus, alerts and sheets, tooltips, popover placement

- **Carried from NM-S2 review 2 (main-session decision recorded by the NM-S2 round 3 agent, 2026-12-21):** at 760x480 the floating Atlas bubble also overlaps page content at the right edge in `shots/NM-S2/after/760/browser__*` and `760/stage-library__*`, and the `Task base` select in `760-diff/coding-diff__*`. It is the same edge-docked card as the NM-S1 item below: owner NM-E (NM-028); keep it inside the window or out of the content's way. NM-S2 does not touch it.
- **Carried from NM-S1 review 4 (main session, 2026-12-21):**
  - At 760x480 a floating Atlas peek card is cut by the window's right edge in coding-session, chat-main and stage-details, with a dashed placeholder box under it (`shots/NM-S1/after-min/coding-session__glass-dark.png`).
  - Decide whether the edge-docked card is intended. If it is not, keep it inside the window (NM-028).
  - If the dashed box is a stage empty state, hand it to NM-H2.
- **Rows:** NM-025 Context menus and pop-up menus are NSMenu, drawn by the system, NM-026 Confirmations and sign-in are alerts and sheets attached to the window, NM-027 Tooltips are one help-tag style, close on any key or pointer move, stay in the window, NM-028 Popovers stay inside the window, point at their trigger and use one column
- **Size / wave:** 8 points / Wave 2 (after B2)
- **Depends on:** NM-A1, NM-S2, NM-D1, NM-B2. Why: D1 first: `main/pageDialogs.ts` and `main/permHelper.ts` take `windowBg()` there before NM-026 turns them into alerts; B2 first on `R/ui.tsx` and the spinner and progress blocks of `ui/primitives.css`.
- **Files owned:** `main/menuPopup.ts (new)`; `main/ipc.ts (one handler)`; `preload/index.ts (one channel)`; `R/ui/Menu.tsx`; `R/ui/legacy.tsx`; `R/components/Sidebar.tsx`; `R/components/BotPillMenu.tsx`; `R/components/Chat.tsx, ChatMenu.tsx, entries/BubbleWrap.tsx`; `R/ui/primitives.css (DOM fallback look: 24 px rows, 13 pt, accent hover)`; `D/test/uiRatchet.baseline.json (lowered)`; `docs/ui/REFERENCE.md (generated)`; `R/ui.tsx (askConfirm, ConfirmHost)`; `R/ui/Dialog.tsx`; `R/ui/primitives.css (dialog and scrim)`; `R/components/Sidebar.tsx (delete-Bot confirm)`; `main/pageDialogs.ts`; `main/permHelper.ts`; `main/ipc.ts`; `main/meetings.ts`; `main/botDownloads.ts`; `preload/index.ts`; `D/test/pageDialogs.test.ts`; `R/ui/Tooltip.tsx`; `R/ui/primitives.css (.ui-tip)`; `R/ui/hooks.ts (hasOpenLayer)`; `R/components/Stage.tsx, R/components/stage.css (browser hover card)`; `R/components/TopRail.tsx`; `D/test/uiRatchet.test.ts`; `R/ui/Popover.tsx`; `R/ui/hooks.ts (usePlacement, computePosition)`; `R/ui/primitives.css`; `D/test/placement.test.ts`
- **Before/after screenshots:** retake ctx-bot-row, ctx-message, browser-menu, browser-tab-menu, confirm-delete-bot, tooltip, stage-library, chat-main-narrow, popover-model-picker, popover-attach from `shots/before/<surface>__<glass|solid>-<light|dark>.png` with `tools/capture.mjs` (flags in NM-066) and attach before and after side by side to the PR; each row's Acceptance names what must change.

#### NM-F1 Controls: push buttons, fields, pop-up buttons, icon weight

- **Carried from NM-S1 (main session, 2026-12-21):**
  - NM-S1 keeps `outline: none` on fields inside bordered containers, under its G-06 allowlist.
  - Give each such container a `:focus-within` ring using `--focus-ring-color`.
  - Then take those fields off the G-06 allowlist.
- **Rows:** NM-029 Push buttons: 24 pt, regular weight, accent default button, grey when inactive, NM-030 Text, search and number fields: bezeled 24 pt, capsule search with clear button, stepper, NM-031 Pop-up buttons: native select with an up-down chevron pair, auto-sized, NM-035 Raw buttons migrate to Button; icons share one weight and no glyph stands in for an icon
- **Size / wave:** 8 points / Wave 2 (after E)
- **Depends on:** NM-A1, NM-S2, NM-B2, NM-E. Why: E owns the menu, dialog, tooltip and popover blocks of `ui/primitives.css` and the uiRatchet baseline lines for `-pop`/`-menu`; F1 owns the button, field and pop-up blocks.
- **Files owned:** `R/ui/primitives.css`; `R/ui/Button.tsx`; `R/styles.css (.btn block, lines 323-348)`; (24 `.btn` users); `R/pages/SettingsEngines.tsx`; `R/components/ModelSelect.tsx`; `R/styles.css (input block)`; `R/ui/SearchField.tsx (new)`; `R/ui/NumberField.tsx (new)`; (17 search files, 9 number files); `R/pages/SettingsShortcuts.tsx`; `R/components/NewTabCoding.tsx`; `R/ui/Select.tsx`; `R/styles.css (select block)`; `R/plugins/claude-code/CodeDiff.tsx`; `R/components/icons.tsx`; `D/test/uiRatchet.baseline.json`
- **Before/after screenshots:** retake settings-models, confirm-delete-bot, settings-general, composer, settings-search, settings-keybindings, coding-sessions-list, palette, stage-library, coding-diff, chat-main, browser from `shots/before/<surface>__<glass|solid>-<light|dark>.png` with `tools/capture.mjs` (flags in NM-066) and attach before and after side by side to the PR; each row's Acceptance names what must change.

#### NM-F3 Controls: switch, checkbox, segmented, badges and disclosure, shortcut text

- **Rows:** NM-032 Switch, checkbox, radio and slider use the system sizes and a white thumb, NM-033 Segmented control: raised selected segment, hairline dividers, 24 pt, NM-034 Disabled state, badges, chips, disclosure triangles and text actions, NM-055 Key-cap chips become plain shortcut text
- **Size / wave:** 6 points / Wave 2 (after F1)
- **Depends on:** NM-A1, NM-S2, NM-B2, NM-E, NM-F1. Why: E first on `ui/Menu.tsx` and `ui/Tooltip.tsx` (NM-055 swaps their key caps for `Shortcut`); F1 first on `ui/primitives.css`; F3 owns the switch, checkbox, segmented, badge, disclosure and kbd blocks.
- **Files owned:** `R/ui/primitives.css`; `R/ui/Checkbox.tsx`; `R/styles.css (385-394, 395)`; `R/pages/Settings.tsx (accent row)`; `R/pages/settingRow.tsx`; `R/plugins/genui/GenUi.tsx`; `R/ui/SegmentedControl.tsx`; `R/styles.css (.seg)`; (`.seg` users); `R/ui/Disclosure.tsx (new)`; `R/styles.css (.badge, .chip, disabled rules)`; `R/components/entries/approval-fidelity.css`; `R/components/stage.css`; `R/components/onboarding/firstrun.css`; `R/plugins/claude-code/tab/tab.css`; `R/plugins/genui/genui.css`; (21 `<details>` files); `R/ui/Shortcut.tsx (new)`; `R/ui/primitives.css (kbd rules)`; `R/styles.css (kbd rules)`; `R/openbot.css (kbd rules)`; `R/components/stage.css (kbd rules)`; `R/components/browserstrip.css (kbd rules)`; `R/widgets/widgets.css (kbd rules)`; `R/components/entries/ApprovalCardView.tsx`; `R/components/Omnibox.tsx`; `R/components/OpenBox.tsx`; `R/components/ShortcutHints.tsx`; `R/components/ShortcutList.tsx`; `R/ui/Tooltip.tsx`; `R/ui/Menu.tsx`
- **Before/after screenshots:** retake settings-appearance, settings-general, settings-chat, stage-library, coding-diff, chat-main, coding-sessions-list, stage-details, settings-keybindings, palette from `shots/before/<surface>__<glass|solid>-<light|dark>.png` with `tools/capture.mjs` (flags in NM-066) and attach before and after side by side to the PR; each row's Acceptance names what must change.

#### NM-F2 Keyboard navigation setting

- **Rows:** NM-036 Tab order follows the macOS keyboard-navigation setting
- **Size / wave:** 2 points / Wave 2
- **Depends on:** NM-A1, NM-A2, NM-E. Why: E owns `ui/hooks.ts` placement and `hasOpenLayer`; F2 adds `getFocusable` after it.
- **Files owned:** `R/ui/hooks.ts`; `R/lib/inputMode.ts`; `main/systemPrefs.ts`; `packages/protocol settings registry`; `D/test/focusable.test.ts`
- **Before/after screenshots:** none beyond the evidence each row's Acceptance names (unit tests, guard counts, template dumps).

#### NM-D2 Quick entry panel, Dock and About, notifications

- **Rows:** NM-022 Quick entry is a non-activating vibrancy panel, NM-023 Real app icon, Dock menu, About panel, tray and file drops, NM-024 Notifications carry actions and group per Bot
- **Size / wave:** 5 points / Wave 3
- **Depends on:** NM-A2, NM-S2, NM-D1. Why: D1 first on `main/window.ts` and `main/index.ts`; S2 first on the `.quick-*` lines it then moves to `quick.css`.
- **Files owned:** `main/quick-entry.ts`; `R/components/QuickEntry.tsx`; `R/quick.css (new)`; `R/liquid-overlay.css (only `.quick-*` rules)`; `R/styles.css (only `.quick-*` rules)`; `R/glass.css (only `.quick-*` rules)`; `build/Tabs.icon (new)`; `build/afterPack.mjs`; `electron-builder.config.mjs`; `main/tray.ts`; `main/index.ts`; `main/window.ts (drop handling)`; `R/App.tsx (drop handler)`; `packages/protocol settings registry (tray default)`; `main/notify.ts`; `main/logic.ts`; `D/test/notify.test.ts`
- **Before/after screenshots:** retake quick-entry, chat-main from `shots/before/<surface>__<glass|solid>-<light|dark>.png` with `tools/capture.mjs` (flags in NM-066) and attach before and after side by side to the PR; each row's Acceptance names what must change.

#### NM-G1 Sidebar source list and footer

- **Owner, 2026-12-20:** LG-RAIL lands first. It brings back the narrow Bot icon rail in both modes, restyled as glass (DECISIONS "Rail and tabs"). NM-G1 must keep that rail: no Messages rows, and no names, previews or times in it.
- **Carried from NM-S1 review 4 (main session, 2026-12-21):**
  - At 760x480 the session list is clipped under the search field and by the footer: the "Juniper" row sits under Library (`shots/NM-S1/after-min/coding-session__glass-dark.png`).
  - Rows must stay whole or scroll under a proper scroll edge.
- **Rows:** NM-037 The sidebar is a source list in both modes: rows, sections, resize, collapse, NM-053 The sidebar footer is source-list rows; the approvals bell becomes a row badge, not a floating icon
- **Size / wave:** 5 points / Wave 3
- **Depends on:** NM-A1, NM-A2, NM-S2, NM-E, NM-F1, NM-F3, NM-D2. Why: D2 first on `glass.css` (`.quick-*` rules leave it), E first on `Sidebar.tsx`.
- **Files owned:** `R/components/Sidebar.tsx`; `R/liquid-sidebar.css`; `R/glass.css (rail rules)`; `R/openbot.css (rail rules)`; `R/styles.css (rail rules)`; `R/components/rail-bots.css`; `R/components/rail-fidelity.css`; `R/lib/railHidden.ts`; `R/ui/glass.css (`--g-sidebar-w`)`; `D/test/glassFrame.test.ts`; `R/plugins/waiting/surfaces.tsx`; `R/plugins/waiting/index.ts`
- **Before/after screenshots:** retake chat-main, chat-main-narrow, coding-files, settings-appearance, browser-narrow from `shots/before/<surface>__<glass|solid>-<light|dark>.png` with `tools/capture.mjs` (flags in NM-066) and attach before and after side by side to the PR; each row's Acceptance names what must change.

#### NM-G2 Toolbar, title, content frame and splitter

- **Carried from NM-S1 review 4 (main session, 2026-12-21):**
  - At 760x480 the chat pane overlaps the right panel and cuts its text on the left (`shots/NM-S1/after-min/stage-details__solid-dark.png`; it is also in `before-min/stage-details__glass-light.png`).
  - Panes must not overlap at the minimum window size.
- **Rows:** NM-038 The window row is a native-sized toolbar with a real title and grouped actions, NM-039 Content frame, dividers and the inspector seam are hairlines
- **Size / wave:** 5 points / Wave 3
- **Depends on:** NM-G1, NM-D1, NM-F1. Why: G1 first on `openbot.css` and `glass.css`; D1 first on `main/window.ts` (title IPC).
- **Files owned:** `R/components/TopRail.tsx`; `R/components/toprail.css`; `R/openbot.css`; `R/lib/railHidden.ts`; `R/ui/glass.css (`--g-h-bar`)`; `main/window.ts (title IPC only, order after NM-D1)`; `preload/index.ts (title channel)`; `R/styles.css (.splitter)`; `R/liquid-sidebar.css (panel rules)`
- **Before/after screenshots:** retake chat-main, stage-details, coding-session, browser, settings-general from `shots/before/<surface>__<glass|solid>-<light|dark>.png` with `tools/capture.mjs` (flags in NM-066) and attach before and after side by side to the PR; each row's Acceptance names what must change.

#### NM-I2 Stage panels, onboarding, Library Finder behaviour

- **Rows:** NM-048 Stage panels: one tab strip, grouped Details, Finder-like Library, NM-049 Onboarding is a centred sheet with a default Continue button, NM-057 Library and attachment items behave like Finder items: Quick Look, Reveal, Open With, drag out
- **Size / wave:** 8 points / Wave 3
- **Depends on:** NM-S2, NM-E, NM-F1, NM-F3, NM-G2. Why: G2 first on `Stage.tsx` and `stage.css`.
- **Files owned:** `R/components/Stage.tsx`; `R/components/StageGrid.tsx`; `R/components/stage.css`; `R/components/tabKinds.tsx`; `R/components/StagePanels.tsx`; `R/components/stagepanels.css`; `R/plugins/claude-code/CodeAppView.tsx`; `R/components/onboarding/firstrun.css`; `R/components/onboarding/Connect.tsx`; `R/components/onboarding/*.tsx`; `main/quickLook.ts (new)`; `main/ipc.ts (one handler)`; `preload/index.ts (one channel)`; `R/lib/quicklook.ts`; `D/test/quickLook.test.ts (new)`
- **Before/after screenshots:** retake stage-details, stage-library, stage-computer, coding-session, coding-files, onboarding from `shots/before/<surface>__<glass|solid>-<light|dark>.png` with `tools/capture.mjs` (flags in NM-066) and attach before and after side by side to the PR; each row's Acceptance names what must change.

#### NM-I1 Settings

- **Carried from GP-2 review 4 (main session, 2026-12-21):**
  - The settings search placeholder is cut off at both 900x600 and 1600x1000: "Search settings," and "Search settings, apps ..." (`qa/shots/GP-2/connections-small-dark.png`).
  - Size the field so its placeholder fits, or shorten the placeholder text.
- **Rows:** NM-047 Settings keep T3 structure and the modal route, drawn like System Settings
- **Size / wave:** 4 points / Wave 3
- **Depends on:** NM-S2, NM-C, NM-E, NM-F1, NM-F3, NM-G2. Why: C supplies `RESERVED_COCOA`; E first on `ui/Dialog.tsx`; G2 first so the inert sidebar behind the modal is final.
- **Files owned:** `R/pages/Settings.tsx`; `R/pages/settingRow.tsx`; `R/pages/common.tsx`; `R/pages/SettingsShortcuts.tsx`; `R/pages/ShortcutField.tsx`; `R/pages/SettingsSearch.tsx`; `R/pages/SettingsGetStarted.tsx`; `R/styles.css (settings block 1423+, --set-*)`; `R/ui/Dialog.tsx (inset prop only, after NM-E)`; `R/lib/nav.ts (Tools icon)`; `D/test/design-tokens.test.ts` (on purpose; `settingsFreeze.test.ts` stays untouched because the breadcrumb and the header buttons stay)
- **Before/after screenshots:** retake settings-general, settings-general-narrow from `shots/before/<surface>__<glass|solid>-<light|dark>.png` with `tools/capture.mjs` (flags in NM-066) and attach before and after side by side to the PR; each row's Acceptance names what must change.

#### NM-H1 Chat transcript and markdown content

- **Rows:** NM-040 Chat transcript: Messages bubbles, calm scroll edge, quiet typing indicator, NM-054 Markdown content: code blocks, inline code, blockquotes and literal names in rows
- **Size / wave:** 6 points / Wave 3
- **Depends on:** NM-A1, NM-S2, NM-E, NM-F1, NM-G2. Why: G2 first on `openbot.css`; H avoids `openbot.css` otherwise.
- **Files owned:** `R/liquid-chat.css`; `R/ui/glass.css (edge)`; `R/components/chat-fidelity.css`; `R/components/entries/BubbleWrap.tsx`; `R/components/GroupBubble.tsx`; `R/components/Markdown.tsx`; `R/styles.css (typing, transcript rules)`; `R/components/MermaidBlock.tsx`; `R/styles.css (.codeblock, inline code, blockquote rules)`; `R/components/entries/EntryView.tsx (status-row file names)`
- **Before/after screenshots:** retake chat-main, chat-main-top, crew-chat, empty-bot from `shots/before/<surface>__<glass|solid>-<light|dark>.png` with `tools/capture.mjs` (flags in NM-066) and attach before and after side by side to the PR; each row's Acceptance names what must change.

#### NM-H3 Composer and approval card

- **Carried from NM-S2 review 2 (main-session decision recorded by the NM-S2 round 3 agent, 2026-12-21):** at 760x480 the chat composer placeholder is cut ("Message Atlas: Enter queu", `shots/NM-S2/after/760/chat-main__glass-light.png`). Owner NM-H3 (NM-041, one composer layout): the placeholder truncates with an ellipsis or shortens at narrow widths. NM-S2 changes no composer size or text.

- **Carried from NM-S1 review 4 (main session, 2026-12-21):**
  - At 760x480, with the transcript scrolled to the end, the approval card's bottom edge and radius are cut just under its buttons (`shots/NM-S1/after-min/chat-main__glass-light.png`; the same in `before-min/chat-main__glass-light.png`).
  - Working with NM-H1's scroll edge, keep the card's last row and padding visible above the composer.
- **Rows:** NM-041 The composer is one container in both modes with a single focus ring, NM-042 Approval card and tool or status rows read as a system alert, not a web card
- **Size / wave:** 4 points / Wave 3
- **Depends on:** NM-H1, NM-E, NM-F1, NM-F3. Why: H1 first on `Markdown.tsx` and `chat-fidelity.css`.
- **Files owned:** `R/components/ComposerShell.tsx`; `R/components/composer-shell.css`; `R/components/composer-fidelity.css`; `R/components/Composer.tsx`; `R/components/ComposerMode.tsx`; `R/components/ComposerModel.tsx`; `R/components/ComposerBanners.tsx`; `R/liquid-chat.css`; `R/plugins/claude-code (coding composer)`; `R/components/entries/ApprovalCardView.tsx`; `R/components/entries/approval-fidelity.css`; `R/components/chat-fidelity.css`; `R/components/BotMessages.tsx`; `R/openbot.css`
- **Before/after screenshots:** retake composer, coding-session, popover-slash, chat-main from `shots/before/<surface>__<glass|solid>-<light|dark>.png` with `tools/capture.mjs` (flags in NM-066) and attach before and after side by side to the PR; each row's Acceptance names what must change.

#### NM-H2 Overlays and empty states: palette, popovers, toasts, empty states

- **Rows:** NM-043 The command palette is a Spotlight-style panel with grouped results, NM-044 Model picker, slash menu, attach and context popovers: narrow, single column, NM-045 Toasts are for errors only, opaque enough to read, and quiet, NM-046 Empty states, banners and Library thumbnails follow native patterns
- **Size / wave:** 8 points / Wave 3
- **Depends on:** NM-H3, NM-D2, NM-E, NM-F1, NM-G2, NM-I2. Why: D2 first on `notify.ts` and `liquid-overlay.css`; I2 first on `stagepanels.css`.
- **Files owned:** `R/components/OpenBox.tsx`; `R/lib/palette.ts`; `R/styles.css (.palette)`; `R/liquid-overlay.css`; `R/glass.css`; `R/components/ModelPicker.tsx`; `R/components/modelpicker.css`; `R/components/Composer.tsx`; `R/components/composer-shell.css`; `R/components/ComposerBanners.tsx`; `R/glass.css (slash rules)`; `R/lib/toast.tsx`; `R/lib/toastText.ts`; `R/styles.css (toast rules)`; `R/liquid-overlay.css (toast)`; `main/notify.ts (inactive routing, order after NM-024)`; `R/ui/EmptyState (ui.tsx)`; `R/components/Chat.tsx`; `R/components/chat-fidelity.css`; `R/components/StagePanels.tsx`; `R/components/stagepanels.css`; `R/ui/Banner (ui.tsx)`; `R/styles.css (.empty-*, .banner)`
- **Before/after screenshots:** retake palette, palette-empty, popover-model-picker, popover-slash, popover-attach, toast, empty-bot, stage-computer, stage-library, chat-main from `shots/before/<surface>__<glass|solid>-<light|dark>.png` with `tools/capture.mjs` (flags in NM-066) and attach before and after side by side to the PR; each row's Acceptance names what must change.

#### NM-J1 Coding surfaces

- **Carried from NM-S2 review 2 (main-session decision recorded by the NM-S2 round 3 agent, 2026-12-21):**
  - At 760x480 the Stage's diff panel is drawn over the coding session's composer (the Codex "Message Codex" row and its Skip permissions and send controls are cut by the panel's top edge), and the panel's `Task base` select runs under the floating Atlas bubble at the right edge (`shots/NM-S2/after/760-diff/coding-diff__solid-light.png`, `__glass-dark.png`).
  - Owner: NM-J1 (the stacked Stage layout under 760 px, with `stage.css` from NM-I2). NM-S2 does not move layout: it deletes cursor, scrollbar, hover and press rules only, and none of those rules sets position or size here.
  - Acceptance for NM-J1: at 760x480 the diff panel and the composer do not overlap, and a diff hunk with its horizontal scroller is visible without closing the composer. The NM-S2 shot `shots/NM-S2/after/760-diff-hunk/` is the baseline.

- **Carried from NM-S1 review 4 (main session, 2026-12-21):**
  - At 760 px the coding-session header wraps to three rows, with the disclosure chevron alone at the left of row 2 and the title cut (`shots/NM-S1/after-min/coding-session__glass-dark.png`; the same wrap is in `before/coding-session__solid-light.png`).
  - The header needs no stranded control, and the title truncates with an ellipsis.
- **Rows:** NM-050 Coding surfaces: one toolbar, Xcode-style diff, navigator and sessions list
- **Size / wave:** 4 points / Wave 3
- **Depends on:** NM-G2, NM-I2, NM-E, NM-F1, NM-F3, NM-H3. Why: I2 first on `stage.css` and `Stage.tsx`; H3 first on the coding composer.
- **Files owned:** `R/plugins/claude-code/app.tsx`; `R/plugins/claude-code/CodeAppView.tsx`; `R/plugins/claude-code/surfaces.tsx`; `R/plugins/claude-code/CodeDiff.tsx`; `R/plugins/claude-code/diff.css`; `R/components/BotFiles.tsx`; `R/plugins/claude-code/CodeLog.tsx`; `R/components/CodeTab.tsx`; `R/components/NewTabCoding.tsx`; `R/components/newtabcoding.css`; `R/plugins/claude-code/sessions/SessionsPanel.tsx`; `R/plugins/claude-code/sessions/sessions.css`; `R/plugins/claude-code/tab/view.css`; `R/plugins/claude-code/tab/details.css`
- **Before/after screenshots:** retake coding-session, coding-diff, coding-files, coding-terminal, coding-sessions-list from `shots/before/<surface>__<glass|solid>-<light|dark>.png` with `tools/capture.mjs` (flags in NM-066) and attach before and after side by side to the PR; each row's Acceptance names what must change.

#### NM-J2 Browser area and swipe navigation

- **Owner, 2026-12-20:** LG-TABS lands first, with Apple glass styling on every tab strip and Chrome's tab behaviour kept (DECISIONS "Rail and tabs", item 4). NM-J2 builds on it.
- **Rows:** NM-051 Browser area keeps Chrome metrics and takes macOS materials, type, rings and cursors, NM-056 Two-finger scroll swipe goes Back and Forward in the browser area
- **Size / wave:** 5 points / Wave 3
- **Depends on:** NM-J1, NM-G2, NM-E, NM-F1. Why: J1 first on `stage.css`; G2 first on `toprail.css`.
- **Files owned:** `R/components/browserstrip.css`; `R/components/toprail.css (browser strip rules, order after NM-G2)`; `R/components/addressbar.css`; `R/components/Omnibox.tsx`; `R/components/AddressSuggest.tsx`; `R/components/NewTabPage.tsx`; `R/components/NewTabTab.tsx`; `R/components/stage.css`; `R/components/WebTab.tsx`; `main/swipe.ts (new)`; `main/web.ts (guest listener)`; `D/test/swipe.test.ts (new)`
- **Before/after screenshots:** retake browser, browser-omnibox-suggest, browser-newtab, browser-tab-menu, browser-narrow, browser-menu from `shots/before/<surface>__<glass|solid>-<light|dark>.png` with `tools/capture.mjs` (flags in NM-066) and attach before and after side by side to the PR; each row's Acceptance names what must change.

#### NM-K Mass migrations: title= to Tip, raw selects, raw buttons

- **Rows:** NM-063 Migrate native `title=` attributes to `Tip`, NM-064 Migrate raw `<select>` to `ui/Select`, NM-065 Migrate raw `<button>` elements to `Button`
- **Size / wave:** 8 points / Wave 4 (last, one branch)
- **Depends on:** NM-E, NM-F1, NM-F3, NM-G1, NM-G2, NM-H1, NM-H2, NM-H3, NM-I1, NM-I2, NM-J1, NM-J2. Why: every package that edits those files has merged.
- **Files owned:** (88 files with `title=`); `D/test/uiRatchet.test.ts`; `D/test/native-mac-guards.baseline.json`; (36 files with raw `<select>`); `R/components/Composer.tsx`; `R/components/BrowserStrip.tsx`; `R/components/entries/EntryView.tsx`; `R/components/ThreadSection.tsx`; `R/components/BotEditor.tsx`; `R/plugins/boathouse-browser/BrowserTab.tsx`; (112 files over time); `D/test/uiRatchet.baseline.json`
- **Before/after screenshots:** retake chat-main, browser, settings-models, settings-general, composer from `shots/before/<surface>__<glass|solid>-<light|dark>.png` with `tools/capture.mjs` (flags in NM-066) and attach before and after side by side to the PR; each row's Acceptance names what must change.

#### NM-S1b Status colours: system colours with -text variants

- **Rows:** NM-007 item 1, split from NM-S1 in its Round 2 (see "NM-S1 Round 2" below).
  - `--bad`, `--ok`, `--warn` and `--info` map to the system red, green, orange and blue for fills, dots and icons.
  - New tokens `--bad-text`, `--ok-text`, `--warn-text` and `--info-text` keep today's darkened values for text.
  - Every text use moves to the new tokens. The contrast tests are the check.
- **Size / wave:** 5 points (estimate) / Wave 4, after NM-K
- **Depends on:** NM-K.
  - Why: it touches text uses in files the whole chain edits. Running last, no package has to merge over it, and it does not delay the chain.
  - The main session decided this on 2026-12-21, replacing the Round 2 note "goes before NM-S2".
- **Files owned:** the four token definitions in every theme, and every file with a text use of those tokens. The spec counts them at its start commit.
- **Before/after screenshots:** retake chat-main, settings-general, stage-details, toast, coding-session and composer, with banners and status rows showing, from `shots/before/<surface>__<glass|solid>-<light|dark>.png` with `tools/capture.mjs` (flags in NM-066). Take each with Liquid Glass on and off, light and dark, plus Increase Contrast.

### 4.3 Shared files and their order

Every file that two or more packages edit, with the packages in merge order. The later package rebases onto the earlier one and edits only its own blocks; the rows that decide the split are named under the table.

| File | Packages in merge order |
|---|---|
| `R/styles.css` | NM-A1 > NM-A2 > NM-S1 > NM-S2 > NM-B2 > NM-F1 > NM-F3 > NM-D2 > NM-G1 > NM-G2 > NM-I1 > NM-H1 > NM-H2 |
| `R/openbot.css` | NM-A1 > NM-A2 > NM-D1 > NM-S1 > NM-S2 > NM-B2 > NM-F3 > NM-G1 > NM-G2 > NM-H3 |
| `R/ui/primitives.css` | NM-A1 > NM-A2 > NM-S1 > NM-S2 > NM-B2 > NM-E > NM-F1 > NM-F3 |
| `R/components/browserstrip.css` | NM-A1 > NM-A2 > NM-S1 > NM-S2 > NM-B2 > NM-F3 > NM-J2 |
| `R/components/stage.css` | NM-A1 > NM-A2 > NM-S1 > NM-S2 > NM-F3 > NM-I2 > NM-J2 |
| `R/ui/glass.css` | NM-A1 > NM-A2 > NM-S1 > NM-S2 > NM-G1 > NM-G2 > NM-H1 |
| `R/glass.css` | NM-A1 > NM-A2 > NM-S2 > NM-D2 > NM-G1 > NM-H2 |
| `R/components/chat-fidelity.css` | NM-S1 > NM-B2 > NM-H1 > NM-H3 > NM-H2 |
| `preload/index.ts` | NM-C > NM-D1 > NM-E > NM-G2 > NM-I2 |
| `R/components/Composer.tsx` | NM-C > NM-H3 > NM-H2 > NM-K |
| `R/components/entries/approval-fidelity.css` | NM-S1 > NM-S2 > NM-F3 > NM-H3 |
| `R/components/onboarding/firstrun.css` | NM-S1 > NM-S2 > NM-F3 > NM-I2 |
| `R/components/toprail.css` | NM-S1 > NM-S2 > NM-G2 > NM-J2 |
| `R/liquid-overlay.css` | NM-A1 > NM-A2 > NM-D2 > NM-H2 |
| `R/liquid-sidebar.css` | NM-A1 > NM-A2 > NM-G1 > NM-G2 |
| `R/plugins/claude-code/tab/tab.css` | NM-A1 > NM-S1 > NM-S2 > NM-F3 |
| `R/plugins/genui/genui.css` | NM-S1 > NM-S2 > NM-B2 > NM-F3 |
| `R/widgets/widgets.css` | NM-A1 > NM-S1 > NM-S2 > NM-F3 |
| `main/index.ts` | NM-A1 > NM-C > NM-D1 > NM-D2 |
| `main/ipc.ts` | NM-C > NM-D1 > NM-E > NM-I2 |
| `D/test/design-tokens.test.ts` | NM-A1 > NM-S1 > NM-I1 |
| `D/test/uiRatchet.baseline.json` | NM-E > NM-F1 > NM-K |
| `R/App.tsx` | NM-C > NM-A2 > NM-D2 |
| `R/components/NewTabCoding.tsx` | NM-0 > NM-F1 > NM-J1 |
| `R/components/TopRail.tsx` | NM-D1 > NM-E > NM-G2 |
| `R/components/modelpicker.css` | NM-S1 > NM-S2 > NM-H2 |
| `R/components/rail-bots.css` | NM-S2 > NM-B2 > NM-G1 |
| `R/components/rail-sites.css` | NM-S1 > NM-S2 > NM-B2 |
| `R/components/stagepanels.css` | NM-S2 > NM-I2 > NM-H2 |
| `R/lib/appearance.ts` | NM-A1 > NM-A2 > NM-D1 |
| `R/pages/Settings.tsx` | NM-A1 > NM-F3 > NM-I1 |
| `R/pages/SettingsShortcuts.tsx` | NM-A1 > NM-F1 > NM-I1 |
| `R/plugins/claude-code/diff.css` | NM-A1 > NM-S2 > NM-J1 |
| `R/plugins/claude-code/tab/view.css` | NM-S1 > NM-B2 > NM-J1 |
| `main/systemPrefs.ts` | NM-A1 > NM-A2 > NM-F2 |
| `main/window.ts` | NM-D1 > NM-D2 > NM-G2 |
| `D/test/native-mac-guards.baseline.json` | NM-0 > NM-K |
| `D/test/uiRatchet.test.ts` | NM-E > NM-K |
| `R/components/BotEditor.tsx` | NM-S2 > NM-K |
| `R/components/ComposerBanners.tsx` | NM-H3 > NM-H2 |
| `R/components/MermaidBlock.tsx` | NM-A1 > NM-H1 |
| `R/components/Omnibox.tsx` | NM-F3 > NM-J2 |
| `R/components/OpenBox.tsx` | NM-F3 > NM-H2 |
| `R/components/Sidebar.tsx` | NM-E > NM-G1 |
| `R/components/StagePanels.tsx` | NM-I2 > NM-H2 |
| `R/components/addressbar.css` | NM-S1 > NM-J2 |
| `R/components/composer-shell.css` | NM-H3 > NM-H2 |
| `R/components/entries/ApprovalCardView.tsx` | NM-F3 > NM-H3 |
| `R/components/entries/EntryView.tsx` | NM-H1 > NM-K |
| `R/components/newtabcoding.css` | NM-S1 > NM-J1 |
| `R/components/steerplan.css` | NM-S1 > NM-B2 |
| `R/components/workitem.css` | NM-S1 > NM-S2 |
| `R/lib/railHidden.ts` | NM-G1 > NM-G2 |
| `R/liquid-chat.css` | NM-H1 > NM-H3 |
| `R/pages/settingRow.tsx` | NM-F3 > NM-I1 |
| `R/plugins/claude-code/CodeAppView.tsx` | NM-I2 > NM-J1 |
| `R/plugins/claude-code/CodeDiff.tsx` | NM-F1 > NM-J1 |
| `R/plugins/claude-code/tab/details.css` | NM-S2 > NM-J1 |
| `R/ui.tsx` | NM-B2 > NM-E |
| `R/ui/Dialog.tsx` | NM-E > NM-I1 |
| `R/ui/Menu.tsx` | NM-E > NM-F3 |
| `R/ui/Tooltip.tsx` | NM-E > NM-F3 |
| `R/ui/hooks.ts` | NM-E > NM-F2 |
| `docs/ui/REFERENCE.md` | NM-A1 > NM-E |
| `main/notify.ts` | NM-D2 > NM-H2 |
| `main/permHelper.ts` | NM-D1 > NM-E |
| `main/web.ts` | NM-S2 > NM-J2 |
| `packages/protocol/src/themes.ts` | NM-A1 > NM-S1 |

Block ownership in the contested files (REDTEAM RT-P8 and the first-draft rules):

- `R/ui/primitives.css`: A1 colour tokens; B2 spinner, progress, selection; E menu, dialog, tooltip, popover blocks; F1 button, field, pop-up blocks; F3 switch, checkbox, segmented, badge, disclosure, kbd blocks.
- `R/styles.css`: S1 and S2 sweep every rule once; afterwards each package edits only the selectors of its own rows (token block A1, selected rows A2, `.btn`/input/select blocks F1, switch and `.seg` F3, rail rules G1, `.splitter` G2, typing and toast rules H, settings block I1, `.quick-*` D2 which moves them to `quick.css`).
- `R/openbot.css`, `R/glass.css`, `R/liquid-overlay.css`: D1 traffic-light variables only; D2 `.quick-*` rules leave; G1 rail rules; G2 toolbar and content frame; H2 palette and toast. H1 and H3 do not edit `openbot.css`.
- `R/components/stage.css`, `R/components/Stage.tsx`, `R/components/stagepanels.css`: E hover card; G2 content frame only; I2 Stage panels, `.stage-divider`, Stage width and Library; H2 empty states; J1 coding rules; J2 browser rules.
- `R/plugins/claude-code/diff.css`, `tab/view.css`: J1 only (including `.cd-grip`, `.fv-grip`); G2 no longer edits them.
- `R/components/toprail.css`, `R/components/TopRail.tsx`: E title attributes; G2 toolbar; J2 browser strip rules; D1 the double-click hook only if its spike needs it.
- `main/window.ts`: D1 (restore, close, double-click, `baseWindowOptions`); D2 (panel, drop handling); G2 (title IPC only); the existing swipe handler is untouched.
- `main/index.ts`, `main/ipc.ts`, `preload/index.ts`: append-only, one new module or line per package, merged in the order above.

### 4.4 Parallel-safety check

Packages that open at the same time (same wave, no dependency between them) and share a file are listed here; none shares a block.

- NM-A1 and NM-C: `main/index.ts`; blocks differ (see 4.3).
- NM-I1 and NM-H1: `R/styles.css`; blocks differ (see 4.3).
- NM-I1 and NM-H2: `R/styles.css`; blocks differ (see 4.3).


## 5. Changes after red team

Applied on 2026-12-20 from `REDTEAM.md` (9 missing rows, 17 wrong rows, 5 impossible rows, 12 package changes). The rows are now 66 (52 + 14), the packages 23 (10 + 13), and the plan was re-checked (below). Evidence was checked before each finding was applied: Electron claims against `electron.d.ts` 45.3.4 and code claims against `wt.noindex/nm-shots` (origin/build 7bc2d5f89). One red-team finding was wrong and is corrected, not applied (NM-056).

### 5.1 Missing rows added

| Row | Package | Note |
|---|---|---|
| NM-053 footer rows and the approvals bell | NM-G1 | The bell is the `waiting` plugin's `WaitingBell` (`rail-nav` slot); files named |
| NM-054 markdown code blocks, inline code, blockquotes, literal names | NM-H1 | `Markdown.tsx:141-151` header bar confirmed |
| NM-055 key-cap chips become glyph text | NM-F3 | 16 `kbd` CSS lines in 7 files and `<kbd` in 14 TSX files measured; NM-047's 'fixed-width key chips' contradicted it and was changed |
| NM-056 two-finger scroll swipe | NM-J2 | Red-team evidence was wrong: `main/window.ts:132` already handles `'swipe'`. Re-scoped to the real gap: Electron's `'swipe'` fires only with the non-default 'Swipe with two or three fingers' setting, so the default Mac gets no swipe navigation |
| NM-057 Quick Look, Reveal, Open With, drag out | NM-I2 | `previewFile` confirmed public and unused |
| NM-058 reserved Cocoa chords | NM-C | `parse` first-token behaviour confirmed; existing `webback`/`webforward` are an explicit allowlist |
| NM-059 system 12/24-hour time | NM-A2 | 39 raw locale-time lines in 26 files; reuses `msgTime.ts` and `format.ts` instead of a new module |
| NM-060 Reduce Transparency and Increase Contrast everywhere | NM-A2 | 7 per-file rules against 32 `backdrop-filter` confirmed |
| NM-061 known-limits register | NM-0 | creates `LIMITS.md`; each reason 2 links an entry |
| NM-062 sweep: hairlines, opacity dims, local outlines | NM-S1 | split out of NM-003 items 4 and 5 and NM-006 item 3 so every row has one package |
| NM-063, NM-064, NM-065 migrations of `title=`, raw `<select>`, raw `<button>` | NM-K | split out of NM-027, NM-031 and NM-035 (RT-P7) |
| NM-066 tooling: capture flags, guard file, AppKit sizes | NM-0 | RT-P1 and RT-W6 named the work and no row owned it |

### 5.2 Wrong rows fixed

| Red team | Row | Fix |
|---|---|---|
| RT-W1 | NM-019 | Title-bar double click is a spike first (synthetic `mouseDown` pair, watch `isMaximized`); the handler is added only if nothing happens and only one of the two runs |
| RT-W2 | NM-016 | Edit menu limited to roles that exist; hand-made Spelling checkbox; `showEmojiPanel`; tabbing opt-out becomes a spike |
| RT-W3 | NM-016 | Acceptance asserts the template only; system-injected Window and Help items are device-untested |
| RT-W4 | NM-016 | `Ctrl+Mod+S` needs a parser case and a test row in the same PR |
| RT-W5 | NM-017 | Moved to NM-D1; C keeps the label table and shares no function |
| RT-W6 | NM-005, NM-011, NM-013, NM-014, NM-019, NM-021, NM-037, NM-060 | Every acceptance line now names a flag; NM-066 builds them |
| RT-W7 | NM-009, NM-032 | Off-screen AppKit measurement (`hig-measure`, `cacheDisplay`) replaces a System Settings capture |
| RT-W8 | NM-031 | Static rule: native `<select>` for 8 or fewer fixed options, `Combobox` otherwise; closed-control shots only |
| RT-W9 | NM-025 | Browser menu zoom row becomes three items; menus with sliders or meters stay DOM |
| RT-W10 | NM-036 | Applies only in app chrome outside `.stage-web`, `.bs-*`, `.omnibox` |
| RT-W11 | NM-037 | Divider only with glass off; widths 304 (clamp 240-380) glass on, 240 (200-380) glass off |
| RT-W12 | NM-045 | No 'status channel'; each success toast call site gets an in-place confirmation or nothing |
| RT-W13 | NM-047 | Restore defaults stays a visible button; Done replaces the close x; breadcrumb restyled, so the freeze tests stay untouched |
| RT-W14 | NM-022 | `setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })` |
| RT-W15 | NM-038 | `setRepresentedFilename` dropped; `setTitle` kept |
| RT-W16 | NM-012 | Legacy-scroller capture is a spike, expected to be dropped |
| RT-W17 | NM-003 | `getColor` names that exist listed; fills and (unless a spike says otherwise) label alphas are table constants |
| smaller notes | NM-001, NM-024, NM-025 | `--mono: Menlo, monospace`; banner actions depend on the user's notification style; the DOM fallback proves only the fallback |

### 5.3 Impossible rows

| Red team | Decision | Evidence or reason |
|---|---|---|
| RT-I1 Spelling and Grammar panel, Transformations, AutoFill (NM-016, NM-018) | Out of scope, reason 2 | `MenuItemConstructorOptions.role` (`electron.d.ts:23422`, 45.3.4) has no such role; workaround examined: hand-made case items through `wc.insertText` need the page selection and break undo grouping; the possible parts (spell checkbox, Substitutions, Speech, Emoji) stay. The PR runs one spike before closing it |
| RT-I2 Text Replacement and smart quotes in other fields (NM-018) | Split: smart quotes and non-prose fields are reason 2; composer and opt-in prose fields stay | The three substitution roles act on the first-responder NSTextView, which a Chromium field is not. The red team's 'all other fields' is weak evidence: a delegated `input` handler on fields marked `data-text-replace` is a public workaround, so those stay |
| RT-I3 traffic-light pitch 23 (NM-020) | Row kept; target 23 becomes 'record the measured value' | `trafficLightPosition` and `setWindowButtonPosition` set an origin only (`electron.d.ts:4048`); the row already had the reason-2 fallback |
| RT-I4 captures of System Settings or an open `<select>` popup | Not an impossible row: the acceptance was wrong | Replaced by the off-screen AppKit measurement (NM-009) and the static `<select>` rule (NM-031) |
| RT-I5 Show-scroll-bars 'Always' capture (NM-012) | Kept as a spike; expected to fall back to layout-only acceptance | An argument-domain default may not flip `NSScroller.preferredScrollerStyle`; inner scroller rubber-banding is listed in NM-061 |

### 5.4 Package changes applied

RT-P1 NM-0 added (NM-052, NM-061, NM-066). RT-P2 NM-A split into NM-A1 and the sweep NM-S1. RT-P3 NM-B became NM-B2 (NM-011, NM-014, NM-015) after NM-S1/NM-S2. RT-P4 NM-009's TSX props moved to NM-029 to NM-033. RT-P5 NM-017 moved to NM-D1; NM-C keeps NM-016, NM-018, NM-058. RT-P6 NM-D split into NM-D1 and NM-D2. RT-P7 NM-F split into NM-F1, NM-F2 (NM-036 alone) and, here, NM-F3; mass migrations moved to NM-K (NM-063 to NM-065). RT-P8 Wave 3 ordered G, I, J with the Stage, divider and grip rules moved to NM-048 and NM-050. RT-P9 NM-H split into NM-H1 and NM-H2. RT-P10 NM-J split into NM-J1 and NM-J2; NM-052 moved to NM-0. RT-P11 NM-I split into NM-I1 and NM-I2. RT-P12 new rows routed.

Changes the red team did not ask for, made because the arithmetic or the files demanded them:

- **Sizes.** The red team put NM-A1 at about 8, NM-H1 at 8 and left NM-G and NM-F1 whole. With the row efforts (S=1, M=2, L=4) NM-A1 was 14 to 17, NM-H1 10, NM-G 10, NM-F1 14 and NM-S 13. They are split into NM-A1/NM-A2, NM-H1/NM-H3, NM-G1/NM-G2, NM-F1/NM-F3 and NM-S1/NM-S2, and the efforts of NM-003, 006, 009, 027, 035 and 039 were lowered where work moved out. Every package is now 8 points or fewer.
- **One package per row.** The red team's splits cut single rows across packages (NM-003, NM-006, NM-009, NM-027, NM-031, NM-035, NM-039). Each cut now moves the work into a row that lives in one package (NM-062 to NM-065, the skin rows NM-029 to NM-033, NM-048, NM-050).
- **Contradiction found.** NM-047 asked for key chips that NM-055 removes; NM-047 now uses the `Shortcut` text and the `RESERVED_COCOA` marker.

### 5.5 Re-check of the plan

- Every one of the 66 rows is in exactly one package (checked by script against the table in 4.1: 66 rows, no duplicate, none missing).
- The dependency graph has no cycle (depth-first walk) and every dependency is earlier in the merge order, which is a total order.
- Files that two packages edit are listed in 4.3 in merge order. Packages that open at the same time share only append-only files (`main/index.ts`) or block-disjoint selectors in `R/styles.css` (NM-I1 against NM-H1 and NM-H2); all other shared files are ordered by a dependency (4.4).
- Package sizes: all 23 are 8 points or fewer (NM-0 6, A1 8, C 7, A2 6, D1 6, S1 8, S2 5, B2 6, E 8, F1 8, F3 6, F2 2, D2 5, G1 5, G2 5, I2 8, I1 4, H1 6, H3 4, H2 8, J1 4, J2 5, K 8).

### 5.6 Still unverified (spikes and device-untested items)

Double-click on the title bar without a handler (NM-019); `NSWindowAllowsAutomaticTabbing` (NM-016); `getColor` label alpha (NM-003); `-AppleInterfaceStyle` and `AppleShowScrollBars` argument-domain defaults (NM-066, NM-012); `Emulation.setEmulatedMedia` for `prefers-reduced-transparency` (NM-060, NM-066); guest `input-event` wheel fields (NM-056); native `<select>` popup look (NM-031); banners, Quick Look, real gestures, Writing Tools, packaged icon and everything the system injects into menus: device-untested, named in each row.

### 5.7 Notes carried from earlier package reviews (main session, 2026-12-20)

Builders of the named package: fix these as part of your rows; reviewers: check them.

- NM-J1 (coding surfaces, NM-050): in `shots/NM-0/after/coding-session__glass-light.png` the session header is cramped: the title shows "-" and "Open in VS Code" wraps with a stray chevron.
- NM-G1 (sidebar, NM-037/NM-053): in `shots/NM-0/after/coding-session__solid-dark.png` the "Machine overloaded" banner is clipped at the left edge of the collapsed rail.
- All packages: on origin/build after NM-0, uiRatchet tests 63-65 and design-tokens tests 8, 9, 28 and 30 already fail (files such as AddressBar.tsx and GroupBubble.tsx). Packages whose rows own those rules fix them; nobody may raise a ratchet to make them pass.

#### NM-A2 Round 2 (2026-12-20)

No new review; scope was the package notes: merge build, verify, re-capture the after shots.

- **Changed.** Merged origin/build (12 commits, clean merge, merge commit be8395f57; no source files edited by hand). Re-captured `shots/NM-A2/after/{key,inactive,reduce-transparency,increase-contrast}` from the merged build with `--a2-probe`, ports 46110-46115, data roots in nm-capture-* folders. key and inactive: chat-main, settings-general, palette, coding-sessions-list, popover-model-picker, toast, all four glass and solid variants where the surface has them; reduce-transparency and increase-contrast: glass-light and glass-dark. Two runs hit a connect timeout under machine load (load average 75) and were re-run (reduce-transparency whole, key glass-dark with `--append`). All manifest entries are ok, no error boundary or React errors.
- **Checked in the shots.** Inactive chat-main: grey selected row (rgb 220,220,220), grey Approve button; key chat-main: blue row (rgb 0,113,237), blue Approve, focus ring. Probe htmlClass carries `inactive` only for forceKey false.
- **Tests.** Desktop typecheck passes. Desktop unit suite: 2721 tests, 2689 pass, 32 fail. None of the 32 touch NM-A2 changes: they are the build-drift failures already listed above (G-05 and G-09 from stage.css counts raised by C10, uiRatchet raw button / outside-press / -pop classes in AddressBar, GroupBubble and others, design-tokens, appChords registry, locale keys that belong to the i18n branch, useEvents gating, unresolved imports in handoff.test.ts and SettingsAbout). I confirmed the stage.css, styles.css `.lib-lrow` and AddressBar/GroupBubble lines are unchanged by this branch (`git diff origin/build`). The suite was not run on a clean origin/build copy in this round (about 90 minutes under load), so "fails identically on build" rests on the diff check and on the round 1 comparison. native-mac-guards: only G-05 and G-09 fail, for the stage.css reason; G-23 and G-24 pass at zero.
- **Left out.** No fix for the 32 baseline failures (other packages own them; ratchets not raised). Real-click key/inactive on a focused window still not verified on device (capture never takes focus).
- **Decisions.** Kept the existing shots layout; added popover-model-picker and toast to the inactive set so all four modes cover the same surfaces.

#### NM-A2 Round 3 (2026-12-20)

Review NM-A2-1 (2 blocking items).

- **formatTime12 ignored the regional default.** `lib/format.ts` formatTime12 now renders through `clock()` (pick, then system switch, then the locale default, with the system locale), spaces normalised to plain. en-GB with no forced hour gives `15:04`. Test: "formatTime12 follows the region default...".
- **Times did not refresh on a system look change.** `lib/timeFormat.ts` has a tiny store (`subscribeSystemTime`, `systemTimeVersion`); `setSystemHour12` and `setSystemLocale` bump it only when the value changes. `context.tsx` subscribes with useSyncExternalStore and puts the tick in the AppState memo deps, so every `useApp` consumer (Shell and below) re-renders. Test: "a system hour12 or locale change notifies subscribers once...". Runtime flip not run in the app.
- **Minor fixed.** Orphaned doc comment in timeFormat.ts and the split `onSystemLook`/`onWindowKey` comments in protocol/src/index.ts. calgrid day labels now follow the locale: noted in the PR body.
- **Left out.** The `html.inactive --accent` greying of links stays as designed.

#### NM-D1 Round 2 (2026-12-20)

No new fix items (review NM-D1-1 passed); scope was merging build.

- **Changed.** Merged origin/build 2548415c6 (QF-E1, QF-D1 and earlier) into feat/native-mac-nm-d1: clean merge, merge commit e45a0593c, no conflicts, no files resolved by hand, no source edited. qf-h not pulled.
- **Verified.** `pnpm -r typecheck` passes (protocol, siwc, daemon, server, desktop). `pnpm test:scoped --no-e2e`: 63 pass, 1 fail.
- **The one failure is not NM-D1.** `popOut.test.ts` "pop-out channel set covers every desktop method..." fails with EISDIR: build commit 0d13ca157 (P132) added the folder `plugins/docs/inplace/`, and the test reads `plugins/docs` entries as files. The same test is unchanged on origin/build, so it fails there too. Fixing the scan to recurse then exposes a second real gap on build: `Markdown.tsx` calls `window.desktop.downloadFile` and `desktop:downloadFile` is not in `POPOUT_CHANNELS` (main/ipc.ts). Neither was changed here: both are outside NM-D1, and ipc.ts is the file QF-H #1775 also edits.
- **Decisions.** Left both build-owned issues alone; reported in the PR body for whoever owns P132 or the next ipc.ts merge.

#### NM-D1 Round 3 (2026-12-20)

Fix for review NM-D1-2 (blocking: scoped tests not green).

- **Changed.** `packages/desktop/src/test/popOut.test.ts`: the channel-coverage scan reads `plugins/docs`, `deck`, `genui` recursively and keeps only `.ts`/`.tsx` files (fixes EISDIR on `plugins/docs/inplace/`). `packages/desktop/src/main/ipc.ts`: added `desktop:downloadFile` to `POPOUT_CHANNELS`, the real gap the recursive scan exposed (Markdown.tsx Download in a pop-out viewer).
- **Proof.** Recursive scan against the parent ipc.ts fails with "downloadFile missing from POPOUT_CHANNELS"; with the fix popOut.test.ts is 14 pass, 0 fail. `pnpm test:scoped --no-e2e` green; desktop tsconfig.node and tsconfig.web typecheck pass.
- **Decisions.** Fixed on this branch because the review made green scoped tests a blocker; the ipc.ts change is one string in a set, low conflict risk with QF-H #1775.

#### NM-D1 Round 4 (2026-12-22)

Fix for review NM-D1-int1222 (blocking: two test files fail on the merged tree).

- **Merge.** `origin/build` (bf76608f6) merged with a merge commit; clean, no hand resolution. The guard baseline kept NM-D1's tightening and `native-mac-guards.test.ts` passes (27 of 27).
- **Changed.** `packages/desktop/src/test/privateAllow.test.ts`: the `../main/window.ts` mock now provides `windowBg`. `packages/desktop/src/test/privatePopupAllow.test.ts`: it did not mock window.ts, so the real module loaded and failed on the electron mock (no `session`); it now mocks `../main/window.ts` with `wantVibrancy` and `windowBg`. Product code unchanged (the `windowBg` imports in popups.ts, snapShot.ts, permHelper.ts are right).
- **Extra, found by the full suite.** `i18n.test.ts` "every key a shipped locale has..." failed with "fr: not in en.json: A single ⌘Q only shows a hint...". NM-D1 reworded that Settings description (now "Off, ⌘Q quits at once. On, ..."), so the old key in 9 locale files (de, fr, ja, ko, pl, pt-BR, ru, sv, zh-Hans) was stale after build added the locale entries. Removed the stale key from those files; the new string falls back to English until translated.
- **Proof.** Both tests failed with the `windowBg` export error before the change (4 of 4 failing) and pass after (2 and 2). They failed on the merged tree, which is the failing state, so no checkout over uncommitted work was needed.
- **Full desktop suite.** 2747 tests, 2726 pass, 21 fail before the locale fix. 20 of the 21 failing names are on the INT-1222 base list `i21-m-desktop.names`; the 21st was the i18n test above, now fixed (i18n.test.ts 7 pass, 0 fail). Desktop typecheck (tsconfig.node and tsconfig.web) passes.
- **Left out.** `pnpm test:scoped` was not run separately: only desktop files changed and the full desktop suite covers them. The 9 locale files lack a translation for the new Settings string (English fallback); translation is left to the i18n pass.

#### NM-S1 Round 1 (2026-12-20)

Resume from the WIP snapshot (896fd2b85) on feat/native-mac-nm-s1, stacked on NM-A2, NM-D1 and origin/build (merge commits; one conflict, `steerplan.css`, resolved by keeping build's reduced-transparency rule and the `--t-13` size).

- **Changed.**
  - `scripts/nm-s1-sweep.mjs` (new, with `.d.mts` types): the reproducible codemod. It applies the value changes of NM-002, NM-007 and NM-062 to every renderer CSS file and is idempotent. After a merge from build or another branch, re-run `node scripts/nm-s1-sweep.mjs` (`--check` only reports). The WIP's hand edits are reproduced by it (running it over the WIP tree changed nothing it had already done).
  - NM-002: `--fs-*` and px/em sizes to `--t-*`; weight 700 to 600; 600 off everything except titles, section headers, strong/b and the selected row (`TITLE_RE`); `.btn`/`.ui-btn` 500 to 400; non-zero letter-spacing and `text-transform: uppercase` deleted.
  - NM-007: every hex, rgb() and rgba() literal in a declaration is a named token. New `R/tokens-art.css` (imported first in `main.tsx`) holds white, black, paper, terminal, spreadsheet, brand and annotation colours; alpha forms become `color-mix(in srgb, var(--black) N%, transparent)`; `rgb(var(--g-bg-rgb) / a)` becomes `color-mix(... var(--g-bg) ...)` (new `--g-bg` beside each `--g-bg-rgb` in `ui/glass.css`); `var(--x, #fff)` loses its fallback when `--x` exists. TS: 33 hex strings moved to `R/lib/artColors.ts` or `var(--token)` (canvas, SVG data, spreadsheet defaults, colour-input values).
  - NM-062: `1px` borders and `0 0 0 1px` rings to `var(--hairline)` (already 0.5px at 2dppx from NM-A1; the after captures on this Retina Mac show the hairlines); opacity dims to `--label-2/3`, `--fill-disabled`, `accent-color` or the existing colour folded with `color-mix`; local 1px/2px focus rings on `:focus*` selectors deleted (the global NM-006 rule applies); state outlines (drop targets, selection) widened to the 3px ring and recoloured from `--info` to `--accent`.
  - Guards: `native-mac-guards.test.ts` now imports the allowlists from the script; G-04, G-05, G-06, G-08, G-09, G-10 baselines are zero. `design-tokens.test.ts` and `design-qa.test.ts` assertions that named the old values (`#fff`, `1px`, `13px`, weight 500/600) are rewritten to the new ones.
- **Tests and proof.** `scripts/nm-s1-sweep.test.mjs` (9 tests, one per rule family, plus idempotence, "the tree is already swept" and "every mapped token is defined"). Proof they fail without the change: with the parent's (c8c8e7272) stylesheets checked out over the swept ones the sweep test's "already swept" case and the guard ratchet fail (logs in the PR body); the script does not exist at the parent so its unit cases cannot run there at all.
- **Decisions.**
  - G-06 `outline: none|0` stays on (a) a rule whose selector is itself a `:focus*` replacement, (b) a text field inside a bordered or composite container, (c) a scroll or key container that takes programmatic focus (`keepsOutlineNone`); every other one was deleted. The guard asserts the same predicate, so the allowlist is one list.
  - G-08 allowlist: opacity on dots, waves, grips, pseudo-element fills, hit areas, image fades and keyframes (shapes, not text or controls).
  - G-09 title allowlist is `TITLE_RE` (title, head, h1-h6, strong, b, name, label, group, active, selected and a few named ones).
  - Dim levels: opacity at or above .85 is dropped, .5 to .85 is `--label-2` (readable secondary text), below .5 is `--label-3` (placeholder/disabled level, as the spec says).
  - The composer font-size keeps the user's own variable: `var(--prompt-fs, var(--t-15))`, allowed by G-05.
- **Left out, and why.**
  - NM-007 item 1 (`--ok/--warn/--bad/--info` become the system colours, darkened values as `--*-text`): every text use of those tokens would need switching to a `-text` variant (hundreds of sites in many packages' files) or contrast tests break; it is a token change, not a literal sweep. Left for a follow-up package. Item 2 (destructive buttons) is NM-029.
  - NM-062 item 2 for `border: 1.5px`, and `0 0 0 2px` rings: not 1 px, not in scope.
  - `packages/protocol/src/themes.ts` unchanged (no literal-sweep edit needed; theme tokens are definitions).
- **Pre-existing failures (not NM-S1).** Six design tests fail identically on origin/build: design-qa "mode labels use theme tokens" (needs `.mode-chip.skip` in composer-fidelity.css, which build lacks), "no focus rule ... uses accent" (`.lib-lrow:has(...)` uses `--accent-soft`); design-tokens "padding ... 4px grid" (`margin-bottom: 6px`), "literal durations" (`entry-leave 240ms`), "composer: 48px ..." and "chat status pulses" (`.shimmer` uses `steps(30)`).
- **Screenshots.** `shots/NM-S1/after/` (chat-main, composer, settings-general, stage-details, coding-diff, coding-session, browser in four variants; palette, confirm-delete-bot, toast in glass light and dark, as the tool captures them), taken by `capture.mjs` of this branch. The before set is `shots/before/`, taken at the pre-A2 base, so the A2 and D1 differences (accent, fonts, traffic lights) show too.

#### NM-S1 Round 2 (2026-12-20)

Answers review NM-S1-1 (`reviews/NM-S1-1.md`).

- **Changed.**
  - `scripts/nm-s1-sweep.mjs`, `.d.mts`, `.test.mjs`: (6) `!important` is set aside while a value is rewritten and put back; a dim that was `!important` becomes `!important` declarations. The `font` shorthand (`[style] [weight] size[/line-height] family`) gets the same weight rule (700+ to 600, 600 only on titles, `.btn` 500 to 400) and size rule (`--fs-N`, px, em, rem to `--t-N`) as the longhands; `inherit`, a `calc()` size (the user's code-size variable) and the line height are left alone (no rule of this sweep rewrites `line-height`, so the shorthand follows the longhand). Re-running the sweep over the tree changed one line: `.preview-addr` `font: 12px ...` to `var(--t-12)`.
  - `audit-1219/native-mac/tools/capture.mjs`: `--size WxH` (window size for the main surfaces; 760x480 is the app's minimum, `window.ts`), `--secondary-all` (palette, confirm-delete-bot, toast also in the solid variants), and the confirm-delete-bot reach now works in the icon-only solid sidebar (Quill is the sixth Bot there).
- **Tests and proof.** `nm-s1-sweep.test.mjs` now has 11 tests; the two new ones ("!important is set aside ...", "the font shorthand gets the weight and size rules"). Proof, by the pkg-common procedure: committed ebd3370cc, then `git checkout a585ab6cd -- scripts/nm-s1-sweep.mjs` and ran the test file: 9 pass, 2 fail (the two new tests; log `scratchpad/nms1-proof.log`), then `git checkout HEAD --` and the tree was clean again. The old script on the review's probe gives `color: color-mix(in srgb, red !important 50%, transparent);` and leaves `font: 600 14px/1 x` untouched; the new one gives `color: color-mix(in srgb, red 50%, transparent) !important;` and `font: 400 var(--t-13)/1 x`.
- **Screenshots** (all from this branch's own test window; folders under `shots/NM-S1/`).
  - `after-min/` (760x480): chat-main, settings-general, stage-details in glass and solid, light and dark; `before-min/` is the same at the parent (c8c8e7272) stylesheets (glass-light only completed; the other variants repeat it). No clipping or overflow beyond the parent: Settings General, chat with the approval card and the composer all fit; the Stage panel is squeezed off the right edge at 760 wide in both before and after (the same in `before-min/_failed/coding-session__glass-light.png`), which is why coding-session cannot be reached at that size in either set (recorded as unreachable, not faked).
  - `after-increase-contrast/` and `after-reduce-transparency/`: chat-main and settings-general, glass light and dark; the manifest entries `_increase-contrast` and `_reduce-transparency` record that the media feature matched. Hairlines, field borders and the toggle outlines stay visible; no text lost contrast.
  - `after-solid-secondary/`: palette, confirm-delete-bot and toast in solid light and dark (the glass ones are in `after/`).
  - Banner: not captured on purpose-built reach. The sidebar "Machine overloaded" banner happened to show in the parent shot `before-min/_failed/coding-session__glass-light.png` (red label on a pale red fill) but is transient and absent in the after runs, so there is no after banner shot; the Stage "Machine load is fine" status row is in `after/coding-session__solid-light.png`. A reach step for banners and notices (capture.mjs has none) is left out; the sweep changes no banner rule beyond literal colours and 1px borders, which the unit tests cover.
- **Items 3 and 4 (visible flaws), compared with before, not caused by the sweep.**
  - Approval card: the card's bottom edge sits flush with the composer area in the 1600x1000 `before/chat-main__glass-light.png` too (the transcript is scrolled to the bottom and the card's last row ends at the composer boundary). The same card at 760x480 shows its full bottom row and padding (`after-min/chat-main__solid-light.png`). It is a scroll-end effect of the capture, not a clip; the sweep changed no padding or overflow there.
  - coding-session header: `before/coding-session__solid-light.png` shows the same wrapped "Open in VS Code" with its chevron on a second line and the title cut to "TODO add pu...". The after shot differs only in the title cut ("TODO add ...", wider tab title) from the lighter 400 button weight and the NM-A2 font. Not caused by the sweep; the header layout belongs to NM-B2 and NM-J1 (the Coding header and toolbar). Recorded for them.
- **Item 5 (NM-007 item 1), decided: an explicit split, package NM-S1b.** It is a token change with hundreds of text uses, so it cannot ride a mechanical sweep: NM-S1b maps `--bad/--ok/--warn/--info` to the system red, green, orange and blue for fills, dots and icons, adds `--bad-text/--ok-text/--warn-text/--info-text` (the current darkened values), and moves every text use over, with the contrast tests as its check. NM-S1 keeps NM-002, NM-062 and the NM-007 items 3 and 4 (literals to named tokens, guard G-04). Depends on NM-S1; goes before NM-S2.
- **Left out.** Running the six pre-existing design test failures on a pure origin/build tree: not done (needs a second build tree); the Round 1 note stands and the failing selectors were matched against build's CSS by the reviewer. `1.1rem` mapping to `--t-17`, `hsl()` and uppercase 6-digit hex without a mapping: unchanged (reported by `unmappedColors`; tested by the tree test).

#### NM-S1 Round 3 (2026-12-21)

Answers review NM-S1-2 (`reviews/NM-S1-2.md`). Merge commit efe4c8b11 (head before the notes commit).

- **Blocking 1, stale base.** Merged origin/build (bf76608f6, 30 commits). One conflict, `components/stage.css` (`.web-cert dt`): kept build's `color: var(--text)` and the sweep's removal of the local focus ring on `.web-device-grip`. Re-ran `node scripts/nm-s1-sweep.mjs`: 1 file changed (stage.css, the `--fs-2` size and the local ring that build brought); `--check` then reports 0 files. `git rev-list --count HEAD..origin/build` = 0.
- **Blocking 2, checks on the merged head (all through heavy.sh).**
  - `node --test scripts/nm-s1-sweep.test.mjs`: 11 pass, 0 fail.
  - `pnpm -C packages/desktop typecheck` (node and web projects): no output, no ELIFECYCLE.
  - `pnpm test:scoped --no-e2e`: 6 failures, all in `design-qa.test.ts` and `design-tokens.test.ts`, the six already listed (mode labels, focus rule accent, 4px grid, durations, composer 48px, status pulses); see blocking 5. Every other scoped file passes (e.g. desktop 169 tests, 163 pass).
  - Codemod probes (reviewer's list: `font: bold 14px/1.4`, `/18px` line height, `!important` on size and weight, `opacity` with `!important`, nested `@media`/`@supports`, idempotence), run from a scratch script outside the tree: every output as intended and every one idempotent (`sweep(sweep(x)) === sweep(x)`).
- **Blocking 3, failure proof on the merged head.** Committed first (merge), then `git checkout a585ab6cd -- scripts/nm-s1-sweep.mjs` and the sweep test: 9 pass, 2 fail (`!important is set aside...`, `the font shorthand gets the weight and size rules...`); `git checkout HEAD -- scripts/nm-s1-sweep.mjs`, tree clean.
- **Blocking 4, shots** (own window only; `shots/NM-S1/`). New reach step in `tools/capture.mjs`: `settings-labs-banner` (Settings > Labs shows its real warn Banner with "Got it" until dismissed; nothing injected). `coding-session` at under 900 px presses Cmd+O (Full) first: below 900 px the chat and the Stage take turns and Split draws the chat over the Stage, so the old reach clicked a button hidden under the chat (the cause of the earlier timeout).
  - `after/` (1600x1000, all four variants): chat-main, composer, settings-general, settings-labs-banner, stage-details, coding-diff, coding-session, browser, palette, confirm-delete-bot, toast (`--secondary-all`).
  - `after-min/` (760x480, all four variants): chat-main, settings-general, stage-details, settings-labs-banner and coding-session. coding-session is now reached at the app minimum.
  - `after-increase-contrast/` and `after-reduce-transparency/`: chat-main, settings-general, settings-labs-banner, coding-session in glass and solid, light and dark (manifest records the media feature matched). No surface unreachable in any manifest.
  - A real sidebar notice ("Machine overloaded") is also in the coding-session shots; in the icon-only solid sidebar its pill is clipped at the left ("ine overloaded"). The sweep's only change to `hostpressure.css` is the hairline border, so this is layout, not the sweep: recorded for the sidebar owner (NM-B2).
- **Blocking 5, six design failures on build.** On the tree with every changed desktop file checked out from origin/build (bf76608f6), `design-qa.test.ts` and `design-tokens.test.ts`: 39 tests, 33 pass, 6 fail, the same six names as on this branch (`mode labels use theme tokens, no raw orange`; `no focus rule in renderer CSS uses accent, warn or bad`; `padding, margin and gap px values sit on the 4px grid`; `literal durations are <=120ms ...`; `composer: 48px, radius 16, ...`; `chat status pulses all use dot-pulse ...`). Log `shots/NM-S1/logs/nms1-base-design.log`. Tree restored with `git checkout HEAD --` of the same list, clean.
- **Minor.** Full-size after shots refreshed on the merged head. Before shots still mix NM-A2, NM-D1 and the sweep (no clean before set exists); visible differences that come from the sweep itself: one type scale (rows, chips, tabs, buttons regular weight), grey disabled controls instead of faded ones, 0.5 px hairlines, 3px accent ring on drop targets.
- **Left out.** Nothing from the review. NM-S1b (status colour tokens) stays split.

#### NM-S1 Round 4 (2026-12-21)

Answers review NM-S1-3 (`reviews/NM-S1-3.md`). Merged origin/build (25 commits, no conflict) first; commits 77e95d053 and 4c6386419 on the branch.

- **Blocking 1, fixed here (not carried over).**
  - Pill: the rail is `align-items: center`, so the sidebar notice grew to its content width and spilled past the window's left edge. `components/hostpressure.css`: `.hp { align-self: stretch; min-width: 0; box-sizing: border-box }` and `.hp-card { min-width: 0 }`; the title already truncates.
  - Header: `plugins/claude-code/tab/tab.css` (end of file): `.ct-head .open-in-editor` and `.env-picker` are `flex: none; nowrap`; `.ct-head .ct-title` has a `min-width: min(12ch, 100%)` floor (no more "!"); below a 760 px header (container query) the first row wraps and its spacer is hidden.
  - Retaken: `after-min/coding-session__solid-light.png` (title whole, "Nates-MacBook-Pro-645 Mac / Open in VS Code" on one row, nothing stacked or clipped) and `after-increase-contrast/coding-session__glass-light.png` (title and all controls inside the pane). The "Machine overloaded" pill did not appear in the retaken shots (host load was normal), so the pill fix is covered by the CSS test and not by a shot.
- **Blocking 3, fixed.** The sheet is full-bleed at 760 px (`.settings-scrim { padding: 0 }`) and the lights sat on its search field; this predates the sweep (no before shot exists for this surface). `styles.css`, 760 px block: `html[data-mac]:not([data-fs]) .settings-scrim { padding-top: calc(var(--traffic-cy) * 2) }`. `after-min/settings-labs-banner__glass-dark.png` retaken: search field starts below the lights.
- **Blocking 2.** Shots retaken for `after-min`, `after-increase-contrast`, `after-reduce-transparency` (coding-session, settings-labs-banner and the others in the same runs, 0 unreachable). Opening the rest is the next reviewer's task; the `after` (1600x1000) set was not retaken (the changes only apply at narrow widths).
- **Tests.** `packages/desktop/src/test/nm-s1-layout.test.ts` (3 tests: pill stretch, sheet inset, header rules). On the parent (`git checkout 77e95d053~1 -- hostpressure.css tab.css`) the two tests that existed then fail: 0 pass, 2 fail (`shots/NM-S1/logs/nms1-r4-proof.log`); the sheet test asserts a rule that did not exist there. With the fix: 3 pass.
- **Checks.** Sweep test 11 pass; `--check` 0 files; `pnpm test:scoped --no-e2e`: 166 pass, 6 fail, the same six design tests as build (`logs/nms1-r4-scoped.log`).
- **Minor items.** Not taken: `calc(var(--t-13) + 1px)` and `clamp()` font sizes stay as written (allowlist note unchanged).

#### NM-S1 Round 5 (2026-12-21)

Answers `reviews/NM-S1-main5.md` (main-session note after review 4). origin/build had no new commits (0 behind), so no merge; code commit eda13ce37 on top of 4c6386419.

- **Blocking 1, pressure notice at 760x480.**
  - Tooling only: `tools/capture.mjs --force-pressure` routes `GET /api/health/pressure` to a made-up "Low on memory" answer (`page.route`) and records `getBoundingClientRect` of `[data-testid=host-pressure]`, `.hp-card` and `.rail` per shot (`boxes` in the manifest). No product-code switch.
  - Ten shots: `shots/NM-S1/after-min-pressure/` (coding-session and chat-main, glass and solid, light and dark: 8) and `after-min-pressure-ic/` (Increase Contrast, glass-light: 2). Boxes and verdict per run: `shots/NM-S1/sheets/sheets.md`. In every run the notice is inside the sidebar on both sides (0..264 on the glass rail, 0..76 on the solid icon rail); the card and its text do not overflow (scrollW equals clientW).
  - **Found and fixed.** The first forced run (solid) showed the notice with its full text in the 76 px icon rail: 223 px of content in a 76 px box, over the chat. This predates NM-S1 (the notice never had a narrow form; its doc comment says "a pill on a narrow window" but no rule existed). Fix in `components/hostpressure.css`: `.hp { container-type: inline-size }` and `@container (max-width: 140px)` shows only the warning icon and the Hide menu (`.hp-card > :not(.hp-head)` and `.hp-title` hidden). The full text stays on the 264 px glass rail and in the Details row. Decision: a pill (not hiding the notice) so the warning stays visible and dismissible in the icon rail.
  - Compared with `before-min/stage-details__glass-light.png` (the notice in a real run): same box, same text, now also in coding-session and chat-main.
- **Blocking 2, contact sheets.** `shots/NM-S1/sheets/` holds 29 sheets (after 11, after-min 5, after-min-pressure 2, after-min-pressure-ic 1, after-increase-contrast 4, after-reduce-transparency 4, after-solid-secondary 2) and `sheets.md` with each sheet's cells and mark. Built with `scratchpad/nms1-sheets.mjs` (Playwright's installed Chromium, no downloads). All opened. NM-S1-caused finding: the solid shots of palette, confirm-delete-bot and toast showed the old clipped notice ("ine overloaded", a real notice from the round 3 run, fixed in round 4's CSS only for the glass width): retaken on the fixed build (`after/`, `after-solid-secondary/`), clean. Everything else that looks wrong is in Decided 3 (NM-G1, NM-G2, NM-H3, NM-J1, NM-E) and is marked so in sheets.md.
- **Blocking 3, PR body.** `prs/NM-S1.md` has "Open items owned by later packages" (5 items with before and after paths and owners), the dim-to-label mapping, the G-05 and G-06 lists and the NM-S1b follow-up. Finding: no `calc()` or `clamp()` font size exists at this head (searched renderer CSS and TSX); the G-05 exceptions are `var(--prompt-fs, var(--t-N))` and keywords. The Round 4 line about `calc(var(--t-13) + 1px)` does not match the tree.
- **Tests.** `nm-s1-layout.test.ts` has a fourth test (container plus pill rule): 4 pass. On the parent `hostpressure.css` (4c6386419): 3 pass, 1 fail (`logs/nms1-r5-proof.log`). Sweep test 11 pass, `--check` 0 files; native-mac-guards, design-tokens, design-qa: 70 tests, 64 pass, 6 fail (the six that fail on origin/build, named in Round 3); desktop typecheck clean; `pnpm test:scoped --no-e2e`: the same six only.
- **Left out.** Nothing from the note. The Decided 3 layout items stay with their owners.

#### NM-S1 Round 6 (2026-12-21)

Answers `reviews/NM-S1-int1226.md`. Merged origin/build 64e5c75a4 (merge 00f36b2e3, no conflicts); REFERENCE.md regenerated in 15da7dc2a. No product code changed.

- **Blocking 1 and 2.** Merge clean; `pnpm ui:ref` diff shows only the token change (removed `--fs-0`, `--fs-00`, `--fs-1..5`, `--t-28`; added `--t-10`, `--t-26`, `--lh-10..26`).
- **Blocking 3.** Removed tokens have no `var(--...)` use in packages/ or scripts/ (git grep; remaining hits are a comment in e2e feat-coding-minimal.spec.ts, the sweep test's input strings, and appearance.test.ts object keys, which are not CSS).
- **Blocking 4.** uiReference.test.ts 1 pass x3; native-mac-guards + design-tokens + nm-s1-layout: 57 pass, 4 fail (the four pre-existing design tests: 4px grid, durations, composer, status pulses); sweep test 11 pass, `--check` 0 files; desktop typecheck clean; `pnpm test:scoped --no-e2e` 116 pass, 6 fail (the same six as build). Logs: `shots/NM-S1/logs/nms1-r6-*.log`.
- **Proof.** The fix is a generated doc; the failing case is the review's own: uiReference.test.ts failed 3 of 3 before regeneration (INT-1226).

#### NM-S2 Round 1 (2026-12-21)

No review; built to the NM-S2 section and rows NM-010, NM-012, NM-013. Worktree `wt.noindex/nm-s2` created from `origin/feat/native-mac-nm-s1` (eda13ce37; NM-S1 is not in build yet), merged `origin/build` bbd7b0f67 (merge aa889815f), code commit 13dd93254.

- **What changed** (files in `prs/NM-S2.md`).
  - `scripts/nm-s2-sweep.mjs` (+ test): the reproducible codemod for 35 CSS files. Re-run it after any merge.
  - NM-010: `html { cursor: default }`, text cursor on `textarea`/editable, link rule in `ui/primitives.css`; every other `cursor: pointer` and `not-allowed` deleted; inline cursor in `BotEditor.tsx` removed. G-01 baseline empty.
  - NM-012: global and local `::-webkit-scrollbar` rules, `scrollbar-width: none` off the five strips, the `.codeblock pre` thin bar, `NO_SCROLLBAR_CSS` and its `insertCSS` in `main/web.ts`, and its assertion (now: nothing injects scrollbar CSS) deleted. G-02 baseline empty.
  - NM-013: `transform/scale/translate` in `:active` rules deleted (G-07 empty); new token `--fill-press` and one press rule in `motion.css` for `.btn .ui-btn .chip .g-round .lib-chip .mp-trigger` (`background-image` overlay, `transition: none`); hover backgrounds deleted on row/item/card/tile selectors (G-18 `#bg` 39 to 12); `:focus-within` added to reveal-on-hover trays that lacked it (`.md-table`, `.screen-frame`, `.ip-code`, `.mp-opt`, `.bs-tab`). Input hover borders stay for NM-F1.
- **Decisions.**
  - Hover stays on menu items and listbox options (`ui-menu`, `[role^=menuitem]`, palette, slash, picker, suggest lists), toolbar icon buttons (`.btn.icon`, `.g-round`) and `transparent` resets of another rule's fill; the remaining 12 G-18 entries are exactly those.
  - Rows, cards and tiles have no press change either (acceptance: "no fill change on rows"). Only buttons darken.
  - `.selection-quote` kept its `translateX(-50%)`; it only lost the `:active` selector (it positions, it is not a press).
  - Dead scale/translate transitions in `glass.css`, `ui/glass.css` and `motion.css` are left for NM-B2 (motion).
- **Tests.** `scripts/nm-s2-sweep.test.mjs` 7 tests (cursor, scrollbars, active, hover, idempotence, tree-is-swept, root rules); `webGuard.test.ts` rewritten assertion; baselines lowered (G-01, G-02, G-07, G-18, G-21 html-cursor-default). Proof on parent aa889815f (sources checked out from it): guards + webGuard 42 pass, 6 fail (G-01, G-02, G-07, G-18, G-21, webGuard); sweep test 5 pass, 2 fail. On the fix: guards 27/0, sweep tests 18/0 (S1 and S2), desktop typecheck clean, `pnpm test:scoped --no-e2e` 137 pass, 6 fail (the six of origin/build). uiRatchet fails on `AddressBar.tsx` (1 raw button), from build, not this package.
- **Screenshots.** `shots/NM-S2/after/`: chat-main, settings-general, browser, stage-library, coding-sessions-list, coding-diff, coding-terminal (and coding-session) in glass-light, glass-dark, solid-light and solid-dark (32 files; browser and coding-sessions-list solid-dark came out as part of the run, see manifest.jsonl). Opened: chat-main, settings-general and coding-diff glass-light: overlay scrollers are not drawn at rest (as on macOS), no hover or press fill on rows, layouts unchanged. The first run could not reach coding-diff and coding-terminal because `--only` skipped the session-opening step; rerun with `--only coding-session,coding-diff,coding-terminal --append 1`. settings-keybindings is not a capture id of the tool and was not shot. The hover pass (`--hover`) and a long-page browser capture were not run: cursor and press behaviour are proved by the guards and the sweep test, not by pixels.
- **Spike (legacy scrollers).** Tried once, result in `LIMITS.md` L-06: `-AppleShowScrollBars Always` does not change Chromium's scroller style (width 0 both times), so the legacy style is device-untested.
- **Left out.** (1) B-04 diff bodies clipped at the pane edge still show no scroller at rest; with overlay scrollers it appears on scroll, the clipping is NM-J1's layout item. (2) `title`-less hover and press on `.btn` backgrounds are NM-F1. (3) html `user-select` and the `cursor: auto` opt-in for selectable text are NM-011/NM-B2; until then selectable body text shows the arrow, not the I-beam.

#### NM-S2 Round 2 (2026-12-21, review `reviews/NM-S2-1.md`)

Fix commit on `feat/native-mac-nm-s2` (see `git log -1`); handoff `handoff/NM-S2.md`.

- **Blocking 1, sweep corrupts comments: fixed.** `sweepCss` now copies the lead of each rule (whitespace, whole comments, earlier `;` statements) unchanged: a rewritten rule keeps its comment and its newline; a deleted rule keeps a preceding comment whole on its own line; a plain delete leaves no gap. The CSS tree was regenerated from the parent with a three-way merge (base = round 1 sweep of the parent, theirs = fixed sweep of the parent, mine = HEAD), so the hand edits stayed (0 conflicts, 20 files). `openbot.css:20` is the whole comment again; every parent comment is back except the three that hand edits removed on purpose (two in `motion.css` about the old press `translate`, one in `styles.css` about the thin code scrollbar). Tests (`scripts/nm-s2-sweep.test.mjs`, 9 pass): "comments are kept whole, and rules stay on their own lines" (both reviewer repros, a rewrite, a mixed list, a plain delete, balanced `/* */`, idempotent) and "no CSS file has a comment that opens inside a comment". Failure proof: round 1 script and round 1 CSS tree (`git checkout 13dd93254 -- scripts/nm-s2-sweep.mjs packages/desktop/src/renderer/src`) give 7 pass, 2 fail (both new tests). `--check` of NM-S1 and NM-S2 sweeps: 0 files.
- **Blocking 2, missing shots: captured** under `shots/NM-S2/after/` (stale `_failed/` folders removed; the PR body no longer lists settings-keybindings, which is not a capture id).
  - `760/` and `760-diff/`: 760x480 chat-main, browser, stage-library, coding-session, coding-diff in all four variants. Observation, not this package's: in the 760 coding-diff the Stage's diff panel is drawn over the session's composer (a Codex composer is half covered); layout is NM-S1/NM-J1.
  - `increase-contrast/` (chat-main, settings-general, glass-light and solid-dark) and `reduce-transparency/` (glass-light and glass-dark): borders and fills hold; no scroller or hover regression seen.
  - `wheel-browser/`: a 90-paragraph local page in the browser tab (the capture site's `/pricing`), wheel event sent to the page's own web contents (scrollY 240 of 5178): the macOS overlay scroller is on the page's right edge. This is the NM-012 acceptance.
  - `cursor-probe/` and `cursor-probe-link/` (manifest `cursors`, `--cursor-probe`: a real pointer move, then `getComputedStyle(elementUnderPointer).cursor`): button `default`, sidebar row `default`, browser tab `default`, menu item (context menu on a rail row) `default`, markdown link `pointer`. The link is an `<a href>` injected into a `.md` block, because the seeded transcript has none.
  - Capture tool (outside the repo, `native-mac/tools/capture.mjs`): new flags `--wheel-scroll <selector|site>` and `--cursor-probe`; the capture site's `/pricing` page is now long.
- **Blocking 3, clipped code and diff bodies: B-04 stays in this package and is shown.** `wheel-diff/coding-diff__glass-light.png`: a wheel event over the first hunk scrolled `.cd-patch` right by 120 px (scrollLeft 0 to 120, manifest `wheel`) and the native horizontal overlay scroller is drawn under the hunk; `__solid-dark` the same (60 px). So the diff does show the native scroller when it scrolls. Not shown: the chat code block (`wheel-chat/` scrolled the transcript vertically; the seeded code blocks are not in the first screen), so chat code blocks rest on the same CSS reasoning: `.codeblock pre` is `overflow-x: auto` with the thin-bar override gone. What is still true: nothing at rest says that a line continues; that is how macOS overlay scrollers work and is left as it is.
- **Minor.** The PR body now lists the arrow-over-selectable-text change. The `motion.css` `}}` line is fixed by the regeneration. The dead scale/translate transitions stay for NM-B2. The two card press fills the reviewer found (`.card.interactive:active`, `.app-cell:has(> .app-card:active)`) are pre-existing background changes on a card; decision: they stay until NM-F1 decides card states, because deleting them here would change the Library grid without the NM-F1 design.
- **Checks.** `pnpm test:scoped --no-e2e`: 143 tests, 137 pass, 6 fail, the same six that fail on origin/build (log `nms2-r2-scoped.log`). Build through `build.sh` clean.

#### NM-S2 Round 3 (2026-12-21, review `reviews/NM-S2-2.md`)

No source change: the review's one blocking item is layout at 760x480, which this package does not own. Handoff `handoff/NM-S2.md`.

- **Blocking 1, overlap and clipping at 760x480: decision recorded, hunk shot added.**
  - **Decision (main-session call, made by the round 3 agent under the "decide, don't ask" rule):** NM-S2 does not fix layout. It deletes cursor, scrollbar, hover and press rules; none of the overlapping or clipped elements gets its position or size from a rule it touched (the same overlap is in the NM-S1 parent shots and in `before-min/`). The fixes would be edits to `stage.css`, `composer-shell.css` and the bubble, which NM-J1, NM-H3 and NM-E own and edit after this package in the shared-file order.
  - **Owners, written into those packages as "Carried from NM-S2 review 2":** diff panel over the composer, `Task base` select under the bubble, and the stacked diff layout: NM-J1. Composer placeholder cut: NM-H3. Floating bubble over page content at the right edge (chat, browser, stage-library, diff): NM-E (NM-028).
  - **New observation, also NM-J1's:** in the hunk shot the sticky file header row and the file tree rows draw on top of the hunk text (`--scroll-into` scrolls the Stage panel to the hunk; the header row `src/greet.ts` overlaps the first diff lines, and `src/` and `greet.ts` labels overlap the added lines).
  - The PR body lists all of these under "Known issues at 760x480".
- **New 760 diff shot with a hunk visible, so B-04 is shown at the minimum size:** `shots/NM-S2/after/760-diff-hunk/coding-diff__glass-light.png` and `__solid-dark.png` (plus coding-session and stage-library of the same run). The tool scrolled `.cd-patch` into view (`scrollInto` top 285, bottom 415 of 480), then sent a wheel event over it: `.cd-patch` scrollWidth 465 vs clientWidth 455 (glass-light) and 427 (solid-dark), scrollLeft 0 to 9.5 and 37.5 (manifest `wheel`). The native horizontal overlay scroller is drawn under the hunk (glass-light shot, grey bar at the hunk's foot, y about 818 of 960). In this run the Stage panel sits below the composer and does not cover it, so the overlap in `760-diff/` depends on the Stage's scroll position, which is the layout NM-J1 owns.
- **Capture tool (outside the repo):** new flag `--scroll-into <selector>` in `native-mac/tools/capture.mjs` (records `scrollInto` in the manifest). Command: `node native-mac/tools/capture.mjs --worktree <wt> --port 46137 --site-port 46167 --data-root <nm-capture-*>/data --out shots/NM-S2/after/760-diff-hunk --size 760x480 --variants glass-light,solid-dark --only stage-library,coding-session,coding-diff --scroll-into .cd-patch --wheel-scroll .cd-patch`, through heavy.sh.
- **Minor, left:** the cursor probe's "button" lands on an inner `span.ui-btn-label` (computed cursor is inherited, so `default` holds for the button too); a probe on the `button` element itself is not added. The `*/` inside a CSS string case of the sweep is not present in the tree and is not handled.

#### NM-B2 Round 1 (2026-12-21, no review; the package notes and the NM-B2 section)

Branch `feat/native-mac-nm-b2` (worktree `wt.noindex/nm-b2`), cut from `origin/feat/native-mac-nm-s2` (440fdc509), merged with `origin/feat/native-mac-nm-s1` (15da7dc2a, round 5: S2 did not contain it) and `origin/build` 64e5c75a4.

- **NM-011 selection and drag (done).** `styles.css` next to `html { cursor: default }`: `html { user-select: none }`; `img, a, svg { -webkit-user-drag: none }`; opt-in `[draggable='true'], .selectable img { -webkit-user-drag: element }`; and one `:is(...)` list that selects text with the I-beam: `.transcript, .md, .bubble, .prose, .tool-out, .thinking-body, .subagent-result, input, textarea, [contenteditable], pre, code, .selectable (and children), .ip-pm, .fr-ta, .fr-line, .cm-content, .xterm, .term, .cd-line, .doc-body`. G-21 baseline is empty.
- **NM-014 motion (partly done).** `--spring-bouncy` is now `var(--spring-snappy)`; `--spring` follows; `--dur-spring` 280 to 250 ms; the other four users switched to `--spring-snappy` (G-11 baseline empty; only `avatar.css` still names the token). The idle loops are behind `html[data-ambient]`: `.pb` eyes/idle/look, `.bhm` blink, `.mow-*`, `.rower` eyes and every `st-idle` loop, and `shimmer-text` (the static parts, `opacity: 0` and `.55`, stay outside the gate). New registry setting `appearance.character-motion` (`ambientMotion`, default false, protocol `Settings`, server `settings.ts`, a Switch under Panel animations, `lib/appearance.ts` toggles `data-ambient` and caches it with the other flags). G-12 now counts only infinite animations that are not `spin`, `dl-spin`, `dot-pulse`, `barber` and not under `html[data-ambient]`: 73 to 40 (styles.css 59 to 34).
- **NM-015 spinner, progress, skeleton (partly done).** One spoke spinner: `ui/primitives.css` draws it as a 12-spoke SVG mask with `steps(12)` for `.spinner`, `.ui-spin`, `.plan-spin`, `.bs-spin`, `.btn[aria-busy]::after` and `.sp-ico.run::before`; the old ring rules are deleted (`.sm` stays 12 px for inline status rows, `.lg` is 32; decision: the spec's 16/32 and the existing 12 px rows both stay). New `ui/Progress.tsx` (6 px capsule, `--ctl-accent` fill, `--fill-2` track, tone ok/warn/bad, indeterminate barber-pole, static 40 percent under reduced motion), exported from `ui/index.ts` and `ui.tsx`. Migrated: UploadTray, SetupChecklist, SettingsContext, Usage, DownloadRowView, AddProjectDialog, TranscriberFields, Composer (the old `.progress`, `.dl-bar` and native `<progress>` styles are gone). `.plan-bar-track` is restyled as the same capsule (hatching removed). `Skeleton` and `SkeletonList` keep their API but render nothing for 400 ms and then the spinner (`SPINNER_DELAY_MS`); `.skeleton*` and `.gu-skel` CSS are deleted (GenUi `Skel` uses `.loading-hint`).
- **Tests.** New `D/test/nm-b2.test.ts` (4 tests): root rules, spring alias and users, ambient gating and the setting, no ring spinner or skeleton CSS and the Progress and spinner rules. `native-mac-guards.test.ts`: G-12 allowlist, baselines lowered with `UPDATE_NM_GUARDS=1` (G-11 and G-21 empty, G-12 lower). `docs/ui/REFERENCE.md` regenerated (`pnpm ui:ref`). `i18n/en.json` extracted.
- **Left out, and why.** (1) The three remaining `<progress>`/bar sites with their own look (`ctx-track`/`dp-usage-bar` in CcDetails, `bc-bar` in BotComputer, `cis-bar` in ChromeImportSheet, `gu-bar` in GenUi) are not on `Progress` yet. (2) The 134 `Skeleton` references in about 41 files are not removed (the primitive is neutral now); five places still use a raw `class="skeleton"` that now has no style (PptxViewer, WidgetCard, LibraryCard, QuickLook, FileThumb). (3) The four width/height chevron and card transitions (NM-014 item 3) and the `.dl-ring.spin` indeterminate ring are not converted. (4) The 40 remaining infinite animations are working, waiting and thinking states of the characters, browser strip pulses and the like; they stay on the G-12 ratchet. (5) The capture-tool probes (`--selection-probe`, `--idle-probe`) and the after screenshots (chat-main, settings-general, crew-chat, stage-details, settings-models, onboarding) were not taken: the machine stayed at memory pressure level 2 for the whole round, so heavy.sh would not admit a capture. The next round must do them. (6) Per-file `user-select: none` in the 15 CSS files are left; they are redundant now but harmless.
- **Decisions.** Working, waiting and thinking character animations stay (NM-014 contradiction note: characters still react to real work); only idle loops are gated. `ambientMotion` is a normal appearance setting, not Dev mode.

#### NM-D2 Round 1 (2026-12-21, no review; spec scope)

- **Start point.** Worktree `wt.noindex/nm-d2`, branch `feat/native-mac-nm-d2`, cut from `origin/feat/native-mac-nm-s2` (440fdc509), then merged `origin/feat/native-mac-nm-s1` (clean; S1 already carries build, A2 and D1) and `origin/build` (already up to date). Both sweeps `--check` report 0 files after the change (the S1 sweep rewrote `22px` to `var(--t-22)` in the new `quick.css`; kept).
- **NM-022.** `main/quickWindow.ts` (new, pure) builds the window options: `type: 'panel'` on darwin, `vibrancy: 'popover'`, `roundedCorners`, OS shadow, opaque rounded fallback under Reduce Transparency. Both Liquid Glass modes use it, so `setGlass` no longer rebuilds the window. `quick-entry.ts` drops `app.focus({steal})` and uses `QUICK_ALL_SPACES = { visibleOnFullScreen, skipTransformProcessType }`. `.quick-*` rules left `styles.css`, `glass.css` and `liquid-overlay.css` for `R/quick.css` (imported in `main.tsx`): transparent padding-free card, no border, blur or ring, 22/26 field, `--label-2` placeholder, 28 pt icon-chip Bot button, window starts 60 pt high and follows content. G-25 holds (no border or background on `.kbd` in `quick.css`).
- **NM-023.** `build/Tabs.icon` (solid fill plus the glyph layer cut from `icon.svg` without its plate and shadow); `afterPack.mjs` runs `xcrun actool` (`compileIcon`, no shell, skips with a warning when Xcode is absent); `extendInfo.CFBundleIconName = 'Tabs'`; `icon.icns` kept. Compile check run here: `Assets.car` is written (appIcon.test.ts). **packaged-untested**: no `pnpm package` (owner only), so the grey plate is not verified gone. Dock menu: `dockMenuTemplate` (New Chat, Stop All Agents or Resume, Settings…) set beside `setBadge` in `tray.ts`. Menu-bar item is opt in: new setting `menuBarItem` (default false; protocol, server settings, registry row `general.menu-bar-item`, Settings > General switch, `state.menuBarItem` from `/api/settings`); the Tray is created and destroyed as it changes; item reads 'Quit Tabs'; `setTitle` is gone. Drops: `App.tsx` now `preventDefault`s a file drop nothing took, so it no longer navigates (the old `will-navigate` path handed it to another app); the composer already takes drops anywhere in the window. A file dropped on the Dock icon or sent with Open With (`open-file`, types in `osAttachFile`, up to 25 MB) is read in main and sent as `desktop:attachFiles` (preload `onAttachFiles`); the front `Composer` attaches it. `fileAssociations` gained an `Attachment` row, `rank: 'Alternate'`. About panel unchanged (NM-016 owns it).
- **NM-024.** `logic.ts`: `bannerExtras` (approval banners get Approve and Deny; every banner gets `groupId` = Bot id), `bounceKind` (critical only for approvals; other banners now bounce informational when the window is not focused), `bannerAction` and `wireBannerActions`. `control.answerFromBanner` lists `/api/approvals`, then posts `/resolve` with the card's `actionHash`: the same endpoint and hash check as the card. A card whose text was cut never approves from a banner (Approve opens the app; Deny still works); an approval already answered does nothing. Applies to coding-session approval banners too (`notifyCode`).
- **Tests.** New `src/test/quick-entry.test.ts` (4), `notify.test.ts` (7), `appIcon.test.ts` (3). Proof: with the parent's versions of `logic.ts links.ts quick-entry.ts tray.ts state.ts styles.css glass.css liquid-overlay.css main.tsx electron-builder.config.mjs afterPack.mjs protocol/index.ts` checked out over the commit, the three files fail 5 tests plus a failing module load (`notify.test.ts`); restored and clean.
- **Not done, and why.** (1) Before/after screenshots and the file-drop capture: the machine sat at memory pressure level 2 and heavy.sh queued 13 jobs; no capture was admitted in this round. The next round must take `quick-entry` (glass and solid, light and dark) and `chat-main` after a drop. (2) Live behaviour of the panel (typing works without `steal`; banners and action buttons need a signed app): **device/packaged-untested**. If typing fails in the panel, the fallback is `w.focus()` after `app.focus()` without steal; not needed per the spec's "verify". (3) Failing tests on this branch that are not from NM-D2 (design-qa mode labels, design-tokens composer rule, 4 px grid, durations, focus accent, chat pulses): they read CSS that other packages moved; see handoff.
- **Decisions.** The drop fallback swallows an unhandled file drop silently rather than inventing a second attach path (the composer already handles window-wide drops). `setGlass` stays as an IPC no-op so the preload and renderer contract does not change. `menuBarItem` is a normal setting, not Dev mode.
