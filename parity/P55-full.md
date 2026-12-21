# P55 Import signed-in sessions from other browsers (full pass)

No earlier PR existed for feat/parity-p55; the whole package was built on it.

## Rows built
- browser-preview-17: import from Chrome, Chromium, Edge, Brave, Vivaldi, Opera, Arc, Helium (Chromium family, per-browser Keychain item, cookies + passwords + bookmarks + history), Firefox and Zen (cookies.sqlite, profiles.ini profile list, containers/private windows skipped), Safari (Cookies.binarycookies parser, Full Disk Access message).
  - protocol/browsersources.ts: one source table for the owner import and the Bot import.
  - desktop main: browserSources.ts (pure parsers), chromeOwnerRead.ts (`source` option, per-browser Keychain), chromeOwner.ts (`sources`, `profiles(source)`, `run(profile, want, source)`, `runSite(..., source)`); a second import from the same browser replaces the first, from another browser adds.
  - ChromeImportSheet: Browser select (installed browsers only), cookies-only wants for Firefox/Zen/Safari, per-engine note (Keychain / none / Full Disk Access).
  - Bot import: daemon `chrome_origins`/`chrome_cookies` take `browser` (Chromium family only), server route and logins slot pass it, Bot import dialog has a Browser select.
  - daemon deny list now also covers Chromium, Vivaldi, Opera, Helium, Zen and Safari data folders.

## Left out
- Windows/Linux sources: no Windows or Linux Tabs client for this path (macOS only app; T3's Windows rows not applicable).
- Import into a chosen profile: P87 owns browser profiles (reason 4, PR for feat/parity-p87 not merged); imports go to the owner jar.

## Settings added
None.

## QA should check
- Real Keychain prompt per browser (Brave, Edge, Arc, Vivaldi, Opera, Helium names unverified live).
- Safari with and without Full Disk Access (unverified; parser covered by a synthetic fixture only).
- Firefox/Zen with a running browser (WAL copy) and a recent schema.
- Importing Chrome then Brave keeps both browsers' cookies; re-importing Brave replaces only Brave's.
- Bot import dialog Browser select for a non-Chrome browser.
