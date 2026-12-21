# Rendering the glass look in Tabs (Electron 45.3.4, Chromium 156, macOS 26+)

Date 2026-12-19. Marks: [V] verified (source or probe run today), [R] recalled, not verified.
Path prefix W = /Users/natejly/Desktop/personal-agent/wt-graph/packages/desktop/src (main-process files are in W/main/, CSS in W/renderer/src/ and W/renderer/src/components/; cites below omit the subfolder)

## Recommendation (one line)
Keep native NSVisualEffectView vibrancy (public API) as the only real "see the desktop" layer, restricted to the frame/rail, and build the glass look in CSS with layered, flat-cost surfaces: one backdrop-filter surface per floating control (max ~3 visible at once), no SVG refraction in the app shell. Do not adopt electron-liquid-glass for shipping. Revisit only if Electron lands a public glass API.

## 1. Native layer

Facts
- Electron 45.3.4 ships Chromium 156.0.8078.100 [V: probe run in Electron 45.3.4 binary from wt-base node_modules, process.versions.chrome]. Release notes for 45 (2026-10-21) list Chromium 156.0.8078.48, Node 24.22.0, V8 15.6, and no vibrancy/transparency/glass change [V: https://www.electronjs.org/blog/electron-45-0].
- Vibrancy materials in Electron 45 typings: 'titlebar','selection','menu','popover','sidebar','header','sheet','window','hud','fullscreen-ui','tooltip','content','under-window','under-page' (constructor also 'appearance-based'); visualEffectState 'followWindow'|'active'|'inactive' [V: electron.d.ts lines 4033, 4530, 4537 in wt-base/node_modules/.pnpm/electron@45.3.4/node_modules/electron; https://www.electronjs.org/docs/latest/api/browser-window]. setVibrancy has an options arg (VibrancyOptions) [V: electron.d.ts:6892].
- Electron 45 has no Liquid Glass / NSGlassEffectView API: probe shows typeof win.setGlassEffect and win.isGlassEffectSupported both "undefined" [V].
- The upstream attempt, electron/electron PR #50415 "feat: add native Liquid Glass support on macOS 26+" (felixrieseberg, opened 2026-03-22; proposed glassEffect option, setGlassEffect, setGlassEffectRegions, isGlassEffectSupported; style regular|clear, cornerRadius, tintColor; labels target/42-x-y, target/43-x-y, wip, api-review/requested) was CLOSED on 2026-06-30 with no stated reason; commenters in Jul-Sep 2026 still ask for it [V: https://github.com/electron/electron/pull/50415]. I found no Electron release note through 45 that adds it [V for 43 and 45 notes; 44 and 46 not read: recalled, not verified].
- Community: electron-liquid-glass (Meridius Labs, MIT, 596 stars, 1 open issue, 11 open PRs, 44 commits, empty Releases page). Native addon that inserts NSGlassEffectView behind web content, falls back to NSVisualEffectView on older macOS. README credits Apple's private NSGlassEffectView API "reverse-engineered"; needs macOS 26+, Electron 30+, Node 22+; requires transparent:true; says do not also set vibrancy (looks blurry); needs setWindowButtonVisibility(true); applied after did-finish-load; options cornerRadius, tintColor, opaque; unstable_setVariant/Scrim/Subdued marked "DO NOT USE IN PROD"; view management (remove/update) is an unchecked roadmap item [V: https://github.com/Meridius-Labs/electron-liquid-glass]. A Qt wrapper's README says AppKit documents NSGlassEffectView publicly with Regular and Clear, extra variants are private values [V via search summary: https://github.com/fsalinas26/qt-liquid-glass; treat as secondary].
- A PR commenter (illixion, 2026-09-21) says VS Code's main process is hardened-runtime signed with library validation and lacks disable-library-validation, which blocks a third-party .node addon; that concerns VS Code's signing, not Electron generally [V: PR #50415]. Tabs ships via Grain Local Signing (memory note) and may hit the same library-validation issue: [R, untested].
- Electron 37.6.0 fixed excessive WindowServer GPU usage on macOS 26 [V: GitHub release v37.6.0, "Fixed excessive WindowServer GPU usage on macOS Tahoe 26", PR #48400].

Risks of the addon: private API (can break on any macOS point release), native module rebuild per Electron bump (Tabs already moves Electron fast: 33 to 45), hardened-runtime/library-validation signing, a transparent window with the glass view sibling to the web view means one glass rectangle (or regions) not per-element glass, no per-element rounded regions without managing several views (view management unfinished), App Store ineligible (Mac App Store not Tabs's channel). Also the addon does not do the visualEffectState/Reduce Transparency handling for you.

Tabs today (all [V], file:line)
- window.ts:85 wantVibrancy = darwin && !systemPreferences.accessibilityDisplayShouldReduceTransparency. That property is DEPRECATED; use nativeTheme.prefersReducedTransparency [V: electron.d.ts:15284, docs system-preferences]. It is evaluated once at window creation: toggling Reduce Transparency while running does not re-create the window or toggle vibrancy (only the CSS media query reacts) [V from code: `vibrant` const; the sync() handler at window.ts:102 only re-applies].
- window.ts:93-99: main window backgroundColor #00000000 when vibrant, vibrancy via vibrancyMaterial, visualEffectState 'followWindow' (E2E env forces 'active'), additionalArguments --boathouse-vibrancy (renderer adds html.vibrant). Note the main window is NOT `transparent:true`; vibrancy works with a transparent backgroundColor and hiddenInset title bar.
- frame.ts:36: vibrancyMaterial = dark ? 'sidebar' : 'popover'; comment says 'sidebar' read as opaque in light.
- window.ts:102: nativeTheme 'updated' re-applies background and setVibrancy so the material follows themeSource.
- quick-entry.ts:23: transparent:true, backgroundColor #00000000, hasShadow:false, NO vibrancy (comment: vibrancy would fill the whole rectangle); the card does its own backdrop-filter in CSS (styles.css:1758, glass.css:30). Caveat: in a transparent window, CSS backdrop-filter blurs only what is inside the page (nothing, it is transparent), not the desktop [R: Chromium compositor limitation, widely reported; not tested here]. So .quick-card's blur is effectively a tinted card over the desktop unless native vibrancy is present. Decide: add vibrancy 'hud'/'popover' with a mask or accept flat tint.
- overlay.ts:33-38: darwin transparent window with vibrancy 'under-window', visualEffectState 'active'; the whole rectangle is vibrant.
- Renderer: html.vibrant makes html/body/#root transparent, .app is color-mix(--glass-rail-bg var(--frame-tint)) over vibrancy, .main solid var(--bg), .rail transparent (glass.css:54-63). Blur tokens --glass-blur are 0px in dark theme; backdrop-filter used only by .quick-card, .sp-dock (steerplan.css:2, blur 12px), .chat-edge (stage.css:285, blur 16px), top-rail comment at toprail.css:97-99 (no blur set). Composer explicitly disables it (composer-shell.css:2). Popovers/menus are deliberately opaque (glass.css:22-27).
- Reduced transparency fallback in CSS: glass.css:117-129, toprail.css:99, steerplan.css:3. Increase contrast: glass.css:134-144. Reduced motion: glass.css:145.
- Contrast math already derived in styles.css:161-172: frame tint 55% light / 65% dark chosen so rail labels keep 4.5:1 over worst-case black/white desktop.

## 2. CSS glass
- backdrop-filter is Baseline 2024 [V: MDN]. In this Electron: CSS.supports('backdrop-filter','blur(5px) saturate(1.4)') true; CSS.supports('backdrop-filter','url(#f)') true [V: probe].
- Backdrop root pitfall: an ancestor with opacity<1, filter, mask, clip-path, mix-blend-mode, will-change of those, or its own backdrop-filter limits what the child blurs to content inside that ancestor [V: MDN]. Consequence for Tabs: any parent fade (opacity animation) around a glass child makes it blur nothing.
- Edge recipe (cheap, no filter): 1px border with rgba of text at 10-14% (Tabs already --glass-border), inset 0 1px 0 rgba(255,255,255,.35 light/.12 dark) top highlight, optional inset 0 -1px 0 low-alpha bottom, soft layered outer shadow (--glass-shadow). Specular via a ::before linear-gradient (white 18% to transparent over top 40%) [R: standard technique]. Tabs sets --glass-highlight to none (styles.css:87,175); a design decision whether to turn it back on.
- Material recipe over live content: background color-mix(surface 55-72%, transparent) + backdrop-filter: blur(16-24px) saturate(1.4-1.8) [R: typical; Tabs's existing values 12-24px / 1.1-1.6 are in range]. Brightness/contrast filter tweaks help only for tuning legibility; saturate boosts the "wet" look.
- SVG displacement refraction: backdrop-filter:url(#f) with feDisplacementMap works only in Chromium family; Safari/Firefox do not support it [V: multiple secondary sources via search, e.g. https://dev.to/dimonb19a/liquid-glass-needs-a-ladder-394j, https://connect.mozilla.org/t5/ideas/support-svg-filters-in-backdrop-filter-for-advanced-glass/idc-p/98505; in Electron irrelevant since Chromium is the only engine]. Known issues from the same sources: displacement map must be regenerated when the element size changes; a flash of transparency if the filter is referenced before the SVG is in the DOM; a demo crashing Chrome (anecdotal) [V-secondary]. Cost: unmeasured by me; it runs a software-ish filter chain over the backdrop each frame [R]; avoid for anything that scrolls, resizes or animates. If used at all: one fixed-size hero element (e.g. the composer pill or a toast), never full-width bars.
- Honest note: CSS cannot see the desktop behind the window. Only native vibrancy shows the wallpaper. So "glass over content" (CSS) and "glass over desktop" (native) are two different layers; design each separately.

## 3. Media queries and the macOS mapping
- prefers-reduced-transparency: shipped in Chrome 118 [V: Chrome blog says Chrome 118 first ships it; MDN: experimental, limited availability; web-features explorer says 119; MDN labels it experimental/limited availability]. In Electron 45 / Chromium 156 the query parses (media string "(prefers-reduced-transparency)") [V: probe]. Probe value false with the setting off [V]; that it turns true when System Settings > Accessibility > Display > Reduce transparency is on is [R, not tested because I must not change owner settings]. nativeTheme.prefersReducedTransparency exists and reads the same setting [V: electron.d.ts:10752 and docs].
- prefers-contrast: probe: more=false, no-preference=true with Increase contrast off [V]. nativeTheme.shouldUseHighContrastColors (macOS, Windows) reflects Increase contrast [V docs]. That Chromium maps it to prefers-contrast:more on macOS is [R].
- prefers-reduced-motion: supported, false with setting off [V: probe]; mapping from macOS Reduce motion [R].
- prefers-color-scheme: matches dark (true) with themeSource following the OS dark mode [V: probe, nativeTheme.shouldUseDarkColors true]. Tabs sets themeSource from the app theme (ipc setTheme), so the media query follows the app theme, not the OS, when overridden [V from comment window.ts:101, behaviour of themeSource per docs].
- The probe Mac reports ProductVersion 27.3 (build 26C62) [V: sw_vers], on which Reduce Transparency and Increase Contrast are both off, and `defaults` keys were absent. Two things the OS setting will not tell you: it gives no live event in the main process guard for wantVibrancy (see section 1).
- UA reports "Mac OS X 10_15_7" (frozen) [V], so never UA-sniff macOS 26; use process.getSystemVersion()/os.release in main [R] and pass a flag.

## 4. Performance
Not benchmarked here (no GPU capture was run). Recalled guidance, all [R] unless noted:
- Each backdrop-filter element forces a render pass that reads back the area behind it and blurs it each time the backdrop or the element changes; cost scales with area x blur radius, and the filter is re-run whenever anything behind it repaints.
- Native vibrancy is composited by WindowServer, so it is cheap for the app but is not free: a macOS 26 WindowServer GPU usage regression existed and was fixed in Electron 37.6.0 [V: release notes per search].
- Sane budget: 2-3 simultaneous backdrop-filter surfaces, each small (bars, chips, toasts), blur <= 24px; one large surface at most. Avoid: blur over video, <webview>/browser pane (Tabs's Bot browser), the streaming chat (constant repaint), animating content, full-window blur, nested blur, blur on an element whose ancestor animates opacity (also breaks the backdrop root).
- Animate transform/opacity of the glass element itself only when it has no ancestor with opacity<1 (backdrop root rule [V]); fading in a blurred element makes Chromium re-rasterize.
- Measure in Electron: DevTools Performance with "Layers" and Rendering > "Paint flashing" and "Frame rendering stats" [R]; Activity Monitor GPU / `sudo powermetrics --samplers gpu_power` (needs sudo, do not run casually) [R]; electron `app.getAppMetrics()` gives GPU process CPU [V: documented API]; chrome://gpu from a window; compare A/B with the blur off via a data attribute. For Tabs: run the existing e2e screenshot harness with BOATHOUSE_NO_FOCUS=1 under audit-1219/tools/heavy.sh and sample app.getAppMetrics() over 10s of streaming chat.

## 5. Legibility (WCAG 4.5:1 for text, 3:1 for UI boundaries/1.4.11)
- Rule Tabs already follows: text sits on solid or near-solid fills; glass carries only controls and short labels (glass.css header comment).
- Compute contrast against the worst-case backdrop, not the average: for a surface at alpha a over a backdrop of luminance Lb in [black, white], the composite is a*fill + (1-a)*backdrop; take both extremes (black and white wallpaper), pick alpha so both pass. Tabs's existing derivation at styles.css:161-172 is the model (frame tint floor 52% light; do not go below without re-deriving).
- Blur and saturate do not change worst-case maths for flat wallpapers but high-frequency content (text under text) can cause failures; keep an opacity floor of ~72% for any surface that carries body-size text over scrolling content and ~88-90% for menus (Tabs uses 90%, glass.css :strong).
- Add a text-shadow only as last resort; prefer raising fill alpha. Check with a script sampling the rendered pixel under each label over two extreme backdrops (verifiable here: see section 7).
- Increase Contrast must give: opaque fill, solid border at >=3:1, no highlights (Tabs glass.css:134-144 does).

## 6. Recommended approach for Tabs
1. Native: keep vibrancy on the main window only (sidebar dark / popover light as today, window.ts:93, frame.ts:36); no addon. Replace systemPreferences.accessibilityDisplayShouldReduceTransparency with nativeTheme.prefersReducedTransparency and make it live. WARNING: Electron docs list the 'updated' triggers as shouldUseDarkColors, shouldUseHighContrastColors, shouldUseInvertedColorScheme (plus themeSource); prefersReducedTransparency is NOT listed, so do not rely on 'updated' for it. Safer: renderer watches matchMedia('(prefers-reduced-transparency)') change and tells main by IPC, or main re-reads nativeTheme.prefersReducedTransparency on focus. Untested [R].
2. Material system in CSS, three tiers: frame (native vibrancy + tint, done), floating glass (composer dock, toasts, top bars: backdrop-filter, 14-20px blur, saturate 1.4-1.6, surface alpha 62-74%, edge highlight on), solid content and menus (unchanged). One token set --glass-* feeding both themes, as exists. Turn the highlight token on (inset top highlight + 1px edge) for floating tier only.
3. No SVG displacement in v1. Optionally prototype on a single toast/composer behind a flag, Chromium-only is not a problem in Electron, but resize cost and map regeneration are.
4. Quick-entry and overlay: decide per window (see decisions). Overlay already has native vibrancy over the whole rectangle; quick-entry can add vibrancy if the window is a plain rounded rect (set via mask not available in Electron: [R] use a rectangular window sized to the card).
5. Fallbacks:
   - Reduce Transparency: opaque surfaces, no backdrop-filter, no vibrancy (exists; make it live-updating).
   - Increase Contrast: opaque fill, hard border, 3px focus ring (exists).
   - Reduce Motion: no spring scale (exists).
   - Linux/Windows: no vibrancy (window.ts:85), solid frame (--glass-rail-bg opaque), CSS backdrop-filter works (Chromium) but wallpaper is not visible, so floating glass blurs only in-app content; ship the same tokens with higher alpha (+10 points) [recommended, R]. Windows 11 backgroundMaterial exists in Electron [R, not relevant to Tabs today].
   - Older macOS (<26): NSVisualEffectView still works the same; CSS identical. Nothing in this plan requires macOS 26 (it is not a Liquid Glass clone, it is Liquid-Glass-flavoured).
6. Add a CI-free "glass sweep" to the design QA: screenshots in light/dark x {default, reduce transparency, increase contrast} over a striped and a black backdrop.

## 7. What can be verified on this Mac
- Verified today: Electron 45.3.4 binary in wt-base node_modules runs (via heavy.sh, BOATHOUSE_NO_FOCUS=1, userData in scratchpad); media queries and backdrop-filter url() parse; glass API absent.
- Doable: screenshots of the main window at both themes over a striped backdrop (existing Tabs method per frame.ts comment), contrast sampling by capturePage, app.getAppMetrics GPU CPU, toggling `nativeTheme.themeSource`.
- Needs the owner or is unsafe: toggling Reduce Transparency/Increase Contrast in System Settings (changes owner's settings; ask first), a GPU power trace (sudo), signing/library-validation test of electron-liquid-glass (needs install of a third-party native module: out of scope), a real macOS 26 Liquid Glass reference (the machine reports macOS 27.3; reference-compare with Apple's apps only visually).

## Sources
- https://www.electronjs.org/docs/latest/api/browser-window, /api/native-theme, /api/system-preferences, /blog/electron-45-0
- https://github.com/electron/electron/pull/50415
- https://github.com/Meridius-Labs/electron-liquid-glass
- https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Properties/backdrop-filter
- https://developer.chrome.com/blog/css-prefers-reduced-transparency
- https://dev.to/dimonb19a/liquid-glass-needs-a-ladder-394j (secondary)
- Probe script: /private/tmp/claude-501/s/466517303421/scratchpad/probe/main.js

## Fact check (2026-12-19, adversarial pass)

Re-opened: local electron.d.ts 45.3.4, window.ts / frame.ts / quick-entry.ts / overlay.ts, Electron 45 blog, PR #50415, electron-liquid-glass README, MDN backdrop-filter and prefers-reduced-transparency, Chrome blog, Electron native-theme docs, GitHub release v37.6.0.

Changed
- Path prefix: files are under src/main/ and src/renderer/src/, not src/ directly (note added). Line numbers checked and correct: window.ts 85, 93-99 (vibrancy at 95), 102; frame.ts 36; quick-entry.ts 23; overlay.ts 33-38.
- Section 6 item 1: the proposed nativeTheme 'updated' listener will likely not fire for Reduce Transparency (documented triggers omit it). Replaced with renderer media-query-to-IPC or re-read on focus; marked untested.
- PR #50415 library-validation comment: scoped to VS Code's signing (illixion), not Electron generally.
- v37.6.0 WindowServer fix: now verified on the release page (PR #48400).
- prefers-reduced-transparency: Chrome 118 verified; MDN says experimental / limited availability.

Confirmed: Electron 45.3.4 (blog: Chromium 156.0.8078.48, Node 24.22.0, V8 15.6, 2026-10-21, no vibrancy/glass change), vibrancy material list, visualEffectState, setVibrancy animationDuration option, no setGlassEffect in typings, PR #50415 metadata and API names, liquid-glass README facts (596 stars, MIT, macOS 26+, Electron 30+, Node 22+, transparent:true, no vibrancy, did-finish-load, cornerRadius/tintColor/opaque, view management unchecked), backdrop-filter Baseline 2024, backdrop-root list, url() allowed, deprecated accessibilityDisplayShouldReduceTransparency, backgroundMaterial in typings, shouldUseHighContrastColors macOS+Windows.

Still unverifiable: probe results (Chromium .100, media query values) not re-run; backdrop-filter blurring nothing in transparent windows; Chromium mapping of Increase Contrast / Reduce Motion to media queries; SVG displacement cost; performance guidance; runtime toggle behaviour of Reduce Transparency; hardened-runtime effect on Grain Local Signing; liquid-glass issue/PR/commit counts; Electron 44/46 notes.
