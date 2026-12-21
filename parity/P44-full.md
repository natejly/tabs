# P44 Visual replies (feat/parity-p44-rest)

## Rows built in this pass
- composer-chat-59 / browser-preview-53, the publish half (the self-check half merged in #1526):
  - `html_render {title, html}` (canvas plugin, hot tool): publishes a self-contained HTML page as a sandboxed canvas (format html), shown inline above the reply by the existing canvas card (sandbox, CSP with no network and no private-network requests, theme message so the page follows light/dark, resizable).
  - Local pictures from the Bot's files (`src="images/a.png"`, CSS `url()`) are embedded as data URIs at publish time (10 MiB each); unresolved ones are listed in the tool result. Page cap 25 MiB (TSX canvases stay at 1 MiB, checked in canvas_create/canvas_edit). canvas_read and the search index hide the inlined picture data.
  - Card: zoom out/in/reset (reuses canvasZoom), Full screen button (Fullscreen API), existing Open in new tab and pop out.
  - Setting `canvas.htmlWidth` "Page width in chat": Match chat text (720px) / Wide (1000px) / Full column (default, today's behaviour). Applies to canvas cards generally.
  - html_preview description now points at html_render; docs/guide/BOATHOUSE.md updated.
- Test: canvas.test.ts "html_render publishes an html canvas, embeds local pictures and hides them from reads"; the applyOps size test changed on purpose (an html page may now be 25 MiB).

## Left out
None.

## QA later
- html_preview then html_render from a real Bot with a library image; check the card, zoom, full screen (Esc exits), width setting in Settings > Canvas, dark/light.
- canvas.test.ts "migration adds canvas to Bots with docs once" fails on clean build too (expects no 'code' plugin).
- Typecheck: server shows the 17 errors origin/build already has; desktop only ModelSelect.tsx (pre-existing).
