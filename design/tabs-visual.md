# Tabs visual system inventory for a glass redesign

Source: /Users/natejly/Desktop/personal-agent/wt-graph at fcaede318 (origin/build), read-only, 2026-12-19.
Paths are relative to the repo root unless noted. R = packages/desktop/src/renderer/src, T = packages/desktop/src/test.
V = verified by reading the file or by replaying the test regex with node. R? = recalled or web-sourced, not verified.
No node_modules exist in wt-graph, so no test was executed. "Fails" below means the assertion was replayed by hand against the current source.

## 0. Headline findings

1. Tabs is already "glass-lite". Native sidebar vibrancy sits behind a transparent page, and the frame (rail and window row) is a tint over it. Everything else is deliberately solid. Only .quick-card, .sp-dock and .chat-edge use backdrop-filter. (V)
2. The docs forbid the redesign direction. docs/ui/REFERENCE.md:12 says "No gradients, glows or glass highlights on controls inside the panel", and :147 forbids adding `glass-highlight` or `backdrop-filter` to a control or composer. docs/ui-rules.md:9 says no gradients or glow. R/glass.css:3 and R/styles.css:55 say modal-like surfaces are "solid, never glass". These docs and the tests in section 4 must be rewritten as part of the redesign. (V)
3. Only three themes exist: dark, light, midnight. There is no system/auto theme, no high-contrast theme and no plugin theme. All three are fixed by the owner choice (section 1). (V)
4. Several pinned rules are already broken on build (section 4.6). Fix or delete them in the same PR, or the redesign inherits red tests.
5. Electron 45.3.4 (packages/desktop/package.json:39) exposes only the legacy NSVisualEffectView `vibrancy` option. Real Liquid Glass (NSGlassEffectView) needs a third-party wrapper or a native addon (web, R?). Anything "like macOS 26 glass" in CSS is an emulation.

## 1. Themes and tokens

### 1.1 Theme list (V)
- Theme ids: `dark`, `light`, `midnight`. packages/protocol/src/themes.ts:24-29, 36-37. Locked by protocol/src/themes.test.ts:11 (`['dark','light','midnight']`).
- Settings key: `theme: ThemeId`, default `'dark'`. protocol/src/index.ts:179, 466.
- `data-theme` on <html> is the light/dark base only (`dark`|`light`). `data-theme-id` is the exact id. R/lib/appearance.ts:55-70. So every `[data-theme='dark']` or `:root:not([data-theme='light'])` rule also covers Midnight.
- Midnight is T3's near-black look. It overrides `--frame-tint: 100%` and `--rail-glass-bg` to the frame colour, so it has no vibrancy show-through (appearance.ts:32; test T/appearance.test.ts:64-69).
- No system/auto: `REMOVED_THEMES` = system, cream, solarized-*, nord, rose-pine, catppuccin-*, high-contrast (themes.ts:41). `migrateTheme` maps `system` to the OS appearance once at migration (themes.ts:44-48). Main process sets `nativeTheme.themeSource = themeById(t).base` (main/ipc.ts:111), so the native material and `prefers-color-scheme` follow the app theme, not the OS (R/context.tsx:284 comment).
- No high-contrast theme. `@media (prefers-contrast: more)` exists in glass.css:133-143 (opaque fills, hard edge, 3px focus outline).
- No plugin themes. No theme hook in protocol/src/plugin.ts or docs/PLUGINS.md (grep for "theme" returns nothing in either). Plugins add Settings blocks and CSS only.
- Accent options: `default` + 7 swatches `blue purple pink red orange green graphite`, each [accent, hover] per light/dark base. themes.ts:8-16. Settings key `accent`. A picked accent overrides `--accent`, `--accent-hover`, `--accent-fg` (auto-picked for 4.5:1) and `--accent-soft` (9% mix). appearance.ts:23-28, 36.
- Other look settings: `fontFamily` (system=Inter, inter=system stack, serif, mono), `density` (compact 0.93, default 1, comfortable 1.07 applied as CSS `zoom`), `radius` (default/sharp/round overrides --radius-sm..xl inline: sharp [3,4,6,8], default [8,12,16,24], round [12,16,22,30]), `chatWidth`. appearance.ts:5-12, 41-53. Note the radius presets contradict the fixed 8/16 tokens that design-tokens.test.ts:48-51 reads from the stylesheet only.
- Per-Bot colour: `--bot`, `--bot-tint`, `--bot-ring`, `--bot-strong` set inline on `.app` by R/lib/botColor.ts. styles.css:123-124, 182-183.
- Theme data is a single source of truth for desktop, server, iOS (generated Swift: protocol/src/themeSwift.ts) and the browser extension (generated clients/browser-extension/themes.js via themeWeb.ts; test fails when stale, themeWeb.test.ts). A new token column means regenerating both. (V for files; generator staleness test R?)
- First paint: `prepaint()` replays the cached look from localStorage `boathouse.look` before React renders. appearance.ts:61-86.

