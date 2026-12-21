# Liquid Glass build spec (package G1)

Written 2026-12-19 against origin/build fcaede318 (read-only checkout `wt-graph`). Binding inputs: `audit-1219/DECISIONS.md` section "Glass (package G1)" and "QA skip". Reference: `audit-1219/design/imessage-ref.webp`. Four builders implement from this file; G1b, G1c and G1d use only what G1a ships.

Paths: `D` = `packages/desktop/src`, `R` = `D/renderer/src`, `M` = `D/main`, `T` = `D/test`, `P` = `packages/protocol/src`, `S` = `packages/server/src`. All "px" in CSS below are CSS px, which equal points (the app runs at 1x CSS, the display at 2x).

## 0. Rules that hold for every package

1. **Off means untouched.** Every glass rule lives in a NEW stylesheet and every selector starts with `html.glass`. Existing stylesheets (`styles.css`, `glass.css`, `openbot.css`, `chat-fidelity.css`, ...) get no edits except the ones this spec names (a handful of one-line `display`/token overrides are NOT allowed there: put them in the new files). TSX that only exists in glass mode (Bot rows, the search capsule) renders only when `useGlass()` is true. With the switch off the DOM, CSS and computed styles equal today's.
2. **New files** (imported in `R/main.tsx` after `./openbot.css`, in this order): `R/ui/glass.css` (G1a), `R/liquid-sidebar.css` (G1b), `R/liquid-chat.css` (G1c), `R/liquid-overlay.css` (G1d). Each package edits only its own file plus the TSX it names. G1a creates all four (the last three empty with a header comment) so imports never conflict.
3. **No new class ending in `-pop` or `-menu`** (`T/uiRatchet.test.ts` freezes those). Primitives are `.g-*` and live under `R/ui/` (the ratchet skips `ui/`).
4. **Blur budget**: at most 3 CSS blur layers on screen at once, none animating at idle (section 5.2). Everything else is flat fill + rim + sheen.
5. **No SVG refraction, no gradients on content.** Gradients exist only in the rim, sheen and scroll-edge masks, all defined in `R/ui/glass.css`.
6. Colours in new CSS come from tokens in section 3, never hex literals, except the token definitions themselves.

## 1. Measurements from the reference

Method: `sips` converted the WebP to PNG; a stdlib-only Python PNG decoder sampled rows and columns. Image 2000x1253 px, dark mode, macOS 27 Messages, wallpaper behind a translucent sidebar.

