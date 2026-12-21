# Apple macOS design language: Liquid Glass (macOS 26 Tahoe, macOS 27 Golden Gate)

Researched 2026-12-19. Tags: **[V]** verified against a primary source fetched today, **[V-news]** verified only against press coverage of Apple's announcement (not Apple's own page), **[R]** recalled, not verified.

Method note: developer.apple.com pages are JS-rendered; text was read through Apple's own JSON endpoints (`https://developer.apple.com/tutorials/data/design/human-interface-guidelines/<page>.json`, `.../documentation/...json`, `<doc>.md`) and WWDC25 session pages. I found no WWDC26 session transcript for macOS design; macOS 27 facts below come from the HIG change logs (Apple) and press.

Sources used (S#):
- S1 HIG Materials: https://developer.apple.com/design/human-interface-guidelines/materials
- S2 Adopting Liquid Glass: https://developer.apple.com/documentation/TechnologyOverviews/adopting-liquid-glass
- S3 HIG Toolbars, S4 Sidebars, S5 Typography, S6 Color, S7 Buttons, S8 Windows, S9 Accessibility, S10 Motion, S11 Layout, S12 Dark Mode, S13 Menus, S14 Sheets, S15 Popovers, S16 Search fields (all `https://developer.apple.com/design/human-interface-guidelines/<name>`)
- S17 WWDC25 219 Meet Liquid Glass: https://developer.apple.com/videos/play/wwdc2025/219/
- S18 WWDC25 310 Build an AppKit app with the new design: https://developer.apple.com/videos/play/wwdc2025/310/
- S19 WWDC25 356 Get to know the new design system: https://developer.apple.com/videos/play/wwdc2025/356/
- S20 AppKit updates: https://developer.apple.com/documentation/updates/appkit.md
- S21 NSGlassEffectView: https://developer.apple.com/documentation/appkit/nsglasseffectview.md
- S22 NSVisualEffectView.Material: https://developer.apple.com/documentation/appkit/nsvisualeffectview/material-swift.enum.md
- P1 MacRumors, macOS Golden Gate Liquid Glass (2026-06-09): https://macrumors.com/2026/06/09/macos-golden-gate-liquid-glass/
- P2 9to5Mac, macOS 27 more control over Liquid Glass (2026-09-22): https://9to5mac.com/2026/09/22/macos-27-gives-you-more-control-over-liquid-glass/
- P3 MacStories macOS 27 review p2: https://www.macstories.net/stories/macos-27-the-macstories-review/2/
- P4 TechCrunch (2026-06-08): https://techcrunch.com/2026/06/08/apple-is-tweaking-its-controversial-liquid-glass-design

## 1. Layering model

- Liquid Glass is a distinct functional layer for controls and navigation (tab bars, sidebars, toolbars) that floats above the content layer; content scrolls and peeks through beneath it. [V S1, S2]
- Applies to "the topmost layer of the interface, where you define your navigation". Separate content from navigation clearly. [V S2]
- MUST NOT: "Don't use Liquid Glass in the content layer." Content backgrounds use standard materials. Only exception: transient controls (sliders, toggles) take glass appearance while activated. [V S1]
- MUST: use glass sparingly, only for the most important functional elements. [V S1]
- MUST NOT: stack glass on glass or crowd/layer glass elements; elements on top of glass use fills, transparency, vibrancy, not another glass. [V S2, S17]
- MUST NOT: custom backgrounds in toolbars, tab bars, split views: they interfere with the scroll edge effect. Do not put a solid or semi-opaque colour under controls. [V S2, S3, S11]
- Overusing glass in many custom controls "distract[s] from content". [V S2]
- Avoid intersections between content and glass in steady states; reposition or scale content. [V S17]
- Choose materials by semantic meaning, not by the colour they appear to give, because system settings change appearance. [V S1]
- Sidebar and tab bar together form one navigation element. [V S17]

## 2. Material variants, adaptation, edges, grouping

- **Regular**: blurs and adjusts luminosity of background to keep text legible; used by most system components; use for anything with significant text (alerts, sidebars, popovers). Adaptive (tint, shadow, light/dark flip). [V S1, S17]
- **Clear**: highly translucent, no adaptive behaviours, permanently more transparent. Use only over visually rich media (photos/video). Apple's three conditions (all must hold): media-rich content below, content layer unharmed by a dimming layer, bold bright content above. If underlying content is bright consider a dark dimming layer at **35 % opacity**. Never mix regular and clear. [V S1, S17]
- **Tinted** (by-app tint): colour yields tones mapped to background brightness, like stained glass; use selectively on primary actions; put broad colour in the content layer, not in many glass controls. By default glass has no colour of its own. [V S6, S17]
- Adaptivity by size: small elements (toolbars, tab bars) flip light/dark with the background; large elements (menus, sidebars) adapt but do NOT flip; symbols on regular glass flip for contrast. Larger glass reads as thicker: deeper shadow, stronger lensing, softer scatter. Sidebars appear more opaque than toolbars. [V S17, S6]
- Edge treatment: lensing (bends and concentrates light), specular highlights that respond to geometry, shadow opacity adapts to background (more over text, less over solid light), ambient colour spill on large elements. No numeric blur/opacity/highlight values are published. [V S17]
- Inactive windows: glass "shifts its appearance and recedes" when the window loses focus; windows that are not key do not use vibrancy. [V S17, S8]
- Grouping and morphing: nearby glass shapes fuse via `NSGlassEffectContainerView` (`spacing` property; one sampling pass, cheaper); controls morph between each other as context changes; menus "pop open" from the triggering control. [V S18, S17, S2]
- Scroll edge effect: soft (fade and blur, default, mostly iOS/iPadOS) vs hard (opaque backing, mainly macOS, used for pinned accessories under a toolbar e.g. column headers). One effect per view, do not stack. [V S19, S17, S18]
- Legacy materials still exist: `NSVisualEffectView.Material` cases titlebar, selection, menu, popover, sidebar, headerView, sheet, windowBackground, hudWindow, fullScreenUI, toolTip, contentBackground, underWindowBackground, underPageBackground (deprecated: appearanceBased, light, dark, mediumLight, ultraDark). Remove any NSVisualEffectView sidebar material because it blocks the glass. [V S22, S18]
- `NSGlassEffectView` (macOS 26+): `contentView`, `cornerRadius`, `style`, `tintColor`, `effectIsInteractive`. Put content inside, never as a sibling behind. [V S21, S18]. `effectIsInteractive` (Bool, default NO) is available macOS 27.0+, the rest of NSGlassEffectView is macOS 26.0+; `NSGlassEffectView.Style` has exactly two cases, `regular` and `clear`. [V Apple per-symbol pages, 2026-12-19]

### Components on macOS now
- **Toolbar**: floating glass; adjacent buttons auto-grouped into one glass pill; segmented controls, pop-ups and search each get their own glass element; non-interactive items (titles) lose glass (`isBordered=false`); primary action tinted via `style=.prominent` / `backgroundTintColor`, one only, trailing; badges (count/text/dot). [V S18, S3]
- **Sidebar (macOS 26)**: floats as an inset glass pane over content; background extension effect mirrors and blurs adjacent content under it; inspectors are edge-to-edge glass. [V S18, S19, S2]
- **Sidebar (macOS 27)**: no longer floating; runs edge to edge (no-shadow claim [R]); sidebar icons coloured again (accent colour). HIG change log: "June 8, 2026: Updated guidance for sidebar icon colors". Floating claim itself is press. [V S4 for icon change; V-news P1 for edge-to-edge]
- **Toolbar (macOS 27)**: "uniform" across apps; a continuous bar appears under controls when content scrolls beneath. [V-news P1, P3]
- **Windows (macOS 27)**: shared corner radius, less rounded than Tahoe; stronger active/inactive distinction via sidebar, opacity, shadow. [V-news P1, P4-ish]
- **Menus**: glass; icons in single column per section; HIG (June 2026): "use menu item icons sparingly", all or none in a group; MacStories notes fewer icons in macOS 27. [V S13, S18, V-news P3]
- **Popovers**: remove custom visual-effect views in popover content so it matches system. Detachable to panel. [V S2, S15]
- **Sheets (macOS)**: card with rounded corners over dimmed parent; increased corner radius; no numbers. [V S14, S2]
- **Search field**: trailing side of toolbar by default, or top of sidebar; gets its own glass capsule in toolbars. [V S16, S18]
- **Buttons/controls**: slider/toggle knobs become glass on interaction; buttons morph into menus/popovers; `NSButton.BezelStyle.glass`; prominent button = accent background, one or two per view. [V S2, S7]

## 3. Geometry

- Three shape kinds: fixed (constant radius), capsule (radius = half height), concentric (radius = parent radius minus padding). Use concentric for nested containers; on Mac align to window edge concentrically. [V S19]
- Control sizes: mini, small, medium are rounded rectangles; large and the new extra large are capsules; mini-medium are "slightly taller than before"; `prefersCompactControlSizeMetrics` restores pre-Tahoe heights. Override via `borderShape`. [V S18, S20]
- Numeric control heights: Apple publishes none in HIG. Recalled Tahoe values from AppKit: mini 15, small 19-20, regular/medium 22-28, large 28-32, xlarge ~ 40. [R, unreliable, do not copy]
- Hit targets: default control 28x28 pt, minimum 20x20 pt on macOS; space around bezeled elements about 12 pt, unbezeled about 24 pt. [V S9]
- Windows: toolbar windows have larger radii than titlebar-only windows; glass controls nest concentrically; layout guide `safeArea(cornerAdaptation:)` keeps controls out of corners. No numeric radius is published. Community-measured Tahoe radii about 26 pt (toolbar windows) and about 16 pt (titlebar-only). [R]. macOS 27 uses one smaller shared radius, value unknown. [V-news P1]
- Toolbar: three zones (leading, centre, trailing); trailing items stay visible; centre items collapse into system overflow; aim for max 3 groups; window title under 15 characters; no app name in titles; every item also a menu command. No toolbar height published (recalled about 52 pt tall in Tahoe, [R]). [V S3]
- Sidebar: rows small/medium/large, user-selectable in System Settings > General; no widths published; at most two hierarchy levels; do not put critical actions at bottom; do not hide by default. [V S4]
- Window bottom edge: avoid controls or critical info there. [V S8, S11]
- Section headers: no longer all caps. Lists/tables/forms have larger rows and padding, larger section radii. [V S2]

## 4. Typography, label colour, accent, spacing

- SF Pro; macOS has no Dynamic Type; default 13 pt, minimum 10 pt. [V S5]
- macOS styles (weight, size/line height pt, emphasized): Large Title regular 26/32 (bold); Title 1 regular 22/26 (bold); Title 2 regular 17/22 (bold); Title 3 regular 15/20 (semibold); Headline bold 13/16 (heavy); Body regular 13/16 (semibold); Callout regular 12/15 (semibold); Subheadline regular 11/14 (semibold); Footnote regular 10/13 (semibold); Caption 1 regular 10/13 (medium); Caption 2 medium 10/13 (semibold). [V S5]
- Labels: use system label colours (primary, secondary, tertiary, quaternary); do not repurpose semantic colours. Vibrant versions on top of any material keep contrast. [V S6, S1, S12]
- Small glass elements keep text and symbols monochrome (dark over light content, light over dark); do not tint labels similar to a colourful background. Colour the background of the primary action rather than its symbol; do not colour many controls. [V S6, S3, S7]
- Accent: when system accent is Multicolor, app accent applies to buttons, selection, sidebar icons; any other system accent overrides the app (except fixed-colour sidebar icons). Graphite triggers desktop tinting of window backgrounds. [V S6, S12]
- Contrast: WCAG AA 4.5:1 up to 17 pt, 3:1 for 18 pt or bold; Apple also says strive for 7:1 on custom small text. [V S9, S12]
- Spacing: prefer standard system metrics; do not override. [V S2]

## 5. Motion

- HIG Motion: purposeful, optional, never the only channel, brief, avoid motion on frequent interactions, never block on animation. No durations or springs given. [V S10]
- Glass movement is "more subdued" with a trackpad than touch. [V S10]
- Glass flexes and "energizes" on interaction; morphing keeps a single floating plane. [V S17]
- Reduce Motion: fewer intense glass effects and elastic properties off; Apple's general guidance: tighten springs, replace x/y/z transitions with fades, avoid animating into and out of blurs, avoid animating depth changes. [V S17, S9]

## 6. Accessibility

- Reduce Transparency: "frostier glass that obscures more". Increase Contrast: predominantly black or white elements with a contrasting border. Reduce Motion as above. Standard components adapt automatically; custom ones must be tested under these settings. [V S17, S2]
- Custom colours need light, dark and increased-contrast variants; supply light and dark even in single-appearance apps. [V S6]
- Test Increase Contrast and Reduce Transparency alone and together (dark-on-dark failures). [V S12]
- Giving every icon-only toolbar item an accessibility label is required. [V S2]

## 7. User appearance settings

- macOS 26.x: two-option Clear / Tinted glass choice in Appearance. [V-news, mentioned in P1/search; exact release [R]]
- macOS 27: a single Liquid Glass slider in System Settings > Appearance, from the clearest to the most opaque/tinted setting (MacRumors: "no ultra-clear version"; 9to5Mac does not name the ends), default mid, three marked notches with in-between positions; one global control for Dock, widgets, Now Playing bars and window chrome (sidebars, toolbars, toolbar buttons); live preview; also offered in setup. Even the clearest position is less clear than the WWDC25 original. Claims of changed default diffusion, darker edges, brighter highlights and HDR depth were not found in P1/P2 when re-read [R]. Released fall 2026. [V-news P1, P2, P3, P4]
- Implication: apps cannot assume a fixed glass opacity; Apple says customizations work in apps at launch. No public API to read the slider value was found. [V-news P4; API absence unverified]
- Opt-out: `UIDesignRequiresCompatibility` Info key keeps the old look; Apple: the system ignores it when you build for macOS 27 or later, and it is documented as temporary. [V Apple key page]

## 8. Do / Don't

Do
- Float only navigation and key controls in glass; keep content solid. 
- Use regular glass by default; sidebars and popovers need the opaque-ish regular variant.
- Nest radii concentrically: inner = outer minus padding; capsules for large controls.
- Group neighbouring glass in one container with a shared sampling and fuse them.
- Use monochrome labels on glass; tint only the single primary action.
- Provide Reduce Transparency, Increase Contrast and Reduce Motion fallbacks.
- Use a scroll edge effect (hard on desktop) instead of dividers.
- Make every toolbar action a menu command; icons accessibly labelled.

Don't
- Put glass on content, cards, lists, or stack glass on glass.
- Use clear glass except over media, and never mix clear and regular.
- Add custom toolbar or sidebar backgrounds or borders.
- Colour many controls or label text near a colourful background.
- Hard-code control metrics or glass opacity; users now set it.
- Depend on text-over-glass contrast below 4.5:1; use a 35 % dim layer for clear over bright content.
- Add motion for its own sake or block interaction on animation.

## 9. What an app with custom web UI should copy

(Implementer notes, derived from the above; CSS values are suggestions, not Apple numbers.)
1. Two layers only: content layer solid (theme background colours), chrome layer (sidebar, toolbar, tab strip, popovers, menus, floating composer controls) translucent: `backdrop-filter: blur() saturate()` plus a thin inner top highlight and a soft shadow. Electron: native `vibrancy`/`NSVisualEffectView` for the window behind chrome, CSS backdrop elsewhere.
2. No glass in lists, message bubbles, cards, code, settings rows.
3. Sidebars and menus larger and more opaque than toolbar controls; they do not flip theme with content; small controls may.
4. Controls: capsule for large/primary, rounded rect for small; hit target at least 28 px default, 20 px minimum; consistent radii scale via `calc(parent - padding)`.
5. Toolbar zones leading/centre/trailing, at most three groups, one tinted primary action trailing, window titles short.
6. Type: SF Pro (`-apple-system`), 13 px body, 10 px floor, the table in section 4; labels use primary/secondary/tertiary/quaternary alphas, never grey hex.
7. The macOS 27 slider has no known web-visible signal (no public API found); `prefers-reduced-transparency` reflects only the Reduce Transparency switch. Honour that via `prefers-reduced-transparency` and `prefers-contrast` media queries: transparency off gives frosted near-opaque fill; increased contrast gives solid fill with 1 px border; `prefers-reduced-motion` fades instead of morphing, no springs, no blur transitions.
8. Hard scroll edge: a fade or blur under floating bars where content scrolls beneath, instead of a divider.
9. Inactive window: lower chrome opacity, drop vibrancy.
10. Accent follows system accent (`AccentColor`), icons in sidebar use it.

## 10. Gaps (not verified)

- Exact corner radii, toolbar height, glass blur/opacity values: Apple publishes none. Capturing real macOS 27 screenshots or measuring with the AppKit app is the only way.
- macOS 27 release-note text and any new AppKit glass APIs: not found; AppKit updates page (June 2026) lists no glass changes.
- WWDC26 session pages for the design: not located.

## Fact check (2026-12-19, adversarial pass)

Re-fetched Apple HIG JSON (materials, typography, accessibility, dark-mode, toolbars), Adopting Liquid Glass, AppKit updates, NSGlassEffectView / Style / effectIsInteractive / NSVisualEffectView.Material / UIDesignRequiresCompatibility symbol pages, MacRumors and 9to5Mac.

Changed
- effectIsInteractive: was "[R] marked macOS 27 by a third party"; Apple's own page says macOS 27.0+. Now [V]. Style enum confirmed as regular/clear only.
- macOS 27 slider: "ultra clear to fully tinted" removed. MacRumors says there is no ultra-clear setting; 9to5Mac gives no end labels. Three notches, default mid, scope, live preview confirmed.
- "Darker edges / brighter specular / HDR" diffusion claim downgraded to [R]; not in the pages cited.
- UIDesignRequiresCompatibility: now verified; ignored when building for macOS 27+, documented as temporary.
- Sidebar "no shadow" downgraded to [R]; "no longer floating, edge-to-edge" confirmed (MacRumors).
- Section 9 item 7: no public signal for the slider exists; only the Reduce Transparency switch reaches `prefers-reduced-transparency`.

Confirmed unchanged: 35% dimming, content-layer rule and transient exception, regular/clear wording, typography table, 13/10 pt, no Dynamic Type, 28/20 pt targets and 12/24 pt spacing, 4.5/3 contrast (7:1 is on the Dark Mode page, not Accessibility), toolbar <15 chars / max 3 groups / zones / no height, material enum lists, sheets radius, section headers not all caps, AppKit June 2026 page lists no glass changes.

Still unverifiable: Tahoe corner radii and control heights, WWDC25 session statements (S17-S19 not re-opened), glass blur/opacity values, release of the Clear/Tinted setting, P3/P4 specifics. "No stacking" is only implied by Adopting Liquid Glass ("avoid overcrowding or layering Liquid Glass elements on top of each other"); the Materials page does not say it.