### 1.2 Where tokens live (V)
| File | Role |
|---|---|
| R/styles.css (2983 lines) | `:root, [data-theme='dark']` tokens at :32-130, `[data-theme='light']` at :132-181, bot-strong :182-183. Header comment :1-36 is the token and class contract. Also hosts `.quick-card`, rail, palette, modal, toasts, settings, chat. Stylesheet values are only the pre-JS fallback; JS (`themeVars`) overwrites colours inline on <html>. |
| R/glass.css (147 lines) | "Liquid Glass" layer: materials, vibrancy frame, controls, a11y fallbacks. Loaded after styles.css and motion.css. |
| R/ui/primitives.css (163 lines) | `.ui-*` primitives (Button, Menu/Popover `.ui-pop`, Dialog `.ui-dialog`/`.ui-scrim`, Field, Seg, Tabs, Tooltip). Own tokens `--ui-focus --ui-hv --ui-pr --ui-sel --ui-dng*`. |
| R/openbot.css (145 lines) | "three tinted surfaces": frame < page < card, `.main` inset panel, settings row grammar, window-row and `#top-rail-slot`. |
| R/motion.css (181) | Motion tokens (`--ease-out`, `--spring-snappy`, `--dur-*`). Loads after styles.css, so its values win. |
| R/components/*.css (about 40 files) | toprail, stage, composer-shell, composer-fidelity, chat-fidelity, steerplan, browserstrip, rail-*, etc. |
| packages/protocol/src/themes.ts | Hex values for each theme (`THEMES`), `FRAME`, `STAGE`, `BAD_FG`, `ACCENTS`, `controlBorder()`. |
| R/lib/appearance.ts | Turns a theme + accent + look into inline CSS variables on <html>. |

Glass-related tokens (styles.css dark block): `--glass-bg` (surface-2 72%), `--glass-bg-strong` (90%), `--glass-rail-bg` (#101010 / light #f6f5f2 / midnight #000), `--frame-tint` (65% dark, 55% light, 100% midnight), `--glass-fill-hover`, `--glass-border`, `--glass-highlight` (set to a no-op `inset 0 0 0 0 transparent`), `--glass-shadow`, `--glass-blur: 0px`, `--glass-saturate: 1`, `--bg-sunk`, `--stage-bg`, `--overlay-bg/-border/-shadow`, `--backdrop`, `--shadow-2`. styles.css:62-96. (V)
Dead tokens: `--rail-glass-bg`, `--rail-glass-blur`, `--rail-glass-sat`, `--tab-raised-bg` are defined (styles.css:76-79, 161-162) and only set in appearance.ts:32 and read by browserstrip.css:7 (`--tab-raised-bg`). `--rail-glass-*` have no CSS consumer. The top rail's backdrop-filter was removed (#1115, e2e/pr/feat-top-rail.spec.ts:416). (V)
Radius scale: sm 8, md 12, lg 16, xl 16, panel 16, bubble 16, full 999, icon 6. styles.css:98-107. (V)

### 1.3 What the docs say (V)
- docs/ui/REFERENCE.md is generated by `pnpm ui:ref`; a unit test fails if stale (:3). Rules at :7-20, tokens :22-127, do/don't table :130-151.
  - :11 controls radius 8, no pill buttons or inputs. :12 flat cards, "one shadow on menus and dialogs". :15 dialogs radius 16, padding 24. :147 no `backdrop-filter` on a control or composer. :113-114 "L0 to L2 are flat with a border; only L3 (menus, dialogs) has a shadow".
  - :112 focus is `--info`, 2px outline; no box-shadow rings.
- docs/ui-rules.md (20 lines): :9 "No AI slop ... no gradients or glow"; :10-12 minimal, one plain version per surface ("No Emmanuel editions"); :14 reviewer checklist "No gradients, glows, shadows-for-show".
- Header comments that restate the rules: glass.css:1-3 ("glass is the navigation and control layer ... Content stays on solid surfaces: no text is ever blurred behind text"), styles.css:55 ("Modal-like surfaces ... solid, never glass").
- docs/design-pass/design-spec.md also exists (not read in full; R?).

## 2. Surfaces by layer

Current state: "glass" in Tabs means a translucent tint or a hairline edge, not blur, except where noted. Layer names follow Apple's split (HIG Materials, web, R?): glass is the functional navigation/control layer above content; do not put glass in the content layer.

### 2.1 Navigation / chrome layer
| Surface | File : selector | Current material |
|---|---|---|
| Window frame (rail + margin around the panel) | R/openbot.css:11 `.app`; glass.css:48 `html.vibrant .app` | `color-mix(--glass-rail-bg --frame-tint, transparent)` over native vibrancy. Opaque off macOS and under Reduce Transparency (glass.css:127). |
| Sidebar / Bot rail | styles.css:539 `.rail`, `.rail-scroll`, `.rail-tile`, `.rail-label`; glass.css:49-55 | Transparent over the frame; label text forced to full `--text` for contrast (glass.css:51). Active tile `--glass-bg-strong` (glass.css:58). |
| Window row (drag strip, traffic lights, sidebar toggle) | openbot.css `.window-row` (:126), `#top-rail-slot`, `.app-body` | Transparent; test pins it (glassFrame.test.ts:16-17). |
| Top rail and tab strip | R/components/toprail.css `.top-rail`, `.bs-tab`, `.bs-group`, `.tr-chat`; browserstrip.css `.bs-tab.on` | Transparent row, 40px. Active tab is the Stage's own solid surface (`--bs-bg: --stage-bg`). Fallbacks at toprail.css:97-99 are dead (no backdrop-filter to turn off). Chrome-style flares drawn with radial-gradient on ::before/::after (toprail.css:70-76). |
| Stage panel headers and bars | stage.css `.web-bar`, `.web-addr`, `.ob-head`, `.stage-item`; chat `.chat-head` (styles.css:614, 1364), `.chat-float`, `.viewer-head(.float)` | Solid. `.chat-head` is opaque on purpose (design-qa.test.ts:36-37). `.chat-float`/`.viewer-head.float` get `--surface` + hairline (glass.css:15-18). |
| Stage divider and chat edge tab | stage.css `.stage-divider`, `.chat-edge` (:285) | `.chat-edge` is the only backdrop blur inside the shell besides the plan dock: `blur(16px) saturate(1.4)` over 82% surface. |
| Composer | styles.css `.composer`; composer-fidelity.css `.composer.composer`; composer-shell.css `.cshell.cshell`; glass.css:15,36 | Flat `--surface-2`, 1px border, radius 16, `backdrop-filter: none` explicitly (composer-shell.css:2). A solid backing strip sits behind it (`.chat:has(.composer-wrap)::before`, pinned by design-tokens.test.ts:155-157). |
| Plan dock (above composer) | steerplan.css `.sp-dock` | 88% surface + `blur(12px) saturate(1.1)`; solid under reduced transparency (steerplan.css:3). |
| Popovers and menus | ui/primitives.css:65 `.ui-pop`, `.ui-menu-*`; legacy `.bar-pop .ctx-pop .thread-menu .cc-menu .dock-pop .bot-picker .cmp-suggest .selection-quote` (glass.css:24-28) | Solid `--overlay-bg` (= `--surface-2`), `--overlay-border`, one shadow `0 8px 24px`. |
| Command palette | styles.css:572 `.palette`, `.palette-backdrop`; ui `.ui-dialog-bare` | Solid `--bg`/overlay, radius 16. e2e pins alpha 1 and no blur (fix-modal-surfaces.spec.ts:15-18). |
| Dialogs and sheets | ui/primitives.css:152-163 `.ui-scrim`, `.ui-dialog`; legacy styles.css:530 `.modal-backdrop`, `.modal`; `.web-sheet` (stage.css) | Solid. Scrim `--backdrop` (0.45 dark, 0.25 light). |
| Toasts | styles.css:482-490 `[data-sileo-viewport] [data-sileo-toast]` (sileo, lib/toast.tsx); `.stage-toast` (stage.css:182) | Solid `--surface-2`, `--shadow-2`. Goo canvas hidden. |
| Tooltip | ui/primitives.css:62 `.ui-tip` | Solid overlay. |
| Quick panel (own window) | styles.css:1758 + glass.css:30-35 `.quick-card` | The one true glass: `--glass-bg-strong` + `blur(24px) saturate(1.6)`. Window is `transparent: true`, no vibrancy (main/quick-entry.ts:23). Note styles.css:1758 uses `blur(24px) saturate(1.4)` too; glass.css loads later and wins. |
| Meetings overlay (own window) | main/overlay.ts:35-38; R/components/overlay/Overlay.tsx | `transparent` on macOS with `vibrancy: 'under-window'`, `visualEffectState: 'active'`. |
| Settings nav | styles.css:1415-1422 `.set-nav-wrap`, `.set-nav [role=tab]` | Solid, no card; selected = `--ui-sel`. |

### 2.2 Content layer (stays solid today)
| Surface | File : selector |
|---|---|
| Main inset panel | openbot.css:14-18 `.main` (margin 8px, radius `--radius-panel`, `--bg`, `html.vibrant .main` also solid) |
| Transcript, messages | chat-fidelity.css `.bubble.user` (14% Bot tint on `--surface`), `.bub-agent .assistant` (`--surface`, no border); styles.css `.transcript-col`, `.entry-row` |
| Cards and lists | openbot.css:20-23 `.card .list .digest .quiet-card .approval .report-card`; approval-fidelity.css `.approval.approval` |
| Documents, markdown, PDFs, code | styles.css `.md`, `.viewer-doc` (`--bg`), `.pdf-page` (#fff), code blocks `--code-bg`; exports always light (exportDoc.ts:58) |
| Web pages (Browser tab, Bot browser) | webview/iframe inside stage.css `.web-slot`, `.wb-item`; BotWebHost.tsx overlays a real webview and polls its slot rect |
| Stage content | stage.css:15-17 `.stage` (`--stage-bg`, dark: one step lighter surfaces `--stage-surface*`) |
| Settings rows and groups | styles.css:1439-1458 `.settings-body`, `.settings-page > .sec > *` (`--set-card` = surface 55% mix over page, already "T3's bg-card/40", :1446); settingRow.tsx `.set-row` |
| Inputs and buttons (in-flow) | glass.css:62-115: glass-look (hairline, tint) with no backdrop-filter |

## 3. Every current use of glass

### 3.1 Native (V)
- Main window: `vibrancy: vibrancyMaterial(dark)`, `visualEffectState: 'followWindow'` (E2E can force 'active'), `backgroundColor #00000000`, on macOS only and only if `!systemPreferences.accessibilityDisplayShouldReduceTransparency`. main/window.ts:84-99. Material: `sidebar` in dark, `popover` in light (main/frame.ts:35-36; light "sidebar" was too bright). Re-applied on `nativeTheme` `updated` (window.ts:102-103). Decided once at window creation: no listener for the Reduce Transparency setting changing, so a toggle needs a relaunch for the native layer while the CSS media query reacts live.
- Page is told via preload arg `--boathouse-vibrancy` -> `window.desktop.environment.vibrancy` -> `html.vibrant` (preload/index.ts:5; R/main.tsx:35).
- Frame chrome: `titleBarStyle: 'hiddenInset'` and traffic lights inset (main/frame.ts:28-32).
- Meetings overlay: `vibrancy: 'under-window'`, transparent, `hasShadow: false` (overlay.ts:35-38). Quick panel: transparent, `hasShadow: false`, no vibrancy "would fill the whole rectangle" (quick-entry.ts:23).
- Pinned by T/glassFrame.test.ts:9-24 and e2e/pr/feat-frame-vibrancy.spec.ts, fix-light-frame-glass.spec.ts (macOS only; vibrancy flat in background windows unless `BOATHOUSE_E2E_VIBRANCY_ACTIVE=1`).

### 3.2 CSS backdrop-filter (complete list, grep over packages/desktop/src, V)
| Selector | File:line | Value | Fallback |
|---|---|---|---|
| `.quick-card` | glass.css:32-33 (and styles.css:1758) | blur(24px) saturate(1.6) (styles.css copy 1.4) | glass.css:125 none under reduced transparency |
| `.sp-dock` | steerplan.css:2 | blur(12px) saturate(1.1) | steerplan.css:3 |
| `.chat-edge` | stage.css:285 | blur(16px) saturate(1.4) | none |
| `.cshell.cshell` | composer-shell.css:2 | `none` (explicit off) | n/a |
| `.top-rail` | toprail.css:98-99 | no filter set; only the `@supports not` and reduced-transparency solid fallbacks remain | dead code |

glass.css:121-126 lists `.glass, .glass-strong, .glass-capsule, .composer, .chat-float .btn, .viewer-head.float, .palette, .bar-pop, ... .modal-backdrop` as `backdrop-filter: none` under reduced transparency, though none of them set a filter in the normal state. The utilities `.glass`, `.glass-strong`, `.glass-capsule` exist (glass.css:7-9, 14-23) but `.glass` and `.glass-capsule` resolve to solid `--surface`, not blur.

### 3.3 Accessibility fallbacks (V, glass.css:118-147)
- `@media (prefers-reduced-transparency: reduce)`: `--glass-bg/-strong` become `--surface-2`, blur 0, `html.vibrant` backgrounds become `--bg`/`--glass-rail-bg`. Chromium supports this query (shipped about Chrome 118; web, R?), wired to macOS "Reduce transparency".
- `@supports not (backdrop-filter)`: tokens become solid.
- `@media (prefers-contrast: more)`: opaque fills, `--glass-border: --control-border`, 3px `--text` focus outline.
- `@media (prefers-reduced-motion: reduce)`: removes press scale.
- Note: the unfocused-window class `html.blurred` pauses CSS animation only (styles.css:2363). It does not stop compositing of backdrop-filter or native vibrancy.

## 4. Rules in tests and docs that a glass redesign touches

### 4.1 T/design-tokens.test.ts (219 lines)
- :9-11 gradients allow-list: "gradients only in the functional allow-list" (select chevron, skeleton, shimmer text, scroll-edge fade, onboarding halo, `.cd-undo`). A frosted highlight gradient or specular sheen fails here.
- :34-40 padding/margin/gap sit on the 4px grid (with a legacy set :14-32).
- :42-46 "literal durations are <=120ms except progress and ambient animations". Glass morphs or springs over 120ms need the ambient allow-list or a token.
- :48-51 `--radius-sm: 8px` and `--radius-lg: 16px`; :100-104 xl, panel, bubble 16. A "concentric/capsule" radius change breaks these.
- :53-61 markdown follows the theme; pdf page stays `#fff`; exports are light.
- :106-112 "glass: no highlight, one overlay shadow layer, neutral selected-row overlay": exactly 2 occurrences of `--glass-highlight: inset 0 0 0 0 transparent` and 2 of `--overlay-shadow: 0 8px 24px ...`, `--accent-soft` rgba(255,255,255,.07)/(0,0,0,.07). A real highlight or layered shadow token breaks this.
- :114-120 "backdrop blur only on the Quick panel, the top rail and the plan dock": the regex allows selectors containing `quick-card|top-rail|sp-dock`. Any new blur needs this list extended.
- :122-125 controls radius 8 (`.btn`, inputs). :127-132 rail active tile is a soft Bot-tinted square, never a ring/glow, `box-shadow: none` (rail-fidelity.css).
- :135-139 no uppercase tracked labels outside listed classes.
- :146-151 `.btn.primary` weight 500; 24px hit areas.
- :155-157 chat bottom backing opaque: `.chat:has(.composer-wrap)::before ... background: var(--bg)`. A translucent composer over the transcript fights this.
- :171-177 composer: "48px, radius 16, flat, neutral focus border, 32px radius-8 buttons", `box-shadow: none`, no `bot-ring`.
- :178-182 bubbles: owner 14% Bot tint, Bot raised `--surface`, radius 16.
- :183-192 shimmer is the only text-clipped gradient; replays: asserts `animation: shimmer-text 2s linear infinite` at :189.
- :196-204 approval card: radius 12, 3px amber bar gradient, neutral Approve.
- :208-218 plan dock: "radius 12 hairline, frosted ... blur(12px)" (:209).
- Settings scale tests :67-94: spacing set {0,2,4,8,12,16,24,32,48}, type sizes {11,12,13,15,17,22,28} on `.settings*`, `.set-*`, `.theme-*` rules.

### 4.2 T/uiRatchet.test.ts (+ uiRatchet.baseline.json)
- :44-46 no new raw `<button>` outside ui/ (per-file ceilings). :47-49 no new `document|window.addEventListener('mousedown'|'pointerdown')`. :50-55 "no new -pop or -menu popover classes" (baseline list of CSS classes ending `-pop` or `-menu`). A redesign that adds `.glass-pop` or `.foo-menu` fails; use `Popover`/`Menu`.

### 4.3 T/design-qa.test.ts (64 lines)
- :12-17 composer border neutral in every state: `border-color: var(--border|--border-strong|--control-border)`; no `.composer:focus-within` rule in styles.css.
- :19-22 global focus ring: `^:focus-visible { outline: 2px solid var(--text-2)` in styles.css.
- :36-38 "chat head is opaque": `.chat-head { border-bottom: 0; position: relative; z-index: 3; background: var(--bg)`.
- :49-54 `.mode-label` is plain text. :60-64 no focus rule uses accent, warn or bad.

### 4.4 T/glassFrame.test.ts (24 lines)
- :10 `html.vibrant .app { background: color-mix(in oklab, var(--glass-rail-bg) var(--frame-tint), transparent)`.
- :11-14 exactly two `--frame-tint` declarations in styles.css, each between 52 and 70%.
- :16-17 `.rail`, `.window-row`, `.app-body`, `#top-rail-slot` must not paint `background: var(--bg|--surface|--glass-rail-bg)`.
- :22-23 `vibrancyMaterial(true) === 'sidebar'`, `vibrancyMaterial(false) !== 'sidebar'`.

### 4.5 Other files named in the brief
- T/seamless.test.ts, T/r5verify.test.ts, T/noShims.test.ts: none assert anything visual. seamless pins Settings page order and plain wording (section 6). r5verify checks Crewmate colour contrast (`contrast(contrastOn(c), c) >= 4.5`, :9-13), a cheat sheet, folder case collision. noShims only checks re-export shims and import resolution. (V)
- T/theme-contrast.test.ts:9-18: text, text2, text3, accent, ok, warn, bad, info reach 4.5:1 on bg, surface, surface2, surfaceHover for every theme, and accentFg on accent. Translucent surfaces over a wallpaper are not covered; the test only checks hex tokens.
- protocol/src/themes.test.ts: ids list (:11); contrast matrices; `controlBorder`. T/appearance.test.ts:53-71 pins `--glass-rail-bg` per theme, Midnight `--frame-tint 100%`, and that Light keeps stylesheet `--bg-sunk`/`--stage-bg`.
- E2E (packages/desktop/e2e/pr): fix-modal-surfaces.spec.ts:6,15-18 "every dialog/menu/popover body is opaque (no backdrop blur, alpha 1)" plus scrim alpha >= 0.25 (:29-30); fix-menus-dialogs.spec.ts:92-95 "no glass ... backdrop blur ... outside the Quick panel and the top rail" expects an empty list; feat-top-rail.spec.ts:415-419 expects top-rail `backdrop-filter` none, background `rgba(0, 0, 0, 0)`, border 0; feat-frame-vibrancy.spec.ts:30 reduced-transparency fallback equals `var(--glass-rail-bg)`; themes-accent-fix.spec.ts:57 `.main` background equals the theme `bg`; feat-plus-open-light-glass.spec.ts:44-50 reads `--frame-tint` and the rail alpha.

### 4.6 Already failing or stale (replayed by hand, tests not run)
1. design-tokens.test.ts:114-120 fails: `.chat-edge` (stage.css:285) has `backdrop-filter: blur(16px)` and its selector is not in `quick-card|top-rail|sp-dock`. Replayed with node. (V)
2. design-tokens.test.ts:189 fails: it requires `animation: shimmer-text 2s linear infinite`, but commit 931315ff7 changed it to `steps(30)`; avatarMotion.test.ts:52 requires the stepped version. The two tests contradict. Replayed regex returned false. (V)
3. seamless.test.ts:11 expects `visibleSettingsPages(false)` = general, models, safety, connections, shortcuts, advanced. Current `SETTINGS_PAGES` also holds `backends` and only the three `advanced/*` pages are hidden (lib/nav.ts:8-16), so the result includes `backends`. By reading. (V)
4. settingsPages.test.ts:26-28 expects `computer: ['advanced/engines']`; plugins/computer/settings.tsx declares `page: 'advanced'`. By reading. (V)
5. e2e fix-menus-dialogs.spec.ts:92-95 would list `.chat-edge` and `.sp-dock` if they are on screen (the filter exempts only top-rail/tab classes).
Memory notes also record pre-existing red tests on build (core.clean, briefings); not re-checked. (R?)

## 5. Idle CPU/GPU safeguards (commit 931315ff7, 2026-12-03, V)
1. `html.blurred` pauses every CSS animation when the window is unfocused or `document.hidden`. App.tsx:67-75 (toggle on blur, focus, visibilitychange); styles.css:2363 `html.blurred *, ::before, ::after { animation-play-state: paused !important }`. Pinned: avatarMotion.test.ts:47, 51.
2. `.shimmer` text uses `steps(30)` (15 fps) because `background-position` repaints on the main thread. styles.css:777, 782. Pinned: avatarMotion.test.ts:52.
3. BotWebHost (React overlay that follows the Stage slot of a native webview) stops its per-frame rect poll when still: after 30 unchanged frames it checks every 250 ms, never while `document.hidden`, and wakes on pointermove, pointerup, keydown, resize, transitionrun, animationstart. components/BotWebHost.tsx (diff in the commit). Implication: a glass material that animates or morphs with `transitionrun` wakes the poll; layout shifts of the Stage slot should be rare.
4. Related existing guards: reduced-motion stops idle avatar loops (styles.css:2364-2366); `.entry-row { content-visibility: auto; contain-intrinsic-size: auto 120px }` (:2368, last 3 rows always render, hover/focus-within forced visible :2369; pinned avatarMotion.test.ts:49, 53). `content-visibility: auto` applies paint containment, which clips and isolates; a backdrop-filter inside or behind a row will not see content outside it.
5. What glass must not regress, from these rules: no always-running animation on glass surfaces; no backdrop-filter over a scrolling webview or transcript that repaints every frame at idle (streaming dots, shimmer and avatars repaint under a blur layer and force re-blur); no `will-change` layers kept alive for hidden windows; the unfocused-window pause must also cover any new infinite animation. Recommended gate: a measured idle CPU/GPU number (docs/perf.md exists, R?) with the window focused and blurred, glass on versus off, before merge.
6. Native vibrancy cost: `visualEffectState: 'followWindow'` makes the layer inactive (flat) when the window loses focus, which is cheap; do not switch the main window to `'active'` (only E2E does).

## 6. Settings shell and registry (V)

### 6.1 Shell
- R/pages/Settings.tsx (328 lines): left `.set-nav-wrap` (232px fixed by CSS, :1415) with `role=tablist` of page tabs, then `.settings-body > .settings-page#set-panel`. Narrow containers swap the nav for a `<select class=set-select>`. Esc returns to chat; ArrowUp/Down moves between tabs (:78-95, 106-124). Search box `SettingsSearch` at the top of the page.
- Pages (core owns the list): lib/nav.ts:8 `general, backends, models, safety, connections, shortcuts, advanced`, then Dev-mode-only `advanced/tuning`, `advanced/engines`, `advanced/server`. Labels from protocol/src/settingsNames.ts:8-11: General, Serving, Models, Safety, Connections, Shortcuts, Advanced, Agent tuning, Engines & Macs, Server & logs. Icons in Settings.tsx ICONS. Retired ids resolve via `ALIASES` (nav.ts:38-42).
- Look-and-feel controls live in `Appearance()` (Settings.tsx:180-217): Theme (Segmented light/dark/midnight), Panel side, Show Bot names, Accent (swatch radiogroup), Font, Text size; then "Bot chats" toggles. Registry ids `appearance.*`. Radius and chat width have no visible controls (registry "deleted", settingsRegistry.test.ts:94).
- Current styling is already T3-derived: `--set-card: surface 55%` "T3's bg-card/40" (styles.css:1446), grouped rows with hairlines and `--radius-md` group corners (styles.css:1444-1453; openbot.css:30-35). So "copy T3 for settings" is mostly a polish pass, not new structure.

### 6.2 How pages and rows register
- Core pages: hand-written sections in Settings.tsx and pages/Settings*.tsx using `Sec` (common.tsx:15: `<section class=sec data-setting>` + `<h2 class=sec-title>`) and `SettingRow` (settingRow.tsx:5-26: `.set-row` with `.set-row-copy` label (+ one-sentence `desc`) and `.set-row-control`; `block` for full-width controls; `data-setting` attribute).
- Plugin pages: `plugins/<id>/settings.tsx` exports `settingsPages: Record<string, SettingsBlock>`, where `SettingsBlock = { page, order?, Page: FC<{save, devMode}> }` (pages/common.tsx:13). Discovered with `import.meta.glob('../plugins/*/settings.tsx', {eager:true})` (Settings.tsx:41-42); rendered after the page's own sections, sorted by `order` (Settings.tsx:60-62). Plugins cannot add pages. Current blocks: computer -> advanced; devices -> connections, advanced, advanced/server; librarybackup -> connections; memory -> advanced; insight and routines export none.
- Schema-driven plugin rows: manifest `settings: SettingsSchema` (protocol/src/plugin.ts:9-11); R/plugins/SchemaSettings.tsx renders text, select, number, toggle fields as `SettingRow`s and saves `{plugins: {[id]: {[key]: value}}}`.
- Registry: packages/protocol/src/settings-registry.ts (276 lines, 124 `e(...)` entries). Metadata only (id, section/page, label, keywords, retired names, scope, key, tier everyday|more|dev, platforms, conditional). Pages tag each row with `data-setting="<id>"`; `rowShown(id, dev)` hides dev-tier rows (settingRow.tsx:29-32; a row without an entry never shows).

