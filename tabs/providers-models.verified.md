# Providers/models audit: verified (read-only, nothing run)

Verdicts: confirmed = traced in code at fcaede318. uncertain = depends on behaviour of an external CLI/server.

| id | verdict | severity | note |
|---|---|---|---|
| 01 | confirmed | medium (finder: high) | room() client.ts:516 only evicts non-busy sessions without outstanding calls; touch() :294 gives them 6 h. Same-key next turn reseeds and frees its own slot (turn() ~:600), so only OTHER keys are blocked. loop.ts:1807 ends_turn returns without a further stream call. No release API. |
| 02 | confirmed | medium | client.ts:36 single-quoted string, literal `${SETTINGS_PATHS.claudePlan}`. |
| 03 | confirmed | medium | client.ts:467 `/limit/i` on any CLI result error, then noteOut(null) sets planOut 30 min (read at :735, :751). |
| 04 | uncertain | low-medium | review() :669 never reads planLimitedUntil (only :735/:751 do). Overage billing on `claude -p` needs a real account to settle. |
| 05 | confirmed (code), behaviour inferred | high | clis.ts:67-79 author comment states grok merges owner MCP servers; argv has no isolation. Experiment: configure a dummy MCP server in ~/.grok/config.toml, run a grok chat, ask it to search_tool. |
| 06 | confirmed | medium | cli-chat/client.ts:388 firstJson(done.text) returns the first object. |
| 07 | confirmed | medium | background.ts:27 filters pays==='key'; grep shows no provider emits it (keys.ts:45 local, :53 plan, session.ts:117 plan). |
| 08 | confirmed | medium | pay.ts:97 throws PLAN_NO_KEY when apiKey() is undefined (session.ts:247); isPlanLimit true for any 429 (:37); planOutUntil default 1 h. |
| 09 | uncertain | low | keys.ts:17 omits fable; may be a deliberate plan-cost decision, nothing in docs. Experiment: ask owner / try `claude --model claude-fable-5-2` on plan. |
| 10 | confirmed | medium | fireworks.ts:108-109 no finish/[DONE] check before fromChat. |
| 11 | confirmed | medium | fireworks.ts:118 postJson without policy, default 30 s + 2 retries (util.ts:61). |
| 12 | confirmed | medium | local/index.ts:163 returns 'local:default' for grok/cursor too; fireworks.ts:119 sends id 'default' verbatim. Ollama 404 is known behaviour, not run. |
| 13 | confirmed | medium | Fixed in part by PR #1512 (prefers meta.n_ctx, routes ids to listing server). |
| 14 | confirmed | low | models.ts:127 tests 'anthropic', splitModel never returns it. |
| 15 | uncertain | low | depends on CLI result.usage being cumulative. |
| 16 | confirmed | low | claude.ts:566 `!e.code` makes code-less ProviderError transient. |
| 17 | confirmed | low | protocol/index.ts:61 sentinel doubles as a model id. |
| 18 | confirmed | low | openai.ts:44 no reasoning include/replay. |
| V1 | confirmed | medium | NEW: chatgpt/session.ts token(force) wipes credentials on any refresh error. |

## V1
session.ts token(): `catch { if (force) await markNeedsSignIn(ctx) ... }`. markNeedsSignIn calls siwc requireSignIn() (siwc/src/index.ts:309) which deletes the stored credentials. siwc itself only invalidates on requiresReauthentication errors (index.ts ~115). pay.ts calls token(true) after any 401, so a network timeout, 5xx or refresh_not_ready on that forced refresh signs the owner out of ChatGPT and every OpenAI Bot stops until a manual sign-in. Fix: only call markNeedsSignIn when the error is a reauth error (ChatGPTError code in sign_in_required / reauth set), else return {} without failed. Repro: pay.test.ts or session test with a PlanSource whose first run rejects 401 and clientFor.accessToken({force:true}) rejects with a network error; assert credentials still present / status not reauth_required.

## Spot checks of "sound" claims
- withGuards no retry after output: holds (claude.ts ttftMs gate before retryDelay and fallback). Minor: h.tool() is not a mark, so a failure after a tool name but before input retries and re-announces the tool (cosmetic).
- cli-chat model id validated before argv: holds (clis.ts MODEL regex needs alnum first char, prompt after `--`).
