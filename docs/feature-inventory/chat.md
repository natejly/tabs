# Chat area inventory (QA 2026-10-25)

Scope here is the items verified this pass; the rest of the chat area is covered by the existing suites listed in the last column but was not re-run individually.

| Status | PR | Feature | How verified |
|---|---|---|---|
| ✅ | #185 | Consecutive task events collapse to an expandable "Added N tasks" line; single task keeps the original line | e2e/pr/task-summary-line.spec.ts (large-dark, small-light) |
| ✅ | #188 | Shimmer status before tokens, dots only while streaming and gone after the stream ends, no working-mark boat | e2e/pr/dots-streaming-only.spec.ts (large-dark, small-light); no `working-mark` in renderer source |
| ✅ | #126 | Palette: empty by default, Dev-mode settings pages gated | desktop src/test/palette.test.ts (test updated: Models is no longer Dev-gated, uses Limits) |
| ✅ | #172 | Bot item avatar in approval card renders server-side | desktop src/test/approvalCard.test.ts (usePanel got a server snapshot) |
| ✅ | P2 | A single owner message starts the model call without waiting out the burst window | server src/speed.test.ts |
| ⚠️ | - | Remaining chat features (bubbles, reactions, quote, cache, concurrency, composer, genui) | not re-run in this pass |
