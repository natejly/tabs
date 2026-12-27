# Boathouse browser extension

> **Stale:** the `chromectl` server plugin was removed from `build`. `/api/chromectl/*` (pair, sites, status, pdf, mcp), the `/ext/chrome` socket, Apps > Your Chrome and `~/Boathouse-extension` no longer exist and now 404; Bots browse in the app's own browser (`plugins/boathouse-browser/`). The extension source is slated for deletion. See `docs/internal-browser-only.md`. The sections below describe the removed behaviour.

Three things in one Manifest V3 extension: a **chat side panel**, Capture and Chrome control. Capture (send a page, selection or link to Boathouse) is described in `../README.md`. This file covers the side panel and **Chrome control**: a Bot acts in a dedicated "Boathouse" tab group in your own signed-in Chrome. Chrome only; Safari gets Capture but not control.

## Side panel (chat in Chrome)

Click the toolbar icon (or press the shortcut) to open Boathouse's chat in Chrome's side panel. It looks and navigates like the iOS app. At phone width (the panel's usual width) a **Bot list** (each Bot's own avatar, name, a count badge for waiting permission requests; the main Bot first, with the Boathouse mark) pushes to the **chat** (back arrow, avatar, name); reopening the panel lands in the Bot you last had open. At 760px and wider the list and chat sit side by side. It is the same thread as desktop and iOS: it reads the server's transcript and streams replies over the same `/events` stream. Messages render Markdown safely (DOM nodes only, links http/https/mailto). Your own bubbles use the Bot's color; Bot replies use the theme's surface. It has a composer (Send, and Stop in the same spot while a reply streams), and **permission cards** (Approve / Deny / Always allow, as in the app) for the open Bot, plus a note when other Bots are waiting. Touch ID and vault requests can only be denied here; approve them in the app.

**Theme.** The panel reads the theme and accent from `GET /api/settings` (a device token may read it) and applies them like iOS: `system` follows the OS light/dark, a chosen accent swatch uses its dark or light variant, and if the read fails it stays on Auto. `themes.js` and `avatar-art.js` are generated; do not edit them. Regenerate with `pnpm --filter @boathouse/desktop exec tsx scripts/theme-web.ts` and `pnpm --filter @boathouse/desktop exec tsx --tsconfig tsconfig.web.json scripts/avatar-web.tsx`; unit tests fail when they are stale.

The **Chrome** pill opens a sheet with what the old popup had (the "Let Boathouse use Chrome" switch, Stop/Resume, allowed sites, Send page / selection + note) and the live Boathouse tab group: each tab, the one commands default to ("in use" while a command is running), click to focus it. Chrome control rules are unchanged: only the Boathouse tab group (plus the tab you chat from while "Using this tab" is on), and payments, sends, sign-ins and password typing still ask.

The permission highlight (amber rail and ring) is only used by permission cards. Status uses green / blue / red.

**Shortcut.** Suggested `Command+I` on Mac, `Ctrl+I` elsewhere (command `open-side-panel`). Chrome only applies a suggested key that nothing else owns, and Cmd+I is also "italic" in many web apps, so check `chrome://extensions/shortcuts` and change it there. A safer pick that rarely collides is `Cmd+Shift+Y` / `Ctrl+Shift+Y`.

**Auth, no token pasting.** On first open the panel pairs by itself: the service worker `POST`s `/api/chromectl/pair` (`?panel=1` for an install that already has a control token), the same loopback + `chrome-extension://<known ID>` Origin check as below. The server answers with a **device token** and creates one row, "Chrome side panel", in Settings > Serving. It is stored in `chrome.storage.local` as `deviceToken` and sent as a Bearer token. Pairing again replaces that row's token (no pile-up), and revoking the row there makes the panel re-pair on its next open. A device acts as the owner for chat-level controls (it cannot manage devices or change host-level config). A Boathouse on another machine (Tailscale or a custom URL) gets no auto-pairing: the panel says so and points to options; there, use the Boathouse app for chat. Extension pages with `host_permissions` for the server are exempt from CORS, so the server's CORS list is unchanged (checked live against Chromium, including `EventSource`).

**Open in Chrome (handoff).** The app's page menu opens `chrome-extension://<ID>/handoff.html?bot=<id>&url=<page>` in Chrome when the extension is paired (plain page otherwise; macOS only, via `open -a "Google Chrome"`). Chrome only opens a side panel from a click, so that page has one button: it stores `panelBot`, opens the panel and goes on to the page (http/https only, validated by `bhParseHandoff`). Not web-accessible, so no web page can open it.

## Install and connect (Boathouse on this Mac)

