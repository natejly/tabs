# TAB-2 review 1 (feat/tab-2-server-hooks, e39d0daf65b6a752187d6304edcd149dd7060e80)
Verdict: pass.

## Closed items
- Base: 0 behind origin/build, 7 ahead; `git merge-tree --write-tree origin/build HEAD` clean (no conflict lines).
- Scope: the TAB-2 commit touches 8 files (claude.ts, wire.ts, fireworks.ts, openai.ts, router.ts, local/complete.ts, two test files). `TurnRequest`, `ReviewRequest`, `NO_FALLBACK_SOURCES`, caps.ts, loop.ts, ctx.ts, runtime.ts, plugins/types.ts are untouched. No provider or feature name appears in the plugin-facing types. The 37-file scoped diff against build is the stacked qf-i work, not TAB-2.
- SILENT_BUDGET_SOURCES: an exported mutable Set holding the same five sources, read by `before()`. The test covers a silent source (no audit row, no pause), a loud control source, and a table over all five.
- withGuards: `complete` and `canComplete` appear only when the inner client has them. Halt is checked before the inner call (count 0). One `usage_calls` row with the request source; local billing 0 usd; a failing inner call writes no row. No retry and no fallback (my probe: a 503 reached the inner client once and was rethrown). `ctx.claude.complete` is reachable.
- Wire (probes plus package tests): the chat body has `max_tokens`, `stop`, `stream: false`, and no tools, `tool_choice` or reasoning field. A null `content` gives empty text without throwing. An aborted signal rejects. A 400 becomes a `ProviderError` with its status. The Responses body has `max_output_tokens`, `store: false`, no tools, and `reasoning.effort: low` only for reasoning models. `stop` is cut client-side. Billing goes through `authed`, so `req.paid` is set as for `review`.
- Router: `canComplete` is `no` for claude-cli, cursor, grok and anthropic with no client registered (no throw); `slow` for openai; `fast` or `no` for local by base. `complete` on cursor, grok or claude-cli rejects with `ConfigError` and touches no client.
- Failure proof: with claude.ts, fireworks.ts, openai.ts, router.ts and wire.ts restored to d734013c0, both new test files fail (pass 0, fail 2: missing exports and methods). Restored with `git checkout HEAD --`; the tree is clean.

## Blocking items
None.

## Minor
- The wire tests use an injected fake fetch, not a fake HTTP server. The wire body is asserted the same way; acceptable.
- A real ChatGPT-login call with usage on a short reply is still UNVERIFIED (the spec says so).
- The four planned commits were folded into one (the spec's own note); no effect on the result.

## Commands and results
- `tsc --noEmit -p tsconfig.json` in packages/server, through heavy.sh: exit 0, no output.
- Targeted: complete tests plus claude.errors, claude.stream-failure, budget, router, fireworks, openai, providers: 106 tests, 105 pass, 0 fail, 1 skipped. The skip was not investigated.
- Probe file (null content, abort, plan router, reasoning body, no-retry wrapper): 5 of 5 pass. One probe printed an error from my own fake plan shape; it is not a product finding. The probe file is deleted; `git status` is clean.
- `pnpm test:scoped --no-e2e`: 444 tests, 429 pass, 13 fail. Of the 13, the 3 slots.test and codex.test ones are on the baseline names list (i21-m-server.names). The other 10 (claude.stream-failure A3, A4 and B12; claude.thinking "bound" and "happy path") are load flakes under the parallel scoped run, and the package does not touch their code paths. Re-run alone: claude.stream-failure passed 17/17 twice, and claude.thinking passed. codex.test and slots.test failed alone too, matching the baseline.