### 6.3 Tests that pin labels, ids and order
- T/settingsFreeze.test.ts:8-10: exact `SETTINGS_PAGES` order, exact `ADVANCED_PAGES`, exact `Object.keys(ALIASES)`; also freezes all keyboard `SHORTCUTS`.
- T/settingsPages.test.ts:20-29: ICONS ids equal `SETTINGS_PAGES` in order; plugin blocks only join existing pages; fixed plugin->page map (one entry stale, section 4.6 item 4). :31-38 old shim paths gone, Settings has no hardcoded plugin pages and keeps the `import.meta.glob` line.
- T/settingsNavHelper.test.ts:9-15: Settings.tsx must contain `label: SETTINGS_PAGE_LABELS[id]`; e2e `PAGE_LABELS` equal the protocol labels. :17-28 e2e `pageOf` resolves every alias and old tab labels.
- T/settingsRegistry.test.ts: :23-37 every registry id is marked in the renderer exactly once (a `setting=`, `data-setting=`, `tag(` or `num(` line) and nothing unregistered; :40-50 a `<SettingRow setting=... label=...>` on one line must carry the registry label; :53-68 rows in single-page files must be registered for that page; :70-72 `rowShown('x')` names a registry row; :74-79 sections are real pages or Bot tabs, Dev pages hold dev rows only; :81-83 Context fields mirror; :85-98 tier gating and a list of retired ids; :100-104 row carries `data-setting`; :106-109 iOS marks fixed list; :111-119 permission rows are everyday on a page everyone sees.
- protocol/src/settings-registry.test.ts (69 lines) and T/settingsNames.test.ts (42 lines) also pin names (not read in full; R?).
- T/seamless.test.ts:10-20 plain-language: `PLAIN.devSection 'Advanced'`, `devLabel 'Dev mode'`, section hints keys and no jargon words (plugin, container, token, MCP, subagent); stale on the page list.
- design-tokens.test.ts:67-94 Settings spacing and type scale (above).
- Settings keys: `PATCH` partial settings; `theme`, `accent`, etc. in protocol/src/index.ts:179-186. Adding a new look setting (for example glass intensity) needs a registry entry, a `data-setting` mark exactly once, a settings default (index.ts:466), server validation (packages/server/src/settings.ts) and probably iOS if shared.

