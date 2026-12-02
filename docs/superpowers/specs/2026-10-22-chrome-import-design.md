# Chrome login import into the Bot's computer

Status: design, 2026-10-22. It builds on the plugin hooks, the apps/tool-policy spec (`2026-10-21-apps-google-mcp-design.md`), `packages/server/src/secrets.ts` (providers swarm), the capability-slots spec (`2026-10-22-capability-slots-design.md`, implemented: the `browser` slot), and the live-view spec (the `box` browser provision with a CDP endpoint). Reference: Boathouse `sand_import_chrome_cookies`, `listChromeCookieAllowItems`, `importChromeCookies`, `listCookieOriginGrants`, `putCookieOriginGrants`.

Size: medium-large, about 1,800-2,500 LOC including tests (daemon `chrome.ts` + sqlite3 reader + decrypt + tests ~600; protocol and executor/bridge wiring ~150; server plugin with routes, grants and CDP inject/revoke ~500; renderer picker + grants list + tests ~500). Roughly 2-3 Sonnet-days once the real `browser:box` provision exists. The live-view work is a hard prerequisite and is not counted.

## Why

The Bot's computer has its own browser, and it is signed in to nothing. Making the owner log in to every site by hand inside the live view is slow, and impossible for sites with passkeys or 2FA. Boathouse lets the owner copy selected logins from the Mac's Chrome into the Bot's browser. We do the same, but only for sites the owner picks, and the raw cookies never rest anywhere except the box's browser profile.

## Goals