**Scale correction (important).** The brief says "2x capture, points = pixels / 2". That does not hold for this file. Half-pixel values give a 5.5 pt cap height, a 22 pt avatar and 8 pt traffic lights, which no Mac renders. Two independent checks agree on **1.157 px per pt** (= 2000 px over a 1728 pt wide screen, i.e. a near-full-screen window on a 16" MacBook default scaling, downsampled):
- traffic-light diameter 16 px / 1.157 = 13.8 pt (native 14, `TRAFFIC_BUTTON` in `M/frame.ts`);
- traffic-light centre y 23 px / 1.157 = 19.9 pt (Tabs' `TOP_RAIL_CENTRE` is 20).
So `pt = px / 1.157`. Both columns are listed; **builders use the "Build (pt)" column**, rounded to whole points (the type and spacing tests want whole numbers).

### 1.1 Geometry

| Element | Measured px | Measured pt (/1.157) | Build (pt) | Note |
|---|---|---|---|---|
| Window corner radius | 10 (arc through (0,1244), (3,1248), (7,1251)) | 8.6 | 10 | The OS draws the real window corner. 10 is the scale base `--gr-3` (section 3.4). |
| Sidebar width | 352 (seam at x 352 to 353) | 304 | 304; 264 below 1100 px window width | Edge to edge, full height, no divider line. A 2 px darker seam (`#1c1d21` on `#1e1e1e`) is the content's own shadow: use `box-shadow: -1px 0 0 rgb(0 0 0 / .10)` on the content side only. |
| Traffic-light inset | left edge x 18, centre y 23, pitch 25.5 | 15.6 / 19.9 / 22 | keep native (`TRAFFIC_INSET` 14, `TRAFFIC_Y`, window row 40) | Already matches Tabs; do not touch `M/frame.ts`. |
| Sidebar round button (top right) | 40 x 40, x 304-344, y 3-43 | 34.6 | 35 | Right inset 8 px = 7 pt, centre y = row centre 20. |
| Search capsule | height 41.5 (y 62-103), x 6-345, radius full | 35.9 | height 36, inset 6 each side, top 54, radius 999 | Gap to first row 9 px = 8 pt. |
| Search icon / text | icon x 22-34 (12 px), text x 45, cap 10 px | icon 11, text 13 pt | icon 14 at inset 12, text 13/16, placeholder `--text-3` | |
| Selected row | x 8-342, y 112-202 (90 px), radius ~11 px | inset 7 left / 9 right, 78 tall, radius 9.5 | inset 8 both sides, 78 tall, radius 10 (`--gr-3`) | Fill `#0091ff` (the default macOS 27 blue). |
| Row pitch | 89.6 px (separators at y 291, 470, 560, 649, ...) | 77.4 | 78 | One row height for 1-line and 2-line previews; a 3-line block (name + 2 preview lines) fits. |
| Avatar | 45 px (x 28-73) | 38.9 | 38 circle | Text column starts x 80 px = 69 pt, so avatar left inset 24, gap 6. |
| Name | cap 11 px, "Mother" 48 px wide, white | 13 pt, weight 600 | 13/16, 600 | Top of text block 21 px (18 pt) below the row top: top aligned, not centred. |
| Preview | 12 px tall line, pitch 17 px | 12 pt | 12/15, 400, 2 lines max | Measured colour `#72727d` = white 35%, which fails 4.5:1; build uses `--text-2` (section 3). |
| Time | cap 9 px, right edge x 329 | 11 pt | 11/16, 400, right inset 19 | |
| Initials avatar | cap 14 px | 12.4 pt cap, about 17 pt font | 17/600 white | For avatars without a Crewmate image. Tabs uses its Crewmate shapes; the circle clip is what changes. |
| Separator | 1 px tall, colour `#3d3e49` on `#252531` (white 11%), x 80 to 328 | starts 69, ends 20.7 from the edge | 1 px, `--glass-sep`, left 69, right 21 (from sidebar edges) | Hidden on the selected row and the row above it. |
| Top bar capsule ("To:") | y 3-43 = 40 px, x 363-1993 | 34.6 tall, top inset 2.6, left 8.6 from the content edge, right 5 | height 35, top 3 (centre on the window row, y 20.5), horizontal inset 8, radius 999 | |
| Top bar round "+" | 34 px | 29.4 | 30 | Sits inside the bar, right inset 4. |
| Composer capsule | y 1206-1240 = 35 px, x 410-1944, radius full | 30.2 | min height 30, radius 15 (full at one line) | |
| Composer round buttons | 34 px (+ at x 366-399, emoji at x 1956-1989) | 29.4 | 30 | Gap to capsule 10 pt both sides. |
| Composer insets | bottom 12 px, left 13 px, right 10 px | 10.4 / 11.2 / 8.6 | bottom 10, left and right 10 | |
| Content background | `#1e1e1e` | | Tabs keeps `--bg` (`#171717` dark); content stays solid and on theme | |
| Sidebar background | `#252531` over a blue-black wallpaper (native vibrancy + tint) | | Section 3.2 | |

### 1.2 Colours and rims (dark, sampled)

| Quantity | Sample | Derived |
|---|---|---|
| Control fill, on content | `#3d3d3d` on `#1e1e1e` | white 13.8% |
| Control fill, on sidebar | `#404252` on `#252531` | white 12.5% |
| Selected fill | `#0091ff` | white text contrast 3.23:1 (fails; Apple ships it anyway) |
| Rim, top edge | composer `#6f6f6f` on `#1e1e1e` (white 36%), top bar `#5c5c5c` (28%), search `#606173` on `#252531` (27%), round button `#5f6170` (27%) | about 30% average, 1 device px |
| Rim, bottom edge | composer `#6a6a6a` (35%), top bar `#5b5b5b` (28%), round button `#616372` (27%); search bottom `#50709a` (bluish: it reflects the blue row under it, saturate does this for free) | about 28% |
| Rim, left/right edges | none: x 363 is `#3e3e3e`, the fill itself | the rim is bright only along top and bottom |
| Outer keyline | 1 px outside the sides: `#101010` next to `#1e1e1e`, `#1a1a28` next to `#252531` | black 30-47% |
| Inner sheen | composer column x 1200, top to bottom: rim `#6f`, `#4d`, `#45`, `#41`, `#3f`, `#3e`, `#3d`, `#3b` (centre, dips 2 below fill), `#3d`, `#40`, `#45`, `#50`, rim `#6a` | edge glow about +16 (top) and +19 (bottom) over 3 px fading in, centre about 1% black |
| Separator | `#3d3e49` | white 11% |
| Text | name `#ffffff`, preview `#72727d`, time `#73737f`, search placeholder about `#8d95a9`, "To:" `#818181` | secondary text in the reference is white 35% |

Two deviations from the reference are deliberate: (1) the reference's bottom rim is as strong as the top; DECISIONS asks for a faint lower edge, so the bottom is set to 70% of the top (tunable in one token); (2) secondary text is raised from 35% to a token that passes 4.5:1.

## 2. The option

### 2.1 Settings keys, defaults, validation

| Key | Type | Default | Validation |
|---|---|---|---|
| `liquidGlass` | boolean | `true` | `z.boolean()`; migration: `s.liquidGlass !== false` |
| `glassOpacity` | integer | `80` | `z.number().int().min(40).max(100)`; migration: `clamp(Math.round(Number(s.glassOpacity) || 80), 40, 100)` |

Files:
- `P/index.ts`: add to `Settings` (next to `theme`, line ~179, with a doc comment) and to `DEFAULT_SETTINGS` (line ~466: `liquidGlass: true, glassOpacity: 80`).
- `S/settings.ts`: zod schema next to `stageSide` (line ~65) and the load-time normaliser next to `stageSide` (line ~287). Out-of-range or non-numeric values are clamped, never rejected on read.
- `P/settings-registry.ts`: two entries after `appearance.theme` (line 77): `e('appearance.liquid-glass', 'Liquid Glass', 'general', { key: 'liquidGlass', kw: ['glass', 'frosted', 'transparent', 'blur', 'vibrancy', 'translucent', 'messages'] })` and `e('appearance.glass-opacity', 'Glass opacity', 'general', { key: 'glassOpacity', cond: true, kw: ['transparency', 'opacity', 'frosted', 'glass'] })`. `cond: true` because the slider only exists while the switch is on. S1b moves both with the theme select to the Appearance page; ids and labels stay.
- `R/pages/Settings.tsx`, `Appearance()` (line 180): directly under the Theme row (line 188-190) add `<SettingRow setting="appearance.liquid-glass" label="Liquid Glass" desc="Frosted, reflective surfaces like Messages on macOS 27.">` with a `Switch`, then, only while `settings.liquidGlass`, `<SettingRow setting="appearance.glass-opacity" label="Glass opacity">` with a plain `<input type="range" min="40" max="100" step="5">` (there is no Slider primitive in `R/ui`; reuse the range styling already in `styles.css`) and the number shown at its right. Each `SettingRow` stays on ONE source line carrying the registry label (`T/settingsRegistry.test.ts:40-50`). Both save through the existing `save({...})` partial PATCH. Labels are sentence case.
- iOS and the browser extension ignore both keys (`ios` flag unset).

### 2.2 How the renderer applies it

One class on `<html>`, one CSS variable, nothing else, and nothing at all while off.

`R/lib/appearance.ts`: add a separate exported `glassVars(s: Pick<Settings,'liquidGlass'|'glassOpacity'>): { on: boolean; vars: Record<string,string> }` and apply it from `applyLook` after `paint(...)`:
```ts
root.classList.toggle('glass', on)
// on:  --glass-p: <40..100> (unitless)   off: removeProperty('--glass-p')
```
It must NOT go through `appearanceVars`, because `T/appearance.test.ts:8` pins "defaults emit the theme tokens and nothing else". `applyLook`'s `Look` type gains the two keys; the localStorage cache `boathouse.look` stores `{ attrs, vars, glass: { on, p } }` and `prepaint()` replays it, so the first paint already has `html.glass` and `--glass-p` (no flash). `R/context.tsx:288` already re-runs `applyLook(settings)`: add `settings.liquidGlass, settings.glassOpacity` to the effect's dependency list (line ~289). `QuickEntry.tsx:32` calls `applyLook(l)` with fetched settings, so the quick window gets the class too.

Derived variable, defined once in `R/ui/glass.css`: `html.glass { --glass-k: calc(var(--glass-p, 80) / 80); }` (1 at the default). Every translucent fill is `rgb(r g b / calc(var(--glass-k) * base))`; alpha above 1 clamps, so no `min()` is needed.

`R/lib/glass.ts` (G1a, new): `export function useGlass(): boolean` using `useSyncExternalStore` over a `MutationObserver` on `documentElement` class changes, plus `export const isGlass = () => document.documentElement.classList.contains('glass')`. TSX that renders glass-only DOM gates on `useGlass()`.

Also two more html classes, owned by G1a and set from `R/main.tsx` / `R/lib/glass.ts`:
- `vibrant` (exists today, macOS only): native vibrancy is on. Under glass it is also what makes `html, body, #root` transparent.
- `glass-solid`: set when vibrancy is off for any reason (Reduce Transparency live, non-macOS). CSS treats `html.glass.glass-solid` like the Reduce Transparency media query (section 2.5).

### 2.3 Main process: vibrancy and the tint

The tint over the vibrancy is painted by the renderer (a translucent fill on the sidebar, section 3.2); main only decides whether vibrancy exists and which material. This keeps one tint code path for macOS, Windows and Linux.

`M/window.ts` (lines 84-107):
1. Replace the deprecated `systemPreferences.accessibilityDisplayShouldReduceTransparency` with `nativeTheme.prefersReducedTransparency`.
2. `wantVibrancy()` stays `darwin && !prefersReducedTransparency`, but `createWindow` no longer freezes it into a `const vibrant`: make it a `let`, recompute in `syncVibrancy()`.
3. New `syncVibrancy(win)`: `const want = wantVibrancy(); win.setVibrancy(want ? vibrancyMaterial(nativeTheme.shouldUseDarkColors) : null); win.setBackgroundColor(want ? '#00000000' : windowBg()); win.webContents.send('desktop:a11y', { vibrancy: want, highContrast: nativeTheme.shouldUseHighContrastColors })`. Called from the existing `nativeTheme.on('updated')` handler (`sync`, line 102), on `win.on('focus')`, and from the IPC below.
4. New IPC `desktop:a11yChanged` (add to `M/ipc.ts` next to `desktop:setTheme`, line 109, and to the preload bridge `D/preload/index.ts`): the renderer posts it from `matchMedia('(prefers-reduced-transparency: reduce)')` and `matchMedia('(prefers-contrast: more)')` `change` events; main calls `syncVibrancy`. Reason: Electron lists `shouldUseDarkColors`, `shouldUseHighContrastColors` and `shouldUseInvertedColorScheme` as the triggers of `nativeTheme 'updated'`; `prefersReducedTransparency` is not listed, so the page's media-query event is the dependable live signal and `focus` is the backstop. Verify on a real toggle when QA resumes.
5. The renderer handles `desktop:a11y` in `R/main.tsx`: `classList.toggle('vibrant', msg.vibrancy)` and `classList.toggle('glass-solid', !msg.vibrancy)` (today `vibrant` is set once at startup, which is why a live toggle needs this).
6. Materials stay `vibrancyMaterial()` (`M/frame.ts:36`): dark and midnight `sidebar`, light `popover`. `T/glassFrame.test.ts:22-23` keeps passing. `visualEffectState` stays `followWindow` (flat when the window is inactive, which is the cheap idle state); never `active` outside E2E.

**Quick entry** (`M/quick-entry.ts:23`): when glass is on, build the window as a rounded native-vibrancy panel instead of a transparent one:
`{ frame: false, transparent: false, roundedCorners: true, hasShadow: true, backgroundColor: '#00000000', vibrancy: 'popover', visualEffectState: 'active', webPreferences: { ...webPreferences(), additionalArguments: ['--boathouse-vibrancy'] } }` (so the page gets `html.vibrant`, transparent body). With the option off, keep today's options exactly. `createQuickEntry` gets a `glass: () => boolean` parameter; a new IPC `desktop:setGlass(on)` (fired by `R/context.tsx` next to `setTheme`, same effect, same allow-list entries `QUICK_CHANNELS` not needed) makes main call `quick.reset()` which `destroy()`s the cached window so the next `ensure()` builds the right variant. The renderer's `.quick-card` loses its own radius, margin and CSS blur under glass (section 5.4). The window height equals the card height (no shadow margin): update `H` handling in `resize()` so the reported content height is used as is while glass is on.

**Meetings overlay** (`M/overlay.ts:35-38`) already has `vibrancy: 'under-window'` and stays unchanged.

**Windows and Linux**: no vibrancy (`wantVibrancy` is false), so `html` has no `vibrant`, and glass sets `glass-solid`. The same tokens apply with `--glass-boost: .10` added to every fill alpha (about 10 points more opaque) and the sidebar painted as the solid frame colour (`--glass-rail-bg`), because there is nothing behind the window to show. CSS blur and rims still work (Chromium), so overlays and strips look the same. Windows 11 `backgroundMaterial` is out of scope.

### 2.4 Accent colour

The selected Bot row and the owner bubble share two variables, `--glass-accent` and `--glass-on-accent`.

New pure module `D/shared/glassAccent.ts` (shared by main and renderer, unit-tested in `T/glassAccent.test.ts`):
```ts
export const TABS_BLUE = '#0b6cdb'            // white text 5.0:1
export function glassAccent(hex: string | null): { fill: string; fg: '#ffffff' }
// hex null, or saturation < 0.12 (graphite), or not parseable  -> TABS_BLUE
// otherwise: convert to HSL, subtract 0.5% lightness per step until contrast(#ffffff, fill) >= 4.5, return fill (use the existing contrast() from @boathouse/protocol)
```
Examples (checked): `#0091ff` -> `#0078d4` (4.53), `#ff9500` -> `#ad6500`, `#34c759` -> `#24883d`, `#af52de` -> `#aa47dc`, `#8e8e93` (graphite, saturation 0.03) -> Tabs blue.

Source of the colour (macOS only), in a new `M/accent.ts`:
- `AppleAccentColor` read with `systemPreferences.getUserDefault('AppleAccentColor', 'string')`: `undefined` means multicolour, `'-1'` means graphite -> Tabs blue; anything else -> `systemPreferences.getAccentColor()` (an `RRGGBBAA` string; drop the alpha).
- Live: the Electron `accent-color-changed` event is Windows only, so on macOS subscribe with `systemPreferences.subscribeNotification('AppleColorPreferencesChangedNotification', refresh)` (distributed notification) and also refresh on window `focus`. The first needs a real check on the device when QA resumes; focus refresh is the backstop.
- Windows: `getAccentColor()` plus the `accent-color-changed` event. Linux: Tabs blue.
- An explicit Tabs accent swatch (Settings accent not `default`) wins over the system colour: use `ACCENTS[x].l[0]` (the light-base value, all pass white 4.5:1).
- Main sends `desktop:glassAccent` `{ fill, fg }` to every window (`webContents.send`) and answers `desktop:getGlassAccent` for the first paint. `R/main.tsx` writes `--glass-accent` and `--glass-on-accent` to `documentElement.style` (not through `appearanceVars`). Until the first message the CSS fallback is `--glass-accent: #0b6cdb; --glass-on-accent: #fff`.
- Reduced contrast case: under `prefers-contrast: more` the selected row and bubble keep the accent but add a 2 px `--text` inner ring (section 2.5).

### 2.5 Reduce Transparency, Increase Contrast, Reduce Motion

- **Reduce Transparency** (live, via section 2.3): main removes vibrancy; renderer toggles `vibrant` off and `glass-solid` on. `html.glass.glass-solid` and `@media (prefers-reduced-transparency: reduce)` (both selectors in the same rule) set: every `--material-*` fill alpha to 1 using the theme surface colours, blur 0, saturate 1, sheen `none`, rim kept (it is a hairline, not transparency), sidebar solid `--glass-rail-bg`. The slider is ignored.
- **Increase Contrast** (`@media (prefers-contrast: more)` plus `desktop:a11y.highContrast`): fills opaque, `--glass-rim-top/bottom` replaced by a solid 1 px `--control-border` (3:1), no sheen, no blur, focus ring 3 px `--text`, selected row and owner bubble get `box-shadow: inset 0 0 0 2px var(--text)`.
- **Reduce Motion**: no springs on glass; hover and press scale transitions off (the existing `@media (prefers-reduced-motion)` list in `glass.css:145` is mirrored for `.g-round`).
- **Window unfocused** (`html.blurred`, `App.tsx:67-75`): `html.glass.blurred .g-blur { backdrop-filter: none }` with the fill raised to the overlay alpha, so an unfocused window composites no blur.
- `@supports not (backdrop-filter: blur(1px))`: same as Reduce Transparency for the blur tiers.

## 3. Tokens

All new tokens are defined in `R/ui/glass.css` (G1a). Light/dark base comes from `html[data-theme]`, the exact theme from `html[data-theme-id]` (both set by `applyLook`/`paint`). Blocks: `html.glass` = dark defaults, `html.glass[data-theme='light']`, `html.glass[data-theme-id='midnight']`. Alpha values are at opacity 80 (`--glass-k` = 1) and scale with the slider. `k` = `var(--glass-k)`, `b` = `var(--glass-boost, 0)`, `a(x)` means `rgb(r g b / calc(k * x + b))`.

### 3.1 Scalars

```css
html.glass {
  --glass-k: calc(var(--glass-p, 80) / 80);
  --glass-boost: 0;                        /* .10 under html.glass:not(.vibrant), see 2.3 */
  --glass-overlay-a: calc(.80 + .125 * var(--glass-p, 80) / 100);   /* .90 at 80, .85 at 40, .925 at 100: menus keep >= 85% so text stays legible */
  --glass-accent: #0b6cdb; --glass-on-accent: #ffffff;                /* overwritten by main, 2.4 */
}
```

### 3.2 Materials (fill, blur, saturate)

| Token | Used by | Dark | Light | Midnight |
|---|---|---|---|---|
| `--material-sidebar` fill | `.rail` backdrop over native vibrancy | `rgb(22 22 30 / max(.30, k*.40))` | `rgb(246 246 248 / max(.34, k*.46))` | `rgb(0 0 0 / max(.55, min(1, k*.85)))` (85% at 80) |
| `--material-sidebar-blur`, `-saturate` | none: native | `0px`, `1` | same | same |
| `--material-chrome` fill | scroll-edge strips, toolbars (over the panel) | `rgb(23 23 23 / k*.62)` | `rgb(255 255 255 / k*.70)` | `rgb(10 10 10 / k*.72)` |
| `--material-chrome-blur`, `-saturate` | | `20px`, `1.6` | `20px`, `1.6` | `20px`, `1.4` |
| `--material-control` fill | capsule fields, round buttons, search | `rgb(255 255 255 / k*.13 + b)` | `rgb(255 255 255 / k*.60 + b)` | `rgb(255 255 255 / k*.10 + b)` |
| `--material-control-hover` fill | hover | `rgb(255 255 255 / k*.19 + b)` | `rgb(255 255 255 / k*.78 + b)` | `rgb(255 255 255 / k*.15 + b)` |
| `--material-control-blur`, `-saturate` | none: controls sit on a strip or the sidebar and never blur themselves | `0px`, `1` | same | same |
| `--material-overlay` fill | menus, popovers, palette, dialogs, toasts | `rgb(37 37 37 / var(--glass-overlay-a))` | `rgb(246 244 240 / var(--glass-overlay-a))` | `rgb(20 20 20 / var(--glass-overlay-a))` |
| `--material-overlay-blur`, `-saturate` | | `28px`, `1.8` | `28px`, `1.8` | `28px`, `1.5` |

Rules the numbers come from: sidebar tint floors keep the 4.5:1 rail-label floor derived at `styles.css:161-172` for the worst-case desktop (the dark floor 30% sits over the native `sidebar` material, which is itself dark; verify with the existing striped-backdrop capture when QA resumes); chrome strips carry no text of their own (only controls and the scroll fade); overlays keep the 90% rule from `glass.css`.

Text on glass uses solid tokens, never a translucent text colour: `--text` on dark/midnight/light, secondary lines use `--text-2` (not the reference's 35% white, which is 3.2:1), time uses `--text-3`.

### 3.3 Rim, sheen, shadow, keyline

| Token | Dark | Light | Midnight |
|---|---|---|---|
| `--glass-rim-top` | `rgb(255 255 255 / .34)` | `rgb(255 255 255 / .95)` | `rgb(255 255 255 / .26)` |
| `--glass-rim-bottom` | `rgb(255 255 255 / .24)` | `rgb(255 255 255 / .60)` | `rgb(255 255 255 / .16)` |
| `--glass-sheen` | `linear-gradient(180deg, rgb(255 255 255 / .08) 0, rgb(255 255 255 / 0) 22%, rgb(0 0 0 / .03) 55%, rgb(255 255 255 / .07) 100%)` | `linear-gradient(180deg, rgb(255 255 255 / .55) 0, rgb(255 255 255 / 0) 30%, rgb(20 22 26 / .02) 70%, rgb(255 255 255 / .30) 100%)` | `linear-gradient(180deg, rgb(255 255 255 / .05) 0, rgb(255 255 255 / 0) 22%, rgb(0 0 0 / .04) 55%, rgb(255 255 255 / .05) 100%)` |
| `--glass-keyline` (1 px ring outside the shape) | `rgb(0 0 0 / .40)` | `rgb(20 22 26 / .14)` | `rgb(0 0 0 / .55)` |
| `--glass-shadow` (floating capsule or bar) | `0 1px 2px rgb(0 0 0 / .25), 0 6px 16px rgb(0 0 0 / .22)` | `0 1px 2px rgb(20 22 26 / .08), 0 6px 16px rgb(20 22 26 / .10)` | `0 1px 2px rgb(0 0 0 / .40), 0 6px 16px rgb(0 0 0 / .35)` |
| `--glass-shadow-pop` (menu, palette, dialog, toast) | `0 10px 30px rgb(0 0 0 / .38), 0 2px 6px rgb(0 0 0 / .20)` | `0 10px 30px rgb(20 22 26 / .16), 0 2px 6px rgb(20 22 26 / .08)` | `0 10px 30px rgb(0 0 0 / .55), 0 2px 6px rgb(0 0 0 / .30)` |
| `--glass-sep` (row hairline) | `rgb(255 255 255 / .11)` | `rgb(20 22 26 / .10)` | `rgb(255 255 255 / .09)` |
| `--g-bg-rgb` (panel colour as a triplet, for scroll-edge fades) | `23 23 23` | `255 255 255` | `10 10 10` |

`--glass-rim` (the gradient used by the rim primitive), defined once per theme block from the two tokens: `linear-gradient(180deg, var(--glass-rim-top) 0%, color-mix(in srgb, var(--glass-rim-top) 30%, transparent) 28%, transparent 50%, transparent 68%, var(--glass-rim-bottom) 100%)`. The gradient runs along the full perimeter by y, which gives exactly the measured result: bright top and bottom edges, nothing on the vertical sides (the arcs of a capsule fade through the middle stops).

Existing `--glass-highlight`, `--glass-shadow`, `--glass-bg*` in `styles.css` keep their values; under `html.glass` `--glass-shadow` is re-declared as above in `ui/glass.css` (the quick card and anything reading it follow). The two `styles.css` assertions that pin `--glass-highlight` and `--overlay-shadow` counts (`T/design-tokens.test.ts:106-112`) keep passing because `styles.css` is untouched.

### 3.4 Radii (scale derived from the window radius)

Base `R = 10` (measured window and selected-row radius). Concentric rule: inner = outer minus the padding between them.

| Token | px | Where | Concentric check |
|---|---|---|---|
| `--gr-1` | 6 | kbd chip, checkbox, tiny tiles | no parent: leaf shapes only |
| `--gr-2` | 8 | menu and palette items, toolbar icon tiles | menu 14 - padding 6 = 8 |
| `--gr-3` | 10 | window `R`, selected sidebar row, panel inner corners | dialog 20 - padding 10 = 10; palette rows |
| `--gr-4` | 14 | menus, popovers, toasts, the inset panel's outer corners | 8 + 6 |
| `--gr-5` | 20 | dialogs, palette, quick-entry panel | 10 + 10 |
| `--gr-bubble` | 18 | owner bubble | |
| `--gr-full` | 999 | capsules, round buttons, avatars | |

These are used only under `html.glass`; the existing `--radius-*` tokens and the "controls radius 8" tests are untouched.

### 3.5 Sizes

```css
html.glass {
  --g-sidebar-w: 304px;           /* 264px below a 1100px window */
  --g-row-h: 78px;  --g-av: 38px;
  --g-h-field: 36px;              /* sidebar search */
  --g-h-bar: 35px;                /* chat header capsule, sidebar top round button diameter */
  --g-h-composer: 30px;           /* composer capsule min height */
  --g-round-lg: 35px;             /* sidebar top button, standalone header buttons */
  --g-round: 30px;                /* composer and in-bar buttons */
  --g-round-bar: 32px;            /* toolbar buttons: Chrome's 32 metric kept (PR #1519), shape becomes round */
  --g-inset: 8px;                 /* header, row and bar side inset */
  --g-dock-inset: 10px;           /* composer left, right, bottom */
}
```

### 3.6 Accent and on-accent

`--glass-accent` / `--glass-on-accent` as in 2.4; fallbacks `#0b6cdb` / `#ffffff`. They are identical in all three themes (the fill already passes 4.5:1 with white; it is not theme-dependent).

## 4. Primitives (G1a, `R/ui/glass.css`; document them in the primitives gallery `R/components/PrimitivesGallery.tsx`)

Class names are the contract. Every rule is prefixed `html.glass`. Pseudo-element usage is fixed: **`::after` is the rim, nothing else uses `::after` on a `.g-*` element**; the sheen is the first `background-image` layer, so there is no extra DOM.

### 4.1 The rim (gradient border through a mask, no DOM)

```css
html.glass .g-rim { position: relative; isolation: isolate; box-shadow: 0 0 0 1px var(--glass-keyline); }
html.glass .g-rim::after {
  content: ''; position: absolute; inset: 0; border-radius: inherit; padding: 1px;
  background: var(--glass-rim);
  -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
  -webkit-mask-composite: xor; mask-composite: exclude;
  pointer-events: none; z-index: 1;
}
```
Because the mask cuts out the padding box, only the 1 px ring is painted, and the translucent fill underneath is untouched (a `background-clip` border would show the gradient through the fill). `box-shadow` carries the keyline; elements that also need `--glass-shadow` use `box-shadow: 0 0 0 1px var(--glass-keyline), var(--glass-shadow)` in their own rule (the primitives below do).

### 4.2 The sheen

```css
html.glass .g-sheen { background-image: var(--glass-sheen); }   /* painted above the element's background-color, below its content */
```
`.g-panel`, `.g-capsule`, `.g-round`, `.g-bar` apply it themselves.

### 4.3 Primitives

```css
/* glass panel: a floating tile on the content area (plan dock, small cards that float) */
html.glass .g-panel {
  position: relative; isolation: isolate; border-radius: var(--gr-4);
  background-color: var(--material-chrome); background-image: var(--glass-sheen);
  box-shadow: 0 0 0 1px var(--glass-keyline), var(--glass-shadow);
}
html.glass .g-panel::after { /* the rim, same recipe as .g-rim */ content: ''; position: absolute; inset: 0; border-radius: inherit; padding: 1px; background: var(--glass-rim);
  -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0); -webkit-mask-composite: xor; mask-composite: exclude; pointer-events: none; z-index: 1; }

/* capsule input: sidebar search, composer field, omnibox, header search */
html.glass .g-capsule {
  position: relative; isolation: isolate; box-sizing: border-box; min-height: var(--g-h-field); border: 0;
  border-radius: var(--gr-full); padding-inline: 14px; color: var(--text); font: 400 13px/16px var(--font);
  background-color: var(--material-control); background-image: var(--glass-sheen);
  box-shadow: 0 0 0 1px var(--glass-keyline);
}
html.glass .g-capsule::after { /* rim */ content: ''; position: absolute; inset: 0; border-radius: inherit; padding: 1px; background: var(--glass-rim);
  -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0); -webkit-mask-composite: xor; mask-composite: exclude; pointer-events: none; z-index: 1; }
html.glass .g-capsule:hover { background-color: var(--material-control-hover); }
html.glass .g-capsule:focus-within { outline: 2px solid var(--info); outline-offset: 1px; }
html.glass .g-capsule input, html.glass .g-capsule textarea { background: transparent; border: 0; box-shadow: none; outline: 0; color: inherit; font: inherit; padding: 0; min-width: 0; }
html.glass .g-capsule ::placeholder { color: var(--text-3); }

/* round button: 35 / 30 / 32 */
html.glass .g-round {
  position: relative; isolation: isolate; box-sizing: border-box; display: inline-grid; place-items: center; flex: none;
  width: var(--g-round); height: var(--g-round); padding: 0; border: 0; border-radius: var(--gr-full); color: var(--text);
  background-color: var(--material-control); background-image: var(--glass-sheen);
  box-shadow: 0 0 0 1px var(--glass-keyline);
  transition: background-color var(--dur-hover) var(--ease-out), scale var(--dur-btn-release) var(--spring-snappy);
}
html.glass .g-round::after { content: ''; position: absolute; inset: 0; border-radius: inherit; padding: 1px; background: var(--glass-rim);
  -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0); -webkit-mask-composite: xor; mask-composite: exclude; pointer-events: none; z-index: 1; }
html.glass .g-round:hover:not(:disabled) { background-color: var(--material-control-hover); }
html.glass .g-round:active:not(:disabled) { scale: .94; }
html.glass .g-round.lg { width: var(--g-round-lg); height: var(--g-round-lg); }
html.glass .g-round.bar { width: var(--g-round-bar); height: var(--g-round-bar); }
html.glass .g-round.accent { background-color: var(--glass-accent); background-image: var(--glass-sheen); color: var(--glass-on-accent); }
html.glass .g-round svg { width: 16px; height: 16px; }
html.glass .g-round:focus-visible { outline: 2px solid var(--info); outline-offset: 2px; }

/* bar: a full-width floating capsule (chat header, any toolbar that floats). No blur of its own: it sits on a .g-edge strip. */
html.glass .g-bar {
  position: relative; isolation: isolate; box-sizing: border-box; display: flex; align-items: center; gap: 8px;
  height: var(--g-h-bar); padding-inline: 12px; border-radius: var(--gr-full);
  background-color: var(--material-control); background-image: var(--glass-sheen);
  box-shadow: 0 0 0 1px var(--glass-keyline), var(--glass-shadow);
}
html.glass .g-bar::after { content: ''; position: absolute; inset: 0; border-radius: inherit; padding: 1px; background: var(--glass-rim);
  -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0); -webkit-mask-composite: xor; mask-composite: exclude; pointer-events: none; z-index: 1; }

/* surface: menus, popovers, palette, dialogs, toasts. The ONLY overlay-tier blur. */
html.glass .g-surface {
  position: relative; isolation: isolate; border-radius: var(--gr-4);
  background-color: var(--material-overlay); background-image: var(--glass-sheen);
  -webkit-backdrop-filter: blur(var(--material-overlay-blur)) saturate(var(--material-overlay-saturate));
  backdrop-filter: blur(var(--material-overlay-blur)) saturate(var(--material-overlay-saturate));
  border: 0; box-shadow: 0 0 0 1px var(--glass-keyline), var(--glass-shadow-pop);
}
html.glass .g-surface::after { content: ''; position: absolute; inset: 0; border-radius: inherit; padding: 1px; background: var(--glass-rim);
  -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0); -webkit-mask-composite: xor; mask-composite: exclude; pointer-events: none; z-index: 1; }
html.glass .g-surface.xl { border-radius: var(--gr-5); }
html.glass .g-surface.toast { -webkit-backdrop-filter: none; backdrop-filter: none; background-color: rgb(var(--g-bg-rgb) / .92); } /* toasts never blur (budget, 5.2) */

/* scroll edge: a blurred strip with a faded mask, over the transcript. The two budgeted chat blurs. */
html.glass .g-edge {
  position: absolute; left: 0; right: 0; z-index: 4; pointer-events: none;
  -webkit-backdrop-filter: blur(var(--material-chrome-blur)) saturate(var(--material-chrome-saturate));
  backdrop-filter: blur(var(--material-chrome-blur)) saturate(var(--material-chrome-saturate));
}
html.glass .g-edge.top    { top: 0;    height: calc(var(--g-h-bar) + var(--g-inset) + 28px);
  background: linear-gradient(to bottom, rgb(var(--g-bg-rgb) / calc(.80 * var(--glass-k) + var(--glass-boost))), rgb(var(--g-bg-rgb) / 0));
  -webkit-mask-image: linear-gradient(to bottom, #000 0, #000 55%, transparent 100%); mask-image: linear-gradient(to bottom, #000 0, #000 55%, transparent 100%); }
html.glass .g-edge.bottom { bottom: 0; height: var(--g-edge-bottom-h, 96px);
  background: linear-gradient(to top, rgb(var(--g-bg-rgb) / calc(.80 * var(--glass-k) + var(--glass-boost))), rgb(var(--g-bg-rgb) / 0));
  -webkit-mask-image: linear-gradient(to top, #000 0, #000 55%, transparent 100%); mask-image: linear-gradient(to top, #000 0, #000 55%, transparent 100%); }
```
(An element can carry `.g-edge` OR the others, not both.) The `.g-edge` strips are children of `.chat`, `position: absolute` over the transcript; they are never ancestors of a scroller, never animated, and have no `opacity<1` ancestor (a parent opacity makes the backdrop root swallow the blur: the chat header's hover-fade in `chat-fidelity.css:11` must be disabled under glass, section 5.3).

### 4.4 Fallbacks in the same file (G1a)

One block, after the primitives:
```css
html.glass.glass-solid .g-surface, html.glass.glass-solid .g-edge, html.glass.glass-solid .g-panel { -webkit-backdrop-filter: none; backdrop-filter: none; }
html.glass.glass-solid { --material-chrome: var(--bg); --material-control: var(--surface-2); --material-control-hover: var(--surface-hover); --material-overlay: var(--surface-2); --material-sidebar: var(--glass-rail-bg); --glass-sheen: none; }
html.glass.glass-solid .g-edge { display: none; }
@media (prefers-reduced-transparency: reduce) { /* the same declarations as the three .glass-solid rules above, repeated verbatim so the media query alone is enough before main's message arrives */
  html.glass .g-surface, html.glass .g-edge, html.glass .g-panel { -webkit-backdrop-filter: none; backdrop-filter: none; }
  html.glass { --material-chrome: var(--bg); --material-control: var(--surface-2); --material-control-hover: var(--surface-hover); --material-overlay: var(--surface-2); --material-sidebar: var(--glass-rail-bg); --glass-sheen: none; }
  html.glass .g-edge { display: none; }
}
@media (prefers-contrast: more) { html.glass { --glass-rim: linear-gradient(var(--control-border), var(--control-border)); --glass-sheen: none; } html.glass .g-surface, html.glass .g-edge { -webkit-backdrop-filter: none; backdrop-filter: none; } }
@supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) { html.glass .g-surface, html.glass .g-edge { background-color: var(--surface-2); } }
html.glass.blurred .g-surface, html.glass.blurred .g-edge { -webkit-backdrop-filter: none; backdrop-filter: none; }
```

### 4.5 Other G1a deliverables

- `R/lib/glass.ts` (`useGlass`, `isGlass`), `R/lib/appearance.ts` (`glassVars`, cache), `R/context.tsx` (effect deps, `window.desktop.setGlass`), `R/main.tsx` (a11y and accent messages), `D/preload/index.ts` and `D/shared` IPC typings, `M/window.ts`, `M/accent.ts`, `M/quick-entry.ts` (variant switch only; the visuals are G1d), `M/ipc.ts`.
- Protocol, server, registry, Settings rows (section 2.1).
- Tokens and primitives (sections 3 and 4) and their entries in `PrimitivesGallery.tsx` (one row per primitive, both on and off).
- Unit tests: `T/glassAccent.test.ts`, `T/appearance.test.ts` (new cases for `glassVars`, section 6), `T/glassFrame.test.ts` (unchanged), settings tests (6).

## 5. Per-surface rules

### 5.1 Packages and files

Each package lists what changes and what must stay. "Stays" means the existing selector keeps its current rule in its current file; glass overrides sit in the package's own new CSS.

### 5.2 Blur budget

At most 3 CSS blur layers exist at once (native vibrancy does not count). Blur is only used where content scrolls under a surface. No blur animates at idle; blur layers are static boxes (fades use `mask-image`, never `opacity` on the blurred element or an ancestor).

| # | Layer | When on screen | Blur |
|---|---|---|---|
| B1 | `.g-edge.top` in each visible `.chat` | a chat is open | 20 px, saturate 1.6 (1.4 midnight) |
| B2 | `.g-edge.bottom` in each visible `.chat` (behind the composer dock) | a chat is open | same |
| B3 | one overlay-tier `.g-surface` (menu, popover, palette, dialog, sheet) | while open | 28 px, saturate 1.8 (1.5 midnight) |

Everything else is flat: sidebar (native vibrancy plus tint), sidebar search, rows, round buttons, header capsule, composer capsule (they sit on B1 and B2 or the sidebar), omnibox and web toolbar (over solid chrome, and a blur over a `<webview>` would sample nothing), toasts (`.g-surface.toast`, 92% fill, no blur), quick entry (native vibrancy window), the plan dock `.sp-dock` (under glass: `backdrop-filter: none`, 88% fill; it lives inside the B2 strip), `.chat-edge` (under glass: `backdrop-filter: none`), `.quick-card` (under glass: `backdrop-filter: none`; the window carries the blur). Two chats side by side (split view) would put B1 and B2 twice: `html.glass .chat:not(:first-of-type) .g-edge { display: none }` is NOT used; instead a split view gets the strips only on the focused chat (`.chat.focused`), so the cap of 3 holds. G1c owns that selector.

Overlay nesting: when a dialog (`.ui-scrim`) is open, a select/menu popover opened inside it must not add a 4th blur: `html.glass:has(.ui-scrim) .ui-pop, html.glass:has(.ui-scrim) .ui-pop.g-surface { backdrop-filter: none; background-color: var(--surface-2) }` (G1d).

Idle: `html.glass.blurred` removes all blur (4.4). Reduced transparency removes all blur and strips.

### 5.3 G1b: sidebar, Bot list and search

Files: `R/liquid-sidebar.css`, `R/components/Sidebar.tsx`, `R/components/rail-bots.css`/`rail-fidelity.css`/`rail-sites.css` (read only: do not edit), `R/lib/rail.ts` (read only), `R/openbot.css` (read only).

Today the sidebar is a 76 px icon rail (`RAIL_MIN`, `Sidebar.tsx:447`, `.rail { width: var(--rail-w) }` at `styles.css:539`; tiles are 52 px). With glass on it becomes a 304 px Messages-style list. With glass off the rail is byte-for-byte today's.

What changes (glass on):
1. Width: `html.glass { --rail-w: var(--g-sidebar-w) }` and the inline `style={{ width: RAIL_MIN }}` on `<nav className="rail">` becomes `style={glass ? undefined : { width: RAIL_MIN }}`. `--rail-live-w` follows `--rail-w` (check `openbot.css:131`); the window row padding and `.top-rail` clear math already use `--rail-live-w`, so they follow. The `html[data-rail-hidden]` slide (`motion.css:152`) uses `--rail-w` too and keeps working.
2. Edge to edge: the rail starts at the window top. `html.glass .rail { margin-top: -40px; padding-top: 40px; position: relative; z-index: 7 }` (the window row, 40 px, stays above the panel only; the traffic lights and the sidebar toggle already sit at its left in the same place). Background: `var(--material-sidebar)` (the tint over native vibrancy); `border-right: 0`; no divider. The content side gets the 1 px seam shadow (section 1.1) on `.main`, `box-shadow: -1px 0 0 rgb(0 0 0 / .10)`.
3. `html.glass .app` loses the frame tint under the rail: `html.vibrant .app` (`glass.css`, pinned by `T/glassFrame.test.ts:10`) keeps painting the frame behind the panel; the rail covers it with `--material-sidebar`. The `.main` panel margin: `html.glass .main { margin-left: 0; border-top-left-radius: 0; border-bottom-left-radius: 0 }` (flat against the sidebar, right corners `--gr-4`). Top, right and bottom margins stay 8 (PR #1519's tab row sits above it).
4. Top controls: the sidebar toggle stays where `openbot.css:131` puts it (right of the traffic-light cluster). Add the round "new Bot" button as `.g-round.lg` at the sidebar's top right (right inset 8, centre y 20), wired to the existing "New Bot" action (same handler as the current + tile).
5. Search capsule: `<div class="g-capsule rail-search">` at top 54, left/right inset 6, height 36, with a 14 px search icon at inset 12 and an `<input>`. It filters the Bot rows by name (case-insensitive substring), Esc clears and blurs, Down arrow moves into the first row (reuse the `arrows` handler used at `Sidebar.tsx:448`). It does not replace the `⌘K` palette. Placeholder "Search".
6. Rows (new `RailRow` rendered in place of the icon tiles when `useGlass()`): `<button class="rail-row">` with, left to right: avatar circle `--g-av` (38 px, `border-radius: 999px; overflow: hidden`, holds the Bot's Crewmate at `RAIL_AV` scaled to fit, or the initials in 17/600 white on a neutral circle, `rgb(255 255 255 / .12)` over `--material-sidebar`), then a text column: name 13/16 600 `--text` (one line, ellipsis), preview 12/15 `--text-2` (two lines max, `-webkit-line-clamp: 2`), and the time 11/16 `--text-3` right-aligned on the name's line. Grid: row height `--g-row-h` 78, margin-inline 8, padding `16px 11px 0 16px` (avatar left edge lands 24 from the sidebar, time right edge 19), avatar vertically centred, text top aligned, gap 6. Separator: `.rail-row::after` 1 px `--glass-sep` at `left: 61px; right: 13px; bottom: 0` (relative to the row box, so it lands 69 and 21 from the sidebar edges), hidden on `.active`, on `.rail-row:has(+ .rail-row.active)`, and on the last row.
   - Selected: `background: var(--glass-accent); color: var(--glass-on-accent); border-radius: var(--gr-3)`, name and preview in `--glass-on-accent` (preview at 85%), no outline. Hover (not selected): `background: var(--material-control)`.
   - Data: name = Bot name; time = last activity (`lastActiveAt`, `R/lib/rail.ts:5`) as `h:mm AM/PM` today, `Yesterday`, weekday within 7 days, else `M/D/YY`; preview = the thread's last message first line, source `lib/omnibox.ts` `OThread.lastMessage`/`lastActivityAt`; while the Bot is running show its status line instead (the activity line); if neither exists, the Bot's description. Status dot, unread dot, approval count (`.rail-count`) and the waiting badge keep their meaning: dot at the avatar's lower right (ringed in `--material-sidebar`), count as a pill at the time's line right end.
   - Crew folders, pinned sites, Hidden and Bench entries become rows of the same grid (crew: avatar cluster clipped to the circle; site: favicon 20 px centred on a `--material-control` circle). Library and Settings become two 44 px rows at the bottom, no separators.
   - Keep: drag and drop (`startDrag`, drop marks), context menus (`agentCtx`, `crewCtx`, `siteCtx`), `data-nav-item`, `data-id`, `data-list`, `data-shortcut`, `aria-label`, `aria-current`, the arrow-key navigation, `Tip` (tooltips are redundant on rows: render them only when the name is truncated), `rail-bot` / `rail-folder` class names on the row (e2e uses `.rail .rail-bot`), `useEnterIds` enter animation (opacity only).
   - Show Bot names (`showBotNames`) has no effect under glass: names are always shown.
7. Blur: none in this package (budget 5.2). The sidebar tint is a flat fill; native vibrancy does the see-through.
8. Hover/press: background only, 120 ms; no scale on rows.

Stays: `RAIL_MIN` (the off look), `Tile`, the collapsed behaviour of `data-rail-hidden`, every existing `.rail-*` rule.

### 5.4 G1c: chat header, composer, bubbles and scroll edge

Files: `R/liquid-chat.css`, `R/components/Chat.tsx`, `R/components/Composer.tsx`, `R/components/ComposerShell.tsx`, `R/components/entries/EntryView.tsx` (bubble class only if needed), read only: `chat-fidelity.css`, `composer-fidelity.css`, `composer-shell.css`, `styles.css`.

1. Strips: render `<div class="g-edge top" aria-hidden>` and `<div class="g-edge bottom" aria-hidden>` as the first children of `.chat` only when `useGlass()` (B1, B2). `.g-edge.bottom` height = composer height + 40 via `--g-edge-bottom-h: calc(var(--composer-h, 0px) + 40px)` (the existing `--composer-h` is already maintained, `chat-fidelity.css:74`).
2. Remove the solid backing under glass: `html.glass .chat:has(.composer-wrap)::before, html.glass .chat:has(.composer-wrap)::after { display: none }` (they are the solid strip and its fade, `chat-fidelity.css:74-75`; the strips replace them). The transcript scrolls under both: bottom padding `calc(var(--composer-h, 0px) + 24px)`, top padding `calc(var(--g-h-bar) + var(--g-inset) + 12px)` (replaces `padding-top: 48px` at `chat-fidelity.css:20`).
3. Header: `.chat-head`/`.chat-bar` becomes the floating bar. Under glass: `position: absolute; top: 3px; left: var(--g-inset); right: var(--g-inset); height: var(--g-h-bar); z-index: 5` with the `.g-bar` look (add the class in `Chat.tsx` when glass, or apply the same declarations in `liquid-chat.css`; prefer the class). Contents: Bot identity (`.chat-id`, the existing pill) centred (name 13/600, status 11 `--text-3` under or beside it), and `.chat-float` actions as `.g-round` (30 px) at the right end with right inset 4. The hover-only fade of `.chat-float` (`chat-fidelity.css:11`) is cancelled: `html.glass .chat .chat-float { opacity: 1; position: static }`, because an opacity-animated ancestor would break the strip's backdrop and the actions must be visible. Keep the buttons' `aria-label`s, `Tip`s, `.btn.on` state (use `background-color: var(--glass-accent); color: var(--glass-on-accent)` for an on toggle).
4. Composer layout (Messages): `[+ round 30] [capsule field] [trailing round 30 x n]` in one row at `--g-dock-inset` 10 from the left, right and bottom, gap 10, inside `.composer-wrap` (which already floats). Mapping without losing features: `.cshell-left` first button (attach `+`) stays a `.g-round` to the LEFT of the capsule, outside it; the permission control stays next to it as a second round or a menu on the `+`; the text field row is the capsule (`.g-capsule`, min height 30, radius 15 at one line, 18 when it grows to two or more lines, padding 6 14); chips, attachments, notices (`top`) render inside the capsule above the text; `.cshell-right` model, effort, context ring become small `g-chip` pills (height 24, `--material-control`, 12 px text) in a second row above the capsule's right end ONLY when the composer is focused or non-empty (hidden otherwise to keep Messages' calm look; one-line CSS `:focus-within` rule); Send/Stop is a trailing `.g-round.accent` (the `cshell-send`), the mic/voice controls are trailing `.g-round`. Because `ComposerShell` is shared by every plugin session composer, G1c adds `cshell-field`, `cshell-lead`, `cshell-trail` wrapper classes in `ComposerShell.tsx` rendered only when `useGlass()` and keeps its prop API unchanged.
   Existing pinned values for the off look (`T/design-tokens.test.ts:171-177`: min-height 48, radius 16, 32 px buttons) are on `.composer.composer` in `composer-fidelity.css` and are not edited.
   Focus: the capsule's `:focus-within` ring is 2 px `--info` offset 1; no Bot-colour glow.
5. Owner bubble (`.bubble.user`, `EntryView.tsx:259`): `html.glass .bubble.user { background: var(--glass-accent); color: var(--glass-on-accent); border: 0; border-radius: var(--gr-bubble); padding: 8px 14px; max-width: 78%; font-size: var(--fs-3); line-height: 1.5; align-self: flex-end; box-shadow: none }`; links inside use `--glass-on-accent` with an underline; `.queued`, `.sending` and `.failed` keep today's opacity and failure treatment (those rules stay in `chat-fidelity.css`/`styles.css`; glass only replaces the background, colour, radius and padding). No tail, no gradient, no glass on bubbles (content stays solid). Bot replies (`.assistant`, `.bub-agent`) stay unbubbled on the solid panel: no change.
6. Scroll position behaviours (`JumpToLatest`, the streaming pin) keep their measurements: the bottom strip is `pointer-events: none`; the jump button sits above the composer dock (`bottom: calc(var(--composer-h) + 16px)`), as `.g-round.lg`.
7. Plan dock (`.sp-dock`, `steerplan.css:2`): `html.glass .sp-dock { -webkit-backdrop-filter: none; backdrop-filter: none; background-color: rgb(var(--g-bg-rgb) / .88); border: 0; border-radius: var(--gr-4); box-shadow: 0 0 0 1px var(--glass-keyline) }` (sits inside B2).
8. Split view: strips only on the focused chat (5.2).

### 5.5 G1d: overlays, quick entry, omnibox and the remaining toolbars

Files: `R/liquid-overlay.css`, `R/ui/Menu.tsx`/`Popover.tsx`/`Dialog.tsx`/`Tooltip.tsx` (add `g-surface` to the className they already build, always, since the CSS is gated by `html.glass`), `R/lib/toast.tsx` (+ the sileo block at `styles.css:482-506`, override only), `R/components/Omnibox.tsx` (palette), `R/components/QuickEntry.tsx`, `R/components/WebToolbar.tsx`, `R/components/AddressBar.tsx`, `R/components/stage.css` (read only), `R/components/toprail.css`/`browserstrip.css` (read only), `M/quick-entry.ts` (visual side).

1. Menus, popovers, selects, context menus (`.ui-pop`, `primitives.css:65`; `.ui-menu-item`; legacy `.palette`, `.bar-pop`, `.ctx-pop`, `.thread-menu`, `.cc-menu`, `.dock-pop`, `.bot-picker`, `.cmp-suggest`, `.selection-quote` listed at `glass.css:25`): `Popover.tsx` and `Menu.tsx` add `g-surface` to their root class list. Under glass: `border: 0` (the rim replaces the 1 px border), radius `--gr-4`, padding 6, items radius `--gr-2` and 32 px tall as today, hover/focus `background: var(--glass-accent); color: var(--glass-on-accent)` for menu items (macOS menu look) and `--material-control-hover` for list rows that are not menus, separators `--glass-sep` inset 8. The legacy classes get the same look from `liquid-overlay.css` by selector list (no TSX change, no new `-pop` class).
2. Palette (`Omnibox.tsx:179`, `.palette`, scrim `.palette-backdrop`): `.g-surface.xl` (radius `--gr-5`), input row `.palette-input` as a `.g-capsule` (height 36, margin 10), result rows radius `--gr-3`... concentric: palette 20, padding 10, rows 10 (`--gr-3`); selected row `--glass-accent` fill with `--glass-on-accent` text.
3. Dialogs and sheets (`.ui-dialog`, `.web-sheet`, legacy `.modal`): `.g-surface.xl`, scrim `.ui-scrim` stays `--backdrop` (dimming is how a dialog reads as modal; no blur on the scrim). The e2e rule "dialog bodies opaque" changes (section 6).
4. Toasts (sileo, `styles.css:482-506`): `[data-sileo-toast]::before` gets `.g-surface.toast` look through `liquid-overlay.css`: background `rgb(var(--g-bg-rgb) / .92)`, `border: 0`, radius `--gr-4`, rim and keyline via the `::before` mask recipe (the toast card paints on `::before`, so the rim goes on a second layer: use `background` with two layers plus a mask-free fallback `box-shadow: 0 0 0 1px var(--glass-keyline), inset 0 1px 0 var(--glass-rim-top)`). No blur.
5. Tooltips (`.ui-tip`): solid `--material-overlay` at 96%, radius `--gr-2`, no blur, no rim.
6. Quick entry: window per 2.3 (native vibrancy, rounded). `.quick-card`: `html.glass .quick-card { background: rgb(var(--g-bg-rgb) / calc(.30 * var(--glass-k))); border: 0; box-shadow: none; border-radius: 0; margin: 0; -webkit-backdrop-filter: none; backdrop-filter: none }` (the window is the rounded rectangle; the tint keeps text legible over the vibrancy), the field is a `.g-capsule`, the Bot picker chip a `.g-round`-like pill. Verify `lib/quickEntry.ts` `clampQuickHeight` and the 560 px width still fit with no shadow margin.
7. Browser: `WebToolbar` (`.web-bar`, `stage.css:54`) and `AddressBar` (`.web-addr`, `stage.css:59`) keep Chrome's layout and metrics (40 px bar, 32 px controls, PR #1519): only skins change. `.web-addr` becomes a capsule: `border-radius: var(--gr-full); background-color: var(--material-control); background-image: var(--glass-sheen); border: 0; box-shadow: 0 0 0 1px var(--glass-keyline)`, rim `::after` via the same mask recipe (`.web-addr` has no `::after` today: verify with grep before adding; if one exists use `::before`), focus: 2 px `--info` outline offset 1 (replaces the Bot-colour glow, `stage.css:60`). `.web-bar .btn.icon` and `.ui-btn.icon`: `border-radius: var(--gr-full)`, hover `--material-control-hover`, `.on` state `--material-control-hover` plus `color: var(--text)`. The bar background stays `var(--stage-bg)` solid (a webview sits under it: nothing to blur). The tab strip (`toprail.css`, `browserstrip.css`) and the active tab (solid, joins the panel) are not changed.
8. Remaining toolbars: viewer headers (`.viewer-head`, `.viewer-head.float`), `.chat-float` is G1c, the Library header, Settings modal nav column header, pane pickers: `.viewer-head.float` becomes `.g-bar`-styled (radius full, `--material-control`), plain `.viewer-head` stays a solid bar with `--glass-sep` bottom hairline instead of `--border`. The Settings page (S1) is a separate package and uses `.g-surface.xl` for its nav column and header only when S1b lands; G1d does not touch Settings.
9. Scrims: unchanged (`--backdrop`, 0.45 dark / 0.25 light).

## 6. Tests and docs

### 6.1 Unit tests (all in `D/test`)

`T/design-tokens.test.ts`
- Line 97-99 `allCss` already reads every `.css` under `renderer/src/`, so the new files are scanned automatically.
- Lines 114-120 "backdrop blur only on the Quick panel, the top rail and the plan dock": rewrite the title to "backdrop blur only on the named surfaces" and change the regex to `/quick-card|top-rail|sp-dock|chat-edge|g-surface|g-edge/`. (This also fixes the failing `.chat-edge` case recorded in `design/tabs-visual.md` 4.6 item 1.) Add a second assertion that every non-`none` `backdrop-filter` in the new files `ui/glass.css`, `liquid-*.css` sits in a rule whose selector starts with `html.glass`, and that the file `liquid-sidebar.css` contains no `backdrop-filter` except `none` (G1b spends no blur).
- New test "glass blur budget": in `ui/glass.css` and the three `liquid-*.css`, the set of selectors carrying a non-none `backdrop-filter` is exactly `{.g-surface, .g-edge}` (plus the `none` resets), so a fourth blur surface fails CI.
- New test "glass is gated": every top-level rule selector in `ui/glass.css`, `liquid-sidebar.css`, `liquid-chat.css`, `liquid-overlay.css` begins with `html.glass` (or is inside `@media`/`@supports` blocks whose rules do); no `-pop`/`-menu` class names.
- New test "glass tokens": the three theme blocks each define `--material-sidebar`, `--material-chrome`, `--material-control`, `--material-overlay`, `--glass-rim-top`, `--glass-rim-bottom`, `--glass-sheen`, `--glass-shadow`; `--glass-p` default `80`; the radii scale tokens exist with values 6, 8, 10, 14, 20, 18.
- Lines 106-112 (highlight and shadow counts), 48-51 (radius), 171-177 (composer) are unchanged and must keep passing, because no existing stylesheet is edited.
- Existing failure at line 189 (`shimmer-text` `steps(30)`, recorded in `design/tabs-visual.md` 4.6 item 2) is not G1's; leave it.

`T/glassFrame.test.ts`: unchanged (it pins `html.vibrant .app` in `glass.css` and `vibrancyMaterial`). Add a case that `main/window.ts` no longer references `accessibilityDisplayShouldReduceTransparency` and does use `nativeTheme.prefersReducedTransparency` (read the file text, same style as the other tests).

`T/appearance.test.ts`: add `glassVars` cases (on by default with `--glass-p` 80; `liquidGlass:false` returns `on:false` and no vars; opacity clamps 40..100; `appearanceVars(defaults)` still emits only theme tokens, which proves the glass variable stays out of it).

`T/glassAccent.test.ts` (new): `#0091ff -> #0078d4`, graphite `#8e8e93` -> `#0b6cdb`, `null` -> `#0b6cdb`, every output passes `contrast('#ffffff', fill) >= 4.5` for a sweep of 36 hues x 3 saturations, and `TABS_BLUE` passes.

Settings: `T/settingsRegistry.test.ts` (new ids appear exactly once in the renderer, `<SettingRow>` label matches the registry, `cond` rows covered by `rowShown`-style test at lines 70-72), `P/settings-registry.test.ts` (ids, section, `key`), `T/settingsFreeze.test.ts` (page ids and order are unchanged: the rows join the existing `general` page), server `settings` tests (defaults, clamp 40..100, non-boolean coerced), `T/settingsNames.test.ts` if it lists labels. `T/uiRatchet.test.ts` needs no baseline change (no new `<button>`, no `-pop`/`-menu`; new TSX inside `ui/` is exempt, others must use `Button`).

### 6.2 E2E (`packages/desktop/e2e`, run later; QA is paused)

Glass is on by default, so every spec that pins today's look must run with the option off. Add a worker option `liquidGlass: [false, { option: true, scope: 'worker' }]` to `e2e/fixtures.ts` (line ~166, beside `theme`) and make `seed()` (line 69-75) PUT it into settings with the theme. Specs that pin the old look run with it false (default for those); a new `e2e/pr/feat-liquid-glass.spec.ts` sets it true.
- `e2e/pr/fix-modal-surfaces.spec.ts:15-18` ("opaque, no backdrop blur, alpha 1"): unchanged under glass-off. In the glass spec add the inverse: `.ui-pop`, `.palette`, `.ui-dialog` have `backdrop-filter` not `none`, background alpha between .80 and .95 and not 1; scrim alpha >= .25 (that assertion, `:29-30`, holds in both).
- `e2e/pr/fix-menus-dialogs.spec.ts:92-95` ("no backdrop blur outside the Quick panel and the top rail", expects `[]`): runs glass-off. Glass spec asserts the set of elements with a computed non-none `backdrop-filter` on the main window is a subset of `{.g-edge top, .g-edge bottom, one .g-surface}` and has length <= 3 at every step (chat idle, menu open, dialog open with a select open).
- `e2e/pr/feat-top-rail.spec.ts:415-419` (top rail `backdrop-filter` none, transparent, border 0): holds in both modes (the rail is not touched). Keep.
- `e2e/pr/feat-frame-vibrancy.spec.ts:30` (`var(--glass-rail-bg)` fallback under reduced transparency), `fix-light-frame-glass.spec.ts`, `feat-plus-open-light-glass.spec.ts:44-50` (reads `--frame-tint` and the rail alpha): glass-off.
- `e2e/pr/themes-accent-fix.spec.ts:57` (`.main` background equals the theme `bg`): holds in both modes (content stays solid).
- New glass spec checks (device): `html.glass` present and `--glass-p` 80; sidebar width 304 and `.rail-row` height 78; selected row background equals `--glass-accent` and its contrast with white >= 4.5; `.bubble.user` background equals `--glass-accent`; capsule min heights; `.g-round` sizes 30/35; rim present (`::after` computed `mask-composite`); toggling the switch off removes the class and the DOM rows without a reload; reduce-transparency emulation (`page.emulateMedia({ reducedTransparency: 'reduce' })`) leaves no non-none `backdrop-filter` and alpha 1 fills.
- Native checks (not scriptable here, add to the QA list): live Reduce Transparency and Increase Contrast toggles, accent colour change event, quick entry window shape and vibrancy.

### 6.3 Docs

`docs/ui/REFERENCE.md` is generated by `pnpm ui:ref` from `scripts/ui-reference.ts`; edit the script, regenerate, commit both (`T/uiReference.test.ts` fails when stale).
- In `scripts/ui-reference.ts` (`const rules`, line 184) rewrite the rules that glass changes: line 189 becomes "No gradients, glows or glass highlights on controls inside the panel while Liquid Glass is off. With it on, the glass primitives (`.g-*`, `R/ui/glass.css`) are the only place a rim, sheen or backdrop blur may be declared."; line 8 (controls radius 8, no pill) gets "(Liquid Glass on: capsules and round buttons are full radius, from `--gr-*`)"; line ~191 (menus radius 16) gets "(Liquid Glass on: menus 14, items 8, dialogs and palette 20)". In `const dos` (line 200) change the row "Add `glass-highlight`, `backdrop-filter` or a resting shadow to a control or composer" to "Add a rim, sheen or backdrop blur by hand: use `.g-capsule`, `.g-round`, `.g-bar`, `.g-surface`, `.g-edge`".
- Add a **Materials** section (new `const materials` in the script, placed after "Design tokens"): the on/off switch and the `html.glass` gate; the four material tiers with their tokens (`--material-sidebar`, `--material-chrome`, `--material-control`, `--material-overlay`: fill, blur, saturate per theme, generated from the CSS file with the same extractor the tokens table uses); rim/sheen/keyline/shadow tokens; the radii scale table (6/8/10/14/20/18/full); the sizes (`--g-*`); the primitives table (class, use, radius, height); the blur budget table (B1, B2, B3 and the flat list) with "no blur animates at idle, no blur over a webview, at most 3"; the fallbacks (Reduce Transparency, Increase Contrast, unfocused, Windows/Linux +10 points); the accent rule (macOS accent darkened until white passes 4.5:1, Tabs blue for graphite/multicolour).
- `docs/ui-rules.md`: rule 1 ("no gradients or glow") gains "Exception: Liquid Glass (Appearance setting, on by default) uses a rim gradient and a sheen on the `.g-*` primitives only; nothing else". Reviewer checklist line 1 gets the same exception. Add a checklist item "With Liquid Glass on: no new `backdrop-filter` outside `.g-surface` / `.g-edge`; blur layers on screen stay at 3 or fewer."
- `R/glass.css` header comment (lines 1-12) and `styles.css:55` and `styles.css:89` comments say "solid, never glass" / "backdrop blur is only the Quick panel's": comments only, update them to point at the Materials section (comment edits do not change any test regex, which strips comments).
- `docs/motion.md`: one line that glass hover/press transitions use the existing hover and release tokens and are off under Reduce Motion.

## 7. Order and hand-offs

G1a merges first (settings, tokens, primitives, main, accent, tests, docs for sections 2-4 and 6). G1b, G1c and G1d start from G1a's merge; they touch disjoint files (their own CSS plus the TSX named above) and each adds its own rows to the docs Materials table and its own tests. Under the QA skip each PR body says "Merged during the owner's QA skip (2026-12-19); QA pending before install." and adds a line to `audit-1219/MERGED-DURING-SKIP.md`. What QA must still check on a device: live vibrancy toggle, accent event, quick entry shape, contrast floors over a black and a white wallpaper, idle GPU with the window focused and unfocused (glass on versus off), and the fallbacks.

## Window corner radius (NM-A1 spike)
Measured on the macOS 27 test window: the corner curve reaches the edge about 41.5 px in at 2x, so the window radius is 21 pt, not 10. Tokens: `--window-r: 21px`; `--radius-panel` and `--gr-4/--gr-5` derive from it.