## 7. Decisions for the design owner

1. Q: What does "glass" mean on a Chromium surface inside Electron 45?
   Options: (a) keep native NSVisualEffectView vibrancy and extend it (more areas, same API); (b) add a third-party NSGlassEffectView wrapper (electron-liquid-glass, macOS 26+ only, needs `transparent: true`, conflicts with `vibrancy`; web, R?); (c) CSS backdrop-filter emulation inside the page; (d) a mix.
   Recommend (a)+(c): keep native vibrancy for the window frame, emulate inside the page with backdrop-filter on a small set of floating chrome only. Treat (b) as a later spike, not part of the first build, because it adds a native dependency and a macOS-version split.
2. Q: Which layers become glass?
   Options: (i) frame only, as today; (ii) frame + floating chrome (composer, popovers, menus, palette, toasts, plan dock, tab strip); (iii) everything including settings cards and the panel.
   Recommend (ii), per Apple's guidance not to put glass in the content layer (web, R?). Keep transcript, documents, cards, web pages, code and Settings rows solid. Dialogs and menus carry text, so give them a high-opacity fill (the current 90% `--glass-bg-strong`) rather than clear glass.
3. Q: "All themes": how does glass work in Dark, Light and Midnight?
   Midnight is a solid-black T3 look by decision (`--frame-tint 100%`, appearance.ts:32). Options: make Midnight translucent too; keep Midnight opaque as the "no vibrancy" theme; or add an owner setting (Glass: on/off, or Clear/Tinted like macOS).
   Recommend glass in all three, with Midnight using a deeper tint (about 85%+) rather than 100%, plus a single "Reduce glass" or intensity control in Appearance. Note any new setting costs registry, server, test and possibly iOS and extension work.
