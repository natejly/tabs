# Native-Mac audit: typography, colour and material tokens

Date 2026-12-20. Code read at origin/build (`wt.noindex/nm-shots`), renderer root `packages/desktop/src/renderer/src` (written `R/` below). REFERENCE-HIG.md does not exist yet, so macOS numbers are from the HIG, the AppKit/SwiftUI text styles and the system colour catalogue, and are marked "confirm" where I am quoting from memory. The macOS 26 values to confirm against REFERENCE-HIG.md are the window corner radii and the exact dark `windowBackground` value.

Scope searched: every `.css`, `.tsx`, `.ts` under `packages/desktop/src/renderer` (1016 tracked files), plus `main/accent.ts`, `main/frame.ts`, `main/window.ts`, `shared/glassAccent.ts`, `packages/protocol/src/themes.ts` where they feed tokens.

## Summary

| ID | Title | Severity | Effort |
|---|---|---|---|
| T-01 | Inter is the default UI font, not the system font | high | S |
| T-02 | Space Grotesk display face in chrome | medium | S |
| T-03 | Font sizes: two token families, fractional and off-scale literals | medium | M |
| T-04 | Settings and chat sizes (14/16) and line heights off the macOS styles | medium | S |
| T-05 | Weight 600 is everywhere, 700 appears | low | S |
| T-06 | Manual letter-spacing and uppercase | low | S |
| T-07 | Mono stack: undefined `--font-mono`, Mermaid `sans-serif` | low | S |
| T-08 | Surface palette is warm/blue-grey, not macOS neutrals; system colours never read | high | M |
| T-09 | Label colours are three opaque hexes, no quaternary, no alpha | medium | M |
| T-10 | System accent only reaches Liquid Glass; default accent is ink | high | M |
| T-11 | Selection colour is a 7% neutral wash, no key/inactive states | high | M |
| T-12 | Two competing focus rings, indigo, 2px | medium | S |
| T-13 | Links are ink-coloured | medium | S |
| T-14 | Destructive and status colours are off the system set | low | S |
| T-15 | 62 hard-coded colours outside token blocks (full list) | medium | M |
| T-16 | Materials: no tier mapping, overlays are in-page CSS blur | medium | L |
| T-17 | Control borders are 3:1 outlines on every field and button | medium | M |
| T-18 | Hairlines are 1px (407 border declarations), never 0.5px | low | S |
| T-19 | Radius scale and literals vs macOS 26 | medium | M |
| T-20 | Shadows on non-floating elements; pressed button shifts | low | S |
| T-21 | Scrollbars removed globally | high | S |
| T-22 | Dimming by opacity (96 declarations) | low | S |
| T-23 | Contrast check: what passes, what the macOS accent would break | low | S |

23 rows, 5 high.

### T-01 Inter is the default UI font, not the system font
- Evidence:
  - `R/styles.css:113` `--font: 'Inter', -apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI', system-ui, sans-serif`.
  - `R/styles.css:189` `@font-face { font-family: 'Inter' ... inter-latin-wght-normal.woff2 }`.
  - `R/lib/appearance.ts:6-8` `INTER = 'Inter', SYS`, and `FONTS = { system: INTER, inter: SYS, ... }`. The "System" option in Settings (`R/pages/Settings.tsx:223`) renders Inter, and the option labelled Inter renders the real system stack.
  - Body is `font: 400 var(--fs-2)/var(--lh-2) var(--font)` (`R/styles.css:197`), so every control, menu, dialog and row is Inter.
  - Inter's metrics differ from SF Pro (wider x-height, different digits and `1`, no optical-size axis), so a side-by-side with Finder or Settings shows it at once.
- Native target: SF Pro via `-apple-system` / `system-ui`, so Chromium picks SF Text under 20pt and SF Display above, with the system's own tracking (HIG Typography, "Use system fonts"; every first-party app).
- Fix: set `--font: -apple-system, system-ui, 'Helvetica Neue', sans-serif` (SF first; keep Segoe/Roboto only for the Windows build via `html[data-platform]`). Make `FONTS.system` the system stack, rename the legacy `inter` option to "Inter (bundled)" or migrate it to system. Keep the woff2 only if the Inter option stays; otherwise delete `assets/fonts/inter-latin-wght-normal.woff2` and the `@font-face`. Files: `styles.css`, `lib/appearance.ts`, `pages/Settings.tsx`, `packages/protocol` settings enum if the option is removed.
- Severity: high. Effort: S.

### T-02 Space Grotesk display face in chrome
- Evidence: `R/components/editor-fidelity.css:4` (`.ui-dialog:has(#bot-editor) .ui-dialog-head > h2 { font-family: 'Space Grotesk' ... font-size: var(--t-17); line-height: 28px }`), `editor-fidelity.css:18` (`.ed-card-name`), `R/styles.css:114` `--font-display`, `styles.css:190` `@font-face`, `R/components/crewmate/Crewmate.tsx:46` (`fontFamily="'Space Grotesk', system-ui"` on the sleeping "z" glyphs, weight 700). Four files total.
- Native target: titles use the same system face at Title 2 or Headline weight (Notes, Mail inspector, System Settings pane titles). A geometric display face for a dialog title is a web-brand tell.
- Fix: delete `--font-display` and the face, point the two rules at `var(--font)` at 17/600 (Title 2 uses 17 regular or semibold). Crewmate glyph: `system-ui`, weight 600. Files: `editor-fidelity.css`, `styles.css`, `Crewmate.tsx`, delete `space-grotesk-latin-wght-normal.woff2`.
- Severity: medium. Effort: S.

