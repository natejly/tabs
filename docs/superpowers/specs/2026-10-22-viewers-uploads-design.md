# Rich viewers and file uploads

Status: design, 2026-10-22, revised after the builder check.

Size: large. About 25-35 files and 3-4k lines. Server uploads module (extract, limits, magic-byte and zip checks, worker, blob store, routes, grid), files-plugin changes, a `loop.ts`/`types.ts` hook and protocol changes. Desktop: Composer rewrite, 4 viewers, Viewer refactor, Markdown KaTeX/Mermaid, CSP, BotFiles and the screenshot hook. About 9 new heavy dependencies plus fixtures and tests. Roughly 6-8 Sonnet tasks (server core, server routes/hook, composer, viewers, markdown, tests/smoke); the `loop.ts`/providers integration is the highest-risk piece.

Base: build on the integration branch after `swarm/files` and `swarm/providers` have merged (see Decisions from the builder check, ruling 3). Do not start on plain `build`. Builds on the Bot files design (`2026-10-21-files-and-crew-design.md`, branch `swarm/files`) and the canvas design. Owner-approved direction: PDFs, Office files and images go in; PDFs, spreadsheets, Mermaid, math and images render out.

## Why

Boathouse renders markdown, PDF, xlsx, Mermaid and an HTML preview. Claude Desktop reads PDFs. Today the composer takes images only, Bot files take text only (the files spec lists "PDF and DOCX import" as a non-goal), and the Viewer shows only markdown and sandboxed HTML. The owner can't drop in a contract, a spreadsheet or a diagram and expect the Bot to understand and show it.

Success looks like this:

- Drag a PDF into the composer. The model reads it natively, and the chat shows a chip that opens it.
- Drop a PDF, DOCX or XLSX on a Bot's Files. The Bot can search, read and quote it, whichever model it runs on.
- The Viewer shows PDFs, sheets, Mermaid blocks, math and images without the owner picking a mode.

## Goals

1. **Uploads** accept PDF, DOCX, XLSX/XLS, CSV, images (png, jpeg, gif, webp) and text (md, txt, json) in the composer, on Bot Files, and by drag-and-drop on either.
2. **Extraction on the server**, one pure function per format, so the model and search see text even when the original is binary.
3. **Native PDF to Claude.** For the turn it is attached, a PDF goes to Anthropic models as a `document` block (with its text kept as the fallback for other providers).
4. **Viewers**, lazy-loaded and bundled: PDF (pdf.js), spreadsheet (grid with sheet tabs), image, Mermaid and KaTeX inside markdown. HTML keeps the existing sandboxed `canvas:` preview, unchanged.
5. **Originals are kept.** The Bot file stores the original bytes plus the extracted text, and the Viewer shows the original.

## Non-goals

- OCR of scanned PDFs or images (a PDF with no text layer still goes to Claude natively; other providers get "no extractable text").
- Editing PDFs, DOCX or XLSX. Binary files are read-only (rename, delete and Download only). Text kinds keep the existing Edit toggle.
- Formulas, charts, macros or styles in spreadsheets. Values only.
- Legacy `.doc`, `.ppt`, `.pptx`, `.pages`, `.numbers`. A clear error names the supported types.
- Embedding or vector search. Search is plain substring over extracted text, as for text files.
- PDF annotation, form filling, text selection sync with the agent.
- Audio and video uploads.

## Anti-goals

- A CDN, remote font or remote worker in the renderer. Everything is bundled and passes the existing CSP.
- Uploaded content executing: no scripts from Mermaid output, spreadsheets, DOCX or PDF run in the app origin.
- A big file freezing the UI or the server loop (extraction off the hot path, hard caps, lazy viewers).
- File bytes in logs, audit entries or the prompt cache key. Extracted text from an upload is owner-provided, but see Security for tainting.
- A parser crash taking down the server. Extraction runs behind a timeout and a try/catch and returns a typed error.

## Shape

### Protocol (`packages/protocol/src/index.ts`)

