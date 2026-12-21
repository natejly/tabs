# Chrome desktop (macOS) behaviour spec

Source: Chromium main sparse checkout plus product knowledge. IDs are stable (chrome-behavior-NNN). Importance: core / useful / niche.

## Tab shortcuts

| id | name | behavior | evidence | importance |
|---|---|---|---|---|
| chrome-behavior-001 | New tab / window / incognito | Cmd+T new tab; Cmd+N new window; Cmd+Shift+N incognito window; File menu also has New Isolated Window (no default chord). | chrome/browser/ui/cocoa/accelerators_cocoa.mm kAcceleratorMap IDC_NEW_TAB/IDC_NEW_WINDOW/IDC_NEW_INCOGNITO_WINDOW | core |
| chrome-behavior-002 | Close tab / window | Cmd+W closes the tab (closes the window when it is the last tab); Cmd+Shift+W closes the window (Cmd+W for PWA windows). Close All Windows has no chord. | chrome/browser/ui/cocoa/accelerators_cocoa.mm kAcceleratorMap IDC_CLOSE_TAB, AcceleratorForCloseWindow | core |
| chrome-behavior-003 | Reopen closed tab | Cmd+Shift+T restores the most recently closed tab or window, repeatable up to the recently-closed stack; File > Reopen Closed Tab. | chrome/browser/ui/cocoa/accelerators_cocoa.mm kAcceleratorMap IDC_RESTORE_TAB | core |
| chrome-behavior-004 | Next/previous tab chords | Ctrl+Tab next, Ctrl+Shift+Tab previous (wrap around); Cmd+Opt+Right / Cmd+Opt+Left and Cmd+Shift+] / Cmd+Shift+[ do the same; Ctrl+PageDown / Ctrl+PageUp also switch. | chrome/browser/ui/cocoa/accelerators_cocoa.mm kAcceleratorMap IDC_CYCLE_TO_NEXT_TAB; chrome/browser/global_keyboard_shortcuts_mac.mm GetShortcutsNotPresentInMainMenu (Cmd+Shift+[ ], Ctrl+PageUp/Down, Cmd+Opt+Left/Right, Cmd+1..9) | core |
| chrome-behavior-005 | Jump to tab N | Cmd+1..Cmd+8 select tab 1..8; Cmd+9 selects the last tab regardless of count. Cmd+Opt+1..9 also work on Mac. | chrome/browser/ui/accelerator_table.cc IDC_SELECT_TAB_0..7, IDC_SELECT_LAST_TAB | core |
| chrome-behavior-006 | Move tab chords | Ctrl+Shift+PageDown / PageUp move the active tab right/left in the strip; Ctrl+Left/Right reorders a focused tab-strip item. | chrome/browser/ui/accelerator_table.cc IDC_MOVE_TAB_NEXT, IDC_REORDER_TAB_STRIP_ITEM_LEFT | useful |
| chrome-behavior-007 | Tab search | Cmd+Shift+A opens the tab search bubble (also Tab menu > Search Tabs). | chrome/browser/ui/cocoa/accelerators_cocoa.mm kAcceleratorMap IDC_TAB_SEARCH | core |
| chrome-behavior-008 | Duplicate tab | Tab menu > Duplicate; no default chord on Mac (Alt+Shift+D elsewhere). | chrome/browser/ui/cocoa/main_menu_builder.mm IDC_DUPLICATE_TAB | useful |
| chrome-behavior-009 | New split tab | Cmd+Opt+N creates a split view with the current tab (newer feature). | chrome/browser/ui/cocoa/accelerators_cocoa.mm kAcceleratorMap IDC_NEW_SPLIT_TAB | niche |
| chrome-behavior-010 | Vertical tabs collapse | Cmd+Shift+L toggles collapse of the vertical tab strip; View menu has Switch to Vertical Tabs. | chrome/browser/ui/cocoa/accelerators_cocoa.mm kAcceleratorMap IDC_TOGGLE_VERTICAL_TABS_COLLAPSE | niche |

## Navigation shortcuts

| id | name | behavior | evidence | importance |
|---|---|---|---|---|
| chrome-behavior-011 | Back / forward | Cmd+[ and Cmd+] (also Cmd+Left/Right when no text field is focused); mirrored in RTL locales. | chrome/browser/ui/cocoa/accelerators_cocoa.mm kAcceleratorMap IDC_BACK/IDC_FORWARD, RTL swap in AcceleratorsCocoa ctor | core |
| chrome-behavior-012 | Reload and hard reload | Cmd+R reload; Cmd+Shift+R reload bypassing cache; Cmd+. stop loading; Esc also stops a load when find is closed. | chrome/browser/ui/cocoa/accelerators_cocoa.mm kAcceleratorMap IDC_RELOAD, IDC_RELOAD_BYPASSING_CACHE, IDC_STOP; chrome/browser/ui/accelerator_table.cc IDC_CLOSE_FIND_OR_STOP | core |
| chrome-behavior-013 | Home | Cmd+Shift+H loads the home page (History > Home). | chrome/browser/ui/cocoa/accelerators_cocoa.mm kAcceleratorMap IDC_HOME | useful |
| chrome-behavior-014 | Focus address bar | Cmd+L (also File > Open Location) focuses and selects the whole omnibox text; Cmd+Opt+F focuses the search box. | chrome/browser/ui/cocoa/accelerators_cocoa.mm kAcceleratorMap IDC_FOCUS_LOCATION, IDC_FOCUS_SEARCH | core |
| chrome-behavior-015 | Open file | Cmd+O opens a file chooser and navigates to file:// URL. | chrome/browser/ui/cocoa/accelerators_cocoa.mm kAcceleratorMap IDC_OPEN_FILE | niche |
| chrome-behavior-016 | Save / print | Cmd+S Save Page As; Cmd+P print preview; Cmd+Opt+P print using system dialog. | chrome/browser/ui/cocoa/accelerators_cocoa.mm kAcceleratorMap IDC_SAVE_PAGE, IDC_PRINT, IDC_BASIC_PRINT | useful |
| chrome-behavior-017 | Page scroll keys | Space / Shift+Space page down/up; Opt+Down/Up page; Cmd+Up/Down top/bottom; Home/End. Handled by renderer, not browser accelerators. | product knowledge | useful |

## Find, zoom and misc chords

| id | name | behavior | evidence | importance |
|---|---|---|---|---|
| chrome-behavior-018 | Find chords | Cmd+F open find bar with selection from last search; Cmd+G next; Cmd+Shift+G previous; Cmd+E use selection for find; Esc closes find bar. | chrome/browser/ui/cocoa/accelerators_cocoa.mm kAcceleratorMap IDC_FIND, IDC_FIND_NEXT, IDC_FIND_PREVIOUS; Cmd+E product knowledge | core |
| chrome-behavior-019 | Zoom chords | Cmd+= / Cmd+Shift+= zoom in; Cmd+- zoom out; Cmd+0 reset to 100%. | chrome/browser/ui/cocoa/accelerators_cocoa.mm kAcceleratorMap IDC_ZOOM_PLUS (comment: Cmd+= works via Shift variant), IDC_ZOOM_MINUS, IDC_ZOOM_NORMAL | core |
| chrome-behavior-020 | History, downloads, bookmarks chords | Cmd+Y history; Cmd+Shift+J downloads; Cmd+D bookmark this tab; Cmd+Shift+D bookmark all tabs; Cmd+Shift+B toggle bookmark bar; Cmd+Opt+B bookmark manager; Cmd+Shift+Delete clear browsing data. | chrome/browser/ui/cocoa/accelerators_cocoa.mm kAcceleratorMap IDC_SHOW_HISTORY, IDC_SHOW_DOWNLOADS, IDC_BOOKMARK_THIS_TAB, IDC_BOOKMARK_ALL_TABS, IDC_SHOW_BOOKMARK_BAR, IDC_SHOW_BOOKMARK_MANAGER, IDC_CLEAR_BROWSING_DATA | core |
| chrome-behavior-021 | Developer chords | Cmd+Opt+I DevTools; Cmd+Opt+J Console; Cmd+Opt+C inspect element picker; Cmd+Opt+U view source; F12 also toggles DevTools. | chrome/browser/ui/cocoa/accelerators_cocoa.mm kAcceleratorMap IDC_DEV_TOOLS, IDC_DEV_TOOLS_CONSOLE, IDC_DEV_TOOLS_INSPECT, IDC_VIEW_SOURCE | core |
| chrome-behavior-022 | App chords | Cmd+, preferences; Cmd+H hide; Cmd+Q quit (hold-to-quit); Cmd+M minimize; Cmd+Shift+M profile switcher; Cmd+Shift+? help; Cmd+Shift+I email page; Cmd+Ctrl+F toggle full screen. | chrome/browser/ui/cocoa/accelerators_cocoa.mm kAcceleratorMap; chrome/browser/global_keyboard_shortcuts_mac.mm (Cmd+Opt+L downloads, Cmd+Shift+M avatar menu, Cmd+Ctrl+Down/Up focus pane) | useful |
| chrome-behavior-023 | Clipboard / edit chords | Cmd+Z undo, Cmd+Shift+Z redo, Cmd+X/C/V, Cmd+Shift+Opt+V paste and match style, Cmd+A select all; routed to the focused page or omnibox. | chrome/browser/ui/cocoa/accelerators_cocoa.mm kAcceleratorMap IDC_CONTENT_CONTEXT_* | core |
| chrome-behavior-024 | Fullscreen toolbar chord | Cmd+Shift+F toggles 'Always Show Toolbar in Full Screen'. | chrome/browser/ui/cocoa/accelerators_cocoa.mm kAcceleratorMap IDC_TOGGLE_FULLSCREEN_TOOLBAR | niche |
| chrome-behavior-025 | Hold Cmd+Q to quit | With Warn Before Quitting on, pressing Cmd+Q shows a 'Hold Cmd+Q to Quit' panel for 1500 ms (kShowDuration, 200 ms fade); quit only if held, or double-tapped within 320 ms. | chrome/browser/ui/cocoa/main_menu_builder.mm IDS_CONFIRM_TO_QUIT_OPTION; chrome/browser/ui/cocoa/confirm_quit.h kShowDuration, kDoubleTapTimeDelta | useful |

## Menu bar

| id | name | behavior | evidence | importance |
|---|---|---|---|---|
| chrome-behavior-026 | Chrome menu | About Google Chrome; sep; Settings... (Cmd+,); sep; Clear Browsing Data... (Cmd+Shift+Delete); Import Bookmarks and Settings...; sep; Services; sep; Hide Chrome (Cmd+H); Hide Others (Cmd+Opt+H); Show All; sep; Warn Before Quitting (check); sep; Quit (Cmd+Q). | chrome/browser/ui/cocoa/main_menu_builder.mm BuildAppMenu | core |
| chrome-behavior-027 | File menu | New Tab; New Window; New Incognito Window; New Isolated Window (conditional); Reopen Closed Tab; Open File...; Open Location...; sep; Close Window; Close All Windows; Close Tab; Save Page As...; sep; Share (submenu); sep; Print...; Print Using System Dialog. | chrome/browser/ui/cocoa/main_menu_builder.mm BuildFileMenu | core |
| chrome-behavior-028 | Edit menu | Undo; Redo; sep; Cut; Copy; Paste; Paste and Match Style; Delete; Select All; sep; Find submenu (Search with Google..., sep, Find..., Find Next, Find Previous, Use Selection for Find, Jump to Selection); Spelling and Grammar submenu; Substitutions; Transformations; Speech (Start/Stop Speaking). | chrome/browser/ui/cocoa/main_menu_builder.mm BuildEditMenu | core |
| chrome-behavior-029 | View menu | Always Show Bookmarks Bar; Always Show Toolbar in Full Screen; Always Show Full URLs; (optional toggles: Lens shortcut, search tools, vertical tabs); sep; Stop; Reload This Page; Hard Reload (Cmd+Shift+R); sep; Enter Full Screen; Actual Size; Zoom In; Zoom Out; sep; Cast...; sep; Developer submenu (View Source, Developer Tools, Inspect Elements, JavaScript Console, Allow JavaScript from Apple Events). | chrome/browser/ui/cocoa/main_menu_builder.mm BuildViewMenu | core |
| chrome-behavior-030 | History menu | Home; Back; Forward; sep; Recently Closed (submenu, up to ~10 items); sep; Visited recents list; sep; Show Full History (Cmd+Y). | chrome/browser/ui/cocoa/main_menu_builder.mm BuildHistoryMenu; chrome/browser/ui/cocoa/history_menu_bridge.mm | core |
| chrome-behavior-031 | Bookmarks menu | Bookmark Manager (Cmd+Opt+B); sep; Bookmark This Tab (Cmd+D); Bookmark All Tabs (Cmd+Shift+D); sep; bookmark bar items and Other Bookmarks as submenus. | chrome/browser/ui/cocoa/main_menu_builder.mm BuildBookmarksMenu | useful |
| chrome-behavior-032 | Profiles menu | Lists profiles, with Edit and Add Profile; Guest. Niche because needs accounts. | chrome/browser/ui/cocoa/main_menu_builder.mm IDS_PROFILES_MENU_NAME | niche |
| chrome-behavior-033 | Tab menu (menu bar) | New Tab to the Right; Select Next Tab; Select Previous Tab; Duplicate; Mute Site; Pin Tab; Group Tab; Close Other Tabs; Close Tabs to the Right; Move Tab to New Window; Add Tab to New Split; Search Tabs. Option-key alternates act on the hovered tab. | chrome/browser/ui/cocoa/main_menu_builder.mm BuildTabMenu | core |
| chrome-behavior-034 | Window menu | Minimize (Cmd+M); Zoom; sep; Show as Tab / Name Window...; sep; Downloads (Cmd+Shift+J); Extensions; Task Manager; sep; Bring All to Front; sep; list of windows. | chrome/browser/ui/cocoa/main_menu_builder.mm BuildWindowMenu | useful |
| chrome-behavior-035 | Help menu | Search field; Report an Issue... (Cmd+Opt+Shift+I); Report Unsafe Site (conditional); Google Chrome Help (Cmd+Shift+?). | chrome/browser/ui/cocoa/main_menu_builder.mm BuildHelpMenu | useful |
| chrome-behavior-036 | Three-dot app menu | Order: New Tab, New Window, New Incognito Window; sep; Passwords and Autofill, History, Downloads, Bookmarks and Lists, Tab Groups, Extensions; sep; Delete Browsing Data...; sep; Zoom with - / 100% / + / full-screen button; sep; Print, Search with Google Lens, Translate, Find and Edit (Find, Copy, Paste), Cast, Save and Share; sep; More Tools (Name Window, Task Manager, Developer Tools...); sep; Help; Settings; Exit. Shortcut hints right-aligned. | product knowledge (app_menu_model.cc not on disk) | core |

## Tab strip and tabs

| id | name | behavior | evidence | importance |
|---|---|---|---|---|
| chrome-behavior-037 | Tab metrics | Standard tab 232 dip wide (kTabWidth) plus 2x bottom-corner extension; strip height = tab height 34+1 overlap, kTabStripPadding 6; close button 16 dip; top corner radius 10; favicon 16. | chrome/browser/ui/layout_constants.cc kTabHeight, kTabStripHeight, kTabCloseButtonSize; chrome/browser/ui/tabs/tab_style.cc kTabWidth, GetTopCornerRadius | core |
| chrome-behavior-038 | Pinned tab width | Pinned tab shows only favicon: 24 dip content + horizontal contents insets; pinned tabs are left-most and fixed. | chrome/browser/ui/tabs/tab_style.cc GetPinnedWidth | core |
| chrome-behavior-039 | Tab shrinking | Tabs shrink from 232 toward minimum inactive width: interior 16 dip (GetMinimumInactiveWidth); active tab never smaller than close-button width (16)+insets (GetMinimumActiveWidth) so favicon and close fit. | chrome/browser/ui/tabs/tab_style.cc GetMinimumInactiveWidth/GetMinimumActiveWidth | core |
| chrome-behavior-040 | Tab content visibility by width | Close button on inactive tabs hidden when contents narrower than kMinimumContentsWidthForCloseButtons (68 dip); title truncates with fade; very narrow inactive tabs show favicon only; active keeps close button. | chrome/browser/ui/views/tabs/tab.h kMinimumContentsWidthForCloseButtons | core |
| chrome-behavior-041 | Strip overflow behaviour | Chrome macOS never scrolls the horizontal strip: tabs keep shrinking to minimum, new tabs stack with overlap kTabStackDistance 6 dip once past minimum; scroll only in vertical tabs. | chrome/browser/ui/layout_constants.cc kTabStackDistance; product knowledge | useful |
| chrome-behavior-042 | Widths hold while closing with mouse | When a tab is closed via its X button the remaining tabs do not resize until the mouse leaves the strip (or 'hover-held' layout times out) so the next X lands under the cursor; closing via keyboard resizes immediately. | product knowledge (tab_strip.cc resize-lock; not verified in detail) | core |
| chrome-behavior-043 | Tab click / middle click | Left mouse-down selects the tab immediately (on press, not release); middle-click closes it; double-click on empty strip toggles window zoom; double-click on tab does nothing in Chrome. | product knowledge | core |
| chrome-behavior-044 | Tab drag reorder | Drag horizontally to reorder with live animated displacement; pinned tabs only reorder among pinned; drag past strip bounds (vertical threshold) detaches into a new window and re-attaches when dropped over another strip. | chrome/browser/ui/views/tabs/dragging/tab_drag_controller.cc | core |
| chrome-behavior-045 | Multi-select tabs | Cmd+click toggles a tab in the selection; Shift+click selects a range; menu commands then apply to all selected. | product knowledge; chrome/browser/ui/tabs/tab_menu_model.cc num_tabs plural strings | useful |
| chrome-behavior-046 | Tab close button / audio indicator | Hover tab shows X; audio-playing tab shows speaker icon (16 dip, kTabAlertIndicatorIconWidth) replacing favicon-side slot, click toggles mute; recording shows red dot, capture icons 16 dip. | chrome/browser/ui/layout_constants.cc kTabAlertIndicatorIconWidth | core |
| chrome-behavior-047 | Tab loading and favicon | Favicon swaps for a spinner while loading (waiting then loading animation); failed or missing favicon shows a generic globe; crashed tab shows sad-tab icon. | product knowledge | core |
| chrome-behavior-048 | Tab hover card | After hovering a tab for 300-800 ms (kMinimumTriggerDelay/kMaximumTriggerDelay, scaled by tab width) a card shows title, domain, memory usage/discard state; later hovers within the time buffer show with no delay and slide between tabs. | chrome/browser/ui/views/tabs/hovercard/tab_hover_card_controller.cc | useful |
| chrome-behavior-049 | Tab context menu | Right-click order: New Tab to the Right; sep; Reload; Duplicate; Pin/Unpin Tab; Mute/Unmute Site; sep; Add Tab to New Group / Add to Existing Group; Move Tab to New Window; sep; Add to Reading List; (Copy Links); sep; Close Tab; Close Other Tabs; Close Tabs to the Right. Multi-tab selection uses plural labels. | chrome/browser/ui/tabs/tab_menu_model.cc | core |
| chrome-behavior-050 | Tab groups | Group header chip with colour and optional name (title truncated at 30 chars in menus); click collapses/expands; right-click header: New Tab in Group, Ungroup, Close Group, Move Group to New Window, colour picker and name field; drag tabs into/out of group. | chrome/browser/ui/tabs/tab_group_strings.cc kMaxTitleLength; chrome/browser/ui/views/tabs/tab_group_header.cc | useful |
| chrome-behavior-051 | New tab button | Plus button right of last tab (and chevron on newer builds opening tab search); click opens new tab at end; right-click offers paste-and-go style entries. | chrome/browser/ui/views/tabs/new_tab_button.cc | core |
| chrome-behavior-052 | Recently closed on window close | Closing a window with multiple tabs saves it as one 'N tabs' entry in the Recently Closed menu and Cmd+Shift+T restores the whole window. | product knowledge | useful |
| chrome-behavior-053 | Drag link or tab text | Dragging a link/URL onto the tab strip opens it in a new tab at the drop position; dropping onto an existing tab navigates it. | product knowledge | useful |

## Page context menus

| id | name | behavior | evidence | importance |
|---|---|---|---|---|
| chrome-behavior-054 | Link menu | Order: Open Link in New Tab; Open Link in New Window; Open Link in Incognito Window; Open Link as (profile); sep; Save Link As...; Copy Link Address; sep; Copy Link to Highlight (optional); sep; Inspect. | chrome/browser/renderer_context_menu/render_view_context_menu.cc AppendLinkItems | core |
| chrome-behavior-055 | Image menu | Open Image in New Tab; Save Image As...; Copy Image; Copy Image Address; Search Image with Google Lens; sep; Inspect. 'Load image' appears if image blocked. | chrome/browser/renderer_context_menu/render_view_context_menu.cc AppendImageItems | core |
| chrome-behavior-056 | Selection menu | Copy; sep; Search Google for '<first chars>' (truncated); Print...; sep; Translate; Inspect; if selection looks like URL: Go to <url>. | chrome/browser/renderer_context_menu/render_view_context_menu.cc AppendCopyItem, AppendSearchProvider | core |
| chrome-behavior-057 | Page menu (blank area) | Back; Forward; Reload; sep; Save As...; Print...; Cast...; Search Images with Google Lens; Translate to <lang>; sep; View Page Source; Inspect. Back/Forward disabled when no history. | chrome/browser/renderer_context_menu/render_view_context_menu.cc AppendPageItems | core |
| chrome-behavior-058 | Editable field menu | Spell suggestions on top (with Add to Dictionary) when a misspelling; Undo; Redo; sep; Cut; Copy; Paste; Paste as Plain Text; Select All; sep; Spell check submenu (Check Spelling While Typing, language); Writing Direction; Emoji; sep; Inspect. | chrome/browser/renderer_context_menu/render_view_context_menu.cc AppendEditableItems; spelling_menu_observer.cc | core |
| chrome-behavior-059 | Media menu | Video: Loop; Show Controls; Save Video As...; Copy Video Address; Open Video in New Tab; Picture in Picture; Cast. Audio: Save Audio As; Copy Audio Address; Open Audio in New Tab. | chrome/browser/renderer_context_menu/render_view_context_menu.cc AppendVideoItems, AppendAudioItems | useful |
| chrome-behavior-060 | Menu behaviour | Opens on right-click or Ctrl+click at the cursor, never when contextmenu is preventDefault'ed; Esc closes; disabled items stay visible. | product knowledge | core |

## Link and click modifiers

| id | name | behavior | evidence | importance |
|---|---|---|---|---|
| chrome-behavior-061 | Link click modifiers | Cmd+click background tab; Cmd+Shift+click foreground tab; Shift+click new window; Opt+click downloads the link target; middle-click background tab; Cmd+click on bookmark/history item same. | product knowledge | core |
| chrome-behavior-062 | Cmd+click in omnibox suggestions | Cmd+Enter / Opt+Enter on omnibox suggestion opens in new foreground tab; Cmd+Shift+Enter background tab; Shift+Enter new window. | product knowledge | useful |
| chrome-behavior-063 | target=_blank and window.open | target=_blank opens a new tab adjacent to opener, foreground only on user gesture; window.open with size/features opens a popup window (minimal toolbar, read-only URL); without gesture it is blocked and a 'Pop-up blocked' icon appears in omnibox. | product knowledge | core |

## Omnibox

| id | name | behavior | evidence | importance |
|---|---|---|---|---|
| chrome-behavior-064 | Focus and select-all | Click on empty omnibox or Cmd+L selects the entire URL; a second click places caret. Typing replaces. Cmd+L from page also shows scheme/path unelided. | product knowledge | core |
| chrome-behavior-065 | URL elision | Idle shows only registrable host (scheme and www./path hidden, 'Always Show Full URLs' off); on focus/edit the full URL appears; non-HTTPS shows 'Not secure' label; file/chrome URLs shown in full. | chrome/browser/ui/cocoa/main_menu_builder.mm IDS_CONTEXT_MENU_SHOW_FULL_URLS; PK | core |
| chrome-behavior-066 | Inline autocomplete | As the user types, the best-matching URL or query prefix is appended and selected (highlighted); Backspace/Delete removes it; Right/End accepts; no inline completion after deleting. | product knowledge | core |
| chrome-behavior-067 | Suggestion rows | Dropdown under the box, up to ~8 rows: top row default match (URL or search), then search suggestions, history/bookmark URL matches with title and favicon, tab 'Switch to this tab' rows, entity suggestions; row height ~ 40 dip; dropdown background matches toolbar. | product knowledge | core |
| chrome-behavior-068 | Navigate vs search | Input that parses as a URL (scheme, host with dot, localhost, IP) navigates; otherwise searches with the default engine. Single words that match an intranet host prompt. '?' prefix forces search. | product knowledge | core |
| chrome-behavior-069 | Keyword search mode | Typing an engine keyword then Space/Tab turns it into a chip ('Search Wikipedia') and the rest is the query; Backspace exits. | product knowledge; chrome/browser/ui/views/location_bar/selected_keyword_view.cc | useful |
| chrome-behavior-070 | Enter variants | Enter navigate in current tab; Opt+Enter new foreground tab; Cmd+Enter adds www. and .com around a bare name and navigates; Cmd+Shift+Enter variants background; Shift+Enter new window. | product knowledge | useful |
| chrome-behavior-071 | Arrow keys and escape | Up/Down moves through suggestions and previews them in the text field; Esc once closes the dropdown, Esc twice restores the committed URL and selects all; Shift+Delete removes a history suggestion. | product knowledge | core |
| chrome-behavior-072 | Paste and go | Cmd+V pastes into field; right-click menu in omnibox has Paste and Go / Paste and Search which navigates immediately; newlines stripped. | product knowledge | useful |
| chrome-behavior-073 | Omnibox height and chips | Location bar 34 dip high (kLocationBarHeight); icons 16 dip; chip corner radius 12; page-info/lock icon leading at 7 dip indent; trailing icons (zoom, star, translate) 20 dip, edge padding 12. | chrome/browser/ui/layout_constants.cc kLocationBarHeight, kLocationBarIconSize, kLocationBarChildCornerRadius, kLocationBarInputIconIndent, kLocationBarTrailingDecorationEdgePadding | core |
| chrome-behavior-074 | Security chip states | Leading icon states: lock/tune icon for HTTPS (page info), 'Not secure' text for HTTP, red 'Not secure' warning for dangerous/bad cert, info icon for chrome:// and extension, file icon for file://. Click opens page info bubble. | chrome/browser/ui/views/location_bar/location_icon_view.cc, location_icon_state_helper.cc | core |
| chrome-behavior-075 | Page action icons | Right side of omnibox, left of star: zoom magnifier (when not 100%), translate, save password key, install PWA, cast, permissions-blocked icons (camera/mic/location/popup/cookie), star bookmark rightmost. | product knowledge; chrome/browser/ui/views/location_bar/content_setting_image_view.cc | useful |
| chrome-behavior-076 | Star bookmark dialog | Click star or Cmd+D shows bubble: Name field, Folder dropdown, Remove and Done buttons; star fills blue after save; Esc cancels (bookmark stays). | product knowledge | core |
| chrome-behavior-077 | Drag URL out of omnibox | Dragging the lock/site icon drags the URL as a link or text to desktop, tabs, or other apps. | product knowledge | niche |

## Toolbar and navigation

| id | name | behavior | evidence | importance |
|---|---|---|---|---|
| chrome-behavior-078 | Toolbar buttons | Left to right: Back, Forward, Reload/Stop, [Home optional], omnibox, extensions puzzle, downloads, profile, three-dot menu. Button height 34 dip (kToolbarButtonHeight), spacing 4 dip, location bar margin 9 dip. | chrome/browser/ui/layout_constants.cc kToolbarButtonHeight, kToolbarElementPadding, kLocationBarMargin | core |
| chrome-behavior-079 | Reload/stop morph | Reload arrow becomes X (Stop) during load; Shift-click reload = hard reload; right-click reload shows Normal/Hard/Empty cache and Hard Reload only when devtools open. | product knowledge; chrome/browser/ui/views/toolbar/reload_button.cc | core |
| chrome-behavior-080 | Long-press back/forward | Press and hold (or right-click) on Back/Forward shows history list of up to ~15 entries with favicons and titles, plus 'Show Full History'. | product knowledge | useful |
| chrome-behavior-081 | Swipe navigation | Two-finger horizontal swipe on trackpad navigates back/forward with a circular arrow overlay (history overlay) that follows the finger; disabled when page scrolls horizontally. | chrome/browser/ui/cocoa/history_overlay_controller.mm | useful |
| chrome-behavior-082 | Page load progress | Favicon spinner in tab; omnibox shows no progress bar on desktop; thin load bar only on Android. | product knowledge | niche |
| chrome-behavior-083 | Status bubble (link target) | Hover over a link shows its URL in bottom-left bubble: show delay 80 ms, fade-in 120 ms, hide delay 250 ms, fade-out 200 ms, corner radius 4, text padding 5; it moves to the right when the mouse nears it (kMousePadding 20) and expands to full width after long hover; text elided in the middle. | chrome/browser/ui/views/status_bubble_views.cc kShowDelay, kHideDelay, kBubbleCornerRadius | core |

## Find in page

| id | name | behavior | evidence | importance |
|---|---|---|---|---|
| chrome-behavior-084 | Find bar UI | Bar slides at top-right under toolbar: text field, 'n/m' match count, up/down arrows, close X; all matches highlighted yellow, active match orange; count shows '0/0' when none. | product knowledge | core |
| chrome-behavior-085 | Find interaction | Enter next, Shift+Enter previous, Cmd+G / Cmd+Shift+G same while bar closed uses last query; Cmd+E fills from selection; Esc closes and keeps selection; Cmd+F with bar open re-selects the field. Query shared across tabs and with macOS find pasteboard. | chrome/browser/ui/cocoa/find_pasteboard_unittest.mm; PK | core |

## Zoom

| id | name | behavior | evidence | importance |
|---|---|---|---|---|
| chrome-behavior-086 | Zoom levels | Steps: 25, 33, 50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200, 250, 300, 400, 500 %; Cmd+= / Cmd+- go to the next step; Cmd+0 resets. | product knowledge | core |
| chrome-behavior-087 | Per-site persistence | Zoom is stored per host (origin) in the profile, applies to all tabs on that host and survives restarts; Cmd+0 removes it. | product knowledge | core |
| chrome-behavior-088 | Zoom indicator | Magnifier icon appears in omnibox when zoom != 100%; changing zoom shows a bubble with -, percent, +, Reset that auto-closes after 1500 ms (5000 ms when hovered/keyboard-used). | chrome/browser/ui/views/location_bar/zoom_bubble_view.cc kBubbleCloseDelayDefault/Long | useful |
| chrome-behavior-089 | Pinch and Cmd+scroll zoom | Trackpad pinch zooms page (pinch zoom, not browser zoom); Ctrl+scroll wheel applies browser zoom steps. | product knowledge | useful |

## Downloads

| id | name | behavior | evidence | importance |
|---|---|---|---|---|
| chrome-behavior-090 | Download bubble flow | Download starts, toolbar download icon animates (500 ms), a bubble opens listing the new item; closes itself after 5 s (kAutoClosePartialViewDelay) unless hovered; toolbar icon shows progress ring while active. | chrome/browser/ui/views/download/bubble/download_toolbar_ui_controller.cc, download_bubble_started_animation_views.cc | core |
| chrome-behavior-091 | Download row | Row shows file icon, name, status (size and remaining), progress, buttons: pause/resume, cancel, Open, Show in Finder; context menu: Open, Always open files of this type, Show in Finder, Cancel, Remove from list. Row padding 8 dip vertical, 20 dip horizontal. | chrome/browser/ui/layout_constants.cc DOWNLOAD_ROW; PK | core |
| chrome-behavior-092 | Dangerous download warning | Dangerous/malicious files show a red warning, buttons 'Discard' (default) and 'Keep'; 'Keep' asks a second confirmation. Mixed-content/insecure downloads get 'Not secure' sub-bubble. | product knowledge | useful |
| chrome-behavior-093 | Downloads page | Cmd+Shift+J opens chrome://downloads with search and Clear all. | chrome/browser/ui/cocoa/accelerators_cocoa.mm kAcceleratorMap IDC_SHOW_DOWNLOADS | useful |
| chrome-behavior-094 | Save as dialog | Settings 'Ask where to save' triggers native save panel; default location ~/Downloads, duplicate names get ' (1)' suffix. | product knowledge | useful |

## Permissions and page info

| id | name | behavior | evidence | importance |
|---|---|---|---|---|
| chrome-behavior-095 | Permission prompts | Prompt anchored under the lock icon: 'example.com wants to use your camera' with Allow while visiting / Allow this time / Don't allow. Quiet UI (icon only) for notifications abuse; location, mic, camera, notifications, clipboard use the same bubble style. | chrome/browser/ui/views/permissions/ | core |
| chrome-behavior-096 | Blocked indicators | Denied permission shows a crossed-out icon on the right of omnibox; click opens bubble with 'Continue blocking' / 'Always allow'. Popup-blocked icon lists blocked URLs with links and 'Always allow pop-ups'. | chrome/browser/ui/views/location_bar/content_setting_image_view.cc; PK | core |
| chrome-behavior-097 | Page info bubble | Click lock: shows 'Connection is secure', Certificate is valid, Cookies and site data, Site settings link, per-permission toggles (Allow/Block/Ask), Reset permissions. | chrome/browser/ui/views/page_info/page_info_main_view.cc | useful |
| chrome-behavior-098 | Site settings page | chrome://settings/content/siteDetails?site=... lists all permissions, storage and Clear data. | product knowledge | niche |

## Dialogs

| id | name | behavior | evidence | importance |
|---|---|---|---|---|
| chrome-behavior-099 | JavaScript dialogs | alert/confirm/prompt appear as tab-modal sheet attached to the tab strip top, showing '<origin> says' with OK / Cancel and text field; text-field default selected; page cannot interact; extra 'Prevent this page from creating additional dialogs' check on repeat. | chrome/browser/ui/cocoa/javascript_app_modal_dialog_cocoa.mm; PK | core |
| chrome-behavior-100 | HTTP auth | 401 shows 'Sign in' dialog: 'https://host' + username/password fields, Cancel and Sign In buttons; credentials can be saved by password manager. | product knowledge | useful |
| chrome-behavior-101 | beforeunload | On close/navigate with unsaved changes, native 'Leave site? Changes you made may not be saved' with Cancel / Leave; message text not customizable. | product knowledge | core |
| chrome-behavior-102 | Confirm close with downloads | Closing window while downloads run asks 'Download in progress. If you close now, download will be cancelled.' with Cancel Download / Keep. | chrome/browser/ui/views/download/download_in_progress_dialog_view.cc | useful |
| chrome-behavior-103 | External protocol prompt | Non-http schemes (mailto, zoommtg) show 'Open <app>?' with 'Always allow <site> to open links of this type' check and Open / Cancel. | product knowledge | useful |

## Error pages and security

| id | name | behavior | evidence | importance |
|---|---|---|---|---|
| chrome-behavior-104 | Network error pages | Full-page error with dino icon (offline), 'This site can't be reached' title, domain text, ERR_ code, Reload button, details toggle; google 'Reload' preserved. | product knowledge (error pages are components/ not on disk) | core |
| chrome-behavior-105 | Certificate interstitial | Red full-page 'Your connection is not private' with NET::ERR_CERT_* code, Back to safety button, Advanced reveals 'Proceed to <host> (unsafe)'; also typing 'thisisunsafe' bypasses. | product knowledge | core |
| chrome-behavior-106 | Safe Browsing interstitial | Red 'Deceptive site ahead' / 'Dangerous site' pages with Back to safety, Details, Visit this unsafe site. | product knowledge | useful |
| chrome-behavior-107 | Crashed tab | Sad-tab page 'Aw, Snap!' with Reload and Send feedback; second crash suggests closing other tabs; tab shows sad face icon. | chrome/browser/ui/sad_tab.cc | core |

## Full screen, media, PDF, print

| id | name | behavior | evidence | importance |
|---|---|---|---|---|
| chrome-behavior-108 | Fullscreen | Cmd+Ctrl+F / green button enters macOS full screen; toolbar auto-hides, reveals on mouse at top edge; page requestFullscreen shows 'Press Esc to exit full screen' bubble for ~3.5 s, Esc exits (hold Esc for keyboard-lock). | chrome/browser/ui/cocoa/fullscreen/; PK | core |
| chrome-behavior-109 | Picture-in-picture | Video menu or hover button opens always-on-top window with play/pause, back to tab, close; auto PiP on tab switch for sites with MediaSession. | product knowledge | useful |
| chrome-behavior-110 | PDF viewer | Built-in viewer: toolbar with page nav, zoom, fit, rotate, download, print; Cmd+F finds text; thumbnails sidebar. | product knowledge | core |
| chrome-behavior-111 | Print preview | Cmd+P opens preview dialog: destination, pages, layout, paper size, scale, margins, headers/footers; Save as PDF; Cmd+Opt+P uses system dialog. | chrome/browser/ui/cocoa/accelerators_cocoa.mm kAcceleratorMap IDC_PRINT, IDC_BASIC_PRINT | useful |
| chrome-behavior-112 | View source and DevTools | Cmd+Opt+U opens view-source:<url> in new tab; DevTools dock to right/bottom/undock, remembers last position; Cmd+Opt+J console focus. | chrome/browser/ui/cocoa/accelerators_cocoa.mm kAcceleratorMap | core |

## History, bookmarks, session

| id | name | behavior | evidence | importance |
|---|---|---|---|---|
| chrome-behavior-113 | Bookmark bar | Bar under toolbar, 28 dip button height (kBookmarkBarButtonHeight), shown on NTP only by default or always (Cmd+Shift+B); right-click: Open all, edit, delete; 'Other Bookmarks' on right; overflow chevron. | chrome/browser/ui/layout_constants.cc kBookmarkBarButtonHeight | core |
| chrome-behavior-114 | History page | Cmd+Y chrome://history list grouped by day with search; delete selected, clear data link. | chrome/browser/ui/cocoa/accelerators_cocoa.mm kAcceleratorMap IDC_SHOW_HISTORY | useful |
| chrome-behavior-115 | Session restore | On launch Chrome restores previous session only if 'Continue where you left off'; after crash it shows a restore bubble; pinned tabs always restored. | product knowledge | core |
| chrome-behavior-116 | New tab page | Google NTP: search box, shortcuts tiles (up to 10), Customize Chrome button; focusing omnibox on NTP shows 'Search Google or type a URL' placeholder. | product knowledge | core |
| chrome-behavior-117 | Spellcheck | Misspelled words underlined red dotted in editable fields; right-click gives suggestions and 'Add to dictionary'; follows macOS spelling if enabled. | chrome/browser/renderer_context_menu/spelling_menu_observer.cc | useful |
| chrome-behavior-118 | Drag and drop files | Dropping a file onto a page navigates to file:// (opens in tab) unless page handles drop; dropping on tab strip opens in new tab. | product knowledge | useful |
| chrome-behavior-119 | Window chrome | macOS traffic lights top-left, tabs start after 70 dip inset; drag blank strip moves window; double-click toggles zoom; frame shades inactive. | product knowledge | core |
| chrome-behavior-120 | Profiles and sync | Profile avatar chip, sync, password manager, card autofill all need Google account services. | product knowledge | niche |

## Not covered

- app_menu_model.cc is not on disk; three-dot menu order is from product knowledge. Mac-only chords in global_keyboard_shortcuts_mac.mm are on disk and cited (also Cmd+Opt+L downloads, Cmd+Opt+Down/Up focus pane, tab-group chords Cmd+Ctrl+C/P/W/X/Z).
- Omnibox provider scoring, find bar, error-page and interstitial HTML (components/) not on disk; behaviour from product knowledge.
- Exact tab-strip resize-lock during mouse close and hover-card timings beyond the constants cited are not verified.
- Google-service features (sync, password manager, card autofill, Lens, Glic/AI mode) listed as niche.