4. Q: The existing rules (no gradients, no glow, no backdrop-filter on controls or composer, modals solid). Overrule or narrow?
   Options: rewrite docs/ui/REFERENCE.md (generated from styles.css/ui.tsx; a stale-check test exists) and docs/ui-rules.md and update the tests in section 4; or carve a narrow exception list.
   Recommend a deliberate rewrite: one "Materials" section naming the allowed glass surfaces, a `--material-*` token set (thin, regular, thick plus a fixed highlight and edge), and updated assertions (design-tokens.test.ts :106-120, :171-177, :208-209; fix-modal-surfaces and fix-menus-dialogs e2e). Without this the build is red on arrival.
5. Q: Specular highlight and layered shadow.
   `--glass-highlight` is pinned as a no-op and `--overlay-shadow` as a single layer (design-tokens.test.ts:106-112). Options: keep both off (flat frost, hairline edge); or allow a 1px inner top highlight.
   Recommend a hairline edge (`--glass-border`) plus at most a 1px inset top highlight, no gradients, to stay inside "no AI slop"; update the two count assertions.
6. Q: Radius and the Settings radius presets.
   Concentric corners are already used (glass.css:42-47) but `radius` presets (sharp/default/round) override the tokens inline and are not user-visible. Recommend leaving the 8/12/16 scale and deleting the unused `radius` setting path or leaving it alone, to avoid fighting tests :48-51 and :100-104.
