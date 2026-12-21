# REFERENCE-HIG: native macOS targets for Tabs

Written 2026-12-20 for the native-Mac audit and build packages (NM-*). Builders and auditors measure against the numbers below. Every number carries a source tag and a source id. If a row has no number, the number is unknown and the row says so.

## 0. How to read this file

Source quality tags (best first):

| Tag | Meaning |
|---|---|
| [A] | Apple, read as text from the Apple HIG JSON endpoint on 2026-12-20. Endpoint pattern `https://developer.apple.com/tutorials/data/design/human-interface-guidelines/<page>.json` (the HTML page at `https://developer.apple.com/design/human-interface-guidelines/<page>` is rendered by script and cannot be read without a browser). Extracted text is in `native-mac/tools/hig-json/<page>.txt`. |
| [M] | Measured on this Mac (macOS 27.3, build 26C62, arm64, SDK 27.3, Swift 6.4) by running AppKit. The API that answered is linked. Programs and raw output: `native-mac/tools/hig-measure/`. This is the real macOS 27 value, not a recollection. It is a measurement of this OS build, not an Apple-published spec. Apple says documented colour values "may fluctuate from release to release" [A S2]. |
| [P] | Probe in Electron 45.3.4 (Chromium 156.0.8078.100) on this Mac. Script and output in `native-mac/tools/hig-measure/electron-probe*`. |
| [E] | Electron 45.3.4 docs (tag v45.3.4, `https://github.com/electron/electron/blob/v45.3.4/docs/<path>.md`) or the typings in `node_modules/.pnpm/electron@45.3.4/node_modules/electron/electron.d.ts`. |
| [W] | WWDC25 session page or Apple developer documentation page (script-rendered; text taken from `audit-1219/design/apple-glass.md`, which re-fetched the Apple JSON and WWDC pages on 2026-12-19). |
| [N] | Press only, no Apple page. Treat as unconfirmed. |
| [U] | Unknown. Nobody published it and I did not measure it. |

Nothing is labelled "recalled". A recalled number is written as [U].

Source ids (URL list):

- S1 HIG Typography https://developer.apple.com/design/human-interface-guidelines/typography
- S2 HIG Color https://developer.apple.com/design/human-interface-guidelines/color
- S3 HIG Materials https://developer.apple.com/design/human-interface-guidelines/materials
- S4 HIG Toolbars https://developer.apple.com/design/human-interface-guidelines/toolbars
- S5 HIG Sidebars https://developer.apple.com/design/human-interface-guidelines/sidebars
- S6 HIG Windows https://developer.apple.com/design/human-interface-guidelines/windows
- S7 HIG Buttons https://developer.apple.com/design/human-interface-guidelines/buttons
- S8 HIG Toggles https://developer.apple.com/design/human-interface-guidelines/toggles
- S9 HIG Sliders https://developer.apple.com/design/human-interface-guidelines/sliders
- S10 HIG Menus https://developer.apple.com/design/human-interface-guidelines/menus
- S11 HIG The menu bar https://developer.apple.com/design/human-interface-guidelines/the-menu-bar
- S12 HIG Context menus https://developer.apple.com/design/human-interface-guidelines/context-menus
- S13 HIG Alerts https://developer.apple.com/design/human-interface-guidelines/alerts
- S14 HIG Sheets https://developer.apple.com/design/human-interface-guidelines/sheets
- S15 HIG Popovers https://developer.apple.com/design/human-interface-guidelines/popovers
- S16 HIG Notifications https://developer.apple.com/design/human-interface-guidelines/notifications
- S17 HIG Pointing devices https://developer.apple.com/design/human-interface-guidelines/pointing-devices
- S18 HIG Keyboards https://developer.apple.com/design/human-interface-guidelines/keyboards
- S19 HIG Accessibility https://developer.apple.com/design/human-interface-guidelines/accessibility
- S20 HIG Scroll views https://developer.apple.com/design/human-interface-guidelines/scroll-views
- S21 HIG Search fields https://developer.apple.com/design/human-interface-guidelines/search-fields
- S22 HIG Split views https://developer.apple.com/design/human-interface-guidelines/split-views
- S23 HIG Dark Mode https://developer.apple.com/design/human-interface-guidelines/dark-mode
- S24 HIG Going full screen https://developer.apple.com/design/human-interface-guidelines/going-full-screen
- S25 HIG Segmented controls https://developer.apple.com/design/human-interface-guidelines/segmented-controls
- S26 HIG Text fields https://developer.apple.com/design/human-interface-guidelines/text-fields
- S27 HIG Pop-up buttons https://developer.apple.com/design/human-interface-guidelines/pop-up-buttons
- S28 HIG Layout https://developer.apple.com/design/human-interface-guidelines/layout
- AK-NSColor https://developer.apple.com/documentation/appkit/nscolor
- AK-NSControl https://developer.apple.com/documentation/appkit/nscontrol/controlsize
- AK-NSWindow https://developer.apple.com/documentation/appkit/nswindow ; toolbar style https://developer.apple.com/documentation/appkit/nswindow/toolbarstyle-swift.enum
- AK-NSSplitViewItem https://developer.apple.com/documentation/appkit/nssplitviewitem
- AK-NSTableView https://developer.apple.com/documentation/appkit/nstableview/rowsizestyle
- AK-NSMenu https://developer.apple.com/documentation/appkit/nsmenu
- AK-NSAlert https://developer.apple.com/documentation/appkit/nsalert
- AK-NSFont https://developer.apple.com/documentation/appkit/nsfont
- AK-NSScroller https://developer.apple.com/documentation/appkit/nsscroller
- AK-NSGlass https://developer.apple.com/documentation/appkit/nsglasseffectview
- WWDC25-310 https://developer.apple.com/videos/play/wwdc2025/310/ ; WWDC25-219 https://developer.apple.com/videos/play/wwdc2025/219/ ; WWDC25-356 https://developer.apple.com/videos/play/wwdc2025/356/
- AdoptLG https://developer.apple.com/documentation/TechnologyOverviews/adopting-liquid-glass
- WWDC26-122 (Platforms State of the Union recap) https://developer.apple.com/videos/play/wwdc2026/122/
- N1 Cult of Mac macOS 27 changes https://www.cultofmac.com/news/liquid-glass-changes-ios-27-macos-27 ; N2 MacRumors https://macrumors.com/2026/06/09/macos-golden-gate-liquid-glass/ ; N3 9to5Mac https://9to5mac.com/2026/09/22/macos-27-gives-you-more-control-over-liquid-glass/
- Electron docs root https://www.electronjs.org/docs/latest/ . Page ids: E-bw `api/browser-window`, E-bwo `api/structures/base-window-options`, E-menuitem `api/menu-item`, E-menu `api/menu`, E-sp `api/system-preferences`, E-nt `api/native-theme`, E-dialog `api/dialog`, E-notif `api/notification`, E-dock `api/dock`, E-app `api/app`, E-ni `api/native-image`, E-title `tutorial/custom-title-bar`
- Prior in-repo notes: `audit-1219/design/apple-glass.md` (Apple glass), `audit-1219/design/electron-glass.md` (Electron glass), `audit-1219/design/liquid-glass-spec.md` (Messages screenshot measurements, owner reference).

Honest limits of this file:

1. Apple does not publish control heights, corner radii, toolbar heights, sidebar widths, window radius, focus ring thickness or the macOS system-colour values as text. The HIG colour tables are images; the HIG JSON has empty value cells. So those numbers come from [M] measurement on macOS 27.3. Re-measure on macOS 26 (Tahoe) if a Tahoe machine is available; this Mac only has 27.3. Where macOS 26 differs from 27, the file says so only if a source says so.
2. Increase Contrast (IC) colour variants could not be read. `NSAppearance(named: .accessibilityHighContrastAqua)` resolved to the same values as the normal appearance in my probe (the system setting drives it, not the appearance name) and I must not change the owner's settings. IC values are [U].
3. WWDC26 session transcripts for macOS 27 design were not found (WWDC26-122 is only the State of the Union recap). macOS 27 facts are from the HIG change log, the shared-window-radius statement in WWDC26-122, [M] measurements, and press [N].

---

## 1. Typography

### 1.1 macOS built-in text styles [A S1]

| Style | Weight | Size pt | Line height pt | Emphasized weight |
|---|---|---|---|---|
| Large Title | Regular | 26 | 32 | Bold |
| Title 1 | Regular | 22 | 26 | Bold |
| Title 2 | Regular | 17 | 22 | Bold |
| Title 3 | Regular | 15 | 20 | Semibold |
| Headline | Bold | 13 | 16 | Heavy |
| Body | Regular | 13 | 16 | Semibold |
| Callout | Regular | 12 | 15 | Semibold |
| Subheadline | Regular | 11 | 14 | Semibold |
| Footnote | Regular | 10 | 13 | Semibold |
| Caption 1 | Regular | 10 | 13 | Medium |
| Caption 2 | Medium | 10 | 13 | Semibold |

