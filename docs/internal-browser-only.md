# Internal browser only

Bots browse in the app's own browser. The Chrome extension is no longer part of the product: no setup step, no settings page, no status nags, no tool path. The Chrome import (owner cookies and logins) stays.

## Routing before this change

A Bot had up to three ways to browse, picked by which tool it called:

| Tool | Backend | Where |
|---|---|---|
| `chrome`, `browse` | The owner's real Chrome through the extension websocket | `plugins/chromectl/` (tool.ts, decisions-browser.ts, broker.ts); `chromectl` was `defaultEnabled: true` and migrated into every Bot (chromectl/index.ts:20,35) |
| `boathouse_browser` | The Bot's own tab: a webview in `persist:bot-<id>` through the owner-only relay, else a hidden Chromium with its own profile | `plugins/boathouse-browser/session.ts:112` (`backendAuto && relay.connected()` picks the app tab, else headless); it was `defaultEnabled: false` (index.ts:25) |
| `computer` | Chromium on the Bot's Linux computer (Docker) | `plugins/computer/` (unchanged) |

Sign-ins reached a Bot through `chromeimport` (`webShare`, chromeimport/index.ts:278), which injects the owner's cookies for ONE site into the browser chosen by the `browser` capability slot. That slot defaulted to `box` (`builtin.ts:72`), the Docker Chromium, so "Hand to <Bot>" never reached the Bot's app tab unless the owner had switched the slot by hand.

## What changes

Removed (deleted, no flag):

- Server: the whole `chromectl` plugin except the shared policy code (broker, pair, mcp, pdf, tool, `browse` / `ultrafast` agents, status and sites routes, the not-paired context line, the extension viewing hook). `plugins/chromectl/` is gone.
- Moved into `plugins/boathouse-browser/`: `policy.ts` (site allowlist, grants, classify), `guard.ts`, `browsing.ts`, and a new `present.ts` (card labels, from the old chromectl/tool.ts). Same code, new home.
- `Agent.browserAgent` / `browserFallbackModel` (they only picked who drives the extension), their zod fields, the Bot editor "Browser agent" field.
- Desktop: the Settings "Chrome connection" page (`plugins/chromectl/`, registry row `apps.view.chromectl`), `main/extensionFolder.ts` (it copied the extension to `~/Boathouse-extension` on every launch), the `showExtensionFolder` IPC, the extension copy in `scripts/package.mjs`, the extension hand-off wrapper in "Open in Chrome" (it now opens the page itself).
- Tests and specs for the removed behaviour (chromectl unit tests, the `browser.eval` eval, `ext-side-panel`, `fix-chrome-4002-retry`, `friction-2026-11-05-chrome-state`).

Changed:

- `boathouse-browser` is `defaultEnabled: true`. Its `migrate` hook swaps `chromectl` for `boathouse-browser` in every Bot that had it (once, because the old id is gone from the list; a Bot where the owner had turned Chrome off stays off; a later disable sticks). This also keeps `Agents.update` from rejecting the retired id.
- The `browser` slot default is `host` (the app's browser tabs), so a login handed to a Bot lands in that Bot's tab. The computer tool and the vault fill keep the Docker Chromium on purpose (`boxBrowserFor` in `computer/browser.ts`; the vault fill asks the slot for `box`): they act on the screen the computer tool drives.
- Narrator names `boathouse_browser` steps (it only knew the retired `chrome` tool).

Left alone (follow-ups):

- `clients/browser-extension/` source, its generators and parity tests, the capture routes and tokens (`plugins/capture`). Tokens an extension already holds still pass `/capture`. Follow-up PR: delete the folder and the generator scripts, retire `extTokens` in capture.
- `docs/research` and `docs/security` notes that describe the extension (history).
- The `computer` tool's Docker Chromium and the vault fill: separate engines, not the extension.

## Before any import

Decision: the Bot still browses, in its own app tab, signed out. Confirmed in code: a Bot partition (`persist:bot-<id>`) starts empty; nothing copies the owner's partition into it. Without a connected desktop (app closed, a routine at night) it falls back to its own hidden Chromium profile, also empty (`session.ts:112`, setting "Where it runs"). Nothing asks the owner to import first; a sign-in wall ends in the existing `handoff` action, and the owner can import and hand a site over from the Browser tab.

## How a Bot gets a site's sign-in

Unchanged consent path, now aimed at the Bot tab:

1. The owner imports from Chrome (sheet or the per-site "Bring from Chrome"). Cookies and logins go to `persist:boathouse-web`; passwords stay in desktop main.
2. "Hand to <Bot>" (or Share login) calls `web.share(botId, url)`: main reads that site's cookies from the owner jar (site and subdomains only), the server refuses bank / money sites (`isSensitiveSite`), seals the copy, and injects it through the relay into that Bot's partition (`Storage.setCookies` over the relay). Revoke and "Take back" are unchanged.
3. Other Bots, other sites, and the rest of the jar stay out. The Bot's tool output hides cookie values (`sid=[secret hidden]`).

## Security invariants (all unchanged, each still enforced where it was)

- (Relaxed in the stacked PR, see `docs/bot-tabs-handoff.md`: a Bot reaches the owner's partition only through a per-tab grant.) A Bot can never reach `persist:boathouse-web` otherwise: the relay asserts every session belongs to that Bot's partition (`main/botRelayShim.ts`, `own()`); this PR does not touch `webGuard.ts`, `netGuard` or the relay.
- Passwords never leave desktop main; cookie values are never logged (`web.ts` zeroes them, `redact`).
- Banks and identity providers stay refused (`chromeimport` `isSensitiveSite`, `canShareLogin`).
- Approval gates on Bot browser actions: same tool, same `prepare` / `classify` / gate; `skipapproval.ts` keeps `boathouse-browser` (the extension tool left the list).
- No new route and no new IPC. Removed routes now 404 (`/api/chromectl/*`).

## Tests

- Server: `boathouse-browser/internal-only.test.ts` (no extension plugin, tool or route; the router picks the app tab when the desktop is connected and the hidden Chromium otherwise, never anything else; migration; browser slot default), `policy.test.ts` and `label.test.ts` (moved from chromectl).
- Desktop: `chromeHandoff.test.ts` (Open in Chrome never builds an extension URL).
- E2E: `e2e/pr/feat-internal-browser-only.spec.ts` (fixture Chrome root: Bot browse in a Stage tab before import, signed out; one site brought from the fixture and handed to Bot A; the site sees A's cookie and neither Bot B nor any other site's cookie; Settings and onboarding show no extension UI).

## The owner's import

- Choices: bookmarks, history, sign-ins (cookies) and passwords, all ticked to start with; passwords start unticked when the computer has no system keyring. Open tabs and extensions are not imported. The default search engine is offered, never switched by itself.
- Where it goes: bookmarks into the bookmarks plugin (marked `imported`), the rest stays in desktop main. "Remove imported data" takes out both.
- macOS: everything for Chromium browsers; Firefox, Zen and Safari give cookies only.
- Linux: package, snap and flatpak folders. `v10` cookies need no keyring; `v11` need `secret-tool` and the system keyring, asked only when sign-ins or passwords are left ticked.
- Windows: Chromium browsers give bookmarks and history only, because they lock sign-ins and passwords to the browser itself (we do not work around that). Firefox and Zen give cookies.
- A part that cannot be read keeps what was imported before and is named in the result. Cancel works until saving starts.
