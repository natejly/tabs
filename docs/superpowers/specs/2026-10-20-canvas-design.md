# Canvases, the side panel and the Library

Status: design, approved direction 2026-10-20. Builds on `docs/V3.md` §D (Docs) and §P (plugins).

## Why

The owner wants the agent to make **live HTML canvases** (interactive pages: charts, small tools, maps, mockups) and
**markdown docs**, see them open beside the chat the moment they're mentioned, and find them all again later in one
place. Today the agent can only `write_document` (markdown or static html); html renders in a script-less iframe on
the Library page, and nothing opens next to the chat.

Success: the owner asks "make me a chart of my spending", the canvas slides open next to the chat while the agent
works, the owner can poke at it, ask for a change, watch it update in place, and find it next week in the Library.

## Goals

- A live HTML canvas the agent creates and edits in small steps, rendered with scripts on, able to load libraries
  from public CDNs (owner decision: allow CDN libraries).
- A side panel next to the chat that opens any doc or canvas: automatically when the agent creates/edits one in the
  current turn, and on click from any chat card.
- A Library listing every doc and canvas, filterable, opening into the same viewer.
- Version history for canvases with one-click restore.

## Non-goals (this round)

- The full V3 §D doc upgrade (CodeMirror editor, suggestion hunks, comments). Markdown docs keep today's model and
  get the side panel and Library for free; §D lands later on the same panel.
- Canvases talking to the agent or app at runtime (no `window.claude`-style bridge, no tool calls from a canvas).
- Sharing/publishing canvases outside the app. Export is "save .html".
- Freeform whiteboards.

## Anti-goals (a failure even if it works)