### T-03 Font sizes: two token families, fractional and off-scale literals
- Evidence (every `font-size` in `*.css`, `*.tsx`, `*.ts`, counts of declarations):
  - Token family A (`--fs-*`): `--fs-1` 174, `--fs-0` 77, `--fs-2` 51, `--fs-3` 32, `--fs-4` 6, `--fs-5` 5, `--fs-00` 4. Family B (`--t-*`): `--t-12` 103, `--t-13` 95, `--t-11` 12 (+5 with fallback), `--t-15` 9, `--t-17` 3, `--t-28` 1. Both families exist and mean the same sizes (`R/styles.css:107-109`). `--fs-3` is 15, `--fs-4` 17, `--fs-5` 22, so they alias macOS Title 3/2/1.
  - Literals: `13px` 51, `12px` 45, `11px` 18, `14px` 15, `15px` 14, `17px` 5, `22px` 3, `16px` 3, `20px` 2, plus fractional or odd: `12.5px` 4 (`R/components/stage.css:84,85,103`, `stage.css` web-pop link), `13.5px` (`stage.css:83`), `11.5px` 2 (`stage.css:98`, `R/styles.css:1841`), `10.5px` (`styles.css:2335`), `14.67px` (`styles.css:2876`, spreadsheet grid, intentional), `19px`, `18px` (`stage.css:53`), `9px`, `5px` (`styles.css:300`, file thumbnail), `10px` (`R/widgets/widgets.css:77`), `0.88em`/`0.94em`/`0.92em` on code and `.mono` (`styles.css:244,920,1922`), `calc(var(--t-13) + 1px)` 1.
  - 14px literals: `R/components/addressbar.css:11,19,51`, `R/openbot.css:87`, `stage.css:102`, `styles.css:499,2560,2596`, `R/plugins/pulls/pulls.css:27`.
  - Files with the most px literals: `styles.css` 30, `stage.css` 25, `chromeimport.css` 17, `firstrun.css` 17, `workitem.css` 11, `approval-fidelity.css` 11.
  - Sizes in use, by the macOS style they land on: 11 = Subheadline (OK), 12 = Callout (OK), 13 = Body/Headline (OK), 15 = Title 3 (OK), 17 = Title 2 (OK), 22 = Title 1 (OK), 28 = off (Large Title is 26, `--t-28` used once). Missing 10 (Footnote) and 26. Off-scale: 14, 16, 18, 19, 20, 12.5, 13.5, 11.5, 10.5, 9, 10.
- Native target: only Body 13, Callout 12, Subheadline 11, Footnote 10, Headline 13 semibold, Title 3 15, Title 2 17, Title 1 22, Large Title 26 (HIG Typography, "Specifications for macOS"; confirm against REFERENCE-HIG.md).
- Fix: keep `--t-*` only; make `--fs-*` aliases then codemod `var(--fs-N)` to `--t-N` (mechanical, 400+ sites); replace every literal listed with the nearest style (14 to 13 or 15, 12.5 to 12, 13.5 to 13, 11.5 to 11 or 12, 18/19/20 to 17 or 22, 16 to 15 or 17); add `--t-10` and change `--t-28` to 26. Extend `design-tokens.test.ts` to fail on a `font-size:` literal outside `ui/`. Files: `styles.css`, `stage.css`, `addressbar.css`, `openbot.css`, `pulls.css`, `widgets.css`, plus the test.
- Severity: medium. Effort: M.

