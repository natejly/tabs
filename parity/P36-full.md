# P36 rest: Page, link, image, selection and field context menus (PR feat/parity-p36-rest; first pass #1534)

## Built in this pass
- chrome-behavior-054: Open link in new window (popOut window via web:open `window` flag); Copy email address on mailto links.
- chrome-behavior-055: Search image with Google Lens (URL-based, owner tabs).
- chrome-behavior-056: Translate selection (translate.google.com URL); Copy link to highlight (#:~:text= fragment, long selections start,end).
- chrome-behavior-057: View page source (existing viewSource, now in the page menu); Translate page.
- chrome-behavior-058/117: Check spelling while typing toggle, Spelling languages submenu (where the OS lists dictionaries), Writing direction submenu (Default/LTR/RTL on the focused field), Emoji (mac/Windows).
- desktop-shell-25: app window menu now also covers links (Copy link address, Copy email address) and images (Copy image, Copy image address, Save image as).
- desktop-shell-50: main/mediaFetch.ts, main-process fetch (http(s) only, session cookies, 256 MB cap) used by the app window's Copy image (PNG, works unfocused) and Save image as.

## Left out
- chrome-behavior-054 Open link in incognito / profile: reason 4, P87 (Private windows, profiles) has no merged PR.
- chrome-behavior-057/059 Cast: reason 2, Electron 45 has no Media Router / Cast API; no workaround.
- chrome-behavior-057 Search images with Lens on a page: reason 3, needs a screenshot upload to an outside service.
- desktop-shell-50 Linux middle-click paste follows the desktop setting: reason 3, Linux builds are `dir` targets only and it needs gsettings on a Linux desktop that does not exist here (unverified, not built).

## Settings
None added.

## QA later
Right-click in a real tab: link (new window, mailto), image (Lens), selection (Translate, Copy link to highlight, paste into a tab to see the highlight), page (View page source opens a .txt, Translate), misspelled field (spell toggle, writing direction changes text flow, Emoji). Right-click a chat image and link in the app window: Copy image, Save image as. Third-party notices: no T3 code copied verbatim.
