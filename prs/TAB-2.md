# TAB-2: one-shot completion on the model clients, silent budget sources

Branch `feat/tab-2-server-hooks` (stacked on fix/qa-qf-i), into `build`. Server only, generic hooks; no plugin, route or UI.

## What changed and why
Inline tab completion (TAB-3 onward) needs a small, non-streamed, tool-free model call with its own token cap and stop strings. `TurnRequest` is unchanged.

- `CompletionRequest`, `Completion`, optional `ClaudeClient.complete?` and `canComplete?` (`fast` / `slow` / `no`).
- `withGuards.complete`: halt check, budget check, one ledger row through `onUsage`, one trace row, no retry, no fallback model.
- `SILENT_BUDGET_SOURCES`: the five hard-coded cosmetic sources are now an exported mutable `Set` that `before()` reads; plugins add their own source at load.
- Clients: generic chat-completions (`fireworks.ts`), local (`plugins/local/complete.ts`, new), ChatGPT-login/OpenAI Responses (`slow` until measured). Router: openai and local only; Claude plan, Cursor and Grok answer `no` and `complete` on them is a `ConfigError`.

Findings: TAB-2 items 1 to 4 of the design (max_tokens/stop on the wire, router `complete`, silent budget list, plan/Cursor/Grok cost and attendance).

## Tests
`claude.complete.test.ts` (6) and `providers/complete.test.ts` (10), all on fakes. Proved to fail on the parent (d734013c0) for the five changed source files, then restored.

## Behaviour the owner will notice
None yet: no caller exists until TAB-3. Completions will count against the background budget cap.

No UI work, so no screenshots.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
