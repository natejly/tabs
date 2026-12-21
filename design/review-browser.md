# Browser UI review

Browser surfaces follow Chrome's layout closely but fall short on overflow handling (tab strip, NTP, tab menu), omnibox popup structure, dark-mode thumbnail glare, vibrancy-safe contrast and the missing glass material. Downloads, page info and site menus have no captures. Frame alpha is 65%/55% in the PNGs, so contrast figures depend on wallpaper.

## Keep
- Active tab fill equals the page/toolbar colour with shoulder flares, so tab and content read as one (Chrome-like).
- Omnibox icon swaps to a magnifier and the ring appears on focus; text is fully selected on focus.
- Icons are a consistent stroke family (back, forward, reload, download), disabled back/forward dimmed correctly.
- NTP layout: one centred search field, Library grid of 4 columns with equal gutters, 'Live' status dot in green.
- Web content stays solid and legible in dark; the page is never blurred behind text.
- Light and dark share the same layout and metrics at both window sizes.

## Cards

### br-01 [major] Tab context menu is clipped at top and bottom, no scroll cue
Surface: Tab menu  
Shot: shots/small-dark/browser-tab-menu.png  
Issue: The menu's first rows are cut off under the toolbar: only the lower half of 'Split right' shows at y~170 (the toolbar edge is y=175 in the 1800x1200 shot). The 'Hand to' list ends with 'Bot 20' sliced mid-glyph at y~1125. The menu is 440px wide and ~950px tall in a 600 CSS-px window, so it is taller than the viewport with no max-height, no fade and no scrollbar. 20+ Bots are listed flat, and 'Quarterly Financial R...' truncates with no tooltip.  
Fix: Cap the menu at viewport height minus 16px, make only the 'Hand to' section scroll with a 16px edge fade, move the Bot list into a submenu ('Hand to >') or a searchable list, and keep Split/Move rows pinned. Give the menu its popover position below the clicked tab with 4px gap and never under the toolbar.  
Reference: Chrome behaviour: context menus never exceed the work area and scroll with arrows; HIG Menus (keep menus short, use submenus)

### br-02 [major] Overflowing tabs collapse to a stray letter instead of shrinking or scrolling
Surface: Tab strip  
Shot: shots/small-light/stage-new-tab-page.png  
Issue: With four Stage tabs plus a web tab in a 900px window, the first tab ('Details') is squeezed until only the clipped letter 's' is visible at x~297, y~46, in a ghost-grey colour. No icon remains, no fade, no scroll arrows. The same happens in small-dark. Tab widths are not shrinking to an icon-only minimum.  
Fix: Give tabs a min width of 36px (icon only, 16px favicon centred), shrink evenly like Chrome, and when still over, scroll the strip with a 24px edge fade and a trailing chevron. Never render a text fragment: hide the label when its box is under ~48px.  
Reference: Chrome visual spec chrome-visual-009 (tab strip metrics) and chrome behaviour (tabs shrink to icon-only, then scroll); Tabs rule: truncation with ellipsis, never clipped glyphs

### br-03 [major] New tab page content is cut off at the panel bottom with no scroll affordance
Surface: New tab page  
Shot: shots/small-light/stage-new-tab-page.png  
Issue: In the 900x600 window the 'Computer' section is sliced mid-line: 'New terminal' is cut at y~1180 (panel edge 1184) and 'Bot 01's computer' is not reachable by sight. Same in small-dark. There is no fade, scroll indicator or bottom padding, so the page looks broken rather than scrollable.  
Fix: Make the NTP a scroll container with 24px bottom padding, a 16px bottom edge fade, and keep the omnibox pinned. Reduce the 108px dead zone above the search field (y 80 to 222 at 2x) to ~48px on short windows so the first section row fits.  
Reference: Chrome NTP behaviour (page scrolls, no clipped rows); HIG Scroll views (show scrolling is possible)

