# P88 full pass (feat/parity-p88-rest)

## Built in this pass (browser-preview-44, the parts #1553 left out)
- Approval card per download: the Bot's page offers a file -> desktop main POSTs `/api/boathouse-browser/download`; the server raises a strict approval card in the Bot's main chat (file, site, size), Save or deny, nothing remembered, max 2 cards waiting per Bot, 120 s expiry = deny. The native Save/Cancel box stays only as a fallback when the server cannot be reached. (plugins/boathouse-browser/download.ts, main/botDownloads.ts)
- `downloads` action also lists downloads waiting for the owner or being saved (bytes received of total) and `text` = a file name cancels that in-progress download (relay `Boathouse.downloads` with `cancel`).
- `upload` with an absolute path: allowed only when the path is exactly one the `downloads` list gave this Bot (re-checked on the desktop: real file, no link, inside the Bot's own bot-downloads folder). Same always-ask card, same site check, 25 MB cap, run is tainted as web-sourced. Library names work as before.
- Tests: permission.test.ts (download card), parity.test.ts (absolute upload), botRelayShim.test.ts (downloads folder root).

## Left out
- Bot downloads folder view in the UI: reason 4 is not it; no row in P88 asks for a UI (only the Bot-readable list), so nothing owed.
- Everything else of the row was built (earlier in #1553 or here).

## Settings added
None.

## QA later
Bot clicks a download link: a card appears in its chat (file, site, size); Save then `downloads` lists it, deny leaves nothing; a second and third card; `downloads` during a large save shows progress, `downloads` with text cancels; `upload` with a listed path puts the file in the input, a made-up path is refused; server down -> native box still asks. Nothing run in Electron.
