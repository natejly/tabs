# P54 App menus, chords and context menus: rest of the package (PR feat/parity-p54-rest)

## Built in this pass
- chrome-behavior-015 Open file: File > Open File… (dialog, .html/.htm, opens as a page tab through the existing htmlfile path) and a "> Open file…" command on the New tab page.
- chrome-behavior-016 / 111 Save and print: File > Save Page As… (complete HTML), File > Save as PDF… (webContents.printToPDF, backgrounds on), both also in the three-dot menu. Print and Cmd+P were already in.
- chrome-behavior-021 Developer chords: Cmd+Opt+C element picker (macOS only, Ctrl+Shift+C stays the coding chord), View > Developer > Inspect Elements. F12, Cmd+Opt+J/U were built in the first pass. Unverified live: the picker calls DevToolsAPI.enterInspectElementMode in the DevTools front end.
- chrome-behavior-026 Chrome menu: app menu gets Clear Browsing Data… (Settings > Browser history block), Import Bookmarks and Settings…, and a Warn Before Quitting checkbox (follows the setting).
- chrome-behavior-029 View menu: Always Show Full URLs checkbox (settings.showFullUrls). Bookmarks bar toggle already lives in P94's Bookmarks menu.
- chrome-behavior-034 Window menu: Downloads and Task Manager (new dialog: processes with memory and CPU, End process for a page process). The macOS window list is the system's own.
- chrome-behavior-035 Help menu: Check for Updates… (desktop-shell-03) next to Report an Issue.
- chrome-behavior-036 Three-dot menu: New window, New private window, Bookmarks, History, Downloads, Settings, Save page as, Save as PDF (zoom row, Print, Hard reload, View source were already in).
- chrome-behavior-108 Fullscreen: in macOS full screen the browser toolbar slides away and returns on hovering the top edge, focusing the address or opening its menu (CSS, .native-fs).
- chrome-behavior-110 PDF viewer: guest webviews get plugins:true so Chromium's built-in PDF viewer can render a PDF page. Unverified live.
- desktop-shell-03: Check for Updates (above); Paste as Text was already in.
- desktop-shell-24 Native context menus: the shared ContextMenu primitive shows a real OS menu in the desktop app (submenus, checks, disabled), index path round trip through desktop:showMenu. A menu with a custom node entry stays in the page. Off in e2e runs (BOATHOUSE_E2E=1).
- chrome-behavior-109 PiP: already built by P36 (media menu "Picture in picture"); checked in webMenuLogic.

## Left out
- chrome-behavior-022: reason 1, the backlog fix column says None and DECISIONS keeps the app meaning of Cmd+Shift+I (Details) and ? outside web tabs.
- chrome-behavior-034 Extensions item and window-list: reason 2, Electron 45 has no extension-management or Web Store API and Tabs retired its extension; the window list is macOS's own Window menu.
- Native menu shortcut hints and icons in context menus: reason 2, Electron popup menus show accelerators only for real accelerator strings, not the free text the primitive carries.

## Settings added
None. (Always Show Full URLs and Warn Before Quitting reuse existing settings.)

## QA later
File > Open File, Save Page As, Save as PDF (file opens in Preview); Cmd+Opt+C picker; View > Always Show Full URLs and app menu Warn Before Quitting follow Settings; Window > Task Manager lists tabs, End process reloads the tab; Help > Check for Updates (dev build says not set up); three-dot new rows; full screen toolbar reveal; a PDF URL in a tab; right-click anywhere shows an OS menu (rows with a node entry stay in-page). Unit tests: webMenuLogic, taskManagerLogic, nativeMenu, webGuard (plugins pref; one baseline failure for the Cmd+Y chord).