### br-04 [major] Library thumbnails are near-white cards on a dark page
Surface: New tab page  
Shot: shots/large-dark/stage-new-tab-page.png  
Issue: The 8 Library thumbnails render as #fbfaf6-ish tiles with 2px radius 14 corners on a #202020 stage (sampled). Contrast against the page is ~16:1, the brightest objects in the window by far, so the grid shouts over the omnibox and headings. In light mode the same tiles are #faf9f5 on #fff with a 1px hairline and read softly. Thumbnails ignore the theme.  
Fix: Render thumbnails in the Stage surface of the current theme (dark: #2a2a2a body, 1px rgba(255,255,255,.10) border) or dim previews with a 0.9 overlay/mix; keep the file content colours only inside the preview body at 85% opacity. Add a 1px inner border in both themes.  
Reference: Tabs rules REFERENCE.md (flat cards, one scale of surfaces, L0-L2 border); HIG Dark Mode (avoid large bright areas)

### br-05 [minor] First Library tile shows a permanent hover or selected fill
Surface: New tab page  
Shot: shots/large-light/stage-new-tab-page.png  
Issue: The 'extra-6' tile (x 1292-1505, y 318-520 in the 2420-wide view) carries a #f0eee9 background card while the other seven have none, with no pointer there. It reads as selected with no reason. It appears in all four variants.  
Fix: Fill only on :hover or keyboard focus-visible. If the first tile is the default focus target, show a 2px focus ring only for keyboard input, not at load.  
Reference: Tabs rule: visible states must match interaction; Chrome NTP tiles show hover only

### br-06 [minor] Section headings are dimmer and larger than the content they head
Surface: New tab page  
Shot: shots/large-light/stage-new-tab-page.png  
Issue: 'Library >' and 'Computer' are ~24px, weight 600, in a cool grey-blue (#4a4a55 range), while the rows below ('Start coding session', 'New terminal') are ~18px in near-black. Heading colour is lighter than body, so hierarchy reads inverted, and the cool grey is the only blue-grey tone in an otherwise warm-neutral light theme.  
Fix: Use 13-14px/600 headings in --text-2 (neutral, same hue as the surface), 8px above the grid, and keep row labels at 14-15px in --text. This also fits the full NTP in the 900x600 window.  
Reference: Tabs REFERENCE.md type scale; Chrome NTP (small section labels); HIG Typography (hierarchy through size and weight, not inversion)

### br-07 [minor] NTP search field always shows a heavy 2px indigo focus ring and a pill shape
Surface: New tab page and omnibox  
Shot: shots/large-light/stage-new-tab-page.png  
Issue: The page search box has an always-on 2px #3b3bb0-ish ring (autofocus) at rest in light and #8b8bf0 in dark, 74px tall at 2x. It is also a full pill (radius 999) while Tabs rules say controls are radius 8 and the toolbar omnibox on web tabs is a different, thinner pill. Two different address inputs, different heights and ring behaviour.  
Fix: Show the ring only after the user interacts (:focus-visible after key input) or use a 1px border with the accent on focus. Make the NTP box the same component as the toolbar omnibox (36px high, same radius and fill), only wider (max 584px, Chrome's NTP width).  
Reference: Chrome visual spec chrome-visual-076 (2px focus ring, pill, fill switches on focus); Tabs REFERENCE.md :11 controls radius 8; :112 focus 2px --info outline

### br-08 [polish] Active tab carries a hard 2px black (light) / white (dark) top arc
Surface: Tab strip  
Shot: shots/large-light/stage-new-tab-page.png  
Issue: The selected tab has a 2px full-contrast outline along its top and rounded shoulders (e.g. 'New tab' at x 1992-2220, y 10). Chrome has no outline: the active tab is only a fill that equals the toolbar. Here the stroke is the heaviest line in the chrome and fights with the Bot 01 pill. The flares are radial-gradient drawn, and the tab fill continues cleanly into the page, which is good.  
Fix: Drop the stroke and let the fill (page colour) plus a 1px outer shadow rgba(0,0,0,.06) define the tab; keep the flares. Selected state then reads by fill like Chrome and like macOS Safari.  
Reference: Chrome visual spec chrome-visual-009 and tab painting (active = fill, no stroke); Tabs ui-rules (no emphasis-for-show)

### br-09 [minor] Close button is a 9px glyph with weak contrast and only on the active tab
Surface: Tab strip  
Shot: shots/large-light/stage-new-tab-page.png  
Issue: The x at (2195, 34) in the 2420-wide view is ~9px tall (about 6 CSS px), light grey (#8a8a8a-ish), on one tab only. Hit area looks ~16px. Chrome's close target is 16px glyph in a 28px circle on every tab, with the circle showing on hover.  
Fix: Use a 14px glyph, 24x24px hit area, stroke --text-2, with a round hover fill (--hv); show on hover for inactive tabs too and hide the favicon-label overlap with a 12px text fade.  
Reference: Chrome visual spec chrome-visual-009 (contents 16px tall); HIG Pointing and clicking (44pt guidance, 24pt macOS min target)

### br-10 [major] Inactive tab and toolbar text has low contrast once the frame is real glass
Surface: Tab strip  
Shot: shots/large-dark/stage-new-tab-page.png  
Issue: Inactive labels are #a8a8a8 (sampled) on the frame tint #0f0f0f at alpha 166/255 (65%). The capture shows the frame over a mid-grey #666 backdrop with no wallpaper, where the contrast is ~2.4:1; on a bright wallpaper it is worse, on a black one ~7.6:1. The light frame is #f6f6f2 at alpha 140 (55%), so dark wallpaper bleeds through light text rows. Tab labels and back/forward icons can't be guaranteed 4.5:1.  
Fix: Use a vibrancy-safe text token on the frame: inactive tab text at least #c8c8c8 dark and #3c3c43 at 75% light, raise the tint to 78% dark / 72% light, and add a 1px text-shadow-free ground, or put inactive tabs on their own 6% fill. Test against black, white and mid-grey wallpapers.  
Reference: apple-glass.md (legibility over vibrancy); HIG Materials (use vibrant text colours, test across backgrounds); WCAG 1.4.3 4.5:1

### br-11 [minor] Dark chat pane and Stage pane differ in tone; light panes are identical
Surface: Frame and panels  
Shot: shots/large-dark/stage-new-tab-page.png  
Issue: In dark the chat is #171717 and the Stage (NTP/web chrome) is #202020 (sampled at (500,800) and (1500,400)), a 9-level step with a hard unlabelled vertical edge at x=1084. In light both are #ffffff and the seam vanishes completely: the NTP floats with no divider, and the omnibox row hairline is the only hint. The two themes handle the same seam differently.  
Fix: Use one rule: a 1px --border divider (rgba 0.08 light / 0.10 dark) on the split plus the same 4-level step in both themes (Stage one step lighter than chat in dark, one step off-white in light).  
Reference: Tabs REFERENCE.md surface levels L0-L2 with border; apple-glass.md (separate panes with a hairline)

### br-12 [minor] Selected URL text on focus is almost invisible
Surface: Address bar  
Shot: shots/small-light/browser-address-focused.png  
Issue: On focus the whole URL 'http://127.0.0.1:56521/' is selected, but the selection fill is a barely visible light grey (~#e5e4df on #f0eee9, about 1.1:1), so it is unclear that the text is selected and will be replaced by typing. The ring and the swap of the globe for a magnifier are good.  
Fix: Use the system-tinted selection (accent at 28% light / 40% dark) for ::selection in the omnibox, matching Chrome's kColorSysStateTextHighlight.  
Reference: Chrome visual spec chrome-visual-076/077 (select all on focus, text highlight colour); HIG Text fields (selection)

### br-13 [minor] Omnibox fill is barely distinct from the toolbar in light
Surface: Address bar  
Shot: shots/large-light/browser-web-tab.png  
Issue: The omnibox fill #f0eee9 sits on a #ffffff toolbar (sampled), about 1.15:1, so the edge depends on a 1px darker border; in the 2420 view its outline reads grey and heavy against the thin button icons. Chrome uses #EDF2FA (visible tint) with no border at rest and a hover state layer.  
Fix: Drop the border at rest, use a fill ~6% darker (#ebe9e3) and add a hover state at 10%; on focus switch to --surface with the ring (Chrome behaviour).  
Reference: Chrome visual spec chrome-visual-075 (resting fill, hover layer) and chrome-visual-076 (focus fill)

### br-14 [major] Suggestions popup is a detached card, not an extension of the omnibox
Surface: Address suggestions  
Shot: shots/large-dark/browser-address-suggestions.png  
Issue: The popup (x 1273-2056, y 128-208) is a separate 24px-radius card 6px below the field with its own heavy shadow, the ring stays on and the gap shows the page's white content. Chrome expands one rounded container that wraps the bar and the rows. A single row ('sample  Google Search') is shown, with no history, no favicon column, the secondary text #a8a8a8 on #202020 and no Enter/row hint.  
Fix: Grow the omnibox into a single panel (radius 16, extending 6px sideways and 5px up) with the field on top and 40px rows (4px margin, 40px icon column, 16px icon). Hide the ring while open. Fill with a translucent --glass material in both themes (blur 24 saturate 1.6), row highlight in a hover-on-subtle layer, URL rows in --accent.  
Reference: Chrome visual spec chrome-visual-085 to -088 (popup frame, row metrics, selected row); owner direction on glass

### br-15 [minor] NTP suggestions use a 'Go' heading and a 1:1.1 row highlight
Surface: Address suggestions  
Shot: shots/small-light/browser-new-tab-typing.png  
Issue: Typing in the NTP box shows a 24px bold 'Go' heading (x 397, y 372) above one row 'Search for "tabs shot" Web search'. 'Go' says nothing, takes 60px and has no equivalent in Chrome. The row highlight #f0eee9 on #fff is ~1.1:1 so it can't read as the keyboard-selected row, and the return glyph at the right is ~10px. The rest of the page below is blank (500px of nothing).  
Fix: Remove the heading, show 40px rows directly under the box with a selected-row fill at 8% accent and a 4px left accent bar, bump the return key glyph to 14px, and fill the list with history and open tabs as Chrome does.  
Reference: Chrome visual spec chrome-visual-086/087/088; Tabs REFERENCE.md (selected states)

### br-16 [minor] Toolbar icons have mixed sizes and weights; the overflow glyph is tiny
Surface: Toolbar  
Shot: shots/large-light/browser-web-tab.png  
Issue: Back/forward are 16px chevrons in disabled grey, reload is a 20px stroke 2 icon, the screenshot and download glyphs are ~20px stroke 1.75, and the 'three-dot' button at x 2225 is three 2px dots about 14px wide at ~35% opacity, visibly weaker than every neighbour. Spacing between buttons also varies: 54px (back to forward), 54px, then 65px between the last two icons.  
Fix: Use one 20px icon set at one stroke, 32x32 buttons with 4px gaps and a round hover fill; make the overflow a 20px 'ellipsis' with full --text-2. Group page actions (screenshot, download) after the omnibox with a divider like Chrome.  
Reference: Chrome visual spec chrome-visual-060 (toolbar order) and metrics; HIG Icons (consistent weight and size)

### br-17 [minor] Download button is always shown even when there is nothing to download
Surface: Downloads  
Shot: shots/large-light/browser-web-tab.png  
Issue: A static download-tray icon sits in the toolbar at x 2160 on a page with no downloads. Chrome shows the tray only while a download exists (with a ring while active) and hides it after inactivity. No download bubble, progress or empty state is captured in any shot, so that surface can't be reviewed here.  
Fix: Hide the button until the first download, add a progress ring while active, and open an anchored popover (320px wide, rows with 20px icon, 3px progress bar). Add a capture for the popover and an empty state ('No downloads yet').  
Reference: Chrome visual spec chrome-visual-100 to -102 (download button and bubble)

### br-18 [polish] Site info is an 'i' in a circle; the info and site menus are not captured
Surface: Page info and site menus  
Shot: shots/large-light/browser-web-tab.png  
Issue: The leading omnibox icon is a thin 'i' in a circle with no 24px filled disc behind it (Chrome: a 24px circle, tune glyph, 5px inset). It has no hover state visible, no secure/insecure label (the local http page shows no 'Not secure' chip), and no screenshot exists for the page-info bubble or per-site permissions, so that surface is untested visually.  
Fix: Draw the glyph on a 24px --hv disc, switch to the 'tune' sliders icon, show a 'Not secure' chip for http (icon + text, 6/10px padding), and add screenshots of the page-info bubble and permission prompt to the capture set.  
Reference: Chrome visual spec chrome-visual-078 and -079 (site-info icon, security label)

### br-19 [minor] Error page is bare and gives a misleading reason
Surface: Load error page  
Shot: shots/large-light/browser-layout-split.png  
Issue: 'This page did not load' (18px/600) with a single grey line 'The browser blocks this address for safety.' and a 36px 'Try again' button, centred at ~55% of the height. No icon, no error code, no address shown on the page, and the safety message appears for 127.0.0.1:9, which is simply a closed port. The button has the same fill as the omnibox so it reads as disabled.  
Fix: Add a 48px icon (cloud-slash/offline), show the real reason and code (e.g. ERR_CONNECTION_REFUSED) in --text-2, list 'Check the address' / 'Reload', and style 'Try again' as a primary (accent) button. Reserve the safety copy for actually blocked schemes.  
Reference: Chrome error page (icon, title, code, reload); HIG Alerts (say what happened and what to do)

### br-20 [minor] Layout toggle gives no current state and its tooltip collides with the panel edge
Surface: Layout toggle  
Shot: shots/small-dark/browser-layout-hidden.png  
Issue: The two layout icons at top right (22px square glyphs at x 2319 and 2370 in the 2420 view) look alike and show no selected state; in the hidden layout only one icon remains. The tooltip 'Full  ⌘⌥3' hangs at x 1617-1783, y 87-135, flush with the panel's right edge (1784) and overlapping the panel corner rather than sitting 6px below the button. The '+' on this layout has no visible target tab.  
Fix: Replace the pair with a 3-segment control (hidden, split, full) with the active segment filled, anchor the tooltip centred under the button and clamp it 8px inside the window, and label '+' as 'New tab' in its tooltip.  
Reference: T3 desktop-shell inventory (layout switch); HIG Segmented controls and Tooltips

### br-21 [minor] Stage panes and web tabs share one strip with identical styling
Surface: Tab strip  
Shot: shots/large-light/stage-new-tab-page.png  
Issue: Details, Library, Computer, Context (app panes) and 'New tab' (web) are the same 150px slots with hairline separators, so the strip has no sign of which are browser tabs. Slots are fixed width with a centred label, leaving ~40px empty gaps, then the Bot 01 pill sits on the far left in large and on the far right in small windows, so the same control changes side with window size.  
Fix: Group panes and web tabs with a 12px gap and a 1px divider, left-align labels like Chrome, and keep the Bot pill in one location (left in both sizes).  
Reference: Chrome visual spec chrome-visual-009; Tabs ui-rules (one version per surface)

### br-22 [polish] Glass is only a tint; the browser chrome and panels are fully solid
Surface: Frame  
Shot: shots/large-dark/stage-new-tab-page.png  
Issue: Frame is #0f0f0f at 65% alpha dark and #f6f6f2 at 55% light (alpha 166 and 140 in the PNG). Toolbar, omnibox, suggestions popup, tab menu and panels are opaque (#202020, #ffffff). The owner asked for frosted glass in every theme, and none of the browser surfaces use backdrop blur, so the app reads as flat Chrome in grey, not macOS glass.  
Fix: Make the toolbar and tab strip a continuous translucent material (rgba surface 70% with blur 24 saturate 1.5), keep page content solid, and give the omnibox popup, tab menu and tooltip the same material. Update docs REFERENCE.md :147 and glass.css rules that forbid it.  
Reference: apple-glass.md; HIG Materials; tabs-visual.md headline 2 (docs forbid the redesign); owner direction