```ts
export type UploadKind = 'pdf' | 'docx' | 'xlsx' | 'csv' | 'image' | 'text'
export interface AttachmentRef { id: string; name: string; kind: UploadKind; size: number; pages?: number }  // id = attachments row id (random uuid)
```

There is one wire type. No `AttachmentInput` and no base64 in prompts.

- `SendPromptRequest` gains `attachments?: string[]` (attachment ids from `POST /api/attachments`, max 10, non-image files). The server resolves ids to `AttachmentRef`s and rejects unknown, foreign-agent or already-sent ids with 400. Images keep going through `images` unchanged, so existing sessions and tests are untouched. The zod schema in `http.ts` (beside the `images` one) validates it.
- The `user_message` transcript entry gains `attachments?: AttachmentRef[]` (no bytes), filled from the resolved ids.
- `loop.ts` `QueuedMsg` carries `attachments` and the coalescing merge (where `images` are concatenated) concatenates attachment ids too. Messages are not coalesced if the merged total would exceed 10 attachments.
- `BotFile.kind` widens from `md|txt|csv|json` to add `pdf|docx|xlsx|image`. Binary kinds carry `mediaType`, `blobId`, `size`, `pages?`, `sheets?: string[]` beside `text` (the extracted text, <= 1 MB).

### Limits (one table, `packages/server/src/uploads/limits.ts`)