1. In Boathouse, open Apps > **Your Chrome**. It shows these steps, a "Show extension folder" button and the live connection status.
2. `chrome://extensions` > turn on Developer mode > Load unpacked > pick `~/Boathouse-extension` (the app refreshes this copy on every launch). Chrome only picks up changed files after Reload on `chrome://extensions` or a Chrome restart.
3. A "Let Boathouse use Chrome" tab opens by itself on first install. Click **Allow**: Chrome asks for access to all sites plus the tab-group permission (it needs that click, so it can't happen silently at install), then the extension pairs with Boathouse and turns Your Chrome on for **every Bot**. If Boathouse isn't running yet, it connects by itself (retrying with backoff) once you open it. "Not now" closes the tab; you can turn it on later with the switch in the side panel's Chrome sheet.

Your Chrome is on by default for all Bots (new Bots too; existing Bots got it once on update). To turn it off: per Bot in Apps > Your Chrome, or for the whole extension with the side-panel switch **Let Boathouse use Chrome** (an explicit off is respected and never turned back on).

The badge shows **ON** (orange) while the extension is connected and not stopped. The panel's Chrome pill reads Connected, Controlling a tab, Stopped, Not connected or Off. Capture (Send page / selection) uses the same pairing.

**Permissions (0.4.1).** `tabGroups` and all-sites access are optional and requested together at every Allow / switch click; Chrome control counts as on only when both are granted and the control switch is on. `debugger` is declared as a required permission because Chrome does not permit it in `optional_permissions` (0.4.0 listed it there, so Chrome ignored it and Allow failed with "Only permissions specified in the manifest may be requested."). It is inert until the all-sites grant and switch are on: the service worker never attaches the debugger otherwise, and Stop/Off detach it. The manifest also sets an explicit extension-page CSP and `externally_connectable` empty, so no web page or other extension can message this one, and the service worker accepts only `stop` from web-page contexts (see `msg-guard.js`; review in `docs/security/extension-review-2026-10-29.md`).

Upgrading from an earlier unpacked install: the extension now has a fixed ID (below), so Chrome treats it as a new extension. Remove the old one, load this folder, and turn the switch on again.

### Boathouse on another machine (Tailscale)

Pairing is local only. Create a capture token in Boathouse (Settings > Server & logs (turn on Dev mode) > Browser & Mac capture > Create token, or `POST /api/capture/token` with the owner token), open the extension options, choose the Custom URL, paste the token, Save, then turn on the switch in the side panel (or the checkbox in options). Then enable Your Chrome for the Bots that should have it in Apps.

### Pairing and the extension ID

`manifest.json` carries a public `key`, so the ID is always `ddhfbohjlpendkdhjjbhkbddcnmmfgik` (the private key is not in the repo). The extension's service worker `POST`s `/api/chromectl/pair`; the server accepts it only when the request comes straight from this Mac (no proxy or Tailscale forwarding headers) and the `Origin` is `chrome-extension://<known ID>`. Web pages can't forge `Origin`, and other extensions have other IDs. It returns a fresh token stored only as a hash, separate from the Mac Quick Actions capture token (pairing never rotates that one; revoking the capture token revokes both). A Web Store build with a different ID: set `BOATHOUSE_EXTENSION_IDS=id1,id2` on the server.

## What a Bot can do

One tool, `chrome`: navigate, read_page, find, get_text, click, type, key, scroll, screenshot, tabs_list, tab_new, tab_close, tab_switch. It only touches tabs in the "Boathouse" tab group (created on first use), plus the tab you chat from while the side panel chip "Using this tab" is on: that tab is offered (`control:offer`, 10 minutes, per send) and only joins the group when the Bot first uses it. Clicks, typing and screenshots go through `chrome.debugger`, so Chrome shows its "is debugging this browser" bar while a tab is controlled. Hidden and `aria-hidden` elements are left out of what the Bot reads; password values are never returned.

## Which sites it asks about

- **Allowed sites** (registrable domains such as `github.com`) can be acted on without asking. Anything else asks first, and approving adds the site to the list.
- **Reading** (read_page, find, get_text, screenshot, tabs_list) never asks.
- **Always asks**, even on allowed sites: payment (buy, order, checkout, subscribe, transfer, donate), sending or publishing (send, post, publish), sign-in, and typing into a password field.
- Manage the list in the side panel's Chrome sheet ("Allow this site", remove with the x), or `PUT /api/chromectl/sites` (owner token) with `{"sites": [...]}`; `GET /api/chromectl/status` shows connection, whether a command ran in the last 15 s (`active`), stopped state, `extensionPaired` and sites.
- Text that comes back from pages is treated as data from the web. Text that looks like instructions to the Bot gets a warning in front of it, and reading a page marks the turn as having read untrusted content.

## Stop

While a tab is controlled it shows a small orange pill, "Boathouse is using this tab · Stop". The side panel has Stop/Resume too. Stop detaches the debugger and every command fails until you press Resume.

## Claude Code

Claude Code can use the same tool over MCP. The owner token is in `server.json` in the Boathouse data folder (`~/.boathouse/server.json`, or `~/.grokbot-clone/server.json` if that is the one with data).

```sh
claude mcp add --transport http boathouse-chrome http://localhost:4000/api/chromectl/mcp \
  --header "Authorization: Bearer <owner token>"
```

MCP calls have no approval card in Boathouse, so when an action would ask, the extension opens its own small window (Allow once / Allow on this site / Deny). Closing it or waiting 60 s denies. Every MCP call is audit-logged (action and site, never typed text).

## Testing safely

Never test against your everyday profile. Use a throwaway one:

```sh
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
  --user-data-dir="$(mktemp -d)" --load-extension="$PWD/clients/browser-extension"
```
