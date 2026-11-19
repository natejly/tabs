# Bot tabs and tab hand-off

Stacked on `docs/internal-browser-only.md`. The Bot's browser is the app's browser; this adds tab control, tab context and a hand-off that moves the owner's real tab.

## What a Bot can do

One tool, `boathouse_browser` (no new tool, no new parameter, two new `action` values; the strict-tool tests are unchanged and pass).

| Action | What it does |
|---|---|
| `tab_new` / `tab_switch` / `tab_close` / `tabs_list` | Already there. New: a Bot keeps at most 6 own tabs; a seventh closes the least recently used one that is not active or held by the owner (`session.ts` `MAX_TABS`, `touched`). |
| `take_owner_tab` (`tabId` = `o12`) | The owner said "take over my <site> tab". One approval card naming the site; then the Bot drives that very tab. |
| `give_tab` | On an owner tab: the Bot stops driving it (no card). On the Bot's own tab: the page opens fresh as an owner tab and the Bot's tab closes (one card). |
| any page action with no browser or tab open | Opens a tab and answers "the tab is blank, navigate first" instead of failing; no card, nothing acts. |

More page actions (same tool, new `action` values; `toRef` and `accept` are the only new parameters, the rest reuse `ref`, `text`, `url`, `query` and `amount`):