### T-04 Settings and chat sizes (14/16) and line heights off the macOS styles
- Evidence:
  - `R/styles.css:127` `--set-sec-title: 16px; --set-row-title: 14px` (Settings is 14 over 16, drawn from T3's metrics); used at `styles.css:1473` and `1483`.
  - Body line height `13/20` (`styles.css:197`, `--lh-2: 20px`), `--lh-1: 18`, `--lh-0: 16`. macOS pairs are 13/16 (Body), 12/15 (Callout), 11/14 (Subheadline), 10/13 (Footnote), 15/20, 17/22, 22/26.
  - Unitless line heights in prose and viewers: 1.3, 1.4, 1.45, 1.5, 1.55, 1.6 (e.g. `styles.css:1756`, `2464`, `499`), and `.md`.
- Native target: System Settings rows use Body (13) for the row title and Callout (12) for the description; pane section titles are Title 3 (15) or headline (13/600). Line height follows the text style table.
- Fix: `--set-row-title: var(--t-13)`, `--set-sec-title: var(--t-15)`; set line-heights to `16/15/14/13/20/22/26` for dense chrome (rows, menus, sidebar, toolbars) and keep the 1.45-1.6 leading for reading content (`.md`, docs) only. Settings keep T3's structure; only the type changes. Files: `styles.css`, `openbot.css`, `stage.css`.
- Severity: medium. Effort: S.

### T-05 Weight 600 is everywhere, 700 appears
- Evidence: `font-weight` declarations in CSS: 600 x130, 500 x112, 400 x32, inherit x6, 700 x3 (`R/components/workitem.css:35` `.wi-ext`, `R/plugins/claude-code/tab/view.css:59,60`), `font-weight: 700` in TSX at `Crewmate.tsx:46` and `plugins/office/SheetEditor.tsx:459` (spreadsheet bold, correct there). 600 is heaviest in `styles.css` 52, `stage.css` 12, `firstrun.css` 7, `widgets.css` 5, `genui.css` 5, `browsertab.css` 5, `workitem.css` 5, `tab.css` 3. `h1..h4` and `strong, b` are 600 (`styles.css:200-201`). REFERENCE says 600 is for titles only.
- Native target: regular 400 for nearly everything; Headline is 13 semibold and used for single titles and selected-row emphasis; menu items, sidebar rows, buttons and field labels are regular (System Settings buttons are regular).
- Fix: audit the 130 declarations; keep 600 on dialog/sheet titles, section headers and list-group titles, drop to 400 on rows, chips, tab labels, buttons (`.btn` is 500 at `styles.css:327`, macOS buttons are 400). Fix the three 700s to 600 or underline. Files: `styles.css`, `stage.css`, `firstrun.css`, `workitem.css`, `view.css`, `widgets.css`, `genui.css`, `browsertab.css`.
- Severity: low. Effort: S.

### T-06 Manual letter-spacing and uppercase
- Evidence: non-zero `letter-spacing`: `R/styles.css:281` (`.lib-fallback b` .04em), `styles.css:288` (`.lib-wave b` .04em), `styles.css:292` (`.lib-badge` .04em), `R/components/workitem.css:35` (`.wi-ext` .02em), `R/plugins/claude-code/tab/view.css:100` (`.tm-group` uppercase + .04em), `R/plugins/devices/SettingsDevices.tsx:138` (`letterSpacing: 4`, pairing code, fine). 14 `letter-spacing: 0` resets (harmless; the system face keeps its own tracking when the value is `normal`, but `0` is redundant). `text-transform` uppercase only at `view.css:100`.
- Native target: SF sets tracking by size; macOS apps do not letter-space labels, and section headers are sentence-case (Settings) or small caps via font features, not tracked uppercase.
- Fix: remove the five tracked rules and the uppercase on `.tm-group`; keep the pairing code. Files: `styles.css`, `workitem.css`, `view.css`.
- Severity: low. Effort: S.

### T-07 Mono stack: undefined `--font-mono`, Mermaid `sans-serif`
- Evidence:
  - `--mono: ui-monospace, 'SF Mono', SFMono-Regular, Menlo, Consolas, monospace` is correct (`R/styles.css:115`).
  - `--font-mono` and `--font-sans` are used 15 times and defined nowhere: `R/widgets/widgets.css:161`, `R/styles.css:1841,2111`, `R/plugins/claude-code/diff.css:77`, `tab/tab.css:43,127,141,165,241`, `R/pages/SettingsShortcuts.tsx:72` (`fontFamily: 'var(--font-mono)'`, an invalid value, so the keybindings JSON editor falls back to Inter). Most others carry a fallback, so only that one is visibly wrong, but the pattern is wrong.
  - `R/components/MermaidBlock.tsx:31` `fontFamily: 'sans-serif'` (Helvetica/Arial fallback inside diagrams). `.mono` and `.md code` use `0.94em`/`0.88em`, which renders SF Mono at fractional sizes (11.4px, 11.4px).
- Native target: SF Mono (`ui-monospace`) at the Body size minus 1 to 2 points (Xcode 12/13, Terminal 11/12), whole pixels.
- Fix: define `--font-mono: var(--mono)` and `--font-sans: var(--font)` once, or replace uses; set Mermaid to `-apple-system, system-ui`; change `0.94em/0.88em` to `var(--t-12)`. Files: `styles.css`, `SettingsShortcuts.tsx`, `MermaidBlock.tsx`, `widgets.css`, `diff.css`, `tab.css`.
- Severity: low. Effort: S.

### T-08 Surface palette is warm/blue-grey, not macOS neutrals; system colours never read
- Evidence:
  - Light tokens (`R/styles.css:136-161`, mirrored in `packages/protocol/src/themes.ts:28`): `--bg #ffffff`, `--surface #f0eee9`, `--surface-2/hover #f3f1ec`, `--border #e4e2dc`, `--border-strong #cfccc4`, frame `#f6f5f2` (`FRAME.light`), `--bg-sunk #edebe6`. These are beige (red channel above blue by 6-12). macOS light is neutral: window background about `#ececec`, control/content `#ffffff`, sidebar translucent grey.
  - Dark tokens (`styles.css:33-42`): `--bg #171717`, `--surface #1e1e1e`, `--surface-2 #252525`, frame `#101010`, stage `#202020`/`#282828`/`#2e2e2e`/`#323232` (`styles.css`, `themes.ts` STAGE; also repeated as fallbacks at `R/components/stage.css:17`). macOS dark window background is about `#1e1e1e`-`#323232` depending on release (confirm), content `#1e1e1e`, controls `#3c3c3c`-ish; Tabs' darkest panel `#171717` sits below any system content colour.
  - `--text #1a1a22` and `--text-2 #44444f`, `--text-3 #5c5c6e` in light are blue-tinted (blue channel +8 to +18); dark `#ececec/#c6c6c6/#a8a8a8` are neutral.
  - Nothing reads the system's own colours: `systemPreferences.getColor` and `nativeTheme` colour queries appear nowhere (`rg getColor` returns 0 hits in `packages/desktop/src`); `main/accent.ts` reads only `AppleAccentColor`. Everything is a static hex per theme, so Dark/Light never match macOS across releases or Increase Contrast.
  - Light surface `#f0eee9` cards on a `#ffffff` panel: no macOS app draws cards on white in a warm grey (Notes and Mail use white content with `rgba(0,0,0,.04-.06)` fills).
- Native target: `NSColor` semantics: `windowBackgroundColor`, `controlBackgroundColor` (content), `underPageBackgroundColor`, `separatorColor`, fills (`quaternarySystemFill` etc.) = neutral greys; they change per OS release and with Increase Contrast. Electron exposes them publicly: `systemPreferences.getColor('window-background' | 'control-background' | 'under-page-background' | 'separator' | 'label' | 'secondary-label' | 'tertiary-label' | 'quaternary-label' | 'selected-content-background' | 'unemphasized-selected-content-background' | 'link' | 'placeholder-text' | 'highlight' | 'find-highlight')`.
- Fix: (1) neutralise light tokens now: `--surface #f5f5f5`, `--surface-2 #f2f2f2`, `--border rgba(0,0,0,.10)`, `--text rgba(0,0,0,.85)`, frame `#ececec`; (2) add `main/systemColors.ts` that, like `main/accent.ts`, sends the `getColor` set on `nativeTheme 'updated'` and focus, and have `lib/appearance.ts` write `--sys-window`, `--sys-content`, `--sys-sep`, `--sys-label*`, `--sys-link`; (3) make `--bg/--surface/--border/--text*` default to those with the hex as fallback when the colour is unavailable (Windows/Linux, Midnight keeps its own). Files: new `main/systemColors.ts`, `main/window.ts`, `shared/`, `lib/appearance.ts`, `styles.css`, `packages/protocol/src/themes.ts`.
- Severity: high. Effort: M.

### T-09 Label colours are three opaque hexes, no quaternary, no alpha
- Evidence: `--text/--text-2/--text-3` only (`R/styles.css:40-42`, `143-145`); no fourth step. Disabled and placeholder reuse `--text-3` (`R/ui/primitives.css:51`), so placeholder, disabled and secondary are the same grey. The rule "Never dim text with opacity" pushes text to opaque hexes, which cannot adapt to a translucent sidebar or glass (the rail forces `--text` to full strength for this reason, `R/glass.css`, `--frame-tint` comments at `styles.css:75`).
- Native target: `labelColor` (about 85% black/white), `secondaryLabelColor` (about 50-55%), `tertiaryLabelColor` (about 25-30%, placeholders and disabled), `quaternaryLabelColor` (about 10%, hairline text on materials). They are alpha, so they work on any material (confirm exact alphas in REFERENCE-HIG.md).
- Fix: define `--label`, `--label-2`, `--label-3`, `--label-4` as alpha colours (from `getColor` once T-08 lands) and alias `--text`, `--text-2`, `--text-3` to them. Use `--label-3` for placeholder and disabled. Files: `styles.css`, `lib/appearance.ts`, `ui/primitives.css`.
- Severity: medium. Effort: M.

### T-10 System accent only reaches Liquid Glass; default accent is ink
- Evidence:
  - `main/accent.ts:8-11` reads `AppleAccentColor`/`getAccentColor` and pushes it, but the only consumer is `--glass-accent` via `shared/glassAccent.ts` (`R/ui/glass.css:11` `--glass-accent: var(--glass-sys-accent, #0b6cdb)`), used for the selected Bot row and the owner bubble. Non-glass mode never sees the system accent.
  - `--accent` is `#ececec` in dark and `#1a1a22` in light (`R/styles.css:43,146`): primary buttons (`R/ui/primitives.css:41`), checked controls, badges and the "accent" in `a {color: var(--accent)}` are white/black ink, not colour. `accent-color: var(--accent)` on range inputs and checkboxes (`styles.css:395,1646,1898`, `R/plugins/genui/genui.css:78`) draws native controls in ink.
  - Fixed blue when graphite or multicolour: `TABS_BLUE #0b6cdb` (`shared/glassAccent.ts:4`), which is not `controlAccentColor` (`#007aff` light, `#0a84ff` dark).
  - `glassAccent()` darkens the system colour until white text reaches 4.5:1 (`glassAccent.ts:24`), so even the glass accent never equals the user's accent.
  - The Settings accent swatches (`packages/protocol/src/themes.ts:9-16`) are AA-darkened hand-picked values (`#0a5ac3`, `#d0b7ff` ...), not system.
- Native target: the default button, selected control, focus ring, checkbox/radio/switch/slider tint and selection use `controlAccentColor` (the System Settings accent, multicolour = system blue); graphite is grey. (HIG Color, "Accent colors"; Electron `systemPreferences.getAccentColor()` and the `accent-color-changed` event.)
- Fix: expose `--accent-sys` for every window mode (not only glass); default `settings.accent` to "system", so `--accent` = system accent, `--accent-fg` computed for text (white, or ink on yellow), default `.ui-btn.primary` and switches/checkboxes/sliders use it; keep ink only as a user-picked "Graphite". Use the real system value for fills and the darkened value only for text on it (button label contrast, see T-23). Files: `main/accent.ts` (send in all modes), `lib/appearance.ts`, `styles.css`, `ui/primitives.css`, `ui/glass.css`, `shared/glassAccent.ts`, `packages/protocol/src/themes.ts`.
- Severity: high. Effort: M.

### T-11 Selection colour is a 7% neutral wash, no key/inactive states
- Evidence:
  - `R/styles.css:211` `::selection { background: var(--accent-soft); color: var(--text); }` where `--accent-soft` is `rgba(255,255,255,.07)` / `rgba(0,0,0,.07)` (`styles.css:47,150`, `lib/appearance.ts:36`). Selected text is almost invisible: 7% over the panel.
  - Selected rows in non-glass: `.doc-list > li.on`, `.ftree-row.on`, `.doc-list > li.selected` (`styles.css:302,308,1092`), `.lib-row[aria-current]` (`styles.css:264`-region) use `--accent-soft` or `--surface-2`. Under glass the selected Bot row is a solid `--glass-accent` fill with white text (`R/liquid-sidebar.css`).
  - Unfocused window: `html.blurred` (`R/App.tsx:83-89`) is set on blur but is used only to pause animations and drop blur (`styles.css:2399`, `R/ui/glass.css:217`, `motion.css:185-199`). No rule changes selection, accent fills or sidebar tints when the window is not key. `rg ':window-inactive|unemphasized'` returns 0.
  - Other `::selection` overrides: `styles.css:1885,2764` also `--accent-soft`.
- Native target: text selection is `selectedTextBackgroundColor` (accent at about 30% in light, 50% in dark) while key, `unemphasizedSelectedTextBackgroundColor` (neutral grey) when not; list selection is `selectedContentBackgroundColor` (solid accent, white text) in a key window and `unemphasizedSelectedContentBackgroundColor` (grey, normal text) when not (HIG Color; AppKit semantic colours).
- Fix: `::selection { background: color-mix(in srgb, var(--accent-sys) 35%, transparent) }`; under `html.blurred` use `rgba(128,128,128,.3)`; add `--sel-bg`/`--sel-fg` and `--sel-bg-inactive` tokens (from `getColor('selected-content-background')` and `('unemphasized-selected-content-background')`), apply to every `.on/.selected/[aria-current]` row, and swap them on `html.blurred`. Files: `styles.css`, `liquid-sidebar.css`, `ui/primitives.css`, `lib/appearance.ts`.
- Severity: high. Effort: M.

### T-12 Two competing focus rings, indigo, 2px
- Evidence: base rule `R/styles.css:212` `:focus-visible { outline: 2px solid var(--text-2); outline-offset: 2px }` (neutral, with comment "accent glow is reserved"), while the primitives use `--ui-focus: var(--info)` (`R/ui/primitives.css:8`), `--info` is `#8d97ff` dark and `#4750c4` light, an indigo that matches no system colour. Glass overlays use `outline: 2px solid var(--info); outline-offset: 1px` (`R/liquid-overlay.css:25,60`). `R/components/stage.css:276` `.pick-hit` also `--info`. Rings are keyboard-only (`:focus-visible`), but text fields show the same 2px ring.
- Native target: `keyboardFocusIndicatorColor`: the accent at about 50% as a soft 3px ring hugging the control (full-keyboard-access focus ring on buttons, search fields, text fields) and drawn on mouse focus for text inputs too.
- Fix: one token `--focus-ring: color-mix(in srgb, var(--accent-sys) 55%, transparent)`, `outline: 3px solid var(--focus-ring); outline-offset: 0`, `border-radius` inherited; remove `--ui-focus` indirection and the base neutral ring; show the ring on mouse focus for text inputs, search fields and select. Files: `styles.css`, `ui/primitives.css`, `liquid-overlay.css`.
- Severity: medium. Effort: S.

### T-13 Links are ink-coloured
- Evidence: `R/styles.css:206` `a { color: var(--accent); text-decoration: none }` (ink), `styles.css:915` `.md a` ink with a 40% underline; 47 `color: var(--accent)` declarations across CSS. Syntax and alert colours use the GitHub palette (`styles.css:936-941` `#4493f8`, `#ab7df8`, `#f47067`, `#96d0ff`...).
- Native target: `linkColor` (`#0068da` light, `#419cff` dark in Sequoia, confirm), underlined on hover in text views; in lists and menus plain labels. (Electron `getColor('link')`.)
- Fix: `--link: var(--sys-link)`; `a`, `.md a` use it; keep `--accent` for controls. Files: `styles.css`.
- Severity: medium. Effort: S.

### T-14 Destructive and status colours are off the system set
- Evidence: `--bad #f57a75` / `#b0242a`, `--ok #4cc38a` / `#13693f`, `--warn #e5a93d` / `#7d5200`, `--info #8d97ff` / `#4750c4` (`styles.css:48-51,151-154`); danger fill `--ui-dng #c4342f` dark, `#b0242a` light, with `#fff` label (`R/ui/primitives.css:9-11,42`); fallbacks `var(--danger, #d23)` (`R/plugins/botcomputer/botcomputer.css:7`), `#c00` (`styles.css:2881`), `#d9534f` and `#2fa36b` and `#888` (`styles.css:2785-2787`, Bootstrap tones), alert palette `#4493f8 #3fb950 #ab7df8 #d29922 #f85149` (`styles.css:936-937`), `.approval-shot .marker` `#ff3b30` (`styles.css:1122`, the system red). Destructive confirm dialogs use a filled red button (REFERENCE "destructive action is a filled red button").
- Native target: `systemRed #ff3b30/#ff453a`, `systemGreen #34c759/#30d158`, `systemOrange #ff9500/#ff9f0a`, `systemYellow #ffcc00/#ffd60a`, `systemBlue #007aff/#0a84ff`, `systemIndigo`. An NSAlert's destructive button is a normal button with the destructive role (red text / red tint), not a solid red slab, except the default-button position when it is the single action.
- Fix: map `--bad/--ok/--warn/--info` to the system colours for fills, dots and icons; keep the darkened variants as `--*-text` only where text needs 4.5:1 on a surface; destructive buttons: neutral fill with `--bad-text` label, red fill only on press. Replace the ad hoc fallbacks. Files: `styles.css`, `ui/primitives.css`, `botcomputer.css`, `packages/protocol/src/themes.ts`.
- Severity: low. Effort: S.

### T-15 62 hard-coded colours outside token blocks (full list)
- Evidence: hex literals in CSS: `styles.css` 108 total, of which 46 are token definitions (lines 1-170) and 62 are not; other files: `ui/glass.css` 5 (3 are `#000` mask stops, `#0b6cdb`, `#ffffff` at 11-12), `ui/primitives.css` 4 (`#c4342f #cc3d38 #ad2b27 #b0242a`, `#fff`), `sessions.css` 4, `toprail.css` 4 (`#000` masks), `stage.css` 4 (`#282828`, `#2e2e2e`, `#323232`, `#fff` x2... `stage.css:17,130`), `quicklook.css` 4 (`#fbf9f4 #000 #7a766b #15121c`), `liquid-overlay.css` 3 (`#000` masks, `#1519` in a comment), `browserstrip.css` 3 (Chrome tab-group palette `--tg-*`, 16 hexes), `botweb.css` 3 (`#fff`), `rail-sites.css` 2 (`#fff`), `chat-fidelity.css` 2 (`#f4c64e`, `#F3F1EC`), `timeline.css` 1 (`#d97757`), `botcomputer.css` 1 (`#d23`), `browsertab.css` 1, `workitem.css` 1 (`#3b45c9`), `approval-fidelity.css` 1 (mask), `composer-shell.css` 1 (mask).
  - In `styles.css` after line 170: `#fbf9f4` (lib thumbs 276-277), `#fff` (pdf page, pptx, docx, xlsx, preview, inspect frame, link icons, app tiles: 18 uses), `#000` (screen frames 1100-1120, masks), `#ff3b30`, GitHub syntax/alert palette (936-941), `--gc-*` calendar palette (1696-1701, 14 hexes), `.term` GitHub dark `#0d1117 #d0d7de #7ee787 #8b949e #ff7b72 #79c0ff #30363d #6e7681` (2283-2291), `#0B0B10` (2618), Google Sheets `#1a73e8` x7 and `#d4d4d4 #c00` (2876-2896), `#2fa36b #d9534f #888` (2785-2787), `#9b7bff #6a3fd1` (`--sec-violet`, 1577-1578).
  - `sessions.css:103-105` Tailwind 22-colour palette (`--pc`), `rail-sites.css:11`, `browserstrip.css:88-89` Chrome palette.
  - TSX: `AvatarParts.tsx` 22 colour literals, `Pebble.tsx` 10, `TermView.tsx` 6, `SheetEditor.tsx` 2, `PptxViewer.tsx` 2, `DocxViewer.tsx` 2, `Crewmate.tsx` 2, and 1 each in `CanvasPoint.tsx`, `ProfilesCard.tsx`, `Usage.tsx`, `Sidebar.tsx`, `ProviderLogo.tsx`, `PinnedSiteIcon.tsx`, `Favicon.tsx` (`hsl(${h} 45% 38%)`, `#fff`), `ChatStatesGallery.tsx`, `CalendarGallery.tsx`, `BotWebHost.tsx`. REFERENCE says "no hex literals outside token definitions".
  - `rgba()` outside token blocks: `styles.css` 44, `ui/glass.css` 42 (token definitions), `stage.css` 4, `liquid-sidebar.css` 2, `liquid-overlay.css` 2, `quicklook.css` 2, `botweb.css` 2, and one each in `widgets.css`, `view.css`, `tab.css`, `details.css`, `liquid-chat.css`, `rail-sites.css`, `pinnedworkspace.css`.
- Native target: UI chrome uses semantic system colours only; document pages (white paper in Pages/Preview), terminal themes and brand icons may be literal.
- Fix: keep document-paper `#fff`, terminals, brand marks and Chrome-faithful tab-group colours as named tokens (`--paper`, `--term-*`, `--tg-*`); convert the rest (`#282828/#2e2e2e/#323232` stage fallbacks, `#f4c64e` needs-you amber, `#d23/#c00/#d9534f/#2fa36b/#888`, `#0B0B10`, `#3b45c9`, `#fbf9f4`, `#7a766b`, `#15121c`, alert palette) to tokens from T-08/T-14. Add an ESLint/test check that fails on `#hex` outside `:root`/theme blocks. Files: every listed.
- Severity: medium. Effort: M.

### T-16 Materials: no tier mapping, overlays are in-page CSS blur
- Evidence:
  - Native vibrancy is only on the window: `main/frame.ts:40` `vibrancyMaterial = dark ? 'sidebar' : 'popover'` (`main/window.ts:100,115`), one material for the whole frame.
  - G1 tokens: `--material-sidebar` (alpha tint `rgb(22 22 30 / .30..)` over native vibrancy, blur 0), `--material-chrome` (blur 20px, sat 1.6), `--material-control` (white alpha, blur 0), `--material-overlay` (blur 28px, sat 1.8) (`R/ui/glass.css:30-45`, REFERENCE "Materials"). Light: `rgb(246 246 248 / ...)`. Custom hex-ish tints (`22 22 30`, `246 246 248`, `37 37 37`) not tied to a system material.
  - Menus, popovers, dialogs, palette, toasts are DOM `div`s inside the window (`.g-surface`, `R/liquid-overlay.css`), so `backdrop-filter` blurs only the app's own content, never the desktop, and the menu is clipped to the window frame. A native NSMenu/popover samples the desktop and can leave the window.
  - Budget is "at most 3 blur layers"; sidebar, sidebar search, rows, header, composer, omnibox, toasts are flat (REFERENCE "Blur budget"); there is no `visualEffectState` fallback for inactive windows beyond `html.blurred` dropping blur (`ui/glass.css:217`), which instead should dim like native (inactive windows lose vibrancy colour, not blur).
- Native target: NSVisualEffectView materials by role: `sidebar` (sidebar), `headerView`/`titlebar` (toolbar), `menu`, `popover`, `sheet`/`windowBackground` (sheets), `hudWindow`, `toolTip`, `underWindowBackground`, with blending `behindWindow` for the frame and `withinWindow` for in-window bars (Apple Materials HIG: ultraThin, thin, regular, thick, ultraThick). Electron public API: `BrowserWindow.setVibrancy('sidebar'|'menu'|'popover'|'sheet'|'hud'|'header'|'titlebar'|'under-window'|'tooltip'...)`, plus `Menu.popup` for real menus and a child `BrowserWindow` with its own vibrancy for popovers.
- Fix: (1) write the tier table (role to material to CSS token) in REFERENCE and give each `--material-*` its system name (`--material-regular`, `--material-thick`...); (2) use the native `Menu` for context menus and the app menu (see the menus lens) and a frameless child `BrowserWindow` with `vibrancy: 'popover'`/`'menu'` for popovers and the palette so they sample the desktop and may leave the window; (3) on blur keep fills, drop saturation (mirror `followWindow`); (4) light sidebar material should be `'sidebar'` too, today light uses `'popover'` to avoid an opaque wash (`frame.ts:39` comment), which is the wrong material for a sidebar. Files: `main/frame.ts`, `main/window.ts`, `ui/glass.css`, `liquid-*.css`, `docs/ui/REFERENCE.md`.
- Severity: medium. Effort: L.

### T-17 Control borders are 3:1 outlines on every field and button
- Evidence: `--control-border #727272` dark, `#838388` light, derived per theme to reach 3.05:1 (`packages/protocol/src/themes.ts` `controlBorder`, `R/styles.css:39,142`). `.btn` has `border: 1px solid var(--control-border)` (`styles.css:326`), inputs `.input/.select/.textarea` too (`styles.css:352`), `--border-strong #3d3d3d/#cfccc4` on secondary buttons, kbd, chips (`ui/primitives.css:41,59`). Dark panel background `#171717` to `#727272` outline is 3.73:1, a white rim on every control.
- Native target: buttons and fields have no 3:1 outline: bordered buttons are a filled rounded rect with a faint `rgba(0,0,0,.15)` bezel and a soft shadow (light) or a lighter fill (dark); text fields are a white (or `#ffffff1a` dark) fill with a hairline bezel and a 3px focus ring when active; separators use `separatorColor` (about 10% black / 15% white).
- Fix: replace the outline with a fill (`--fill-control`) plus `0 0 0 .5px var(--sys-sep)` bezel; keep a 3:1 outline only under `@media (prefers-contrast: more)` (that is also what macOS does with Increase Contrast). Files: `styles.css`, `ui/primitives.css`, `lib/appearance.ts`, `themes.ts`.
- Severity: medium. Effort: M.

### T-18 Hairlines are 1px (407 border declarations), never 0.5px
- Evidence: 407 CSS declarations of the form `border...: 1px ...`; `rg '0\.5px|min-resolution|-webkit-min-device'` finds no hairline rule (the 0.5px hits are `translateY(0.5px)` press nudge `styles.css:331` and two gradient stops in `toprail.css:75-76`). Settings rows use a 1px `::before` bar (`R/openbot.css:54`).
- Native target: AppKit separators are one device pixel: 0.5pt on Retina, `separatorColor` fill (about 10% black / 15% white).
- Fix: add `--hairline: 1px` and `@media (min-resolution: 2dppx) { :root { --hairline: 0.5px } }`, replace the 1px in `border`, `::before` bars and `box-shadow: 0 0 0 1px` rings with it. (Chromium renders 0.5px borders on 2x displays; verify on the device before codemod.) Files: `styles.css` and the 40+ CSS files with `1px`.
- Severity: low. Effort: S.

### T-19 Radius scale and literals vs macOS 26
- Evidence:
  - Tokens: `--radius-sm 8, --radius-md 12, --radius-lg/xl/panel/bubble 16, --radius-icon 6, --radius-full 999` (`styles.css:77-87`). Glass: `--gr-1 6, --gr-2 8, --gr-3 10 (window radius, selected row), --gr-4 14, --gr-5 20, --gr-bubble 18` (`R/ui/glass.css:13-19`). REFERENCE: controls radius 8, "No pill buttons or pill inputs" (except Liquid Glass capsules).
  - Literal `border-radius` counts in CSS: 8px 37, 4px 24, 12px 18, 16px 11, 14px 7, 999px 6, 3px 5, 1px 5, 10px 4, 7px 3, 6px 3, 2px 3, 18px 3, 9px 2, 5px 1, 13px 1. Off-scale: 3, 5, 7, 9, 13, 14 (`R/styles.css:2572,2593,2618`, `stage.css:78`).
  - `--gr-3` (10) is documented as the window radius, but macOS 26 windows with toolbars are rounder (about 16-26pt, confirm in REFERENCE-HIG.md); the inset panel is 16 (`--radius-panel`), derived from nothing.
  - Sharp radii on controls outside glass: kbd and checkbox 4 (`ui/primitives.css:59`), table and thumbnails 2-3.
- Native target: macOS 26 is concentric: control corner = container corner minus the inset; push buttons, search fields, segmented controls, sliders and switches are capsules (full radius) at regular size, small 5-6pt rounded rects only on mini sizes; sidebars, panels and sheets use large continuous corners tied to the window (HIG Layout "Concentric shapes"; confirm numbers).
- Fix: define radii as a function of `--window-r` (e.g. 16 on toolbar windows); `--radius-control` capsule when the control height is 28-32 (all `.ui-btn`, inputs, selects, segmented, search) in both modes, 6 for small; `--radius-card = window-r - inset`; remove 3, 5, 7, 9, 13, 14 (round up/down to the scale); move REFERENCE's "no pill" rule behind the glass-off variant only if the owner wants that look (the Native Mac decision says controls are native-sized). Files: `styles.css`, `ui/primitives.css`, `ui/glass.css`, `stage.css`, `docs/ui/REFERENCE.md`.
- Severity: medium. Effort: M.

### T-20 Shadows on non-floating elements; pressed button shifts
- Evidence: `box-shadow` with a visible value in about 20 CSS files (top: `styles.css` 78, `glass.css` 21, `stage.css` 13, `liquid-overlay.css` 12, `ui/glass.css` 7, `ui/primitives.css` 6, `browserstrip.css` 6, `openbot.css` 5, `editor-fidelity.css` 5); 22 `0 Npx Npx rgba(...)` offset shadows; `--shadow-2: 0 12px 40px rgba(0,0,0,.5)` used 20 times; `--tab-shadow`, `--tab-highlight` on browser tabs; glass controls carry `--glass-shadow` and `--glass-shadow-pop` (`ui/glass.css`). `.btn:active { transform: translateY(0.5px) }` (`styles.css:331`).
- Native target: shadows on windows, menus, popovers, sheets and floating Liquid Glass bars; list rows, cards, toolbar buttons and tabs are flat. Buttons darken on press; they never move.
- Fix: limit `--shadow-2` and `--glass-shadow-pop` to `[role=menu]`, popover, dialog, toast; drop shadows on cards, tab strips, chips and composer; remove the `translateY`. Files: `styles.css`, `glass.css`, `stage.css`, `browserstrip.css`, `openbot.css`, `editor-fidelity.css`.
- Severity: low. Effort: S.

### T-21 Scrollbars removed globally
- Evidence: `R/styles.css:215-216` `* { scrollbar-width: none }` and `::-webkit-scrollbar { display: none; width: 0; height: 0 }`; reinforced in `rail-sites.css:18`, `browserstrip.css:4`, `toprail.css:37`.
- Native target: macOS overlay scrollers appear as a thin rounded bar while scrolling or when a trackpad is dragged, and a legacy track with a mouse (System Settings "Show scroll bars"). Nothing scrolls without feedback.
- Fix: delete the global rule, style `::-webkit-scrollbar` as an overlay thumb (8px, `rgba(0,0,0,.35)` / `rgba(255,255,255,.4)`, radius 4, transparent track, `-webkit-scrollbar-thumb:hover` wider), fade in on scroll via a `data-scrolling` attribute; keep `none` only on horizontal tab strips with edge fades. The tokens `--scroll-thumb` (`styles.css:67-68`) already exist and are unused for this. Files: `styles.css`, `lib/` scroll helper.
- Severity: high. Effort: S.

### T-22 Dimming by opacity (96 declarations)
- Evidence: 96 CSS `opacity: .N` declarations that dim content, e.g. `R/widgets/widgets.css:130` (`.wg-attach` .8), `widgets.css:137` (`.imsg-greyed` .55), `R/components/workitem.css:33` (.75), `workitem.css:49` (.4 disabled), `R/components/addressbar.css:34` (.35 disabled nav), `styles.css:2574` (`.thread-chip-n` .8), `styles.css:2942` (.35). This contradicts the REFERENCE rule ("Never dim text with opacity") and mixes with `--text-3`.
- Native target: disabled controls use `disabledControlTextColor` (about 25% label) and a dimmed fill; secondary text uses the label hierarchy (T-09).
- Fix: replace with `--label-3` / `--label-4` and `--fill-disabled`; enforce in `design-tokens.test.ts`. Files: the listed CSS files plus the rest of the 96.
- Severity: low. Effort: S.

### T-23 Contrast check: what passes, what the macOS accent would break
- Evidence (computed, WCAG relative luminance): dark `--text-3 #a8a8a8` on `#171717` 7.54:1, on `#252525` 6.45:1; light `--text-3 #5c5c6e` on `#f0eee9` 5.64:1, on frame `#f6f5f2` 6.00:1; Midnight text-3 `#939393` on `#141414` 6.00:1; light `--warn #7d5200` on `#f0eee9` 5.88:1; white on `--glass-accent #0b6cdb` 5.02:1; ink on dark accent `#171717/#ececec` 15.18:1. By contrast white on system blue `#007aff` is 4.02:1 and on `#0a84ff` 3.65:1 (fails 4.5:1 for 13px text). Control outlines `#727272` on `#171717` 3.73:1. Glass over vibrancy is covered by `--frame-tint` notes in `styles.css:75,149`.
- Native target: macOS ships the system accent with white 13px text at about 4.0:1 on its default buttons; HIG recommends 4.5:1 for text.
- Fix: keep the darkening for text and small labels only (T-10 plan); use the pure system accent for fills, rings, selection and large (13/600 or 15+) button labels, accepting the platform's own 4.0:1, or auto-pick ink text on light accents (yellow). Add the 4.5:1 check to `themes.test.ts` for any `--*-text` token. Files: `shared/glassAccent.ts`, `lib/appearance.ts`, `themes.test.ts`.
- Severity: low. Effort: S.

## What already matches
- `--mono` stack starts with `ui-monospace`, `SF Mono` (T-07 only for undefined aliases).
- `-webkit-font-smoothing: antialiased` (`styles.css:198`) matches macOS grayscale text on Retina; `text-rendering: optimizeLegibility` is redundant but harmless.
- Whole-pixel size scale 11/12/13/15/17/22 lines up with Subheadline, Callout, Body, Title 3, Title 2, Title 1.
- `nativeTheme.themeSource` follows the chosen theme (`main/ipc.ts:121`) and `color-scheme` is set per theme, so form controls and scrollbars render in the right appearance.
- Reduce Transparency and Increase Contrast fall back to solid fills (`ui/glass.css:198-217`).
