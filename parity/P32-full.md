# P32 Tab hover card (rest of the package)

PR #1585 built the card, 400 ms delay, instant follow-up and fade. This pass builds what it left out or simplified.

Rows built in this pass:
- chrome-visual-055: page preview picture (256x144 style, 16:9) at the top of the card, captured from the webview (main `webHoverInfo`, cached 20 s per tab). Card is now 256 px wide.
- chrome-visual-056: memory line ("Memory N MB") from the tab's renderer process via app.getAppMetrics.
- chrome-visual-057: show delay now follows tab width, 300 ms at 64 px or less rising logarithmically to 800 ms at 256 px (`cardDelay`, Tooltip `delay` may be a function of the trigger).
- chrome-visual-058: a card opened within 500 ms of another slides over from the previous card's position in 200 ms (off under reduced motion).
- chrome-visual-118, chrome-behavior-048: timings and card content now match the Chrome spec.

Rows left out: none.

Settings added: none.

Unit test: src/test/hoverCard.test.ts (delay curve).
Typecheck: protocol and desktop, only the pre-existing ModelSelect.tsx error.

QA later: hover a live web tab (preview and memory appear after the capture returns, card does not jump), a tab with a hidden or crashed page (no preview, no error), sweep across tabs (slide), narrow vs wide tab delay, reduced motion, glass on/off, non-web tabs (no preview/memory).

Merged during the owner's QA skip (2026-12-19); QA pending before install.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
