# P77 Streamed browser tabs for phone/other desktops (full pass)

Branch feat/parity-p77 (no earlier PR existed). Rows browser-preview-01, browser-preview-50, remote-devices-26. P05c (#1657) is merged.

## Built
- browser-preview-01 / browser-preview-50 (phone and other clients get the Bot's tabs, streamed, with input):
  - The browser feed socket (`/api/boathouse-browser/:id/ws`) now accepts a paired iPhone while "Let a paired phone watch Bot browsers" is on. Control and input need a second switch.
  - New screen on iOS (Work > Bot browsers): live screencast with reconnect and backoff, Take control / Hand back, tap, scroll, typing, address bar, back/forward/reload.
  - Page dialogs (alert, confirm, prompt, leave-page), native select menus (options sent to the viewer), file chooser (files sent by POST, up to 20 files and 100 MB each), "page copied text" (goes to the phone clipboard with a toast). All answer only while the viewer holds the browser.
  - Chromium download flow: `tabs browser setup` and `POST/GET /api/boathouse-browser/setup` run Playwright's installer (pinned) on the server computer; findBrowser also searches the Linux cache. Linux shows the `install-deps` command (needs root, so it is not run).
- remote-devices-26 (browser tabs for a coding session on another computer): a remote Claude Code session now gets the browser tool through a server route that proxies to the session's own MCP host with that session's random bearer. Off until "Address other computers use to reach this server" is set.

## Left out
- browser-preview-01, T3's `mod+shift+j` key name: Mod+Shift+J is Chrome's Downloads chord, built in P70 and wired in the app menu. Tabs already toggles the Stage with Mod+I. A context-sensitive split needs main to tell a web-tab keypress from an app one; not done. Not one of the five allowed reasons; flagged for the owner.
- The desktop's own (Electron webview) tabs shown to the phone: reason 5, the relay has no screenshot path for owner tabs and mirroring would expose signed-in pages; Bot tabs the owner handed over do show (P05c).

## Settings added
- boathouse-browser.phoneControl, toggle, default false.
- boathouse-browser.remoteSessionUrl, text, default empty (off).

## Tests
- Server: stream.test.ts (dialog, select, chooser, copied, phone gate, setup command), claude-code/remoteurl.test.ts. Kit: BrowserStreamTests. Typecheck: server shows only the 17 existing cli-chat errors; protocol and daemon clean; xcodebuild generic simulator build.

## QA later
- Phone, both switches on, a Bot with a cloud (server) browser: take control, tap a link, scroll, type, answer an alert/confirm, pick from a select, upload a file, copy text; lock the phone and return (reconnect). Off: the server drops control messages.
- `tabs browser setup` on a computer with no Chrome; Linux: the printed install-deps command.
- Second computer: set the address, start a coding session there, ask it to open a page: the browser tool appears and every call asks as usual. The bearer is in that process's argv on the other computer.
- Not run on a device, a second computer or a real Chromium download.

Merged during the owner's QA skip (2026-12-19); QA pending before install.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
