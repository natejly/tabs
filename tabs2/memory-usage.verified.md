# memory-usage verification (read-only, code trace; no experiments run)
All 13 confirmed by tracing the cited code at origin/build fcaede318. No new defects found beyond the findings.
- 01 confirmed (medium): splitModel('gpt-5.4') -> claude-cli; tablePrice has no claude-cli row -> usd 0. Codex also lands in perProvider['claude-cli'] for caps. Reasoning double-count in codex-cli/usage.ts:8 uncertain (needs real Codex totals; reasoning is normally a subset of output).
- 02 confirmed (low): optmem list() returns hidden-source lines; exact NOOP returns before any trust check. Owner can fix by editing the line.
- 03 confirmed (medium): range.ts:65 included from first row / claude_code forced.
- 04 confirmed (low): scheduler.ts:82 heartbeat and watches/engine.ts:232 use isPaused; routines also call usage.check so they recover. Nothing clears flags on settings change.
- 05 confirmed (low): resolve() maps openai/fireworks to local; provisions and docs rows false. Privacy-benign.
- 06 confirmed (low): GET /api/memories is a bare array, no tree route.
- 07 confirmed (low): copy is true only with hardStop off.
- 08 confirmed (low): RANGE_DAYS.month = 31.
- 09 confirmed (low): no dedupe, no upsert on import/restore, error line number is post-sort, earlier rows already written.
- 10, 11, 12, 13 confirmed (low): ctxindex review has no source; setLast uses modelFor; grok missing from both tables; prune only in constructor.