7. Q: Fallbacks. Reduced Transparency, Increase Contrast and non-macOS must stay solid.
   Native vibrancy is decided once at window creation (window.ts:84-85), so toggling Reduce Transparency needs a relaunch while CSS reacts live.
   Recommend subscribing to the accessibility change in main (R?, not verified which Electron event) and applying `setVibrancy(null)` live, and giving Windows/Linux a solid theme (they get no `.vibrant`, so the same code path already works).
8. Q: Performance budget.
   Options: unlimited blur layers; or a budget (for example at most 3 simultaneous backdrop-filter layers, none over the transcript or a webview, none animating at idle).
   Recommend a budget with an idle CPU/GPU measurement gate and `html.blurred` (extend it to remove backdrop-filter when the window is unfocused if measurement shows a cost). The quick card and plan dock are already measured-safe cases; the tab strip and composer over a scrolling transcript are the risky ones.
9. Q: Top rail and tab strip.
   They were de-glassed in #1115 ("the row is above the panel, the chat no longer scrolls under it", feat-top-rail.spec.ts:416). Recommend leaving the strip transparent over the frame tint (it already shows vibrancy) rather than adding a blur there; the active tab stays the Stage's solid surface so it joins the panel.
10. Q: Settings "copy T3".
    Structure already matches T3 (grouped cards, left nav, search). Recommend a polish-only pass (spacing, group card tint on the shared material, nav selected state) and no change to page ids, labels or registry, which are frozen by five tests. Any reorder means updating settingsFreeze, settingsPages, settingsNavHelper, settingsRegistry, seamless and e2e `settingsNav.ts` together.
