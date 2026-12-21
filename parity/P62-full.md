# P62 Annotation editor for browser tabs (second pass, feat/parity-p62-rest)

Row browser-preview-36. The first pass (#1589) built Select/Region/Draw/Erase, multi-target, comment, cropped screenshot, PDF region marks (and P91/P92 later added style tweaks and dictation on the same overlay). Checked in origin/build: all present.

Built in this pass:
- browser-preview-36 (Cmd/Ctrl+Enter): attaches the annotation and sends the message (PickOverlay `attach(true)`, new bus event `composer-send`, Composer listener, WebTab and BotWebHost pass `send`). Enter still only attaches.
- browser-preview-36 (shadow roots): the element reader steps through open shadow roots to the element under the pointer; its selector gets one segment per tree joined with ` >> `.
- browser-preview-36 (strict CSP / Trusted Types): the reader runs in an Electron isolated world through executeJavaScriptInIsolatedWorld, which the page's CSP does not govern, and uses no HTML/eval sink; a unit test asserts the reader source has none.

Left out: none of the T3 row. Per-stroke colours are not in the T3 evidence for this row (they belong to P92 "Draw on attached images"). Closed shadow roots cannot be read by any API.
Settings added: none.
QA later: Cmd+Enter in the comment box and on the layer (chip and cropped image land, message sends) on an owner tab and a Bot tab; pick an element inside an open shadow root (e.g. a web-component page) and read the ` >> ` selector in the chip; pick on a page with a strict CSP.
