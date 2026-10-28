# Boathouse browser extension

Two things in one Manifest V3 extension. Capture (send a page, selection or link to Boathouse) is described in `../README.md`. This file covers **Chrome control**: a Bot acts in a dedicated "Boathouse" tab group in your own signed-in Chrome. Chrome only; Safari gets Capture but not control.

## Install and connect (Boathouse on this Mac)

1. In Boathouse, open Apps > **Your Chrome**. It shows these steps, a "Show extension folder" button and the live connection status.
2. `chrome://extensions` > turn on Developer mode > Load unpacked > pick the extension folder (`clients/browser-extension`, or the copy the app shows you).
3. A "Let Boathouse use Chrome" tab opens by itself on first install. Click **Allow**: Chrome asks for access to all sites (it needs that click, so it can't happen silently at install), then the extension pairs with Boathouse and turns Your Chrome on for **every Bot**. If Boathouse isn't running yet, it connects by itself (retrying with backoff) once you open it. "Not now" closes the tab; you can turn it on later with the popup switch.

Your Chrome is on by default for all Bots (new Bots too; existing Bots got it once on update). To turn it off: per Bot in Apps > Your Chrome, or for the whole extension with the popup switch **Let Boathouse use Chrome** (an explicit off is respected and never turned back on).

The badge shows **ON** (orange) while the extension is connected and not stopped. The popup's status line reads Connected, Controlling a tab, Stopped, Not connected or Off. Capture (Send page / selection) uses the same pairing.

Upgrading from an earlier unpacked install: the extension now has a fixed ID (below), so Chrome treats it as a new extension. Remove the old one, load this folder, and turn the switch on again.

### Boathouse on another machine (Tailscale)

Pairing is local only. Create a capture token in Boathouse (Settings > Devices > Browser & Mac capture > Create token, or `POST /api/capture/token` with the owner token), open the extension options, choose the Custom URL, paste the token, Save, then turn on the switch in the popup (or the checkbox in options). Then enable Your Chrome for the Bots that should have it in Apps.

### Pairing and the extension ID

`manifest.json` carries a public `key`, so the ID is always `ddhfbohjlpendkdhjjbhkbddcnmmfgik` (the private key is not in the repo). The extension's service worker `POST`s `/api/chromectl/pair`; the server accepts it only when the request comes straight from this Mac (no proxy or Tailscale forwarding headers) and the `Origin` is `chrome-extension://<known ID>`. Web pages can't forge `Origin`, and other extensions have other IDs. It returns a fresh token stored only as a hash, separate from the Mac Quick Actions capture token (pairing never rotates that one; revoking the capture token revokes both). A Web Store build with a different ID: set `BOATHOUSE_EXTENSION_IDS=id1,id2` on the server.

## What a Bot can do

One tool, `chrome`: navigate, read_page, find, get_text, click, type, key, scroll, screenshot, tabs_list, tab_new, tab_close, tab_switch. It only touches tabs in the "Boathouse" tab group (created on first use). Clicks, typing and screenshots go through `chrome.debugger`, so Chrome shows its "is debugging this browser" bar while a tab is controlled. Hidden and `aria-hidden` elements are left out of what the Bot reads; password values are never returned.

## Which sites it asks about

- **Allowed sites** (registrable domains such as `github.com`) can be acted on without asking. Anything else asks first, and approving adds the site to the list.
- **Reading** (read_page, find, get_text, screenshot, tabs_list) never asks.
- **Always asks**, even on allowed sites: payment (buy, order, checkout, subscribe, transfer, donate), sending or publishing (send, post, publish), sign-in, and typing into a password field.
- Manage the list in the extension popup ("Allow this site", remove with the x), or `PUT /api/chromectl/sites` (owner token) with `{"sites": [...]}`; `GET /api/chromectl/status` shows connection, whether a command ran in the last 15 s (`active`), stopped state, `extensionPaired` and sites.
- Text that comes back from pages is treated as data from the web. Text that looks like instructions to the Bot gets a warning in front of it, and reading a page marks the turn as having read untrusted content.

## Stop

While a tab is controlled it shows a small orange pill, "Boathouse is using this tab · Stop". The popup has Stop/Resume too. Stop detaches the debugger and every command fails until you press Resume.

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