Confirmed on this Mac by `NSFont.preferredFont(forTextStyle:)` [M AK-NSFont, `hig-measure/ctl.out`]: sizes and line heights match the table exactly (Headline is SFNS-Bold 13/16, Caption 2 is SFNS-Medium).

Other rules [A S1]: macOS default text size 13 pt, minimum 10 pt. macOS has no Dynamic Type. Avoid Ultralight, Thin and Light weights. SF Pro is the system font. NY is only for Mac Catalyst. Use dynamic system font variants to match controls.

### 1.2 Font variants used by system controls [M AK-NSFont]

| Use | Font | Size pt |
|---|---|---|
| Control content / body / message / menu / menu bar | .AppleSystemUIFont (SF) | 13 |
| `controlContentFont(ofSize: 0)` | SF | 12 |
| Tool tips, palette | SF | 11 |
| Label (`labelFont`) | SF | 10 |
| Window title (`titleBarFont`) | .AppleSystemUIFaceHeadline (bold SF) | 13 |
| `NSFont.systemFontSize(for:)` mini / small / regular / large / extraLarge | SF | 9 / 11 / 13 / 13 / 13 |
| User fixed-pitch default | Menlo | 11 |
| Monospaced system | .AppleSystemUIFontMonospaced (SF Mono) | any |

The natural line box of SF 13 from ascender and descender is 15.31 pt; the HIG Body style says 16. Use the HIG line heights.

### 1.3 Tracking [A S1]

macOS tracking table (size pt: 1/1000 em, pt):

6: +41, +0.24 | 7: +34, +0.23 | 8: +26, +0.21 | 9: +19, +0.17 | 10: +12, +0.12 | 11: +6, +0.06 | 12: 0, 0 | 13: -6, -0.08 | 14: -11, -0.15 | 15: -16, -0.23 | 16: -20, -0.31 | 17: -26, -0.43 | 18: -25, -0.44 | 19: -24, -0.45 | 20: -23, -0.45 | 21: -18, -0.36 | 22: -12, -0.26 | 23: -4, -0.10 | 24: +3, +0.07 | 25: +6, +0.15 | 26: +8, +0.22 | 27: +11, +0.29 | 28: +14, +0.38 | 29-30: +14, +0.40 | 31-33: +13 to +12, about +0.40 | 34-35: +12 to +11 | 36-40: +10, about +0.37 | 41-43: +9 | 44-48: +8 | 49-51: +7 | 52-54: +6 | 56: +6, +0.30 | 58: +5 | 60-64: +4 | 66: +3 | 68-72: +2 | 76: +1 | 80 and up: 0. (Full table: `native-mac/tools/hig-json/typography.txt`.)

Apple: "In a running app, the system font dynamically adjusts tracking at every point size". The table is for mockups [A S1].

Verified for the web [P `electron-probe-tracking.out.json`, `tr.out`]: in Chromium 156 on this Mac, `font: Npx system-ui` produces text widths identical (within 0.01) to AppKit's `NSFont.systemFont(ofSize:)` at 10, 11, 12, 13, 15, 17, 22 and 26 (for example the 55-character test line is 351.62 at 13 pt in AppKit and 351.625 px in Chromium). So tracking is applied by CoreText for `system-ui`. Do not add manual `letter-spacing` to system-ui text; it would double up.

### 1.4 SF Pro and SF Mono in Chromium [P]

| CSS | Result in Electron 45 / Chromium 156 on macOS 27.3 |
|---|---|
| `font-family: system-ui` | Resolves to the `.SF NS` variable font (`.SFNS-Regular_wdth_opsz110000_GRAD_wght`). Dynamic optical size works: the `opsz` axis is 17 at 13 px and 26 at 26 px. |
| `-apple-system` as a family | Not recognised; the 13 px test paragraph fell back to Times. Use `system-ui`. |
| `BlinkMacSystemFont` | Works (`.SF NS`). Only needed for old fallback stacks. |
| `ui-monospace`, `ui-rounded`, `ui-serif` | Not recognised; fell back to Times. |
| `'SF Pro Text'`, `'SF Pro Display'`, `'SF Mono'` | Not installed as user fonts on this Mac; fell back to Times. |
| `font: -apple-system-body` | Resolves to `13px system-ui`. |
| `font: menu`, `caption`, `status-bar`, `small-caption`, `message-box`, `icon` | All resolve to `16px Arial`, not the system fonts. Do not use. |
| `<button>`, `<select>` default font | 13.333 px Arial. Set `font: inherit`. |
| `<textarea>` default | monospace. Set the font. |

