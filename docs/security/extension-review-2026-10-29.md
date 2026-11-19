# Chrome extension security review, 2026-10-29

## Scope

`clients/browser-extension/` (manifest, service worker, control, side panel, options, onboarding, approve popup) and `packages/server/src/plugins/chromectl/` (websocket broker, pairing, policy, tool, Decisions browser agent, MCP route). Static review plus unit tests only. Nothing was run in Chrome in this pass.

## Threat model

- Hostile web page: controls DOM, titles, text and redirects of any page the Bot opens.
- Compromised renderer or tab context: can run code in the isolated world where the Stop pill lives, and call `chrome.runtime.sendMessage`.
- Other extensions and web pages trying to message or connect to ours.
- LAN or tailnet attacker reaching the server's websocket or pairing route.
- Prompt injection: page text that tries to steer the model into acting or approving.

## Message map

- Side panel, options, onboarding, approve popup -> service worker (`runtime.sendMessage`): `control:*`, `send`, `test`, `approve`, `stop`.
- Stop pill (injected into web pages) -> service worker: `stop`.
- Service worker -> Boathouse HTTP: `/capture` (capture token), `/api/chromectl/pair` (loopback plus extension Origin).
- Service worker <-> server websocket `/ext/chrome`: hello with capture token, then server commands (`navigate`, `click`, ...) and replies; extension asks `sites:get` / `sites:set`.
- No `onMessageExternal`; `externally_connectable` is empty.

## Findings

| # | Severity | Finding | Fix | Tests |
|---|---|---|---|---|
| 1 | High | `onMessage` accepted every type from any sender, including web-page contexts. A compromised page context could rewrite trusted domains (shared with web_fetch/web_search), pair, enable control, exfiltrate the active tab, or forge an approval. | `bhCheckMessage` in `msg-guard.js`, run first in the listener: sender id must be ours; extension pages are recognized by `sender.url`/`origin`; web-page senders may only send `stop`; per-type shape checks. `externally_connectable` empty; no `onMessageExternal`. `confirmWithOwner` tolerates non-object messages. | `msg-guard.test.mjs`: "wrong or missing sender id", "a web-page context may only stop", "bad shapes rejected", "valid messages pass", "background.js: spoofed messages..." (real background.js in a vm, no fetch/ws/storage calls) |
| 2 | Medium | Server websocket commands ran unvalidated in the user's signed-in Chrome. | `bhCheckCmd`: explicit command allowlist, plain-object args, field types and sizes (url http(s) <= 2048, ref <= 16, finite coordinates, text <= 100k, keys <= 64, direction enum, integer tabId). Non-object frames ignored. | "server commands: allowlist and field types" |
| 3 | Medium | Upgrade accepted any `chrome-extension://` origin; `sites:set` filtered instead of rejecting. | Upgrade allows only `allowedOrigins()` (pair.ts) or no Origin, else 403; hello token still required. `sites:set` parses with the shared `sitesSchema` (same as the owner PUT route) and rejects the whole list on failure. | `chromectl.test.ts`: "websocket upgrade: only the Boathouse extension origin...", "sites:set over the socket validates..." |
| 4 | Medium | Standing `debugger` and `tabGroups` permissions on every install, even if control is never turned on; no explicit CSP. | `tabGroups` moved to `optional_permissions`, requested with all-sites access in onboarding, options and side panel. Correction (0.4.1): Chrome does not allow `debugger` as optional, so it is declared required and gated by the optional all-sites grant, the control switch, and a grant check before every attach. Guards for missing `chrome.debugger`/`tabGroups`, `permissions.onAdded` connects, `onRemoved` closes the socket. Explicit extension-page CSP. Version 0.4.0. | "manifest: minimal, locked down...", "every command run() handles... shared set" |
| 5 | Low | Tab titles (tabs_list, page()) were page-controlled, unbounded and could contain newlines to fake output lines. The approve popup text was unbounded. | Titles collapsed to one line and capped at 200 chars; confirm text/site capped. Server side was already correct: every page-derived string goes through `guard()` in `act()`; decisions use `location.href` read at action time, and click/key/navigate results are re-checked after the action (redirect to an untrusted site closes the tab). | `chromectl.test.ts`: "page-controlled tab titles come back guarded and capped, and a redirect... is closed" |

Checked and fine: `approve.js` uses `textContent` only; `site` shown in the popup comes from server classification, not the page; MCP "ask" goes to the extension popup and the answer is accepted only from `approve.html`; HTML pages have no inline script or handlers; no `web_accessible_resources`, no declared `content_scripts`.

## Permissions

Before: `activeTab, scripting, contextMenus, storage, sidePanel, tabs, tabGroups, debugger`; hosts localhost and 127.0.0.1; optional hosts `*.ts.net`, all URLs.

After: required `activeTab` (capture the current tab), `scripting` (extract page text, the Stop pill), `contextMenus` (send page/selection/link), `storage` (token, settings), `sidePanel`, `tabs` (the side panel reads tab titles/urls without a gesture). Optional, granted at the Allow click: `debugger` (trusted input and screenshots), `tabGroups` (the Boathouse group), all URLs (act on any site the owner approves). Hosts unchanged.

Existing installs: Chrome keeps already-granted permissions when one moves from required to optional, so they keep working.

## Open

- Read-only actions on untrusted sites do not ask, by design; page text is guarded and capped but a heuristic only warns the model.
- TOCTOU between the target check and the click: the page can change between `info` and the action. Redirects are caught after the fact, not prevented.
- A page can move `data-boathouse-ref` attributes; mitigated because the target text is re-read when the action runs.
- Any process on this Mac running as the owner can read the owner token and pair; out of scope.
- `sender.origin` is only checked when Chrome supplies it.
- Nothing here was live-tested in Chrome (optional-permission prompt, onAdded reconnect, manifest keys such as an empty `externally_connectable`).