| Action | What it does | On a handed owner tab |
|---|---|---|
| `hover` (ref) | Moves the pointer onto the element (`Input.dispatchMouseEvent` mouseMoved). Judged like `scroll`. | allowed |
| `select` (ref, text = option value or label) | Sets a native `<select>` and fires input and change (`DOM.resolveNode` + `Runtime.callFunctionOn`, no mouse input). Judged like `click`. | allowed |
| `drag` (ref onto toRef) | Mouse press, five moves, release. Mouse events only: pointer-driven sliders, sort lists and canvases, not native HTML5 drag-and-drop of draggable items. Judged like `click`. | allowed |
| `wait_for` (text, query for an element, url fragment; amount = seconds, max 15) | Server-side poll of the page text, the accessibility tree and the address. Read-only; stops at once when a Take over starts. | allowed |
| `status` | url, title, loading, open JS dialog, size, who holds the tab. Read-only; answers while an `alert()` blocks the page (desktop main keeps the dialog state). | allowed (no dialog line) |
| `upload` (ref of a file input, text = one of the Bot's library files) | Always one card naming the file and the site (`_sensitive: 'takeover'`, the Skip floor class): never waived, never folded into another card, no Always. The bytes come from the file store or blob store (same lookup and scope as `file_read`), are copied to a private temp file, and go in through `DOM.setFileInputFiles`. No absolute path is accepted. | refused |
| `dialog` (accept, text = prompt answer) | `Page.handleJavaScriptDialog` for the dialog `status` reports. Accept is judged like `click`, dismiss like `scroll`. A leave-page (`beforeunload`) prompt is never accepted by a Bot (dismiss only). Permission prompts are not JS dialogs and stay with the owner's card. | refused |
| `console` | Console messages and failed or 4xx/5xx loads since the last call (200 entries of 400 characters, queries stripped, redacted, tainted like page text), buffered in desktop main per Bot tab and drained by `Boathouse.console`. Read-only. | refused |
| `resize` (text = fill, phone, tablet, desktop or WxH), `appearance` (text = light, dark, system) | `Emulation.setDeviceMetricsOverride` / `clearDeviceMetricsOverride`, `Emulation.setEmulatedMedia`. Judged like `scroll`. | refused |

The five refusals are enforced in desktop main (`OWNER_TAB_METHODS` leaves the CDP methods out; `Boathouse.console` is refused on an owner tab) and again on the server. All acts are refused under the owner's soft hold and Take over, and re-checked right before dispatch; reads follow the read rules. Not covered: the browser's file-chooser dialog (a Bot sets a file input directly) and native drag-and-drop.

Tab context (plugin `context` hook, not `prompt.ts`): one block per turn, only when there is something to say: `Your tabs (* = active): t2* "Title" host; ...` and `Owner's open tabs: o4 "Title" host; ...`. Titles are capped at 40 characters and sanitized, hosts only (no path, no query), sorted by id, no times, at most 6 and 8 entries then "+N more". It never starts a browser and never reads page text.

## Physical take-over: the invariant

Old invariant: a Bot can never reach `persist:boathouse-web`. Owner decision 2026-11-18: handing a page means the Bot drives the owner's actual tab (same webContents: sign-in, form contents, scroll). New invariant, enforced in desktop main (`main/botRelayShim.ts`, `main/botRelay.ts`), never in the renderer:

1. A Bot can drive an owner webContents only while that tab is handed to it: the owner's Hand to <Bot> (IPC from the app window) or a chat request approved through the gate. The grant is per tab and per Bot, held in main. A tab driven by one Bot cannot be taken by another.
2. Every command re-checks the grant: Bot id, tab, the owner session, and the tab's current site. A page that slipped off-site (history, a missed redirect) ends the grant before anything is read.
3. Site lock: the registrable domain of the tab at hand-over (subdomains of it are fine). A navigation by the Bot to another site is refused ("open it in your own tab"). A navigation the page makes itself (click, redirect) is cancelled in main (`will-navigate` / `will-redirect`) and ends the hand-over, so the owner's session never follows to another site. An identity provider's sign-in redirect is therefore off-site and ends the hand-over; the owner finishes sign-in and hands the tab over again.
4. Banks and other money sites (`isSensitiveSite`) are refused at grant time, in main, whoever asks; the server refuses before any card.
5. No cookie or storage reach: on an owner tab only `OWNER_TAB_METHODS` run (`protocol/src/botRelay.ts`): the high-level set (accessibility tree, DOM focus and quads, input, page navigate/reload/screenshot, `Runtime.*`). `Storage.*`, `Network.*`, `Target.createTarget`/`closeTarget`, `Fetch`, printing, permissions and every other method are refused. `Runtime.evaluate` / `callFunctionOn` are refused when the script mentions cookies, localStorage, sessionStorage, IndexedDB, CacheStorage, service workers or credentials (the tool's own scripts never do). `Storage.getCookies/setCookies` still exist for the Bot's OWN session only (keyed by the Bot, not by any tab).
6. A grant ends on: Take back (banner in the owner's tab, IPC `takeBackTab`), the owner closing the tab, Stop (`haltAgent`), the turn ending (`turnDone`), the relay socket dropping, a Bot's own `give_tab`, or leaving the site. Main tells the server (`revoked` event); the server forgets the tab.
7. While handed, the tab stays in the owner's strip with a "<Bot> is driving this tab" bar and Take back. Its webview is not `inert`: the owner can click, type and scroll in it (see "Owner input" below). Only the input lock is gone; every check above is unchanged. The Stage tab strip itself has no extra mark (the bar is in the tab).
8. Bot to owner: nothing flows. The owner's partition loads the Bot's URL fresh (after a card), the Bot's tab closes, no cookie moves.

The approval gate: `take_owner_tab` and `give_tab` on a Bot tab are `destructive` with `_sensitive: 'takeover'`: never waived by a trusted site, Skip permissions, Act on its own or a tainted turn; they carry no task grant, no "Always allow" and fold into no other card.

## Owner input: shared control

No Bot tab and no handed tab is `inert` any more (parked, not-shown Bot pages still are, so an invisible page never catches clicks). Desktop main watches each such webContents' `input-event` (`botRelayShim.ts`). Chromium reports the Bot's own CDP `Input.dispatch*` through the same event, so the shim marks each dispatch it sends (kind, click position or key) and an event of that kind at that place or key, during the command and 150 ms after, is the Bot's. Only mouse-down, key-down and wheel count; moves and releases do not; page script (`element.click()`, `dispatchEvent`) never reaches the event.

Real owner input is reported at most once per 500 ms per tab over the existing owner-only relay socket (`{ev:'owner-input'}`, no new route). The server takes a per-tab soft hold (`boathouse-browser/control.ts`): the Bot's acting calls on that tab are refused with one sentence, its reads (`read_page`, `find`, `get_text`, `screenshot`, `tabs_list`) still work, and `tab_switch` and `give_tab` (no page touched) pass. It drops 4 s after the last input (`OWNER_HOLD_MS`); taking and dropping it each bump the tab's epoch so older refs die. Nothing a Bot calls takes, shortens or extends it. Take over / Done and `handoff` are unchanged: no timeout, reads refused too.

Known limit: an owner key identical to the Bot's key, or an owner wheel tick, landing inside the Bot's own dispatch of that same kind is read as the Bot's (the next event counts).

## Left open

- Hand-off keeps the optional "Share my login" box (copies one site's cookies into that Bot's own tabs, per Bot and site, banks refused). The tab itself needs none.
- The grant lasts for the Bot's run (`turnDone`): a hand-off whose task spans several runs needs the owner to hand over again.
- Cap of 6 tabs is a constant; no setting.

## Dev-server previews (B3, `feat/browser-preview-drive`)

A Bot, or a coding session acting as its Bot, opens a localhost dev server in a Preview tab and drives it with the same actions as a Bot tab (`preview_open {port | url}`; then read_page, find, get_text, click, type, key, scroll, screenshot, hover, select, drag, wait_for, console, status, dialog, resize, appearance) plus `evaluate {expression}`, which runs only on a preview tab (refused on Bot web tabs and owner tabs, in the tool and again in desktop main). `upload` is refused on a preview tab.

- **Address.** Only what `parsePreviewUrl` accepts: http on `localhost`, `127.0.0.1`, `[::1]`. Never a public URL, never the Boathouse server's own port (any loopback spelling). `navigate` or `tab_new` to loopback from a Bot web tab is still refused by `checkUrl`.
- **Approval.** The first `preview_open` of a host:port in a run is a card ("Let <Bot> open localhost:3000?") on the `takeover` floor, so Skip permissions does not waive it. Approving grants that host:port for the run only (the per-run site grant, `policy.ts`); never "always". `localhost`, `127.0.0.1` and `[::1]` are three different keys: a grant for one never covers another service. A tainted run (or session) asks every time, even for a port granted earlier. Acts on a granted preview need no card per click; `evaluate` cards once the run is tainted. A new run needs a new `preview_open`.
- **Loopback-only for every request.** While a Bot has a preview tab in its `preview-<agentId>` partition, main cancels off-loopback navigation and redirects (nothing is handed to the owner's default browser), denies `window.open`, and cancels every request (subresource, fetch, XHR, WebSocket) to anything but a host:port granted for the run or the tab's own address (`agentPreviews` in `main/previewGuard.ts`, installed in `onBeforeRequest` by `main/preview.ts`). The filter is already on while the webview first loads. Blocked requests appear in `console` as `blocked: a preview opened by a Bot only reaches the localhost ports the owner approved`. An owner-opened Preview in the same partition gets the same rule while an agent tab exists in it (the stricter one wins); with none, behaviour is as before.
- **Main recognises a preview tab** by: it is a webview of the main window, its session is exactly `preview-<agentId>`, its URL passes `isPreviewNav`, and it is registered by `Boathouse.openPreview`. `Page.navigate` there must be `isPreviewOrigin` and a granted host:port. Another Bot's id, session or tab id is refused.
- **Shared tab.** The preview is mounted by `BotWebHost` (so it stays alive off-screen) with the driving mark, act ring, owner soft hold and Take over exactly as a Bot tab; Bot input is marked, the owner's is not.
- **Coding sessions.** `preview_open`, `evaluate`, hover, select, drag, wait_for, console, status, dialog, resize, appearance are allowed; upload, handoff, take_owner_tab, give_tab are not. A session's preview tab belongs to that session (another session cannot name it, and a session never reuses the Bot's current tab). The grant is per session turn and the card is the session's card. Under tainted + Skip, a preview origin is exempt from the strict card only when granted; `evaluate` always cards.

## Tests

- Server: `boathouse-browser/tabs.test.ts` (context content, caps, no leak; LRU cap; the hand-off gate; take/give; revoke paths; no-browser-open).
- Desktop main: `main/botRelayOwner.test.ts` (grant check, per-Bot, site lock, bank refusal, method and script denylist, every revoke path) and `src/test/browserHandoff.test.ts`.
- E2E: `e2e/pr/feat-bot-tabs-handoff.spec.ts`, `e2e/pr/feat-browser-co-drive.spec.ts` (shared control; also covers `control.test.ts`, `botRelayShim.test.ts`).
- B3: `boathouse-browser/preview.test.ts`, `claude-code/browsermcp.test.ts` (B3 cases), `main/previewRelay.test.ts`, `e2e/pr/feat-browser-preview-drive.spec.ts` (loopback seam off).
