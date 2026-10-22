# Share capture

Date: 2026-10-21. Branch: `share-capture` (off `build`).

## Why

Nate wants to send things to Boathouse from anywhere on his Mac, without opening the app: the page he's reading, a selection, a link, a file in Finder.

## Pieces

1. **`capture` server plugin** (`packages/server/src/plugins/capture/`), registered in `BUILTIN`. It adds no tools and no core-file edits.
2. **Browser extension** (`clients/browser-extension/`), Manifest V3, plain JS with no build step. Chrome loads it unpacked. Safari gets it through `xcrun safari-web-extension-converter` (documented, not built here).
3. **macOS Quick Action** (`clients/macos/`): a `boathouse-capture` shell script plus an Automator Quick Action (Services menu and the Finder/Share-adjacent right-click menu). It handles selected text, URLs and files.
4. **iOS note**: a short section in `2026-10-21-ios-app-design.md`.

## Server

### Capture token (separate from device tokens)

- A device token is a full client principal. A capture token can **only** post captures, so a leaked extension token can't read chats or approve anything.
- The plugin stores only the token's SHA-256 in plugin settings. There is one active token. Rotating it revokes the old one.
- Owner-only routes (normal `routes`, so they go through bearer auth, plus `ownerOnly`):
  - `GET /api/capture/status`: returns `{ paired: boolean, createdAt }`.
  - `POST /api/capture/token`: mints a new token and returns `{ token }` once (only the hash is stored).
  - `DELETE /api/capture/token`: revokes it.
- The capture endpoint is a `publicRoutes` entry that authenticates itself:
  - `POST /capture` with `Authorization: Bearer <captureToken>`.
  - Compare hashes with `timingSafeEqual`.
  - Return 401 on a missing or wrong token, or when no token exists.
  - Rate-limit per IP, like the `/pair/complete` limiter.
  - The owner token is **not** accepted here. That keeps the surface single-purpose.
- Why a random local page can't post: it doesn't have the token. CORS stays as it is (no new origins). The extension's service worker uses `host_permissions` and isn't subject to CORS. A browser page can't set `Authorization` cross-origin without a preflight, and the server rejects that preflight.
- Tailscale: `/capture` is reachable through the existing `tailscale serve` exposure. The token is the gate there too.

### Request

JSON, `Content-Type: application/json`, body ≤ 2 MB:

```json
{ "kind": "page" | "selection" | "link" | "text",
  "url": "https://…",
  "title": "…",
  "text": "readable page text or the selection",
  "note": "optional comment from the user",
  "source": "chrome" | "safari" | "macos" | "ios" | string }
```

Or `multipart/form-data` with a `file` field plus the same fields as form fields (`kind` = `file`). This reuses the files plugin's `readUpload`/`prepareStaged` and its size limits.

The server validates input as a trust boundary:
- `kind` must be in the set.
- `url` must parse as http(s) when present.
- Each field gets a length cap (title 300 chars, text ≤ 1 MB after trimming).
- At least one of url/text/file must be present.

Bad input returns 400.

### Where it goes

- **Target Bot:** the plugin setting `targetAgentId`, which defaults to the main/concierge Bot, or the first Bot if there isn't one. Settings picks it with a select.
- **Text kinds:** `createFile(ctx, agentId, name, markdown, 'owner', source, …)` into folder `Captures/`. The file is a markdown note: `# title`, then a line with the URL, kind, source and captured-at, then the note, then the text. The name is a slug of the title plus the date, made unique with `freePath`.
- **Files:** `uploadFile(..., { source, folder: 'Captures' })`.
- Every capture passes a `source` (e.g. `capture:chrome`), so the files index marks it **untrusted**. Retrieval through `ctx_search` finds it and taints the turn. Web text is untrusted content.
- **Inbox:** after saving, call `ctx.inbox.publish` with title `Captured: <title>`, a short summary, and href `chat/<agentId>`. Nate sees it landed.
- **Response:** `201 { ok: true, fileId, path }`.

## Browser extension

- MV3 `manifest.json`:
  - permissions: `activeTab`, `scripting`, `contextMenus`, `storage`.
  - `host_permissions`: `http://localhost:4000/*`, `http://127.0.0.1:4000/*`, plus `optional_host_permissions` `https://*.ts.net/*`, requested when a Tailscale URL is saved.
- **Options page:** server URL (select: `http://localhost:4000` or a custom Tailscale URL field), pairing token field, and a "Test connection" button.
- **Popup:** shows "Send page" and "Send selection", an optional note box, and a status line.
- **Context menus:** "Send page to Boathouse", "Send selection to Boathouse", "Send link to Boathouse".
- **Readable text:** `chrome.scripting.executeScript` on the active tab. It returns `document.title`, the selection and the readable text: `innerText` of `article`, then `main`, then `body`, collapsed whitespace, capped at 1 MB. Readability isn't vendored; add it if extraction quality turns out poor.
- All fetches happen in the service worker. The token lives in `chrome.storage.local`.
- **Safari:** `xcrun safari-web-extension-converter clients/browser-extension --macos-only --app-name "Boathouse Capture"`, then build and run it once in Xcode (signing to run locally). After that, enable it in Safari › Settings › Extensions (with "Allow unsigned extensions" in Develop if needed). The code uses only APIs Safari supports.

## macOS Quick Action

- `clients/macos/boathouse-capture`: a POSIX sh plus `curl` script. It reads the URL and token from `~/.boathouse-capture` (two lines: `BOATHOUSE_URL=`, `BOATHOUSE_CAPTURE_TOKEN=`, file mode 600).
  - With file args, it posts each file as multipart.
  - With stdin, it posts text, with `kind=link` when the text is a single URL.
- `clients/macos/install.sh`:
  - Copies the script to `~/.local/bin`.
  - Writes the config file, prompting for the token.
  - Generates two Automator Quick Actions in `~/Library/Services/`: "Send to Boathouse" for text, and "Send Files to Boathouse" for files and folders in Finder. Each workflow is a "Run Shell Script" action calling the script.
  - Shows a notification on success through `osascript`.
- A real Share-sheet extension (app extension) needs an Xcode app target and signing. Deferred, and the Quick Action covers the same need.

## Desktop

Settings › Devices gets a "Browser & Mac capture" section:
- Status (paired or not).
- "Create token" or "Rotate", which shows the token once with a Copy button.
- Revoke.
- Target Bot select.
- One-line install hints pointing at `clients/README.md`.

## Tests

`packages/server/src/plugins/capture/capture.test.ts` (node:test over a real `serve`, like `devices.test.ts`):
- 401 without a token, with a wrong token, and with the owner token.
- 201 with a page capture. The file exists under `Captures/` with the text, and `source` is set (untrusted). An inbox item is published.
- A link capture with only a URL.
- 400 on a bad kind, a non-http URL, or an empty payload.
- A multipart file upload.
- Rotating revokes the old token. The token routes are owner-only.
- Update the public-route pin list in `devices.test.ts`.

## Out of scope

- A native Share extension, a Safari App Store build, and Readability extraction.
- Auto-summarizing captures, and choosing a Bot per capture from the extension (the setting picks one target).
