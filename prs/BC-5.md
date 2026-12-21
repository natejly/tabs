# BC-5: any tool-calling model drives the computer (text tree mode)

Stacked on BC-4 (feat/bc-4-a11y) and MA-3 (feat/ma-3-caps); neither is in build yet, so review this as a diff against those two merged.

## What changed and why
A model that cannot take images in tool results (no `vision`, or `imageResults` false) used to get no `computer` tool at all. It now gets the same tool in "tree" mode: it reads the screen as text (a readable page map plus the accessibility tree of native windows) and acts by element number. Models with vision and imageResults keep the screenshot tool, unchanged.

- The mode comes only from capability data (`screenMode`): there is no provider or model name in `plugins/computer/` (a grep test enforces it). Cursor and grok get tree mode from their caps (D4).
- Text per look is budgeted from the model's context window: 5% of it, between 1500 and 8000 tokens. A look that is cut says what was left out and how to narrow it (`window=`, `query=`).
- Tree mode never takes, attaches or zooms a picture; coordinate actions are refused and model-sent coordinates are ignored. `box_view_image` is not offered. `computer_window` and `agent_desktop` have text-only variants.
- Page text lines are redacted; password fields never print text.
- Core files (loop, snapshot, wire, db, http, prompt) are untouched; no Docker image change.

Finding ids: BC5-1 to BC5-8, BC5-x1 to x3 (BC5-9 is manual QA). See audit-1219/qa/fix-BC-5.md.

## Tests
New: screenmode, treemode, a11y-tree, feedback-tree, additions to pagemap.test.ts (all in packages/server/src/plugins/computer). Each fails on the parent (checked by restoring the parent's source files). The full-mode tool schema is pinned by a hash of the parent's output. Three older tests that asserted "no computer for a blind model" were updated.

## What the owner will notice
- A local or other non-vision model with tools now has a computer and can browse and fill forms in the box by element.
- Hostile page text can print its own `done` evidence; tree mode tells the model so (accepted, K2 item 20).
- A small-window vision model asks screenshots at 640 wide.

## Manual QA (needs a real model)
1. A local non-vision tool-calling model fills a form in the box browser by element only; a vision model does the same task in full mode.
2. Cursor and grok tree-mode round trip (does their loopback MCP return the tool text?). A failure is a follow-up fix, not a reason to bring back a named exclusion.

No UI change, so no screenshots.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