For monospace, use a fallback chain ending in Menlo (AppKit's default fixed-pitch font [M]). Whether an `SFMono-Regular` family name resolves on a Mac without the SF Mono install is [U]; `'SF Mono'` did not resolve here.

---

## 2. Colour

### 2.1 Rules [A S2, S23, S19]

- Use system colours; do not repurpose their meaning (not separator as text colour, not secondary label as a background) [A S2].
- Documented values are reference only and can change between releases; use APIs [A S2].
- Custom colours need light, dark and increased-contrast variants [A S2].
- Contrast: strive for WCAG AA, 4.5:1 up to 17 pt, 3:1 at 18 pt or bold [A S19]. Test Increase Contrast and Reduce Transparency alone and together [A S23].
- Accent: when the system accent is Multicolor, the app accent applies to buttons, selection highlighting and sidebar icons. Any other system accent replaces the app accent everywhere except fixed-colour sidebar icons [A S2].
- Liquid Glass has no colour of its own. Tint only the primary action, on its background and not on its symbol. Do not tint many controls [A S2].

### 2.2 Dynamic system colours, measured sRGB [M AK-NSColor, `hig-measure/colors.out`]

Resolved with `NSAppearance(.aqua / .darkAqua).performAsCurrentDrawingAppearance`, converted to sRGB. "a" is alpha. CSS equivalent: `rgb(r g b / a)`.

Labels and text

| AppKit name | Light | Dark |
|---|---|---|
| labelColor, controlTextColor, windowFrameTextColor, selectedControlTextColor | #000000 a 0.847 | #FFFFFF a 0.847 |
| secondaryLabelColor | #000000 a 0.498 | #FFFFFF a 0.549 |
| tertiaryLabelColor | #000000 a 0.259 | #FFFFFF a 0.247 |
| quaternaryLabelColor | #000000 a 0.098 | #FFFFFF a 0.098 |
| placeholderTextColor | #000000 a 0.498 | #FFFFFF a 0.549 |
| disabledControlTextColor | #000000 a 0.247 | #FFFFFF a 0.247 |
| textColor, selectedTextColor, unemphasizedSelectedTextColor | #000000 | #FFFFFF |
| headerTextColor | #000000 a 0.847 | #FFFFFF a 1.0 |
| linkColor | #0068DA | #419CFF |
| selectedMenuItemTextColor, alternateSelectedControlTextColor | #FFFFFF | #FFFFFF |

Separators, grid, focus, find

| AppKit name | Light | Dark |
|---|---|---|
| separatorColor | #000000 a 0.100 | #FFFFFF a 0.120 |
| gridColor | #E6E6E6 | #1A1A1A |
| keyboardFocusIndicatorColor (default accent) | #0067F4 a 0.498 | #1AA9FF a 0.498 |
| findHighlightColor | #FFFF00 | #FFFF00 |
| highlightColor | #FFFFFF | #B4B4B4 |
| shadowColor | #000000 | #000000 |

Fills (alpha over the background)

| Name | Light | Dark |
|---|---|---|
| systemFill | #000000 a 0.098 | #FFFFFF a 0.098 |
| secondarySystemFill | #000000 a 0.078 | #FFFFFF a 0.078 |
| tertiarySystemFill | #000000 a 0.047 | #FFFFFF a 0.047 |
| quaternarySystemFill | #000000 a 0.027 | #FFFFFF a 0.027 |
| quinarySystemFill | #000000 a 0.008 | #FFFFFF a 0.008 |
| controlColor (button face) | #FFFFFF | #FFFFFF a 0.247 |

Backgrounds and selection (resolved outside a window, so no material is applied; a real window may composite a material under some of these)

| AppKit name | Light | Dark |
|---|---|---|
| windowBackgroundColor | #FFFFFF | #1E1E1E |
| controlBackgroundColor, textBackgroundColor | #FFFFFF | #1E1E1E |
| underPageBackgroundColor | #F6F6F6 | #282828 |
| selectedContentBackgroundColor (key window selection, default accent) | #0064E1 | #0059D1 |
| unemphasizedSelectedContentBackgroundColor (non-key window selection) | #DCDCDC | #464646 |
| selectedTextBackgroundColor | #B3D7FF | #3F638B |
| unemphasizedSelectedTextBackgroundColor | #DCDCDC | #464646 |
| selectedControlColor | #B3D7FF | #3F638B |
| controlAccentColor (multicolor, default) | #007AFF | #007AFF |

Note: `windowBackgroundColor` resolves to white in light on this build. I did not verify how a real window with a toolbar composes it. Sample window fills from a real AppKit window or the Messages reference screenshot (`liquid-glass-spec.md`) before copying them.

System colours [M]

| Name | Light | Dark |
|---|---|---|
| systemRed | #FF383C | #FF4245 |
| systemOrange | #FF8D28 | #FF9230 |
| systemYellow | #FFCC00 | #FFD600 |
| systemGreen | #34C759 | #30D158 |
| systemMint | #00C8B3 | #00DAC3 |
| systemTeal | #00C3D0 | #00D2E0 |
| systemCyan | #00C0E8 | #3CD3FE |
| systemBlue | #0088FF | #0091FF |
| systemIndigo | #6155F5 | #6D7CFF |
| systemPurple | #CB30E0 | #DB34F2 |
| systemPink | #FF2D55 | #FF375F |
| systemBrown | #AC7F5E | #B78A66 |
| systemGray | #8E8E93 | #98989D |

The HIG system-colour table (name, light, dark, increased contrast) has empty value cells in the JSON [A S2]; the [M] values are the only readable source.

Electron returns the same dark values through `systemPreferences.getColor` and `getSystemColor` [P `electron-probe.out.json`]: label #FFFFFFD8, control-background #1E1E1EFF, selected-content-background #0059D1FF, keyboard-focus-indicator #1AA9FF7F, separator #FFFFFF1F, blue #0091FFFF. `getSystemColor` accepts only blue, brown, gray, green, orange, pink, purple, red, yellow; indigo and teal throw "Unknown system color" [P].

### 2.3 Accent colour options [M `hig-measure/accents.out`; behaviour A S2, S23]

Measured by launching a test process with `-AppleAccentColor <n> -AppleAquaColorVariant <n>` in the argument domain (no system setting was changed). Columns: `controlAccentColor`, `selectedContentBackgroundColor`, `keyboardFocusIndicatorColor`, each as light / dark.

| System accent | AppleAccentColor | controlAccent L / D | selectedContentBackground L / D | focus indicator L / D |
|---|---|---|---|---|
| Multicolor (default) | key absent | #007AFF / #007AFF | #0064E1 / #0059D1 | #0067F4 a.5 / #1AA9FF a.5 |
| Blue | 4 | #007AFF / #007AFF | #0064E1 / #0059D1 | #0067F4 a.5 / #1AA9FF a.5 |
| Purple | 5 | #953D96 / #A550A7 | #7D2A7E / #803482 | #842685 a.5 / #DC78DE a.5 |
| Pink | 6 | #F74F9E / #F74F9E | #D93B86 / #C93379 | #EC398D a.5 / #FF77D4 a.5 |
| Red | 0 | #E0383E / #FF5257 | #C4262B / #D13539 | #D32127 a.5 / #FF7A80 a.5 |
| Orange | 1 | #F7821B / #F7821B | #D96B0A / #C96003 | #EC7002 a.5 / #FFB33A a.5 |
| Yellow | 2 | #FFC726 / #FFC600 | #E1AC15 / #D19E00 | #F4B90E a.5 / #FFFF1A a.5 |
| Green | 3 | #62BA46 / #62BA46 | #4DA033 / #43932A | #4EAB30 a.5 / #8DF56C a.5 |
| Graphite | -1 (with AquaColorVariant 6) | #989898 / #8C8C8C | #808080 / #696969 | #99999E a1 / #C3C3C3 a.5 |

Selected text background by accent (light / dark): blue #B3D7FF / #3F638B, purple #DFC5E0 / #705771, pink #FDCBE2 / #89576E, red #F6C4C5 / #8B5759, orange #FDDABB / #896647, yellow #FFEEBE / #8B7A3F, green #D0EAC8 / #5C7654, graphite #E0E0E0 / #696969.

Behaviour:

- Multicolor: the app's own accent applies. Any other choice overrides the app accent [A S2]. Graphite also triggers desktop tinting of window backgrounds [A S23]. The measured graphite fills are neutral grey, so under graphite Tabs's accent must become grey, not stay blue.
- This Mac is set to Multicolor (see 10.4).
- Selection fills are not the accent itself: with the blue accent #007AFF the key-window selection is #0064E1 in light and #0059D1 in dark. Do not use the raw accent as a list-selection fill if the goal is to match Finder or Mail. The macOS 27 Messages reference uses a rounded accent fill; the measured colour is in `liquid-glass-spec.md`.

### 2.4 Increase Contrast, Reduce Transparency, Differentiate Without Color

- IC colour values: [U] (see limits). Behaviour: colour differences "become far more apparent" [A S2]; Liquid Glass gives "predominantly black or white elements with a contrasting border" under Increase Contrast and "frostier glass that obscures more" under Reduce Transparency [W WWDC25-219, via apple-glass.md].
- Electron reads: `nativeTheme.shouldUseHighContrastColors`, `nativeTheme.prefersReducedTransparency`, `nativeTheme.shouldDifferentiateWithoutColor` [E E-nt]. Chromium media queries `prefers-contrast`, `prefers-reduced-transparency`, `prefers-reduced-motion` parse and evaluate (all false with the settings off) [P]. That they flip when the settings are on is untested here.

### 2.5 Selection and focus colours for text

Selected text: `selectedTextBackgroundColor` (above), text colour unchanged. Inactive window: the `unemphasized*` greys. Find highlight #FFFF00. Placeholder: `placeholderTextColor` [M].

---

## 3. Materials and Liquid Glass

### 3.1 What gets glass [A S3; W AdoptLG, WWDC25-219/310/356]

- Liquid Glass is "a distinct functional layer for controls and navigation" floating above content. Do not use it in the content layer. Use it sparingly for the most important functional elements [A S3].
- Gets glass: toolbars and their items, sidebars, tab bars, menus, popovers, sheets and alerts (system-drawn), sliders and switches while active, search fields in toolbars, floating controls.
- Stays content (solid or standard materials): transcript or document backgrounds, lists, tables, cards, bubbles, code, web pages, settings rows.
- Do not stack glass on glass. Do not mix Regular and Clear. Clear only over media-rich content, with a 35 percent dimming layer over bright content [W WWDC25-219].
- Variants: Regular (default, adaptive, for anything with significant text), Clear (no adaptivity), Tinted for the primary action only. Small glass (toolbars, tab bars) can flip light or dark with the content behind it; large glass (menus, sidebars) adapts but does not flip and looks more opaque [W WWDC25-219].
- Inactive windows do not use materials and look subdued [A S6].
- No numeric blur radius, opacity or highlight is published: [U].

### 3.2 Scroll edge effects [A S20; W WWDC25-356]

- Only when a scroll view sits behind floating bars. Not decorative; they keep controls distinct. One per view; in split views each pane may have its own, at a consistent height.
- Prefer the automatic style. Hard style: more opaque separation, for toolbars with many controls, text outside glass controls, pinned table headers (mainly macOS). Soft style: fade and blur.
- HIG scroll-views was updated June 8, 2026 for scroll edge effects [A S20 change log].
- Custom backgrounds in toolbars, sidebars and split views interfere with the effect [W AdoptLG].

### 3.3 Tint and legibility rules

- Symbols and text on small glass are monochrome (dark over light, light over dark). Colour the primary action's background, not its label [A S2].
- Avoid colourful labels over a colourful background; keep resting-state legibility at the top of scrollable content [A S2].
- Tabs's own legibility rule (4.5:1 worst case over a black or white desktop) is derived in `audit-1219/design/electron-glass.md` section 5.

### 3.4 macOS 26 versus 27

- 26 (Tahoe): sidebars float as inset glass panes; toolbars float with grouped glass; windows with toolbars use a larger radius [W WWDC25-310 via apple-glass.md].
- 27: every window shares one tighter corner radius [A WWDC26-122]; sidebars run edge to edge with coloured icons back [N N1, N2; the HIG sidebars log says "June 8, 2026: Updated guidance for sidebar icon colors" A S5]; toolbars get a continuous backing bar [N N1, N2]; a user-set Liquid Glass slider in System Settings sets glass opacity globally for chrome [N N2, N3]. No public API to read the slider value was found [U; absence not verified].
- HIG Menus was updated June 8, 2026 for menu item icons [A S10].

---

## 4. Layout and windows

### 4.1 Window

| Item | Value | Source |
|---|---|---|
| Window corner, titled window with and without toolbar | the corner curve starts about 21 pt from the corner on macOS 27.3. It is a continuous curve, not a circular arc (a circular fit does not match the pixels) | [M `win.swift`; screenshots of my own test windows via `screencapture -l`; `win.out`] |
| Toolbar versus no-toolbar corner | identical on macOS 27.3 (21 pt in all three test windows) | [M] |
| macOS 27 statement | "Every window on macOS shares the same tighter corner radius" | [A WWDC26-122] |
| macOS 26 | toolbar windows use a larger radius than titlebar-only windows; value unpublished | [W WWDC25-310]; value [U] |
| Titlebar-only height (titled, no toolbar) | 32 pt | [M `NSWindow.frameRect(forContentRect:)`] |
| Traffic light size | 14 x 14 pt each | [M `standardWindowButton`] |
| Traffic lights, titlebar only | left edges x 9 / 32 / 55 (23 pt pitch, 9 pt gap); top 9 pt from the window top | [M] |
| Traffic lights, unified toolbar (52 pt row) | x 19 / 42 / 65; top 19 | [M] |
| Traffic lights, unified compact (40 pt row) | x 12 / 35 / 58; top 13 | [M] |
| Window states | key, main, inactive; inactive windows are grey and drop materials | [A S6] |
| Bottom bar | avoid critical content; people move windows so the bottom can be hidden | [A S6] |
| Titlebar double-click action on this Mac | "Maximize" (user default `AppleActionOnDoubleClick`) | [P getUserDefault] |

The traffic light positions in the unified rows were measured in a window whose toolbar showed icon and label (66 pt). The icon-only 52 pt row centres the lights (19 + 7 = 26 = 52 / 2), consistent with the compact and title-only rows, which are centred in their rows too (13 + 7 = 20 = 40 / 2; 9 + 7 = 16 = 32 / 2). I measured the lights only in the 66 pt state; the centring is inferred from the other rows.

### 4.2 Toolbar and title [M `tb2.swift`, `win.swift`; behaviour A S4]

Height of the title and toolbar region above content (window frame minus content layout rect):

| Toolbar style | Icon only | Icon and label |
|---|---|---|
| Unified (default) | 52 pt | 66 pt |
| Unified compact | 40 pt | not measured |
| Expanded | 68 pt (32 pt title row, 28 pt item platter, 8 pt below) | not measured |
| Preference | not measured | 88 pt |

Toolbar item platters (the glass group behind items) [M `tb2.swift`]:

| Style | Platter height | Notes |
|---|---|---|
| Unified | 36 pt, 8 pt from the top of the 52 pt row | one icon item is a 36 x 36 circle; a search item is 36 pt tall; the separator is 1 x 28 pt |
| Unified compact | 24 pt, 8 pt from the top | |
| Expanded | 28 pt, row starts 32 pt from the top | |

- Title: `titleBarFont`, 13 pt bold SF [M]. In the icon-and-label measurement the title field was 16 pt tall with a 14 pt subtitle line under it (matching Headline 13/16 and Subheadline 11/14 [A S1]); title-only in an icon-only toolbar the field was 19 pt tall [M].
- Zones: leading, centre, trailing; aim for at most three groups; centre items collapse into the overflow menu; keep titles short; every toolbar item must also be a menu command; toolbar items have no bezel in macOS toolbars [A S4]. Search goes on the trailing side of the toolbar, or at the top of the sidebar [A S21].
- Square (gradient) buttons belong inside a view, not in the window frame; switches, checkboxes and radio buttons belong in the window body, not the frame [A S7, S8].

### 4.3 Sidebar and split views

| Item | Value | Source |
|---|---|---|
| Sidebar row size, small / medium (default) / large | 24 / 32 / 40 pt row height; the user picks the size in General settings | [M `NSTableView.rowSizeStyle` with `.sourceList`]; setting [A S5] |
| Outline indentation per level | 12 pt | [M `NSOutlineView.indentationPerLevel`] |
| Sidebar minimum width (`NSSplitViewItem(sidebarWithViewController:)`) | 144 pt; maximum unbounded; can collapse | [M AK-NSSplitViewItem] |
| Content list minimum width | 200 pt | [M] |
| Inspector width (`inspectorWithViewController:`) | 270 pt fixed (min = max) | [M] |
| Split divider thickness | 1 pt (thin style) | [M `NSSplitView.dividerThickness`] |
| Default sidebar width | [U]; apps set it. Messages is measured in `liquid-glass-spec.md` | |
| Sidebar rules | at most two levels; do not hide by default; no critical actions at the bottom; icons use the app accent | [A S5] |
| macOS 27 sidebar | edge to edge, no inset float, coloured icons | [N N1, N2] |

### 4.4 Full screen [A S24]

The system hides the menu bar until the pointer reaches the top edge; keep the Dock revealable; the View menu offers Enter or Exit Full Screen. Electron's fullscreen is native (section 10.1).

### 4.5 Layout and hit targets [A S19, S28]

Default hit target 28 x 28 pt, minimum 20 x 20 pt on macOS [A S19]. Standard system margins; do not hard-code spacing [A S28 and `apple-glass.md`]. The "12 pt around bezeled, 24 pt around unbezeled" figures in `apple-glass.md` come from the same Accessibility page.

---

## 5. Controls

### 5.1 Shape rule [W WWDC25-310 via apple-glass.md]

Mini, small and medium controls are rounded rectangles; large and extra large are capsules. Extra large is new in macOS 26. Mini to medium are slightly taller than before Tahoe; `prefersCompactControlSizeMetrics` restores the old heights. `borderShape` overrides the shape.

### 5.2 Heights by control size, points [M AK-NSControl, `hig-measure/ctl.out`]

Measured from each control's `fittingSize` and `alignmentRect` on macOS 27.3, linked against SDK 27.3 (new metrics, not compact).

| Control | Mini | Small | Medium (regular) | Large | Extra large |
|---|---|---|---|---|---|
| Font size | 9 | 11 | 13 | 13 | 13 |
| Push button (rounded and default bezel) | 16 | 20 | 24 | 28 | 36 |
| Push button, `.glass` bezel | 13 | 20 | 24 | 28 | 36 |
| Pop-up button | 16 | 20 | 24 | 28 | 36 |
| Pull-down button | 16 | 20 | 24 | 28 | 36 |
| Segmented control | 16 | 20 | 24 | 28 | 36 |
| Search field | 16 | 22 | 24.5 | 28 | 36 |
| Text field (bezeled) | 19 | 22 | 24 | 24 | 24 |
| Combo box | 16 | 20 | 24 | 28 | 36 |
| Stepper height (width) | 16 (13) | 20 (17) | 24 (20) | 28 (23) | 36 (30) |
| Switch height (width) | 16 (36) | 20 (44) | 24 (54) | 28 (64) | 36 (80) |
| Checkbox | 12 | 14 | 16 | 18 | 18 |
| Radio button | 12 | 14 | 16 | 18 | 18 |
| Slider (horizontal) | 12 | 14 | 16 | 20 | 20 |
| Progress bar | 12 | 12 | 20 | 20 | 20 |
| Spinner | 10 | 16 | 32 | 32 | 32 |

Push button widths for the title "Button": mini 46, small 55, medium 65, large 69, extra large 77 pt. The bezeled `NSTextField` stays 24 pt at large and extra large while the search field grows; this is as measured.

### 5.2b Drawn sizes versus fittingSize [M, measured by NM-A1 with `capture.mjs --appkit-sizes`, `hig-measure/ctl.swift`, `cacheDisplay` alpha bounds]

The off-screen render (no window captured) confirms the fittingSize heights: push button, pop-up, pull-down and segmented control draw exactly 16 / 20 / 24 / 28 / 36 high; the switch draws 36x16, 44x20, 54x24, 64x28, 80x36 (track = fittingSize, no extra margin); the stepper draws 13x16, 17x20, 20x24, 23x28, 30x36; checkbox and radio draw 12 / 14 / 16 / 18 high. Text and search fields draw 2 pt taller than their frame (medium text field frame 24, drawn 26; search 24.5 frame, drawn 27) because the bezel is drawn outside the alignment rect: the layout height is the frame number, so Tabs fields use 24 and put the 0.5 pt bezel inside it. The glass push style draws smaller than its frame (28x7 at mini) and is not a size reference. The CSS tokens `--ctl-h-*`, `--field-h-*` and `--search-h-medium` use the frame numbers.

### 5.3 Corner radii [M `grid.swift`; circular-arc pixel fit on a 2x screenshot, `appkit-controls-light.png`]

| Size | Push button radius | Shape |
|---|---|---|
| Mini (16 pt) | about 4.25 pt | rounded rectangle |
| Small (20 pt) | about 5.5 pt | rounded rectangle |
| Medium (24 pt) | about 6.5 pt | rounded rectangle |
| Large (28 pt) | 14 pt (half height) | capsule |
| Extra large (36 pt) | 18 pt (half height) | capsule |

The fit carries about 0.5 pt of error. Text and search field medium corners look about 6 pt (visual impression only, not fitted). Toolbar platters are capsules (a 36 pt platter has an 18 pt radius) [M].

### 5.4 Default, destructive, prominent

- Default button: accent-tinted, answers Return [A S7, S13]. One or two prominent buttons per view (`apple-glass.md`).
- Destructive style marks a destructive action the person did not choose deliberately; when the destructive action is the explicit request (Empty Trash), do not style it destructive [A S13].
- In a row, the default button is trailing and Cancel is leading; in a stack the default is on top and Cancel at the bottom. Cancel is never the default. Always title it "Cancel" [A S13]. In sheets, Cancel leads and Done trails; never show Cancel, Done and Back together [A S14, updated March 24, 2026].
- A push button that opens another view or window ends in an ellipsis [A S7].
- Switch: for settings that deserve emphasis; checkbox for hierarchies; mini switch in grouped form rows so rows keep a consistent height [A S8]. Radio buttons: groups of 2 to 5; use a pop-up for more than about five [A S8].
- Slider: narrow lozenge thumb, filled track from the minimum, optional ticks, label with a colon [A S9]. Thumb and toggles gain a glass look while active [A S3].

### 5.5 Focus ring

- Colour: `keyboardFocusIndicatorColor`, the accent at alpha 0.498 (2.2 and 2.3) [M].
- Thickness, offset and corner treatment: [U]. Apple does not publish them, and my AppKit test window never became the active window, so I captured no ring.
- Chromium comparison [P `electron-probe-page.png`]: `outline: auto` on a focused `<button>` draws a thick dark ring with a thin white inner edge, not Apple's soft accent ring. `-webkit-focus-ring-color` computed to rgb(0,0,0) in that page, so it carries no system accent. A native look needs an explicit outline using the accent at 0.5 alpha, set by Tabs.

### 5.6 Scroll bars

Legacy scroller 17 pt wide, small 13 pt [M `NSScroller.scrollerWidth(for:scrollerStyle: .legacy)`]. The overlay style also reports 17 pt as its nominal width [M]; the real overlay thumb thickness is [U]. The style follows System Settings (`AppleShowScrollBars`: automatic, when scrolling, always) [E E-sp]. In the Electron probe a 100 pt scrolling container had a scrollbar gutter of 0 (overlay) [P].

---

## 6. Menus

### 6.1 Menu bar menus in order [A S11]

App menu (name in bold): About App, separator, Settings... (Cmd-,), optional app items in the same group, separator, Services, separator, Hide App (Cmd-H), Hide Others (Opt-Cmd-H), Show All, separator, Quit App (Cmd-Q; Option turns it into "Quit and Keep Windows"). About is first and alone in its group.

File: New Item (Cmd-N), Open (Cmd-O), Open Recent, Close (Cmd-W; Option: Close All; becomes Close Tab in a tabbed window, Option: Close Other Tabs), Close File, Save (Cmd-S), Save All, Duplicate (Option: Save As), Rename..., Move To..., Export As..., Revert To, Page Setup... (Shift-Cmd-P), Print... (Cmd-P).

Edit: Undo (Cmd-Z), Redo (Shift-Cmd-Z), Cut (Cmd-X), Copy (Cmd-C), Paste (Cmd-V), Paste and Match Style (Opt-Shift-Cmd-V), Delete, Select All (Cmd-A), Find submenu (Find Cmd-F, Find and Replace, Find Next Cmd-G, Find Previous Shift-Cmd-G, Use Selection for Find Cmd-E, Jump to Selection Cmd-J), Spelling and Grammar, Substitutions, Transformations, Speech; the system adds Start Dictation and Emoji & Symbols at the bottom.

Format (rich text only): Font, Text.

View: Show/Hide Tab Bar, Show All Tabs, Show/Hide Toolbar (Opt-Cmd-T), Customize Toolbar, Show/Hide Sidebar, Enter/Exit Full Screen (Ctrl-Cmd-F).

App-specific menus sit between View and Window, most general to most specific.

Window: Minimize (Cmd-M; Option: Minimize All), Zoom (Option: Zoom All), Show Previous Tab, Show Next Tab, Move Tab to New Window, Merge All Windows, Enter/Exit Full Screen only when there is no View menu, Bring All to Front, then open windows alphabetically. Provide a Window menu even for a single-window app, with Minimize and Zoom, so Full Keyboard Access can reach them.

Help (trailing): App Help and extra items; with a Help Book the system adds a search field.

Rules: always show the same items (disable, do not hide); keep standard shortcuts' meaning; one-word menu titles; title-style capitalisation; an ellipsis when more input is needed [A S10, S11]; a dynamic Option item must not be the only route [A S11].

### 6.2 Item geometry [M `NSMenu.size`, `win.out`]

| Item | Value |
|---|---|
| Menu item row height | 24 pt |
| Separator | 11 pt |
| Top plus bottom padding | 5 pt each (a one-item menu is 34 pt tall) |
| Item font | SF 13 pt |
| An item with a symbol icon and a key equivalent | width grew from 87 to 134 pt for my test labels |
| Status bar thickness | 22 pt [M `NSStatusBar.system.thickness`] |
| Menu bar height | [U] (`menuBarHeight` returned -1 with no active menu bar) |
| Menu corner radius, shadow | [U] |

### 6.3 Context menu conventions [A S12]

- Few items, most relevant first. Hide unavailable items instead of dimming them; Cut, Copy and Paste may appear unavailable on a Mac.
- One level of submenu at most; about three groups at most.
- Show keyboard shortcuts in the main menus, not in the context menu.
- Every context menu item must also exist in the menu bar or the main UI.
- A context menu seldom has a title.
- Reveal with a secondary click, or Control-click [A S12, S17].

### 6.4 Menu item states and icons, macOS 26 and later [A S10; W WWDC25-310]

- A checkmark marks an attribute in effect; prefer a changeable label (Show / Hide) over two items [A S10].
- macOS 26 menus are glass, with icons in a single leading column per section [W WWDC25-310]. HIG: use icons sparingly and with purpose; icons for all items in a group or none; use the standard action icons (Copy, Share, Delete); no icon when none clearly represents the item [A S10, updated June 8, 2026]. MacStories reports fewer icons in macOS 27 [N, via apple-glass.md].
- A submenu is marked with a trailing chevron; unavailable items are dimmed [A S10].

---

## 7. Alerts, sheets, popovers, tooltips, notifications

| Component | Use | Look | Source |
|---|---|---|---|
| Alert | An uncommon destructive or important choice that interrupts. Not for information only, not at launch, not for undoable actions. Title (at most two lines), optional informative text, up to three buttons, optional icon, accessory view, text field, suppression checkbox, help button. | Modal, centred. Measured `NSAlert` on macOS 27.3: 260 pt wide, 202 pt tall with a one-line message and two buttons; 64 x 64 icon 20 pt from the top; title 13 pt bold, message 13 pt regular, both 20 pt from the sides; buttons 28 pt tall (large capsule), two side by side at 110 pt each inside a 16 pt margin. | [A S13], [M `al.swift`] |
| Sheet | Information needed to continue a task in a window. Always modal to its parent window on macOS; the parent dims; other windows stay usable. | Card with rounded corners (radius [U]). Content-sized; resizable only when useful. One sheet at a time. | [A S14] |
| Popover | A small amount of non-modal info or a few actions. Arrow points at the trigger; a click outside closes it; can detach into a panel. Never a warning, never nested. | Glass; size and arrow metrics [U]. | [A S15] |
| Tooltip | A short label for a control. There is no HIG page at `tooltips` (the endpoint returns 404). Font is 11 pt SF. | Show delay and bubble metrics [U]. | font [M `toolTipsFont`]; rest [U] |
| Notification | Time-sensitive information from the app while it is not frontmost. Use an alert, not a notification, for an error. Optional sound. | System-drawn banner or Notification Center item. | [A S16] |

Alert button rules: verbs, "Cancel" always, avoid "OK" except for informational alerts; Esc and Cmd-. cancel [A S13]. Prefer a panel to a sheet when people repeat an input and watch the result [A S14].

---

## 8. Pointer and keyboard

### 8.1 Pointers [A S17]

| Meaning | Cursor |
|---|---|
| Standard (buttons, tabs, rows, toolbar items, controls) | Arrow |
| Link to a webpage, document or item | Pointing hand |
| Editable or selectable text | I-beam |
| Draggable content | Open hand; closed hand while dragging |
| Context menu available (Ctrl held) | Context menu |
| Column divider | Resize left-right |
| Row divider | Resize up-down |
| Window or frame edge | Directional frame resize |
| Precise selection | Crosshair |
| Drag copy, drag link | Drag copy, drag link |
| Not allowed | Operation not allowed |

Rule for Tabs: native macOS buttons keep the arrow; the pointing hand is for links ("content beneath the pointer is a URL link" [A S17]). `cursor: pointer` on buttons, tabs and rows is a web habit.

### 8.2 Keyboard [A S18; full table in `native-mac/tools/hig-json/keyboards.txt`]

Cmd-, Settings; Cmd-Q Quit; Cmd-H Hide; Opt-Cmd-H Hide Others; Cmd-M Minimize; Opt-Cmd-M Minimize All; Cmd-W Close; Opt-Cmd-W Close All; Cmd-N New; Cmd-O Open; Cmd-S Save; Shift-Cmd-S Duplicate or Save As; Cmd-P Print; Cmd-Z and Shift-Cmd-Z Undo and Redo; Cmd-X, Cmd-C, Cmd-V; Cmd-A Select All; Cmd-F Find; Cmd-G and Shift-Cmd-G Find Next and Previous; Cmd-E Use selection for find; Cmd-J Scroll to selection; Cmd-` and Shift-Cmd-` next and previous window of the app; Cmd-Tab app switcher; Cmd-. cancel; Cmd-? Help; Ctrl-Cmd-F full screen; Opt-Cmd-T show or hide toolbar; Opt-Cmd-D show or hide Dock; Shift-Cmd-= and Cmd-- increase and decrease the size of the selection; Cmd-B, Cmd-I, Cmd-U text format; Ctrl-F2 menu bar focus; Ctrl-F3 Dock; Ctrl-F4 active window; Ctrl-F5 toolbar; Ctrl-F6 next panel; Ctrl-Tab next control group; Tab and Shift-Tab move focus; Esc cancel; Ctrl-Cmd-Space emoji; Ctrl-F1 toggles Full Keyboard Access.

Custom shortcuts: Command as the main modifier, Shift secondary, Option sparingly, avoid Control; list modifiers in the order Control, Option, Shift, Command; do not repurpose standard shortcuts; do not add a modifier to an existing shortcut for an unrelated command [A S18].

### 8.3 Full Keyboard Access

Every control must be reachable by Tab; Minimize and Zoom must be in the Window menu so they are reachable; the focus ring (5.5) marks the focused control [A S11, S18].

### 8.4 Trackpad and mouse [A S17]

Secondary click opens context menus. Smart zoom, swipe between pages, rotate, pinch, force click and look up, Mission Control and App Exposé gestures belong to the system. Electron emits `swipe` on a 3-finger swipe [E E-bw].

---

## 9. System integration the app is expected to have

- Dock menu while running; badge and bounce [A S11; E E-dock].
- About panel via `app.setAboutPanelOptions` (macOS keys: applicationName, applicationVersion, copyright, version, credits); AppKit reads `Credits.html`, `.rtf` or `.rtfd` from the bundle when `credits` is not set [E E-app].
- One Settings window, Cmd-, opens it [A S11, S18].
- A menu bar extra shows a menu, not a popover [A S11].

---

## 10. Electron 45 on macOS: what each item needs

Electron 45.3.4 with Chromium 156.0.8078.100 ran on this Mac [P]. Everything below uses public API only.

### 10.1 Window chrome

| Need | Electron API | Verdict |
|---|---|---|
| Native traffic lights (14 x 14, standard pitch) | `titleBarStyle: 'hidden'` (full-size content, standard controls top-left), `'hiddenInset'` (controls inset further from the edge), `'customButtonsOnHover'` (experimental) [E E-bwo] | Yes. `hiddenInset` with `trafficLightPosition: {x, y}` works: `getWindowButtonPosition()` returned {20, 20} [P] |
| Place the lights to match a 52, 40 or 32 pt row | `trafficLightPosition`, `win.setWindowButtonPosition(point or null)`, `getWindowButtonPosition()`, `setWindowButtonVisibility(bool)` [E E-bw] | Yes. Targets are in 4.1. The default positions for `hidden` and `hiddenInset` were not reported (`getWindowButtonPosition()` is null until set) [P] |
| Native titlebar height | `titleBarStyle: 'default'`: content starts 32 pt down [P: content y offset 32 on a 400 pt window] | Yes, matches [M] |
| Title and subtitle in the native title region | `win.setTitle()` only. There is no `setSubtitle` in the 45 typings [E] | Gap: the title and subtitle are drawn in the web UI |
| NSToolbar (unified, compact, expanded), glass item platters, search toolbar item, sidebar tracking separator | No public API. `titleBarOverlay` configures a Window Controls Overlay (colours for Windows and Linux) [E E-bwo] | Gap: drawn in CSS at the 4.2 sizes |
| Native corner radius | A titled or `hiddenInset` window is a real NSWindow and gets the system radius. `roundedCorners` is documented for frameless windows and matters on Windows and Linux [E E-bwo]. I did not capture an Electron window's radius | Yes by construction; value [U] |
| Window shadow | `hasShadow` (default true) [E E-bwo] | Yes |
| Full screen | `setFullScreen`, `fullscreenable`; native space, menu bar auto-hides [E E-bw] | Yes |
| Native window tabs | `tabbingIdentifier` [E E-bwo] | Available, but it conflicts with Tabs's own tab model; unused |
| Sheet attach position | `win.setSheetOffset(y, x)` [E] | Yes |
| Window state events | `focus`, `blur`, `sheet-begin`, `sheet-end`, `enter-full-screen`, `swipe` [E E-bw] | Yes |
| Proxy icon, edited dot | `setRepresentedFilename`, `setDocumentEdited` [E] | Yes |

### 10.2 Vibrancy and glass

- `vibrancy` and `win.setVibrancy(type, {animationDuration})` types in Electron 45: `titlebar`, `selection`, `menu`, `popover`, `sidebar`, `header`, `sheet`, `window`, `hud`, `fullscreen-ui`, `tooltip`, `content`, `under-window`, `under-page` (and `appearance-based` in the constructor). `visualEffectState`: `followWindow` (default), `active`, `inactive` [E E-bwo; `electron.d.ts` lines 4033, 4530, 4537, 6892]. These are `NSVisualEffectView` materials, the older system, not Liquid Glass.
- Liquid Glass (`NSGlassEffectView`, AK-NSGlass): no Electron API in 45. `win.setGlassEffect` and `win.isGlassEffectSupported` are undefined; upstream PR 50415 was closed on 2026-06-30 [`electron-glass.md`, probe re-run there]. A third-party private-API addon exists and is out of scope (public API only).
- The only desktop-visible material is native vibrancy. CSS `backdrop-filter` (supported in Chromium 156, including `url()` [P]) blurs only content inside the page [`electron-glass.md`]. Glass over the desktop is therefore a window or sidebar level `NSVisualEffectView`; floating glass bars over content are CSS approximations. This is the main gap against macOS 26 and 27 (section 13).
- Reduce Transparency: `nativeTheme.prefersReducedTransparency` exists; the `updated` event is documented to fire only for `shouldUseDarkColors`, `shouldUseHighContrastColors` or `shouldUseInvertedColorScheme` [E E-nt]. The older `systemPreferences.accessibilityDisplayShouldReduceTransparency` is deprecated [E E-sp]. Live change needs the `prefers-reduced-transparency` media query or a re-read on focus (untested live; `electron-glass.md`).

### 10.3 Menus

- Roles in Electron 45: `undo, redo, cut, copy, paste, pasteAndMatchStyle, delete, selectAll, reload, forceReload, toggleDevTools, resetZoom, zoomIn, zoomOut, toggleSpellChecker, togglefullscreen, window, minimize, close, help, about, services, hide, hideOthers, unhide, quit, showSubstitutions, toggleSmartQuotes, toggleSmartDashes, toggleTextReplacement, startSpeaking, stopSpeaking, zoom, front, appMenu, fileMenu, editMenu, viewMenu, shareMenu, recentDocuments, toggleTabBar, selectNextTab, selectPreviousTab, showAllTabs, mergeAllWindows, clearRecentDocuments, moveTabToNewWindow, windowMenu` [E E-menuitem]. The `help` role makes a top-level Help menu with a search field; the first submenu of the app menu is always named with the app name [E tutorial/application-menu].
- Native menu items render with the system look (glass on macOS 26 and later) because they are `NSMenu`. Icons: `MenuItem.icon` takes a `NativeImage`; `nativeImage.createMenuSymbol('<SF Symbol name>')` makes a menu-appropriate SF Symbol. `sublabel` needs macOS 14.4 or later; `toolTip` is supported; `acceleratorWorksWhenHidden` [E E-ni, E-menuitem]. `Menu.popup({window, frame, x, y, positioningItem})` gives a native context menu; pass `params.frame` from the `context-menu` event so Writing Tools work [E E-menu].
- The application menu is set with `Menu.setApplicationMenu`; Tabs already does this (`appKeys.ts`, `index.ts`). Edit and View roles supply the standard shortcuts. Custom items take their chords from `appChords.ts`.
- Menus drawn in the web view (palette, popovers, composer menus) are not `NSMenu` and cannot take the system look; a native popup of the same content is the only way to match.
- Whether Chromium's `<select>` popup is a native Cocoa menu in Electron 45 on macOS 27 is [U]. I did not capture an open select. Confirm with a screenshot before relying on it.

### 10.4 Colour, accent, theme

| Need | API | Verdict and facts |
|---|---|---|
| System accent colour | `systemPreferences.getAccentColor()` returns RGBA hex, "007AFFFF" on this Mac (multicolor) [P; E E-sp] | Yes. Multicolor and blue both return 007AFFFF. Which appearance the value resolves under for red, orange and the like is [U] |
| Tell multicolor from a chosen colour | `getUserDefault('AppleAccentColor', 'string')`: the absent key returned "" (multicolor here) while `'integer'` returned 0, so use `'string'` ("0" would mean red) [P for the absent case; the set cases are untested because I may not change the owner's accent] | Partial |
| Accent change event on macOS | `'accent-color-changed'` is Windows and Linux only [E E-sp]. On macOS: `systemPreferences.subscribeNotification('AppleColorPreferencesChangedNotification', cb)`; also `AppleAquaColorVariantChanged`, `AppleInterfaceThemeChangedNotification`, `AppleShowScrollBarsSettingChanged` [E E-sp] | Yes |
| Dynamic colours | `systemPreferences.getColor(name)` with: control-background, control, control-text, disabled-control-text, find-highlight, grid, header-text, highlight, keyboard-focus-indicator, label, link, placeholder-text, quaternary-label, secondary-label, selected-content-background, selected-control, selected-control-text, selected-menu-item-text, selected-text-background, selected-text, separator, shadow, tertiary-label, text-background, text, under-page-background, unemphasized-selected-content-background, unemphasized-selected-text-background, unemphasized-selected-text, window-background, window-frame-text [E E-sp; the probe returned a value for each] | Yes; values match 2.2 |
| System colours | `getSystemColor(name)` | Partial: blue, brown, gray, green, orange, pink, purple, red, yellow only |
| Effective appearance | `getEffectiveAppearance()` returned "dark" [P] | Yes |
| Theme | `nativeTheme.themeSource` (`system` default, `light`, `dark`), `shouldUseDarkColors`, `shouldUseHighContrastColors`, `shouldUseInvertedColorScheme`, `shouldUseDarkColorsForSystemIntegratedUI`, `prefersReducedTransparency`, `shouldDifferentiateWithoutColor`; event `updated` [E E-nt]. On this Mac: dark true, high contrast false, reduced transparency false, differentiate false [P] | Yes |
| User defaults | `getUserDefault(key, type)`: `AppleInterfaceStyle` returned "Dark", `AppleActionOnDoubleClick` "Maximize"; `AppleAquaColorVariant` returned 0 (absent); `AppleLiquidGlassStyle` and `AppleLiquidGlassTintLevel` returned empty, so I found no key that exposes the macOS 27 glass slider [P] | Yes |

### 10.5 Dialogs, notifications, dock, About

- `dialog.showMessageBox(parentWindow, options)` presents a sheet attached to the parent; with no window it is an app-modal dialog. `setSheetOffset` moves the attachment [E E-dialog]. Options: `type` (none, info, error, question, warning; on macOS error and warning show the same icon), `buttons`, `defaultId`, `cancelId`, `message`, `detail`, `checkboxLabel` and `checkboxChecked` (the suppression checkbox), `icon`, `signal`, `textWidth` [E]. Not available: a destructive button style, an accessory view, a text field, a help button. `noLink` is Windows only [E]. Several Tabs call sites fall back to a window-less dialog when there is no parent (`botDownloads.ts`, `pageDialogs.ts`, `pairing.ts`, `workspaceMain.ts`); those do not render as sheets.
- Open and save dialogs given a window are sheets too [E E-dialog].
- `Notification` needs a code-signed app; unsigned binaries emit `failed` [E E-notif]. Properties: title, subtitle, body, silent, icon, sound, hasReply, replyPlaceholder, closeButtonText, actions; events show, click, close, reply, action, failed; macOS static methods `getHistory`, `remove`, `removeAll`, `removeGroup` [E]. The banner look is system-drawn.
- Dock: `app.dock.setBadge`, `getBadge`, `bounce('critical' or 'informational')`, `cancelBounce`, `downloadFinished`, `hide`, `show`, `isVisible`, `setMenu`, `getMenu`, `setIcon` [E E-dock]. Tabs uses `dock.bounce` (`notify.ts`).
- About: `app.setAboutPanelOptions` and `app.showAboutPanel()`; the role `about` shows it [E E-app]. Tabs sets name and credits only (`index.ts:74`).
- Emoji panel: `app.showEmojiPanel()` [E E-app].

### 10.6 Known macOS 26 issues and the Electron fixes

| Issue | Fix | Source |
|---|---|---|
| Excessive WindowServer GPU use and system lag on macOS 26, caused by Electron overriding the private `_cornerMask` | PR 48376 stops overriding it. In 36.9.2, 37.6.0, 38.2.0 and every later stable; Tabs is on 45.3.4 | https://releases.electronjs.org/pr/48376 ; https://www.theregister.com/2025/10/02/macos_26_electron_slowdown/ ; https://appleinsider.com/articles/25/10/10/update-your-slack-discord-clients-the-electron-tahoe-gpu-slowdown-bug-is-fixed |
| Crash on click or hover of the native Window menu | Fixed in 38.6.0 | https://releases.electronjs.org/release/v38.6.0 |
| Running-app icons not retrieved on Tahoe | Fixed in 40.8.2 | https://releases.electronjs.org/release/v40.8.2 |
| Title bar and traffic light spacing changes when building against the macOS 26 SDK (seen in Zed, which is not Electron) | Unknown whether Electron 45 is affected. Check `trafficLightPosition` visually after each Electron bump against the 4.1 targets | https://git.secluded.site/zed/commit/95ae388c0ce8ae4a0b8d149ace3ecba1ea417491 (secondary) |
| No Liquid Glass API | PR closed, no fix | https://github.com/electron/electron/pull/50415 |
| `accessibilityDisplayShouldReduceTransparency` deprecated and read once | Use `nativeTheme.prefersReducedTransparency`; it is not among the `updated` triggers | [E E-nt, E-sp] |
| `UIDesignRequiresCompatibility` opt-out | Ignored when building for macOS 27 or later; documented as temporary | https://developer.apple.com/documentation/bundleresources/information-property-list/uidesignrequirescompatibility (per `apple-glass.md`) |

Electron 45's release notes list no vibrancy or glass change (https://www.electronjs.org/blog/electron-45-0, per `electron-glass.md`).

---

## 11. Chromium 156 on macOS: what the web layer can match

All values from the Electron 45.3.4 probe [P] unless noted.

### 11.1 Fonts

Section 1.4. Use `font-family: system-ui` and set it on form controls. SF Mono by name did not resolve. Optical size follows font size for `system-ui`. Tracking is applied by CoreText (widths match AppKit).

### 11.2 CSS system colours

- `AccentColor`, `AccentColorText`, `Canvas`, `CanvasText`, `LinkText`, `VisitedText`, `ActiveText`, `ButtonFace`, `ButtonText`, `ButtonBorder`, `Field`, `FieldText`, `Highlight`, `HighlightText`, `SelectedItem`, `SelectedItemText`, `Mark`, `MarkText`, `GrayText` all resolve. `color-scheme: light dark`, `light-dark()`, `color-mix()`, `accent-color`, `field-sizing`, `backdrop-filter`, `corner-shape` are supported (`CSS.supports` true) [P].
- The probe page had no `color-scheme` declaration, so the keywords resolved to the light set while the system and `nativeTheme` were dark: `Canvas` rgb(255,255,255), `CanvasText` rgb(0,0,0), `AccentColor` rgb(0,117,255), `AccentColorText` white, `ButtonFace` rgb(239,239,239), `Highlight` rgba(128,188,254,0.6), `SelectedItem` rgb(179,215,255), `LinkText` rgb(0,0,238), `GrayText` rgb(128,128,128). They follow the page's `color-scheme`, not the OS, unless the page declares `color-scheme: light dark` (`prefers-color-scheme: dark` was true) [P].
- `AccentColor` was rgb(0,117,255) while the Mac is multicolor. That is not AppKit's `controlAccentColor` (#007AFF, rgb(0,122,255)). Whether Chromium's value tracks a non-default system accent was not tested [U]. Do not use CSS `AccentColor` as the native accent; take it from `systemPreferences.getAccentColor()` in main and pass it to CSS.
- `-apple-system-*` colour keywords (for example `-apple-system-label`, `-apple-system-control-accent`) are WebKit only. In Chromium they compute to rgb(0,0,0); do not use them. `-webkit-focus-ring-color` also computed rgb(0,0,0).
- Use the 2.2 values as tokens, fed at runtime from `getColor` and `nativeTheme`, with the table as the fallback.

### 11.3 `outline: auto`

On a focused button, Chromium 156 draws a thick dark ring (about 2 px black) with a thin white inner edge (`electron-probe-page.png`). It is not the soft translucent accent ring of AppKit. A native look needs an explicit outline or box-shadow ring in the accent at 0.5 alpha. AppKit's exact thickness is [U].

### 11.4 Form controls and native `<select>`

- Chromium's default form controls here are Chromium-drawn, not Cocoa: the default button is a flat light grey box 21.5 px tall with a 1 px dark border and 0 radius; the select is 19 px tall with a chevron; checkbox and radio are blue Chromium style; the range slider is a blue-filled rounded track with a round thumb [P `electron-probe-page.png`; computed `b.height` 21.5 px, `b.borderRadius` 0, `s.height` 19]. None of this matches AppKit (24 pt medium push button, 6.5 pt radius). Tabs restyles every control from the section 5 tables. `appearance: auto` is supported [P] but does not produce Cocoa controls.
- `<select>` popup: see 10.3 ([U]).

### 11.5 Overlay scrollbars

On this Mac with default System Settings, a scrolling `<div>` had a 0 px scrollbar gutter (overlay) [P]. Chromium follows `AppleShowScrollBars`. `scrollbar-width` and `scrollbar-color` are supported [P]. Styling the thumb through `::-webkit-scrollbar` turns overlay scrolling off; prefer leaving the native overlay scrollbars alone.

### 11.6 Title tooltips

`title="..."` tooltips are drawn by Chromium, not AppKit [U: no tooltip screenshot taken]. AppKit's tooltip font is 11 pt SF [M]. Native-looking tooltips need a custom component: SF 11 pt, small radius, and a hover delay (value [U]).

### 11.7 Media queries and platform signals [P]

All false with the settings off: `prefers-reduced-motion`, `prefers-contrast: more`, `prefers-reduced-transparency`, `forced-colors`, `inverted-colors`. True: `prefers-color-scheme: dark`, `dynamic-range: high`, `color-gamut: p3`, `hover: hover`, `pointer: fine`, device pixel ratio 2. The user agent says `Macintosh; Intel Mac OS X 10_15_7` (frozen): never sniff the OS version from it; pass it from main (`process.getSystemVersion()` returned "27.3.0") [P].

---

## 12. Web targets for builders

| Native element | Web target for Tabs | Source |
|---|---|---|
| Body text | `font: 13px/16px system-ui` | 1.1 |
| Sidebar row title, secondary line | 13/16, then 11/14 | 1.1, 4.3 |
| Form section header | 13/16 bold | 1.1 |
| Window title, subtitle | 13 pt bold (16 line); 11/14 | 4.2 |
| Primary text | `rgb(0 0 0 / 0.847)` light, `rgb(255 255 255 / 0.847)` dark | 2.2 |
| Secondary, tertiary, quaternary text | alpha 0.498, 0.259, 0.098 light; 0.549, 0.247, 0.098 dark | 2.2 |
| Hairline | `rgb(0 0 0 / 0.10)` light, `rgb(255 255 255 / 0.12)` dark | 2.2 |
| Control height | 24 px medium (small 20, large 28, extra large 36) | 5.2 |
| Control radius | 6.5 px medium (small 5.5, mini 4.25); capsule for large and extra large | 5.3 |
| Sidebar row | 32 px (small 24, large 40) | 4.3 |
| Toolbar row | 52 px icon-only unified; 40 px compact; glass item 36 px capsule | 4.2 |
| Traffic lights | `trafficLightPosition` x 19, y 19 (52 row); x 12, y 13 (40 row); x 9, y 9 (32 row) | 4.1 |
| Menu row | 24 px, 5 px top and bottom padding, 11 px separator | 6.2 |
| Alert | 260 px wide, 64 px icon, 28 px buttons, 16 px margins | 7 |
| Pointer | arrow, except links (pointing hand) and text (I-beam) | 8.1 |
| Selection fill | `selectedContentBackgroundColor`, not the raw accent | 2.3 |

---

## 13. Gaps: where Electron cannot reach the native look (public API only)

1. Liquid Glass material (`NSGlassEffectView`): no API. Glass is `NSVisualEffectView` vibrancy plus a CSS approximation. Floating glass over web content cannot sample the desktop.
2. Native toolbar (NSToolbar): grouped glass platters, system toolbar items, search toolbar item, sidebar tracking separator, native title and subtitle placement, and macOS 27's continuous toolbar backing cannot be created. Rebuilt in CSS at the 4.2 sizes.
3. Window title and subtitle in the titlebar region: web-drawn; no `setSubtitle`.
4. Native controls in web content: Chromium draws its own buttons, selects, checkboxes, switches, sliders and progress bars. Every control is restyled in CSS to the 5.2 and 5.3 values. Apple's glass press and morph animation cannot be reproduced exactly.
5. Menus drawn in the web view are not `NSMenu`: no system glass, icon column, hover highlight, sound or animation. Use `Menu.popup` for any menu that can be native.
6. Focus ring: Chromium's `outline: auto` is not Apple's ring; replace it with an explicit accent ring (thickness [U]).
7. Tooltips from `title` are Chromium's, not AppKit's.
8. Alerts: `dialog.showMessageBox` has no destructive style, accessory view, text field or help button; it is a sheet only when a parent window is passed.
9. The macOS 27 Liquid Glass slider has no readable value or event. Reduce Transparency and Increase Contrast are readable (`nativeTheme`), but `updated` does not fire for Reduce Transparency, so main must re-read on focus or use the media query.
10. Multicolor versus blue cannot be told apart from `getAccentColor()` alone (use `getUserDefault('AppleAccentColor', 'string')`).
11. CSS `AccentColor` is Chromium's own value (rgb(0,117,255) in the probe), not the system accent; Tabs supplies its own tokens from main.
12. Increase Contrast colour variants are not readable as values; only the booleans (`shouldUseHighContrastColors`, `prefers-contrast`).
13. The window corner is native for a titled window and cannot be tuned. Web content must not draw its own outer radius. Inner radii must be concentric with the window's, about 21 pt extent [M].
14. WebKit-only conveniences are absent in Chromium: `-apple-system` as a family, `ui-monospace`, `ui-rounded`, `ui-serif`, `-apple-system-*` colours, `font: menu` and friends.

---

## 14. Unknowns (nobody published them and I did not measure them)

- Increase Contrast variants for every system colour (the appearance-name approach did not change values).
- Focus ring thickness, offset and corner treatment; Full Keyboard Access behaviour on macOS 27.
- Overlay scroll indicator thickness and fade timing.
- Window shadow geometry; the Electron window's corner radius on macOS 27.3 (an AppKit window measured about 21 pt).
- Menu corner radius, menu shadow, submenu offset, menu bar height.
- Sheet corner radius, popover arrow size and radius, tooltip metrics and show delay, notification banner size.
- Default sidebar width for Finder, Mail and Notes (Messages: `liquid-glass-spec.md`).
- Slider and switch track thickness, thumb diameter; text field and search field corner radii (visual impression only).
- Exact macOS 26 (Tahoe) control heights and radii; this Mac has only 27.3. Earlier notes mark recalled Tahoe values unreliable and I did not copy them.
- Whether Chromium's `AccentColor` follows a non-default system accent.
- Whether `<select>` renders as a native Cocoa menu in Electron 45 on macOS 27.
- Whether `getAccentColor()` resolves under the light or dark appearance for non-blue accents.
- The macOS 27 Liquid Glass slider: range, default and any key that exposes it.
- WWDC26 design session transcripts and macOS 27 release notes (not found). The HIG JSON I read may lag the June 2026 change-log entries.
- Whether Electron 45 shows the Tahoe SDK title bar spacing change.

---

## 15. Reproduce

All commands run through the load limiter.

```
cd /Users/natejly/Desktop/personal-agent/audit-1219/native-mac/tools/hig-measure
export PATH="$HOME/.nvm/versions/node/v22.23.5/bin:$PATH"
H="HEAVY_SLOTS=3 sh /Users/natejly/Desktop/personal-agent/audit-1219/tools/heavy.sh"
env $H swiftc -O colors.swift -o colors && ./colors     # section 2 (accents: ./colors -AppleAccentColor 0 -AppleAquaColorVariant 1)
env $H swiftc -O ctl.swift -o ctl && ./ctl              # section 5.2
env $H swiftc -O win.swift -o win && ./win              # sections 4.1, 4.3, 6.2
env $H swiftc -O tb2.swift -o tb2 && ./tb2              # section 4.2
env $H swiftc -O al.swift -o al && ./al                 # section 7
env $H swiftc -O tr.swift -o tr && ./tr                 # section 1.3
```

The Electron probes (`electron-probe-main.js`, `electron-probe-tracking.js`) run with `node_modules/.pnpm/electron@45.3.4/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron <script>` under `heavy.sh`, with `userData` in the scratchpad. They use hidden windows and a scratch page only. No model or CLI call was made.