- A **Chrome logins** section in the Computer app's detail page (Apps → Computer), owned by the `chrome` plugin.
- The owner searches the sites Chrome has cookies for, ticks some, and presses **Import**. macOS asks for permission to read "Chrome Safe Storage"; the owner clicks Allow.
- Only the ticked sites' cookies reach the server, and from there the Bot's Chromium profile.
- Each ticked site is a persistent **grant**. The owner can see the grants, **Re-import** (refresh expired logins) and **Revoke** (deletes that site's cookies from the box).
- The Bot browses as the owner on those sites. The Bot never sees a cookie value.

## Non-goals (v1)

- Firefox, Safari, Edge, Brave, Arc. Chrome on macOS only.
- Passwords, autofill, saved cards, localStorage/IndexedDB, extensions. Cookies only.
- Automatic periodic sync. Import is a manual click (Re-import is one click).
- Exporting cookies from the box back to the Mac.
- Importing when the daemon is not on the owner's Mac (no daemon, no import).

## Anti-goals

- Raw cookie values in the DB, in logs, in audit rows, in SSE, in the renderer, or in model context.
- Importing a site the owner did not tick, or importing "everything" in one click.
- An agent tool that can trigger, list or read an import. The import is owner-only.
- Silent re-import. Every import is a click and a fresh Keychain prompt.
- A revoke that only forgets the grant but leaves the cookies in the box.

## Design

### Flow

1. Renderer calls `GET /api/chrome/origins`. The server sends the connected daemon (bridge `connectedMachine()`, the most recently seen Mac) a `chrome_origins` frame.
2. The daemon copies the Chrome `Cookies` db to a temp file (mode 0600), reads `host_key, count(*)`, deletes the temp file, and returns eTLD+1 groups (no values, no decryption, no Keychain access for this step).
3. The owner ticks sites and presses Import. Renderer calls `POST /api/chrome/import {agentId, origins:[…]}`.
4. The server sends a `chrome_cookies {origins}` frame. The daemon reads the Keychain key (this triggers the macOS prompt), decrypts only rows matching the granted origins, and returns them.
5. The server holds the cookies in memory for this request only, injects them into the box's Chromium via CDP `Network.setCookies` (through the `browser` slot below), writes the grant rows (origins only), then drops the cookies. The response is `{imported: {origin: count}, skipped: {origin: count}}`.

The daemon never has a "send me all cookies" path. The origin list is mandatory and checked on the daemon side too.

### Protocol (`packages/protocol`)

```ts
// RequestFrame additions (authorizedBy is always 'approval': the click is the approval)
| { type: 'chrome_origins'; requestId: string; authorizedBy: AuthorizedBy }
| { type: 'chrome_cookies'; requestId: string; origins: string[]; authorizedBy: AuthorizedBy }
// ResponseFrame additions
| { type: 'chrome'; requestId: string; origins?: ChromeOrigin[]; cookies?: ChromeCookie[]; skipped?: Record<string, number> }
interface ChromeOrigin { site: string; cookies: number; lastUsed: number }   // site = eTLD+1, e.g. "github.com"
interface ChromeCookie { host: string; name: string; value: string; path: string; secure: boolean; httpOnly: boolean; sameSite: 'Strict'|'Lax'|'None'|'unspecified'; expires?: number /* unix s; absent = session */ }
```

`UcCapabilities` gains `chrome: true` (update the hello in daemon `transport.ts`, the server hello handling, and the bridge test fixtures). `bridge.isTerminal` already treats `chrome` as terminal. `bridge.request` gets an optional `timeoutMs` (default unchanged) and rejects on timeout with a distinct `BridgeTimeoutError` (not the offline message) so the plugin can map 504 vs 409. Limits: `origins.length ≤ 50`, ≤ 5,000 cookies total, ≤ 4 MB response; over the limit the daemon returns `refused`. A `chrome` frame carries values, so `audit.ts` (daemon) and the server bridge log only `{ev, requestId, origins, count}`. The bridge must never log or audit a `chrome` response frame (request audit of `chrome_cookies` carries origins only, which is fine); a test asserts it.

### Daemon (`packages/daemon/src/chrome.ts`)

- **Locate:** `~/Library/Application Support/Google/Chrome/<profile>/Network/Cookies`, falling back to `<profile>/Cookies` (older Chrome). Profile: `Default`, or `settings.chromeProfile` if the owner picks another (the origins response includes `profiles: string[]` read from `Local State`; v1 UI is a plain select shown only if more than one exists).
- **Copy, then read:** Chrome holds a lock, so copy the db (and `-wal` if present) to a temp dir (mode 0700), open read-only, delete in `finally`.
- **Reader:** shell out to `/usr/bin/sqlite3 -readonly -json <tmpdb> "<sql>"` via `execFile` (ships with macOS; no new dependency, no native module in the daemon). The runner is injectable (`sqlite(dbPath, sql) => Promise<Row[]>`). Binary columns are selected as `hex(encrypted_value)`. SQL is a fixed string; origins are matched in JS after the query, never interpolated into SQL. Tests build the fixture db with the same `sqlite3` binary and skip on non-darwin.
- **Match:** a row matches origin `github.com` when `host_key` is `github.com` or ends in `.github.com` (leading dot stripped). No substring matching.
- **Key:** `security find-generic-password -w -s "Chrome Safe Storage" -a Chrome` through an injectable `keychain(): Promise<string>`. Derive `PBKDF2-HMAC-SHA1(password, "saltysalt", 1003, 16)`.
- **Decrypt:** values start with `v10`; `AES-128-CBC`, IV = 16 spaces, PKCS7. For DB `meta.version ≥ 24` Chrome prepends a 32-byte SHA-256 of `host_key` to the plaintext: verify it and strip it (mismatch = skip that cookie and count it in `skipped`). `v11`/unknown prefix, bad padding or an empty value: skipped, counted.
- **Time:** `expires_utc` is µs since 1601-01-01; `unix = expires_utc/1e6 − 11644473600`; `0` = session. Already-expired cookies are dropped.
- Keychain denial returns `refused: "Keychain access was denied."`. The key and every plaintext value live only in local variables; the daemon writes nothing to disk and nothing to its audit log except counts.
- **Authorization:** `executor.handle` checks `halted` first, then handles `chrome_origins`/`chrome_cookies` in an explicit branch placed before the `decide(ACTION[f.type])` path. These frames bypass `decide()`/`LocalAction` on purpose: the local tool permission level governs shell/file, not this. The two consents are the owner's UI click (the server sets `authorizedBy: 'approval'` only from the owner-authenticated import route) and the macOS Keychain prompt. The server creates no separate approval record. Any other unknown frame type must be refused (not fall through to `decide(undefined)`); a test covers it.

### Server plugin (`packages/server/src/plugins/chrome/`)

Manifest `chrome`, `requires: 'box'`, `consumes: ['browser']`, `defaultEnabled: true`, no `tools` (nothing for the model), `outbound: []`. `status` is `needs_connection` with the hint "Not available on this platform" unless an online daemon reports `platform: 'darwin'` and the chrome capability (the platform check is `status`, not a slot). It is listed under the Computer app in the catalog, not as its own tile: `parent: 'computer'`. If `swarm/apps` has not already added optional `parent?: string` to `PluginManifest` and `PluginManifestDto` (and to registry `catalog()`), this work adds it (additive, one field); the chrome work merges after swarm/apps. The renderer exports a `ChromeLogins` panel that the Computer detail page mounts for children by `parent`; until that page exists the panel renders as its own tile.

**The `browser` slot (`Browser` in `slots.ts`; the real provider is live-view's `box` provision, built first).** Chrome-import resolves it per request with `ctx.slots.get('browser', { agent })` and codes against only:

```ts
interface Browser {
  ensure(agentId: string): Promise<'ready' | 'unavailable'>;
  cdp(agentId: string): Promise<CdpClient | null>;       // null = browser not running
  onStart(agentId: string, cb: () => void): () => void;   // "browser started" signal; returns unsubscribe
}
interface CdpClient { send(method: string, params?: object): Promise<any>; close(): void }
```

Chrome-import is implemented and tested against a fake browser provider plugin (chosen with `slotDefaults`); if no browser provider is ready (live-view not merged, or the chosen one is not set up), `get` throws `SlotError` and import returns 409 `no_browser`; a provider whose `ensure` returns `'unavailable'` also returns 409 `no_browser`. It does not build any Chromium/CDP code itself. The browser profile is a persistent directory in the agent's box volume (survives container restarts; `box.reset` wipes it, after which grants remain listed and **Re-import** restores them; revoke on a wiped profile succeeds as a no-op). Deleting the agent destroys the box and its volume (live-view/box owns that, with a test there); the plugin additionally revokes best-effort and deletes grant rows.

- `collections`: `chrome_grants` rows `{id, agentId, site, importedAt, cookieCount, daemonMachine}`. Origins and counts only. No values, no names.
- `routes`:
  - `GET /api/chrome/origins`: daemon list (see above), 200 `{machine, profiles, origins}` (`machine` is the connected Mac's display name); 409 `{error:'no_daemon'}` when no daemon is connected; 504 `{error:'timeout'}` after 20 s.
  - `POST /api/chrome/import {agentId, origins}`: the flow above, with a 120 s timeout (the owner may take a while at the Keychain prompt). Validates `origins` are bare eTLD+1 strings (`/^[a-z0-9.-]+$/`, no scheme, no path, ≤ 253 chars). 409 `{error:'no_browser'}` if the box browser is not running (the UI says "Start the Bot's computer first").
  - `GET /api/chrome/grants?agentId=` and `DELETE /api/chrome/grants/:id`.
- **Errors:** every route wraps its body in try/catch and returns only a fixed `{error:<code>}` (`no_daemon`, `no_browser`, `timeout`, `refused`, `failed`; optional `site` and `count`). Daemon and CDP errors are rewrapped and never rethrown, so the global `http.ts` `onError` (which logs the error object) never sees values. Test: a thrown error carrying the sentinel produces no sentinel in logs or the response.
- **Inject:** via the slot's `cdp(agentId)` (`Network.setCookies`, then `Network.getCookies` count check). Cookies are set with their original `secure/httpOnly/sameSite/expires`. If CDP is unreachable the import fails whole; nothing is half-recorded.
- **Revoke:** `Network.deleteCookies` for every cookie whose domain matches the site (list with `Network.getCookies` first, so subdomain cookies set by the Bot later are removed as well), then delete the grant row. If the browser is down, the grant is marked `revoking` and the delete runs on the next browser start, via the plugin's `Browser.onStart` subscription (no core hook is added; a plugin-level subscription keeps core free of chrome code). The UI shows "Will be removed when the Bot's computer starts" for `revoking` rows.
- `onAgentDelete`: best-effort revoke, then delete the agent's grants (the box volume holding the profile is destroyed with the agent by the box/live-view work).
- `purgeSource`: not needed (no sourced content).
- Cookies in memory: held in a local array in the request handler; the array is zeroed (`value = ''`) after injection. They are never put in `ctx`, events, the audit log, or error messages (errors carry the site and count only). Tests assert this.
- Secrets: nothing in `secrets.ts`. The only secret in play is Chrome's Keychain key, which lives in the daemon process for the length of one request.
- Taint/model: the plugin has no tools. It uses the `context()` hook (not `guide`, which is only injected when the turn has one of the plugin's tools) to return one line, "You are signed in to: github.com, notion.so on the browser", built only from grant site names (already validated by the origin regex); it returns nothing when there are no grants (`revoking` rows are omitted). A `box_browser` page it opens is untrusted as usual.

### Desktop UI (Apps → Computer → Chrome logins)

Boathouse simplicity: one list, one button.

- Empty state: "Let the Bot use your Chrome logins on sites you choose." Button **Choose sites…**.
- Picker (modal): search box over `origins` (client-side filter by substring), rows `github.com · 14 cookies · used 2 days ago`, checkboxes, **Import 3 sites**. Sites already granted are shown ticked and labelled "Imported".
- **Warning, always visible in the modal and above the grants list** (not dismissible, not a tooltip):
  > These sites will treat the Bot as you. It can read mail, post, buy and change settings on anything you import. Only choose sites you would let it use. macOS will ask to read "Chrome Safe Storage". That is Chrome's key, and it is how your logins are unlocked. Revoke removes the logins from the Bot's computer.
- During import, the button reads "Waiting for macOS permission…". Failure messages come from the daemon `refused` reason ("Keychain access was denied.") or the server errors above, shown inline.
- Grants list: `site · imported 3 min ago · 14 cookies`, **Re-import**, **Revoke** (confirm: "Remove github.com logins from the Bot's computer?"). Status text for `revoking`.
- The live view (separate spec) shows the box browser; the owner can see the Bot signed in. No extra live-view work.

### Security summary

- Two owner consents per import: the UI click on named sites and the macOS Keychain prompt.
- The daemon returns only requested origins; the server re-checks the response host set against the requested set and drops anything else (test).
- Cookies cross the daemon→server link, which is the existing authenticated bridge (TLS or Tailscale). Not stored server-side, not in SQLite, not in `snapshot.ts`/`outputs.ts`, not in the transcript, not in SSE. The box Chromium profile is the only place they rest; it is already isolated per agent. Deleting the agent deletes them.
- Logs/audit: counts and site names only. Daemon responses carry values, so the plugin routes catch and rewrap everything (see Errors); the global error handler is unchanged. No log-redaction helper is relied on.

## Tests

All `node:test`. No real Chrome, no real Keychain, no network, no CDP.

- **Daemon `chrome.test.ts`** with a fixture `Cookies` sqlite built in a temp dir by the test (schema: `cookies(host_key, name, value, encrypted_value, path, expires_utc, is_secure, is_httponly, samesite)` plus `meta(key,value)`), encrypted by the test with the same PBKDF2/AES-CBC recipe and a fake `keychain()` returning a fixed password:
  - `origins`: groups `.github.com`, `api.github.com`, `github.com` into `github.com` with the right counts; reads no encrypted value and never calls `keychain`.
  - `cookies`: only requested origins are returned; `evil-github.com` and `notgithub.com` do not match `github.com`.
  - Decrypt: v10 round trip; DB version 24 with the host hash stripped; wrong hash is skipped and counted; v11, bad padding, empty value are skipped and counted; plaintext (unencrypted) `value` column is used when `encrypted_value` is empty.
  - Time conversion: session (0), future, already-expired (dropped).
  - Keychain rejection becomes `refused` and nothing else is returned.
  - Limits: 51 origins and >5,000 cookies are refused.
  - The temp copy is deleted on success and on failure; `-wal` is copied when present.
  - Halted daemon refuses both frames; chrome frames skip `decide()` while exec/read/ls/upload still go through it; an unknown frame type is refused.
  - The sqlite runner is injected as a fake in decrypt tests; one test uses real `/usr/bin/sqlite3` (darwin only).
  - Audit/log capture contains no cookie value or name (inject a sentinel value `SENTINEL_COOKIE_VALUE` and grep all captured output).
- **Server `chrome.test.ts`** with a fake bridge (daemon replies) and a fake browser provider plugin whose `cdp` returns a fake CDP client recording calls:
  - Import injects exactly the returned cookies with the right attributes, writes grant rows with origins and counts only, and the DB dump contains no sentinel value.
  - A daemon reply with an extra, unrequested host is dropped.
  - Invalid origins (scheme, path, uppercase, `*`, empty, too many) are 400.
  - `no_daemon` → 409, `no_browser` (fake `cdp()` returns null, or no ready browser provider so `get` throws `SlotError`) → 409, `BridgeTimeoutError` → 504 (distinct from offline), CDP failure → no grant rows.
  - After `box.reset` (fake: profile empty) revoke succeeds as a no-op and Re-import restores.
  - Revoke deletes cookies for the site and its subdomains and removes the row; with the browser down it becomes `revoking` and completes on browser start.
  - `onAgentDelete` clears grants.
  - Sentinel check: logs, SSE events, audit rows, error bodies and the model context (the `context()` output) never contain the sentinel; the context contains the site names.
  - The plugin registers no tools (assert `tools` is empty), so there is no model path.
  - The cleanliness test passes: core files hold no chrome code.
- **Renderer:** component tests for the picker (search filter, tick state, "Imported" rows, warning text present, Import disabled at 0 ticks, error display) using a mocked API.

### Manual / screenshot verification

- [ ] With real Chrome signed in to a test site, open Apps → Computer → Chrome logins. Screenshot the empty state and the picker with the warning visible.
- [ ] Search narrows the list; tick the test site; Import. The macOS Keychain prompt appears; Deny shows the inline error and no grant appears.
- [ ] Allow: the grant row appears with a cookie count. In the live view, open the site in the Bot's browser: already signed in (screenshot).
- [ ] Ask the Bot "which sites are you signed in to?" It names the site and shows no cookie.
- [ ] Revoke: reload the site in the live view; signed out. Grant row gone.
- [ ] Stop the box browser, Revoke, start it: cookies are gone, row cleared.
- [ ] Kill the daemon: picker shows "Your Mac isn't connected."
- [ ] `grep -r` the server data dir, logs and the audit file for a known cookie value: no hits.

## Decided by Claude (owner may override)

- Cookies only, Chrome only, macOS only, `Default` profile unless more exist.
- Import is owner-only: no agent tool at all, even "ask first". The Bot can tell the owner to import.
- Grants are per eTLD+1 (covers subdomains), not per exact host. The picker shows eTLD+1 only, to keep the list short.
- Re-import replaces the cookies for that site; it does not merge.
- No expiry on grants; the cookies expire on their own and the owner can re-import.
- The grant list keeps only site, time and count.
- Cookie transport uses the existing daemon bridge rather than a new channel.

## Depends on

- `2026-10-22-capability-slots-design.md` (implemented): the `browser` slot interface, `ctx.slots.get`, `SlotError`. Live-view still provides the real `box` browser provision (built first, owns box Chromium, CDP and "browser started"); until then the stub provision is `unavailable` and import returns `no_browser`.
- Apps spec (swarm/apps): the Computer detail page; the `parent` field is added here if absent.
- The daemon bridge (`packages/protocol` frames, `packages/daemon/src/executor.ts`, `transport.ts`, server `bridge.ts`) for the two new frames and `timeoutMs`.
- `secrets.ts` is not used here.

## Decisions from the builder check

1. **Live-view first.** It is built first and owns Chromium/CDP/"browser started". Chrome-import codes only against the `browser` slot (fake browser provider plugin in tests); without a ready provider, import returns `no_browser`.
2. **Sqlite in the daemon.** Shell out to `/usr/bin/sqlite3` (injectable runner). No `node:sqlite` (Node 20.16 lacks it), no `better-sqlite3` in the daemon.
3. **Profile.** Persistent profile dir in the agent's box volume; survives container restarts; `box.reset` wipes it (grants stay, Re-import restores, revoke is a no-op); agent delete destroys the volume and the plugin also revokes best-effort and deletes grants.
4. **`machine` param dropped.** The bridge targets `connectedMachine()`; the response names it. Errors: 409 `no_daemon`, 504 `timeout` via a new `BridgeTimeoutError` and optional `timeoutMs` (20 s origins, 120 s import).
5. **Authorization.** Chrome frames bypass `decide()`/`LocalAction` via an explicit executor branch after the `halted` check; consent is the UI click plus the Keychain prompt; no server approval record; unknown frame types are refused.
6. **`parent: 'computer'`.** Added to `PluginManifest`/`PluginManifestDto`/`catalog()` here if swarm/apps has not; chrome merges after swarm/apps; the Computer detail page mounts `ChromeLogins` (own tile until then).
7. **Signed-in line.** Delivered by `context()` from grant site names, not `guide`.
8. **Pending revoke.** Plugin subscribes to the slot's `onStart`; no core hook.

Contradictions fixed: `node:sqlite` option removed; executor `ACTION`/`decide` bypass specified; `UcCapabilities.chrome` and hello/fixtures updates listed; `machine=<id>` and per-machine 409 removed; 20 s timeout mapped by a distinct error; "no context hook" replaced by `context()`; global `onError` left alone and plugin routes rewrap errors; unverified redaction helper dependency removed.

## Left to the builder

- The public-suffix source for eTLD+1 grouping (a small built-in list of common multi-part suffixes such as `co.uk` is enough for v1).
- Exact `CdpClient` plumbing behind the `box` browser provision, which comes from the live-view work.
- Copy edits to the warning, as long as the five points remain: acts as you, can do anything, choose carefully, Keychain prompt explained, revoke removes it.
