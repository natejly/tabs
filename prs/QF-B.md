# QF-B: agent internals fixes

Findings: r2-agent-internals 03, 04, 09, 10, 11, 12 (spec: audit-1219/qa/fix-QF-B.md).

## What changed and why
- 03 optmem: `compressBacklog` removes its `running` entry only after it is set, so a run that ends before its first await no longer blocks that scope for good.
- 04 insight: a tool input over 4000 characters is kept as scrubbed text up to the cut; the old code parsed a cut JSON string and threw.
- 09 local models: the saved API key belongs to its address. A new or cleared address drops it, and it is sent only to the saved "Other server" (never to Ollama, llama.cpp, LM Studio, MLX or LiteLLM). The router key callback now receives the model.
- 10 codex-cli subagents: the held-thread cap evicts the oldest thread instead of refusing new ones; a spawn call's named receivers override an earlier guess.
- 11 heartbeat: turns start tainted (`untrusted: true`) like routines. web_fetch/web_search stay in the tool list (the tainted turn gates them).
- 12 chatprefs: `onChatCut` removes this Bot's pick for the cut chat.

## Tests
chatprefs.test.ts, proactive.test.ts, codex-cli/parity.test.ts, insight/insight.test.ts, local/endpointkey.test.ts, optmem/compressrace.test.ts. Each fails with the pre-fix source (checked against the build parent and the WIP snapshot).

## Behaviour changes the owner will notice
- Changing the "Other server" address clears its saved key; re-enter it.
- Start fresh also resets the chat's model/effort pick.
- No UI change, no screenshots.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
