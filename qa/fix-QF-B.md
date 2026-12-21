# QF-B: agent internals

Branch fix/qa-qf-b, worktree wt.noindex/qf-qf-b. Findings: r2-agent-internals items 03, 04, 09, 10, 11, 12 (qa/r2-agent-internals.reverified.md; originals in tabs2/agent-internals.verified.md).

## Scope
- 03 optmem: compressBacklog clears its `running` entry only after it is set (a run that ends before its first await no longer sticks).
- 04 insight/turn.ts: a tool input over 4000 chars is kept as scrubbed text up to the cut instead of JSON.parse of a cut string.
- 09 local endpoint: the saved key belongs to the saved address; a new or cleared address drops it; only the "Other server" runtime (openai-compat) and the chat router (keyForBase, by base URL) send it. Router/createFireworks key signature is `key(p, model)`.
- 10 codex-cli subagents: the held-thread cap evicts the oldest instead of refusing; a spawn call's receivers override an earlier guess from the waiting list.
- 11 heartbeat: turns start `untrusted: true`.
- 12 chatprefs: `onChatCut` removes this Bot's pick row for the cut chat.

## Round 1
Starting point: WIP snapshot df2e808c4 (items 03, 04, 09, 10, 11 plus tests), branch already level with origin/build.

Added in round 1: item 12 (`plugins/chatprefs/index.ts` onChatCut, test in `chatprefs.test.ts`). Checked every createRouter/createFireworks caller: main.ts is the only one passing a model-aware key; tests pass zero-arg closures, still valid with the optional parameter.

Tests: optmem/compressrace.test.ts (03), insight.test.ts (04), local/endpointkey.test.ts (09), codex-cli/parity.test.ts (10), proactive.test.ts (11), chatprefs.test.ts (12). Fail-without-fix proof: see end of this section.

Proof: with the pre-fix source, chatprefs.test.ts fails 1 of 10; the other five new/changed tests (proactive, codex-cli parity, insight, endpointkey, compressrace) fail 5 of 64 against the build parent f1961cda9. Typecheck of packages/server: clean. Full server suite: 6535 tests, 69 failed under heavy machine load; rerunning just the failing files gave 55 failures with the fixes and 61 with the pre-fix source; the failing sets are the same apart from a timing-based daemon-restart test, none touching QF-B files (pre-existing build drift or load). Only packages/server was touched.

Decisions:
- 11: tainting the turn is the fix; web_fetch/web_search stay in HEARTBEAT_TOOLS, because a tainted turn already gates outbound-capable tools and the heartbeat's purpose includes looking things up.
- 12: Start fresh keeps the session id, so the row would not leak, but per-chat modes reset on Start fresh (agents.resetModes); the pick is dropped with them, as the finding asks. A "new chat" gets a new session id and so a fresh row anyway.