- A canvas that can reach the app, the server token, the owner's files, or other canvases.
- A canvas that can send data anywhere except fetch scripts/styles/fonts from the allowlisted CDNs.
- The panel stealing focus or yanking the owner away from what they're reading mid-turn.
- Rewriting whole canvases on every small change (slow, expensive, loses the owner's place).

## Where things live (core vs plugin)

- **Core (desktop shell + protocol):** the side panel ("viewer pane"), the Library page, the chat card, and a generic
  "artifact reference" transcript entry. Core knows how to *show* a doc or canvas, not how to make one.
- **Plugin `canvas` (server):** canvas storage, versions and the agent tools. Default enabled.
- **Plugin `docs` (server):** unchanged tools for now (`write_document`); its markdown/html documents appear in the
  same panel and Library.

## Data model (server)

New collection `canvases` (db.ts `Coll` pattern), one row per canvas:

```ts
interface Canvas {
  id: string; agentId: string; title: string
  version: number            // starts at 1, +1 per successful create/edit
  html: string               // current full document, ≤ 1 MB
  createdAt: number; updatedAt: number
  source?: string            // first untrusted source of the turn that last wrote it (P6 purge, same as documents)
}
```

History: collection `canvas_versions` `{canvasId, version, html, createdAt, author: 'agent' | 'owner'}`; keep the last
50 per canvas. Restore = write the old html as a new version (history is never rewritten).

Existing `documents` with `format: 'html'` stay documents (no migration); the agent is told to use canvases for
anything interactive from now on.

## Agent tools (plugin `canvas`)

- `canvas_create {title, html}` → `{id, version}`. Adds a transcript entry `{kind: 'artifact', type: 'canvas', id, title}`.
- `canvas_edit {id, baseVersion, ops}` where `ops` is ≤ 50 of:
  `str_replace {old, new}` (old must match exactly once) | `set_title {title}` | `replace_all {html}`.
  Stale `baseVersion`: still apply if every `str_replace` matches uniquely in the current html (rebase), otherwise
  reject with the current version number and html. Any failing op rejects the whole call (atomic).
  Each successful edit adds a transcript entry `{kind: 'artifact', type: 'canvas', id, title, version}`.
- `canvas_read {id}` → `{version, html}`.
- `canvas_list {}` → id, title, version, updatedAt for this Bot.
- `canvas_export_pdf {id}` → prints the canvas (sections forced open in export mode, saved state read-only, light print stylesheet) in a local Chromium over CDP and saves `<title>.pdf` into the Bot's files; the owner's "Export as PDF" calls `POST /api/canvases/:id/export-pdf`, same code (`plugins/canvas/pdf.ts`).

The prompt guidance (in the plugin's prompt snippet) tells the agent: build one self-contained html file; load
libraries only from cdnjs.cloudflare.com, cdn.jsdelivr.net, unpkg.com with pinned exact versions; use `canvas_edit`
with `str_replace` for changes; no network calls for data (embed the data in the page).

Canvas html is untrusted data when read back (same taint rules as documents).

## Rendering and isolation (desktop)

- Main process registers a privileged custom scheme `canvas:` (`protocol.handle`). `canvas://<id>/<version>` fetches the
  html from the server (main already holds the token) and serves it with response headers:
  - `Content-Security-Policy: default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' https://cdnjs.cloudflare.com https://cdn.jsdelivr.net https://unpkg.com; style-src 'unsafe-inline' https://cdnjs.cloudflare.com https://cdn.jsdelivr.net https://unpkg.com https://fonts.googleapis.com; font-src https://fonts.gstatic.com https://cdn.jsdelivr.net https://cdnjs.cloudflare.com data:; img-src data: blob:; media-src data: blob:; connect-src 'none'; form-action 'none'; frame-src 'none'; base-uri 'none'`
  - Ids sanitized; anything else 404s.
- The renderer shows it in `<iframe sandbox="allow-scripts allow-downloads" src="canvas://…">` (no
  `allow-same-origin`: opaque origin, no storage, no access to the parent). Renderer CSP gets `frame-src canvas:`.
- The canvas webContents can't navigate or open windows: main's `will-navigate` / `setWindowOpenHandler` deny for
  `canvas:` frames; links with `target=_blank` open in the system browser only after the existing external-link rule.
- Known residual risk, accepted: a script loaded from a CDN runs inside the sandbox; with `connect-src 'none'` and no
  img/frame/form egress, it has no channel out beyond requesting other CDN URLs.

## Side panel (desktop core)

- A third column to the right of the chat, resizable (drag handle, width remembered per window), closable, with tabs
  when more than one item is open (max 5; oldest closes).
- Header: title, kind badge (Canvas / Doc), version, and buttons: Reload, History, View source, Save .html (canvas) /
  Copy (doc), Open in Library, Close.
- **Auto-open:** when an `artifact` entry arrives for the chat that's on screen, open (or focus) that item, but only if
  the owner hasn't closed the panel during this turn. Never moves keyboard focus.
- **Live update:** an edit to an open canvas reloads its frame to the new version. Scroll position isn't preserved in
  v1 (canvases are opaque-origin; acceptable).
- **Click to open:** every artifact card in the transcript, past or present, opens its item in the panel.
- The existing Bot right pane (box, tasks, memories) stays; the viewer pane replaces it while something is open and
  gives it back on close.
- **View source:** read-only code view of the current html (plain `<pre>`; CodeMirror comes with §D).
- **History:** list of versions with time and author; Restore makes a new version.
- Markdown docs render with the existing `Markdown` component; html documents keep today's script-less frame.

## Chat card (desktop core)

Transcript entry `{kind: 'artifact', type: 'canvas' | 'doc', id, title, version?}` renders a compact card: kind icon,
title, "v3 · just now", Open button. The old `{kind: 'document'}` entry keeps rendering as-is and also opens in the
panel.

## Library (desktop core)

- The existing Library page lists docs and canvases together: title, kind, Bot avatar, updated time.
- Filters: kind (All / Canvases / Docs), Bot, search by title. Sorted by last updated.
- Selecting an item opens the same viewer component full-width on the page (not the side panel); "Open beside chat"
  jumps to that Bot's chat with the panel open.
- Delete (with an in-app confirm) removes the canvas and its history.

## Server API

`GET /api/canvases?agentId=` (list), `GET /api/canvases/:id` (current), `GET /api/canvases/:id/versions`,
`GET /api/canvases/:id/versions/:v`, `POST /api/canvases/:id/restore {version}`, `DELETE /api/canvases/:id`.
Events over the existing SSE hub: `canvas.updated {id, version}` and `canvas.deleted {id}`.

## Tests

Server (`node:test`): create/edit/read; str_replace unique-match rules; atomic failure; stale baseVersion rebase vs
reject; history cap 50; restore; P6 purge removes canvases with that source; size and op caps.
Desktop: the canvas scheme handler rejects bad ids and sets the CSP header (unit-test the header builder and id check).

## Build order

1. Server `canvas` plugin + API + events + tests.
2. Desktop `canvas:` scheme + sandboxed frame.
3. Viewer pane (side panel) + artifact chat card + auto-open.
4. Library page update.

## Decided by Claude (owner may override)

- CDN allowlist = cdnjs, jsdelivr, unpkg, Google Fonts; no other network.
- Canvases are per Bot (like documents), visible to the owner across Bots in the Library.
- 50-version history, 1 MB cap, 5 open tabs.
- Viewer pane temporarily replaces the Bot right pane rather than adding a fourth column.

## Decisions from the builder check (Claude's calls)

- **Plugin shape:** no new manifest hooks. Like `docs` today, routes go in `http.ts`, collections in `db.ts` `COLLS`,
  types in protocol, and prompt guidance in `prompt.ts` shown only when the turn has the canvas tools. The `canvas`
  plugin carries the tools plus `purge` (deletes canvases and versions with that `source`). Turning the plugin off
  for a Bot removes its tools and guidance; existing canvases stay in the Library and panel.
- **Events:** one new SSE channel `canvas` with payload `{type: 'updated', id, version} | {type: 'deleted', id}`,
  added to `SSE_CHANNELS` and consumed by main `events.ts` and `useEvents` like the others.
- **Turn boundary for auto-open:** a turn runs from an owner message to the next owner message. Closing the panel
  sets a per-chat "don't auto-open" flag that clears on the next owner message. Library "Open beside chat" sets a
  pending-open item in app context (`context.tsx`) that the chat consumes on mount.
- **Scheme:** register `canvas` with `protocol.registerSchemesAsPrivileged` (standard, secure, supportFetchAPI)
  before app ready. URL is `canvas://c/<id>/<version>` (fixed host `c`). Deny sub-frame navigation with
  `will-frame-navigate` and window opens with `setWindowOpenHandler`; both allow nothing except the frame's own
  `canvas://` URL. The renderer CSP adds `frame-src canvas:`.
- **Taint:** `canvas_read` taints the turn only when that canvas has a `source` (it was written in a tainted turn).
  Reading your own clean canvas doesn't force approvals.
- **Deleting a Bot** deletes its canvases and versions.
- **Residual exfiltration via CDN URL paths** (a script can encode data into a jsdelivr/unpkg/fonts request) is
  accepted as part of "allow CDN libraries". Revisit with a pinned local library cache if canvases ever hold data
  from tainted turns at scale.
- **WebRTC egress accepted (owner, 2026-10-20):** `connect-src` does not cover `RTCPeerConnection`, so a canvas script can reach an attacker-chosen TURN/STUN server. Accepted for v1 (single owner, canvases come from the owner's own agents). Fix later by forcing WebRTC through a dead proxy (`setWebRTCIPHandlingPolicy('disable_non_proxied_udp')` + session proxy with a bypass list for the CDN hosts, localhost and the configured server).

## Left to the builder

Component structure, icons, exact styling (follow existing `styles.css` tokens), SSE wiring details, how main fetches
canvas html from the server (reuse the existing main→server client).