| Kind | Max bytes | Other |
|---|---|---|
| pdf | 32 MB (Anthropic's native cap) | 100 pages sent natively; more are text-only past page 100 |
| docx | 10 MB | |
| xlsx/xls | 10 MB | 20 sheets, 50k rows, 100 columns per sheet extracted |
| csv | 5 MB | |
| image | 5 MB, 8000 px side (existing `checkImage`) | |
| text | 1 MB (existing) | |

- Extracted text is capped at 1 MB per file, truncated with `\n[truncated at 1 MB]`.
- Per request: 10 attachments, 40 MB total. Upload routes get Hono's `bodyLimit` middleware (`hono/body-limit`) at 40 MB; this is new infrastructure, nothing sets a body limit or parses multipart today. Bot files stay at 50 files per Bot; a total blob budget of 200 MB per Bot, counting blobs referenced by that Bot's file rows and attachment rows.
- Type is decided by magic bytes first (`%PDF-`, `PK\x03\x04` + inner path for docx/xlsx, PNG/JPEG/GIF/WEBP signatures), then extension. A mismatch is a 400 "That file isn't a real <ext>".

### Server: `uploads` module and plugin hooks

A small module `packages/server/src/uploads/` of pure functions, plus a `files`-plugin extension. Core knows nothing about formats.

```ts
// extract.ts. No I/O besides the buffer in.
extract(kind: UploadKind, bytes: Buffer): Promise<{ text: string; pages?: number; sheets?: string[]; warnings: string[] }>
```

- **pdf**: `unpdf` (a small serverless build of pdf.js, no native deps). Text per page, joined as `\n\n--- page N ---\n\n`. Page count from the same parse.
- **docx**: `mammoth.extractRawText`. Tables come out as tab-separated lines. Images are dropped.
- **xlsx/xls**: SheetJS (the `xlsx` npm package is stale and has high-severity CVEs; use SheetJS 0.20.3 from its official tarball, committed under `packages/server/vendor/` and referenced as a `file:` dependency so installs are offline and reproducible; ruling 9). Each sheet becomes `## <sheet name>` plus a markdown table of the first 200 rows, then `…N more rows`. The full grid is read by the viewer from the original, not from the text.
- **csv**: kept as text (existing `csv` kind), no parse.
- **image**: no text. Stored with dimensions.
- All extractors run with a 15 s timeout, parsed in a `worker_threads` worker so a hostile file can't block the event loop; reject on timeout. The server only runs via `tsx src/main.ts`, so the worker entry is `extract.worker.ts` started with `execArgv: ['--import', 'tsx']`. A test spawns the real worker once to prove it loads under tsx. If a build step is ever added, the worker entry must be built with it.
- **Zip bombs**: before handing docx/xlsx to a parser, check the central directory: total uncompressed size ≤ 100 MB and ≤ 2000 entries, else 400.

**Blob store.** Original bytes go in `<dataDir>/blobs/<sha256>` (content-addressed, so a re-upload is free). There is no `blobs` table. Blobs are referenced from `files.blobId` and from a new `attachments` table (below); a blob is deleted when no row references it. `sweepBlobs(agentId?)` scans `files` and `attachments` rows (version rows carry text only, so they hold no blob refs) and runs on file delete, attachment delete, session delete, `onAgentDelete`, server start and hourly.

**Attachments table** (owned by the `files` plugin): `attachments(id, agentId, blobId, name, kind, size, pages, text, createdAt, sentAt NULL, sessionId NULL)`. Blobs are agent-scoped through these rows. Unsent rows (`sentAt` null) older than 24 h are deleted by the hourly sweep, so a removed chip leaks nothing for more than a day, and `DELETE /api/attachments/:id` removes it at once (the composer calls it when a chip is removed). Sending a prompt sets `sentAt` and `sessionId`; deleting a session deletes its attachment rows and then sweeps. Unsent rows count toward the 200 MB budget, so upload is refused with 413 "This Bot's file space is full" when over. The route `GET /api/blobs/:id?name=` streams it with `Content-Disposition: inline`, `X-Content-Type-Options: nosniff`, and `Content-Security-Policy: sandbox` so a direct open can't run anything.

**Routes** (all on the `files` plugin, `routes` hook):

- `POST /api/files/upload` multipart `{agentId, file}`. Detects kind, extracts, stores blob + file row. Returns the file meta. Replaces the JSON `POST /api/files` for the renderer; the JSON route stays for text only (its "Only text files" message is updated to name all supported types, and `kindOf`/`BAD_TYPE` in `files/tools.ts` is replaced by the shared `detectKind` from `uploads/`). Re-uploading a name that exists replaces the row (new `blobId`, new text); the old blob is swept if unreferenced.
- `POST /api/attachments` multipart `{agentId, file}` (composer). Validates, extracts, stores the blob and an `attachments` row, returns `AttachmentRef`. The composer then sends `attachments: [id, ...]` in the prompt rather than megabytes of JSON.
- `DELETE /api/attachments/:id` (unsent only).
- Multipart is read with `c.req.parseBody()` after `bodyLimit`; the file is held in memory (<= 32 MB) and uploads are processed one at a time per server (a simple in-process mutex) to bound memory. The renderer's `api.ts` upload helper sends `FormData` with the same auth header as other calls and must NOT set `Content-Type` (the browser adds the boundary). Verify it through the remote/Tailscale path (plain HTTP proxy; SSE is unaffected).
- `GET /api/files/:id/blob` redirects to `/api/blobs/:blobId`. `GET /api/files/:id/grid?sheet=` (also `GET /api/attachments/:id/grid`) returns `{sheets: string[], rows: string[][]}` for a spreadsheet (capped as above, values as strings), parsed in the same worker.

**Prompt assembly (`loop.ts`, `safeTurn`).** Today `safeTurn` builds `content` (text + image blocks) and immediately `ctx.msgs.append`s it, so whatever is built is persisted. Add one generic step through a new manifest hook so core stays format-free, and make it return two variants:

```ts
// plugins/types.ts (optional hook, additive)
attachments?(ctx, refs: AttachmentRef[], caps: { documents: boolean }): Promise<{ native: ContentBlock[]; history: ContentBlock[] }>
```

- `caps.documents` is a new boolean on the providers `Caps` struct (`swarm/providers`): true for Anthropic models, false elsewhere. There is no `ModelInfo`. The hook gets a capability flag, not a provider id.
- `safeTurn` calls the hook once, then (a) sends the model request for this turn with the user message built from `native`, and (b) appends the user message to `ctx.msgs` built from `history`. A `document` block therefore never reaches history, `ctx.msgs.append`, the transcript or later turns. Within the turn (tool-loop steps) the native variant is reused so the turn stays cache-stable. Implementation seam: the turn's request messages are `[...history, nativeUserMsg]` while the store gets `historyUserMsg`.
- Provider `parts()` (`wire.ts`/`openai.ts`/`fireworks.ts`) is unchanged and never sees a `document` block: `native` contains one only when `caps.documents` is true, and the Anthropic wire path passes raw content blocks through. A test asserts the non-document path emits only text/image parts.
- Before `swarm/providers` lands, `caps.documents` is true when the agent's model id starts with `claude`. After, it comes from `Caps`.

The `files` plugin implements the hook:

- `caps.documents` + pdf (<= 100 pages): `native` = `{type:'document', source:{type:'base64', media_type:'application/pdf', data}, title: name}`; `history` = the text block below. For a pdf with no text layer, `history` says "(no extractable text)".
- Anything else (docx, xlsx, no document cap, pdf over 100 pages): both variants are the text block `Attached file "<name>" (<kind>, <pages|sheets>):\n<extracted text, capped at 60k chars>` with a tail pointer to `file_read` for the rest (and, for the over-cap pdf, a one-line note).
- Images keep the existing path.
- Later turns therefore carry only the extracted text, which keeps them cheap and cache-stable. (Re-attach by `file_read`.)

**Bot files and versions.** `versioned<BotFile>` is text-only (`body:'text'`, `maxBody` 1 MB) and is used for text kinds only. Binary kinds bypass it: the file row stores `text` (extracted) plus `blobId`, and has no version rows and no History/Restore UI (the Viewer hides them for binary kinds). A re-upload replaces the row. This keeps history from ever restoring extracted text over a binary. Files uploaded to a Bot's Files are indexed and listed like text files (`name · size · vN`), with the extracted text as the body that `file_read` and search use. Inlining into context follows the files spec rule (≤ 20k tokens total, smallest first). Binary files are read-only: `file_edit` on one returns "Binary files are read-only; create a text file instead." `file_create` is unchanged. A composer attachment can be saved to a Bot with one click ("Add to Files"), calling `POST /api/files/upload`-equivalent `POST /api/attachments/:id/save` (re-points the blob to a new file row; no re-upload).

**Agent tools.** No new tools. `file_read` returns extracted text for binary kinds (with `from`/`to` line ranges). `file_list` shows the kind and pages/sheets. One small addition to `file_read` output for sheets: the markdown table is the readable form; for exact cell values the agent is told in `FILES_GUIDE` to use `code` on the file in its box if it needs formulas or more than the cap (no new tool).

### Desktop

**Composer (`Composer.tsx`).** Paste, drag-drop and a paperclip button. The `accept` list comes from one shared constant. Each attachment shows a chip with an icon, name, size and a remove button; images keep thumbnails. Oversize or unsupported files show an inline error under the chips and are never silently dropped. Upload starts on add (`POST /api/attachments`), the chip shows progress, and Send is held until all chips are done. Image behaviour is unchanged.

**Chat entries.** A `user_message` with `attachments` renders chips; clicking one opens it in the side panel Viewer (`PanelItem` in `lib/panel.ts` widens from `{type:'canvas'|'doc'; id; title; version?}` to `type: 'canvas'|'doc'|'file'|'attachment'`).

**Bot Files (`BotFiles.tsx`, from `swarm/files`).** The upload button and drop zone call `POST /api/files/upload`. Rows show a kind icon. Errors from the server (the exact messages above) surface as a toast.

**Viewer (`Viewer.tsx`).** This is a real refactor, not a thin switch: today it is built around canvas/doc fetches (`api.canvas`/`api.document`), versions and history modes. Move that existing behaviour unchanged into `components/viewers/DocCanvasView.tsx`, and make `Viewer` switch on `PanelItem.type` then `kind`. Each viewer in its own file under `components/viewers/` and loaded with `React.lazy` + `Suspense` (skeleton text "Loading viewer…"), so the first paint cost is zero:

| Kind | Component | Library |
|---|---|---|
| pdf | `PdfView` | `pdfjs-dist` |
| xlsx/xls/csv | `SheetView` | server `/grid` + plain React |
| image | `ImageView` | `<img>` |
| md/txt/json | existing | |
| html canvas | existing sandboxed `canvas:` iframe | |

- **PdfView.** Renders pages to `<canvas>` lazily with an `IntersectionObserver` (only visible pages ± 1), with page N of M, zoom (fit width, 100%, 150%), and in-document find over the extracted text (plain substring, scrolls to the page). The worker is bundled: `import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'`. The bytes come from `fetch('/api/blobs/<id>')` as an `ArrayBuffer`, never a URL handed to pdf.js (so it never fetches anything itself). `isEvalSupported: false`, `enableScripting: false`, no annotation layer links followed.
- **SheetView.** A virtualized table (fixed row height, render only visible rows; no virtualization library, ~40 lines), sheet tabs along the bottom, a sticky header row and row-number gutter, and monospace right-aligned numbers. Read-only. A banner "Showing first 50,000 rows" when capped.
- **ImageView.** Fit-to-pane with click to toggle 100%, plus Download.
- Every viewer has **Download** (original bytes via the blob route) and **Open externally** is not offered (no `shell.openPath` on untrusted types).

**Markdown (`Markdown.tsx`).**

- **KaTeX.** Add `remark-math` + `rehype-katex` to the existing `react-markdown` pipeline. `trust: false`, `strict: 'ignore'`, `throwOnError: false` (bad math shows as raw source, never an error screen). Import `katex/dist/katex.min.css` and bundle the fonts (Vite handles the `url()` assets; allowed by `font-src 'self'`, add it explicitly to `pageCsp`, see Security). Loaded lazily: the plugins are only imported when the text contains `$`, `\(`, or `\[`.
- **Mermaid.** A fenced block with language `mermaid` renders via a `MermaidBlock` component using `mermaid` (dynamic `import()` on first use). `securityLevel: 'strict'`, `startOnLoad: false`, `theme` follows light/dark. The resulting SVG string is turned into a `Blob` URL and shown in an `<img>`, so no markup from the diagram is ever inserted into the DOM and no script or `foreignObject` can run. A "Source / Diagram" toggle and Copy source are included. On a parse error the block falls back to the code block with a one-line red error under it. Rendering is debounced 300 ms while streaming and skipped until the fence closes.
- Copy and "Open in Viewer" on a Mermaid block opens the SVG larger in the side panel.

**Library.** Files list shows the new kinds with the same "File" kind label and a small type chip. No new section.

### Security

- **CSP** (`packages/desktop/src/main/remote.ts` `pageCsp`): add `worker-src 'self' blob:` (pdf.js and mermaid workers), `font-src 'self'` (KaTeX), keep `script-src 'self'` with no `unsafe-eval`. pdf.js is configured with `isEvalSupported:false` so it needs no eval; Mermaid at `securityLevel:'strict'` is expected to run under `script-src 'self'` with no eval; inline styles are covered by the existing `style-src 'unsafe-inline'`. The smoke test is the check; the sandboxed `canvas:`-iframe fallback is built only if that test shows a violation (never loosen the CSP instead). Because Mermaid is shown as an `<img>` of an SVG, CSS variables don't theme it: pass concrete colors from the current theme through Mermaid's `themeVariables` and re-render on theme change. `packages/desktop/src/main/main.test.ts` pins exact `pageCsp` substrings and must be updated with the new directives. The `index.html` meta backstop only tightens, so it gets the same additions or stays as is.
- **Parsing untrusted files.** Server-side extraction runs in a worker thread with a timeout, a magic-byte check, zip-bomb limits and a memory cap (`resourceLimits: { maxOldGenerationSizeMb: 512 }`). Client-side pdf.js runs in its own worker.
- **Tainting.** Extracted text from a file the owner uploads is owner-provided, not untrusted (same as Bot files). But a file whose bytes came from the web or an email (saved by the agent via `code` or a plugin, `source` set) keeps `source`, and `file_read` of it taints the turn, exactly as the files spec says. Prompt-injection text inside a PDF is therefore not specially trusted when it arrived via a tainted source.
- **No active content.** Blobs are served with `nosniff` and `sandbox`. The renderer never injects file-derived HTML: PDF goes to canvas, sheets are React text nodes, Mermaid is `<img>` of a blob URL, DOCX is text only (no HTML conversion), KaTeX has `trust:false`.
- **Secrets and logs.** Audit entries for uploads record `{name, kind, size, sha256}` only, never bytes or text. Original file names are escaped when shown and sanitized (`/`, `..`, control chars removed, 200 chars) when stored.
- **Outbound.** Nothing here sends data anywhere new. PDFs go to the model provider already chosen for the turn (the native `document` block goes only to Anthropic models; other providers get the extracted text).
- **Dependencies.** All pinned to exact versions in `package.json` (no `^`): `pdfjs-dist` (renderer), `unpdf` (server), `mammoth` (server), the SheetJS package (server), `mermaid`, `katex`, `rehype-katex`, `remark-math` (renderer). Heavy ones are dynamic-imported. The builder records the chosen versions and each package's license in the PR description; `pnpm audit --prod` must show no high-severity findings introduced by these packages (pre-existing findings are listed in the PR, not fixed here). If a package can't meet that, drop it (xls support first) rather than accept it.

## Tests

`node:test`, terse, no real network or OS side effects. Fixtures live in `packages/server/src/uploads/fixtures/`, all tiny (< 50 KB) and generated by a committed script `make-fixtures.ts` (so nothing opaque is checked in): `hello.pdf` (2 pages, known text), `scanned.pdf` (no text layer), `encrypted.pdf`, `memo.docx` (heading, paragraph, 2-row table), `book.xlsx` (2 sheets, one with 300 rows, one with a formula), `big-sheet.xlsx` (stand-in for the row cap, generated at test time), `plain.csv`, `fake.pdf` (a PNG renamed), `bomb.docx` (high-ratio zip), `pixel.png`.

Test layout: the server test script is `tsx --test src/*.test.ts`, which never reaches subdirectories. Change it to `tsx --test src/*.test.ts src/*/*.test.ts` (no globstar; the shell may not expand `**`) so `src/uploads/*.test.ts` runs. Desktop tests (`src/test/*.test.ts`) already run.

Server:

- `extract`: pdf returns both pages' text and `pages: 2`; scanned pdf returns empty text with a warning, not an error; encrypted pdf returns a typed error "password-protected"; docx returns the heading, paragraph and tab-separated table; xlsx returns both sheet headings, a markdown table of 200 rows plus the "more rows" line, and the formula's cached value; row, column and sheet caps hold.
- Type detection: magic bytes beat extension; `fake.pdf` is rejected with the "isn't a real" message; unsupported types (`.pptx`, `.exe`) give the supported-types message.
- Limits: each cap in the table is enforced at its boundary (just under accepted, just over rejected with the exact message); the per-request total; the zip-bomb check; the extraction timeout (with an injected slow parser).
- Attachments: unsent rows older than 24 h are swept; `DELETE` frees the blob; a sent attachment survives the sweep; session delete sweeps its blobs; an unknown or foreign-agent id on send is 400; the 200 MB budget counts unsent rows; a re-upload of a file name replaces the row and sweeps the old blob; binary files have no version rows.
- Multipart: `bodyLimit` rejects > 40 MB with 413; a normal upload parses; missing auth is 401.
- Blob store: content addressing dedupes, delete sweeps only unreferenced blobs, `onAgentDelete` removes a Bot's blobs, filename sanitization, route headers (`nosniff`, `sandbox`).
- `attachments` hook with a fake model: Anthropic + pdf yields a `document` block with the right media type and base64; non-Anthropic yields the text block; pdf over 100 pages falls back to text; docx always text; the native block is absent from `ctx.msgs`/the transcript and from the next turn's request; two queued messages with attachments coalesce into one with both ids, and are not coalesced past 10; `parts()` never receives a `document` block.
- Files: uploading a PDF creates a file with `kind:'pdf'`, extracted text is found by file search, `file_read` honors `from`/`to`, `file_edit` on a binary kind returns the read-only error, files count toward the 50-file and 200 MB caps.
- Taint: a binary file with `source` set taints on `file_read`; an owner upload does not.
- `/grid` returns capped rows and the sheet list.

Desktop (`packages/desktop/src/test`, logic only, no DOM libs):

- Attachment accept/reject helper (types, sizes, counts, messages), the `kind` to viewer mapping, `pageCsp` includes `worker-src` and `font-src` and still has no `unsafe-eval`, the sheet virtualization window math, the "contains math" and "closed mermaid fence" detectors, and the filename display sanitizer.

Smoke via the screenshot hook: extend `BOATHOUSE_SCREENSHOT` (`packages/desktop/src/main/screenshot.ts`) with a `viewers` step that opens a built-in demo fixture of each kind in the side panel (served from the dev mock in `lib/mock.ts`, no server needed) and captures `viewer-pdf.png`, `viewer-sheet.png`, `viewer-image.png`, `viewer-markdown.png` (mermaid + KaTeX), and `composer-chips.png`. The hook also collects `console-message` and CSP violation events during the step and fails if any are seen.

Manual / screenshot checklist (the builder looks at each PNG, per the repo's screenshot rule):

- [ ] Drop a 20-page PDF on the composer: chip appears, send works, the model answers about page 7; the chip opens the PDF in the panel.
- [ ] Same PDF with a non-Anthropic provider selected: the model still answers from text.
- [ ] Drop DOCX and XLSX on Bot Files: both list with sizes; the Bot answers a question about each; XLSX viewer shows tabs, sticky header, smooth scroll on 50k rows.
- [ ] A markdown reply with a Mermaid flowchart renders after the fence closes, toggles to source, follows dark mode; a broken diagram shows source + one-line error.
- [ ] A reply with inline and block math renders; `$5 and $6` in prose does not turn into math.
- [ ] Wrong-type, oversize and 11th attachment each show a clear inline error.
- [ ] Opening the app's DevTools console shows no CSP violation while using every viewer.
- [ ] Cold start time and first chat paint are unchanged versus before (heavy viewers are not in the main bundle: check the `build` output chunk list).
- [ ] Remote server (Tailscale): upload, view and download work the same.

## Decided by Claude (owner may override)

- Composer attachments upload first and are sent by reference, so a prompt request never carries 30 MB of base64 and a failed upload is visible before Send.
- PDF native `document` block is sent only for the turn it is attached, then history keeps the extracted text. This trades some fidelity (layout, figures) on later turns for cost and cache stability.
- Binary files are read-only in v1.
- `unpdf` on the server and `pdfjs-dist` in the renderer, instead of one library in both, so the server has no canvas or native dependency.
- Mermaid is shown as an `<img>` of its SVG, not inline SVG, for safety, at the cost of text in diagrams not being selectable.
- 32 MB PDF, 10 MB Office, 200 MB per Bot limits.
- No OCR.
- Binary files bypass `versioned` and keep no history (ruling 4).

## Depends on

- `swarm/files`: the `files` plugin, `versioned` helper, `BotFiles.tsx`, `BotFile` type and the Files section of the right pane. Must land first.
- `swarm/providers`: the `Caps` struct (this work adds `documents: boolean`). Must land first; until then the `claude` model-id prefix check applies.
- The existing `Viewer`/`PanelItem` side-panel plumbing and `Composer` image handling.
- The new optional `attachments` manifest hook (`plugins/types.ts`, called from `loop.ts`) is the only core change besides `pageCsp`, `bodyLimit` on upload routes and the `QueuedMsg` attachment field.
- Ordering with the other 2026-10-22 specs (imessage, triggers, vault, chrome-import, widgets): they also add optional hooks to `plugins/types.ts` and touch `loop.ts`, `http.ts`, `protocol/index.ts`, `BotFiles.tsx`, Library and CSP. All such changes are additive; whichever lands second rebases and keeps both. This spec has no dependency on them.

## Left to the builder

- Exact pins of the other libraries (record version and license in the PR).
- Whether extraction workers are one reusable `worker_threads` pool of size 1 or spawned per call (spawn per call is fine at this scale).
- PDF zoom levels, thumbnail sidebar (not required), and Viewer toolbar visuals, matching the existing Viewer chrome.
- Whether Mermaid needs the sandboxed-iframe fallback (decided by the CSP smoke test).
- Naming of the multipart route fields (the wire type is `AttachmentRef`/ids only).
- Fixture generation method for `make-fixtures.ts`.

## Decisions from the builder check

1. **Native `document` blocks and history.** The swap happens in `safeTurn` between the turn call and the history write: the hook returns `{native, history}`; the request uses `native`, `ctx.msgs.append` gets `history` (extracted text). A `document` block is never persisted or replayed.
2. **Providers.** The hook receives a capability flag `caps.documents` (new on the providers `Caps`), not a provider id or the non-existent `ModelInfo`. `native` has a `document` block only when the flag is true; `parts()` and the non-Anthropic providers never see one and gain no `document` Part. Before providers merges: `claude` model-id prefix.
3. **Branch and order.** Implement on an integration branch after `swarm/files` and `swarm/providers` merge; do not build on plain `build`. Conflicts in `protocol/index.ts`, `loop.ts`, `http.ts`, `BotFiles.tsx` and `plugins/types.ts` are resolved additively; sibling 2026-10-22 specs are independent.
4. **Binary files and `versioned`.** Binary kinds bypass `versioned<BotFile>` entirely: the row holds extracted `text` and `blobId`, no version rows, no History/Restore UI. Re-upload replaces the row and sweeps the old blob if unreferenced. Text kinds are unchanged. `kindOf`/`BAD_TYPE` is replaced by the shared `detectKind`.
5. **Composer attachment ownership.** Agent-scoped `attachments` table; upload takes `agentId`; unsent rows expire after 24 h, are deleted on chip removal, and are swept with session and Bot deletion; unsent rows count toward the 200 MB budget. Sweep scans `files` and `attachments`.
6. **Multipart and body limit.** New: `hono/body-limit` at 40 MB and `c.req.parseBody()` with the file in memory (<= 32 MB), one upload at a time. The renderer sends `FormData` with the normal auth header and no manual `Content-Type`. Tailscale/SSE is verified manually and in the checklist.
7. **Worker and tests.** The server only runs via `tsx`, so the extraction worker is a `.ts` entry started with `--import tsx` (a test spawns it for real). The server test script changes to also glob `src/*/*.test.ts`.
8. **Mermaid and CSP.** Expect no eval and no fallback; the screenshot hook fails on CSP `console-message` errors and violations. The iframe fallback is built only if that fails. Theming is done with concrete `themeVariables` and re-render on theme change. `main.test.ts` CSP pins are updated.
9. **Libraries.** Exact pins. SheetJS 0.20.3 from its official tarball, vendored under `packages/server/vendor/` as a `file:` dependency (fixes the npm CVEs, offline install, supports xls); no `@e965/xlsx`. Audit gate: no new high findings from these packages; if one can't pass, drop it (xls first).

Contradictions fixed: (a) "turn only" now has a mechanism (ruling 1); (b) `ModelInfo` removed (ruling 2); (c) `BotFile`/`versioned`/`maxBody` conflict resolved (ruling 4); (d) `AttachmentInput` vs `AttachmentRef` collapsed to ids on the wire and `AttachmentRef` in the transcript, with `http.ts` zod and `QueuedMsg` coalescing covered; (e) body limit described as new work; (f) test glob fixed; (g) `PanelItem` widened and the Viewer refactor sized honestly; (h) CSP test pins noted; (i) cross-spec conflicts listed under Depends on.
