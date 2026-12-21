QF-B: agent internals fixes (optmem, insight, local key, subagents)

## Summary
- **agent-internals-03 (optmem):** `compressBacklog` clears its `running` entry only after it is set, so a run that ends before its first await no longer leaves a stuck entry.
- **agent-internals-04 (insight):** a tool input over 4000 characters is kept as scrubbed text cut at 4000, instead of calling `JSON.parse` on a cut string.
- **agent-internals-09 (local endpoint key):** the saved key belongs to the saved address. A new or cleared address drops it. Only the "Other server" runtime (openai-compat) and the chat router (by full base URL, so a lookalike host does not get it) send it. The router and `createFireworks` take `key(p, model)`.
- **agent-internals-10 (codex-cli subagents):** the held-thread cap now evicts the oldest entry instead of refusing, and a spawn call's receivers override an earlier guess from the waiting list.
- **agent-internals-11 (heartbeat):** heartbeat turns start with `untrusted: true`. `web_fetch` and `web_search` stay in `HEARTBEAT_TOOLS` on purpose, because a tainted turn already gates outbound-capable tools.
- **agent-internals-12 (chatprefs):** `onChatCut` removes this Bot's pick row for the cut chat, so Start fresh drops the chat pick along with the other per-chat modes.

## Tests
New or changed tests: `optmem/compressrace.test.ts` (03), `insight/insight.test.ts` (04), `local/endpointkey.test.ts` (09), `codex-cli/parity.test.ts` (10), `proactive.test.ts` (11), `chatprefs.test.ts` (12).

Commands the passing review ran:
- Typecheck `pnpm -C packages/server exec tsc --noEmit -p tsconfig.json`: exit 0.
- The six QF-B test files at HEAD: 75 tests, 75 pass.
- The same six files with the build versions of heartbeat, chatprefs, subagents, turn, local/index and optmem: 6 failures, 68 pass, one failure per fix.
- Full `pnpm test` in `packages/server`: 6563 tests, 6454 pass, 67 fail. Three full runs gave 67, 123 and (the fixer's run) 69 failures, varying with machine load. See Notes.

## Review
- `audit-1219/qa/reviews/QF-B-1.md`: one round. Verdict: pass, no blocking items, covering 4ddb84c3b.
- The branch head is 4ddb84c3b, which equals the head the passing review covered.

## Notes
- Owner-visible changes: the saved local-model key is cleared when the address changes, and Start fresh resets the chat's mode pick.
- Only `packages/server` is touched.
- The server suite was not green in review and no clean full run was possible on that machine. With the build versions of all nine changed source files, 46 of the failing files gave 63 failures; the same files at HEAD, run alone, gave 58. None of the failures touches a QF-B file. HEAD-only names in that run are environment or timing: `(c2)` steer timing, `cursor chat client` (Cursor not installed), `tampered binary`, and `loopback to the Tabs port` (the review machine's own app was using that port). A quieter run or CI should confirm.
- Minor: the `keyForBase` test relies on request order in `assert.deepEqual(seen[5]...)`, which is fragile.
- `origin/build` has moved 14 commits since the review; a trial merge is clean.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
