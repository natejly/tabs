# MA-4: tool lists and tool results follow model capability, and the owner is told

Stacked on feat/ma-3-caps (MA-3 is not on build yet): merge MA-3 first.

## What changed
- `ToolDef.requires` (vision, imageResults, tools) and `ToolCtx.can(flag)`: one generic filter in `buildSnapshot`, no model or provider name in core.
- An owner override `tools: false` gives a chat-only turn (no tools, no server tools).
- Image-only tools (`box_view_image`, `html_preview`, `deck_view`, `device_screenshot`) are hidden from a model that cannot read images. Mixed tools (browser screenshot, `attachment_read` and `host_read_pdf` images, desktop screenshot) return a text note instead.
- When a tool image still reaches a blind model, the owner gets one notice per turn.
- MCP image results are attached as images (png/jpeg/gif/webp, 4 max, 5 MiB each).
- `buildSnapshot` no longer defaults a missing provider to `anthropic`.
- Web: one owner notice per chat when the model has no search and no Brave key is set (not for Claude plan or Cursor/Grok chats).

## Findings
MA-4-1 to MA-4-7 fixed; MA-4-8 needed no change.

## Tests
`snapshot.ma4.test.ts`, `loop.ma4.test.ts`, `plugins/ma4.caps.test.ts`: 8 tests, all fail on the parent and pass now. Full server suite and `pnpm test:scoped --no-e2e`: see the handoff note for counts.

## Behaviour the owner will notice
A local text-only model no longer sees screenshot tools. A notice appears once per turn if a tool image was dropped, and once per chat when web search is missing.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
