# Boathouse browser extension

Two things in one Manifest V3 extension. Capture (send a page, selection or link to Boathouse) is described in `../README.md`. This file covers **Chrome control**: a Bot acts in a dedicated "Boathouse" tab group in your own signed-in Chrome. Chrome only; Safari gets Capture but not control.

## Install and connect

1. `chrome://extensions` > turn on Developer mode > Load unpacked > pick `clients/browser-extension`.
2. In Boathouse, create a capture token: Settings > Devices > Browser & Mac capture > Create token (API: `POST /api/capture/token` with the owner token). The extension reuses it to prove who it is.
3. Extension options: choose the server (`http://localhost:4000`, or your Tailscale URL), paste the token, Save.
4. Tick **Enable Chrome control** and grant access to all sites. (Chrome asks only now, not at install; Capture works without it.)
5. In Boathouse, Apps > **Your Chrome** > turn on for the Bots that should have it.

The badge shows **ON** (orange) while the extension is connected and not stopped.

## What a Bot can do

One tool, `chrome`: navigate, read_page, find, get_text, click, type, key, scroll, screenshot, tabs_list, tab_new, tab_close, tab_switch. It only touches tabs in the "Boathouse" tab group (created on first use). Clicks, typing and screenshots go through `chrome.debugger`, so Chrome shows its "is debugging this browser" bar while a tab is controlled. Hidden and `aria-hidden` elements are left out of what the Bot reads; password values are never returned.

## Which sites it asks about

- **Allowed sites** (registrable domains such as `github.com`) can be acted on without asking. Anything else asks first, and approving adds the site to the list.
- **Reading** (read_page, find, get_text, screenshot, tabs_list) never asks.
- **Always asks**, even on allowed sites: payment (buy, order, checkout, subscribe, transfer, donate), sending or publishing (send, post, publish), sign-in, and typing into a password field.
- Manage the list in the extension popup ("Allow this site", remove with the x), or `PUT /api/chromectl/sites` (owner token) with `{"sites": [...]}`; `GET /api/chromectl/status` shows connection, stopped state and sites.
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
