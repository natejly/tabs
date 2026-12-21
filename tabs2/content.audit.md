# Content rendering audit, round two (origin/build fcaede318)

Scope: plugins canvas, documents, genui; Library and file previews; artifacts and HTML canvases; export paths. Static read plus one Chromium CSP probe (content-03). Nothing run in Electron.

## ui_render question (answered)
Real Bots are affected, but less than the e2e suite suggests. The e2e failure is a stale test setup (baseline/triage-e2e-genui-tool.md: the default model is claude-cli, whose caps have toolSearch=false, so `ui_render` (genui `hot: []`) is deferred and loop.ts:1940 refuses it until tool_search loads it). A real Bot can recover, but UI_GUIDE (protocol/src/bui/docs.ts:54) tells it to search only for `ui_components`, which leaves `ui_render` unloaded. See content-04.

## Findings
| id | sev | kind | where | title |
|---|---|---|---|---|
| content-01 | high | security | desktop/src/main/htmlPages.ts:77-135 | Library HTML opened as a web page has the internet and can read the Bot's other Library files |
| content-02 | medium | bug | desktop/.../docs/FileViewer.tsx:63 | PDF and image viewers never reload when the Bot rewrites the file |
| content-03 | medium | bug / false docs | desktop/.../components/MdEmbed.tsx:72 | html fences and static embeds cannot run scripts (srcdoc inherits `script-src 'self'`) |
| content-04 | medium | bug | protocol/src/bui/docs.ts:54 | UI_GUIDE leaves ui_render unloaded on every non-native-search provider |
| content-05 | medium | security | server/.../files/thumb.ts:30,169,187 | Library HTML, HTML docs and OOXML thumbnails go to Quick Look, outside the sandboxed renderer |
| content-06 | low | bug | server/.../canvas/pdf.ts:93-128 | A cancelled canvas PDF export can leak a headless Chrome |
| content-07 | low | security | desktop/.../office/officeSandbox.ts:33-38 | cleanCss is bypassed by CSS escapes |
| content-08 | low | bug / false UI | server/src/tools/documents.ts:31-34 | write_document approval says "Replace" when run creates a new file |
| content-09 | low | security | desktop/.../docs/DocCanvasView.tsx:246 | HTML docs render with no CSP, so remote images and CSS load |
| content-10 | low | bug | server/.../files/thumb.ts:139-145 | One failed render marks the thumbnail missing until restart |

Details follow in the structured output (scenario, fix, repro, confidence).

## Checked and sound
- genui server tools: `check()` limits and vault scrub, taint propagation to `ui_read`, `send` route (label stripping, tainted header, inheritSources, session check). Renderer: genuiLink https-only, tainted confirm, cleanData prototype/El defusing, bind coercion, budget.
- Canvas scheme: URL regexes, CSP and RTC stub on canvas:// responses, iframe sandbox `allow-scripts allow-downloads` (no same-origin), will-frame-navigate allowlist, canvas-set/height/point message parsing, state size caps.
- Canvas PDF export: strict CSP plus `sandbox`, throwaway loopback server, dead proxy, WebRTC stub, state read-only.
- Export paths: parseExport (name, format, secret redaction), parseAssets/writeAssets (no `..`, no dot segments, lstat per folder, O_EXCL), scrubAppUrls, standaloneHtml escaping.
- Server docx sanitizer (token allowlist, entity decode before scheme check) and DocxView second wall; blob route (nosniff, `sandbox`, media-type allowlist); upload magic-byte checks; officeExternal name/extension checks; stripExternalRels for OOXML.
- ImageView and image blob URLs (SVG only as img), pdf.js `isEvalSupported:false`, bundled worker.

## Not covered
Electron runtime behaviour (iframes, webview partitions, Quick Look on a real Mac, LibreOffice), deck python (round one tools-core-14), docx-preview/pptx-preview renderer internals, SheetEditor/xlsx patching, CodeSurface, Google Docs plugin, voice, live Chrome.