11. Q: Fix the red tests first?
    Recommend a first commit that repairs section 4.6 items 1-4 (allow `.chat-edge` or remove its blur; pick `steps(30)` in design-tokens.test.ts:189; update seamless and settingsPages expectations), so the glass PR's failures are all its own.

## 8. Sources
- Repo (local): files cited inline above, commit 931315ff7 (`git show`).
- Apple Human Interface Guidelines, Materials: https://developer.apple.com/design/human-interface-guidelines/materials (summary only via search; R?)
- Apple, Adopting Liquid Glass: https://developer.apple.com/documentation/technologyoverviews/adopting-liquid-glass (search summary; R?)
- WWDC25 session 219: https://developer.apple.com/videos/play/wwdc2025/219/ (search summary; R?)
- electron-liquid-glass README: https://app.unpkg.com/electron-liquid-glass@1.0.1/files/README.md (macOS 26+, Electron 30+, `transparent: true`, do not combine with `vibrancy`; search summary; R?)
- Electron PR 48376 (macOS 26 WindowServer GPU spike, corner mask): https://releases.electronjs.org/pr/48376 (R?)
- Chrome, prefers-reduced-transparency: https://developer.chrome.com/blog/css-prefers-reduced-transparency (R?; Chrome 118 or 119, macOS wired to Reduce Transparency)
