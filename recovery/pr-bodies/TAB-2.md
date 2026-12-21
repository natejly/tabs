TAB-2: one-shot completion on model clients, silent budget sources

## Summary
- **Completion API (design items 1 and 2):** new `CompletionRequest` and `Completion` types, and optional `ClaudeClient.complete?` and `canComplete?` (`fast`, `slow` or `no`). It is a small, non-streamed, tool-free call with its own token cap and stop strings. `TurnRequest` is unchanged.
- **Guards (item 2):** `withGuards.complete` checks halt and budget, writes one ledger row through `onUsage` and one trace row, and does no retry and no fallback model.
- **Silent budget list (item 3):** the five hard-coded cosmetic sources become an exported mutable `SILENT_BUDGET_SOURCES` set that `before()` reads, so a plugin can add its own at load.
- **Clients (item 1):** a generic chat-completions client (`fireworks.ts`), a local client (`plugins/local/complete.ts`, new) and ChatGPT-login or OpenAI Responses (`slow` until measured).
- **Router (item 4):** only openai and local complete. Claude plan, Cursor, Grok and an anthropic client that is not registered answer `no`, and `complete` on them is a `ConfigError`.
- Server only, generic hooks: no plugin, route or UI, and no provider or feature name in the plugin-facing types.

## Tests
- New: `claude.complete.test.ts` (6) and `providers/complete.test.ts` (10), all on fakes. With `claude.ts`, `fireworks.ts`, `openai.ts`, `router.ts` and `wire.ts` restored to the parent d734013c0, both files fail (0 pass, 2 fail).
- Review run: the complete tests plus claude.errors, claude.stream-failure, budget, router, fireworks, openai and providers: 106 tests, 105 pass, 0 fail, 1 skipped (the skip was not investigated). Five reviewer probes (null content, abort, plan router, reasoning body, no-retry wrapper) pass.
- `tsc --noEmit -p tsconfig.json` in `packages/server`: exit 0.
- `pnpm test:scoped --no-e2e`: 444 tests, 429 pass, 13 fail. Three (slots, codex) are on the baseline names list. The other 10 (claude.stream-failure and claude.thinking) are load flakes: stream-failure passed 17 of 17 twice alone, and thinking passed.

## Review
- `audit-1219/qa/reviews/TAB-2-1.md`: one round. Verdict: pass, no blocking items, covering e39d0daf65b6a752187d6304edcd149dd7060e80.
- The branch head is e39d0daf6, which equals the head the passing review covered. At that review the branch was 0 behind `origin/build` and merged clean.
- **Integration (INT-1225):** this head was merged on build bbd7b0f67 together with QF-I, MA-2, TAB-2b, BG-TS and QF-F1. The merges had no conflicts, both trees typecheck with 0 errors, and no test fails only on the merged tree. An independent check of the raw logs agrees (`audit-1219/recovery/INT-1225.md`). It lands as a merge commit pinned to this head, right after QF-I.

## Notes
- **Lands after QF-I (#1793).** The branch carries four QF-I commits (`a4b5bd536`, `440c4e959`, `e1d5499b5`, `aaab9702a`, QF-I rounds 1 and 2) under the one TAB-2 commit `e39d0daf6`. QF-I has since gained rounds 3 to 5, which this branch does not have. Merge #1793 first, then merge `build` into this branch (`build` has moved, so re-run the scoped check there); until then this PR's diff shows the QF-I commits.
- No owner-visible change yet: no caller exists until TAB-3. Completions will then count against the background budget cap.
- Not verified: a real ChatGPT-login call with usage on a short reply. The wire tests use an injected fake fetch, not a fake HTTP server. The four planned commits were folded into one.
- No UI work, so no screenshots.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
