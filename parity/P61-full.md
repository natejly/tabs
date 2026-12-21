# P61 Default browser, link routing and deep links (full pass)

Branch feat/parity-p61, built from origin/build (no earlier PR existed).

## Rows built
- browser-preview-18 / desktop-shell-29: electron-builder registers http/https (Web site URL) and .html/.htm (Alternate viewer); Settings > Browser "Default web browser" row asks macOS (setAsDefaultProtocolClient, only on click, never at launch). open-url http(s) and open-file .html open as a Browser tab / HTML page tab on the open chat's Bot (GitHub PR links open the Pull requests view).
- browser-preview-19: setting `openLinksIn` ('tab' default | 'system'), Settings > Browser "Open links in". Applies to chat and terminal links; Alt-click or middle-click uses the other target.
- desktop-shell-28 / composer-chat-61: boathouse://draft?text=...[&agent=id] fills the draft (appended after existing text, 8,000 char cap, invisible/bidi characters stripped with a notice, never sends). boathouse://signin?provider=<id> opens Settings > Models; boathouse://signin/done toasts. Command palette: "Copy a prompt link for the text on the clipboard".
- chrome-behavior-103: "Open <app>?" prompt for a fixed list of app schemes (mailto, tel, sms, facetime, zoommtg, zoomus, msteams, slack, spotify, webcal, notion, discord, tg, whatsapp, skype, vscode, cursor, obsidian, figma, linear, ...) with "Always allow <site> to open <app> links" (userData/external-allow.json, per scheme and site). Everything else is still dropped; openExternalSafe's allowlist is unchanged.

## Left out
None by the five reasons. Not built: T3's "new no-project thread with the browser maximized" (Tabs has one chat per Bot, so a link opens on the open chat's Bot), and thread-chip links ("Copy thread").

## Settings added
- openLinksIn: 'tab' (default); registry ids general.open-links-in, general.default-browser (mac only, no stored value).

## QA later
- Packaged build: choose Tabs as default browser in Settings, click a link in another app, double-click an .html file.
- Zoom/FaceTime link in a Browser tab: prompt, remember, second click opens without prompt.
- A draft link while a draft exists appends, never sends. Dev (unpackaged) Electron does not register http/https.
