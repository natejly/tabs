# Claude plan backend: implementation notes

Provider `claude-cli`: the owner's own `claude` CLI, signed in on their plan, used as a model for chats, routines and other background work (all sources; a usage limit falls back to the Background model for background runs). Code: `packages/server/src/plugins/claude-plan/`. Off by default; the switches live in a plugin kv row, not in Settings, so `PUT /api/settings` cannot turn it on.

## Parked-call design

`ClaudeClient.stream()` drives one long-lived `claude -p` per (agent, chat) with `--tools ""` and a loopback MCP server holding Boathouse's tools. When the model ends a message with `tool_use`, `stream()` returns it as an ordinary BetaMessage. The unchanged loop runs the tools through `runTool`, the gate and the audit. Meanwhile the CLI's MCP `tools/call` is parked in the MCP handler. The loop's next `stream()` carries `tool_result` blocks; they are matched to parked calls by tool_use id and the CLI carries on.

The MCP handler has no way to run a tool: `client.ts` imports nothing from the loop, approvals or toolpipeline, and a test greps for that. The only thing that releases a parked call is a result the loop produced for that exact id, so taint, budgets, Stop all, audit and the transcript need no changes.

Why not a turn engine that runs tools for the CLI: a second tool runner would need its own copy of every gate rule. Parking reuses the one gate.

## Fail-closed table

| Condition | Result |
| --- | --- |
| Backend off, or source not user/task/triage | ConfigError, nothing spawned |
| `init`: non-Boathouse tool, mode not `default`, `apiKeySource` not `none`, other MCP servers, skills or slash commands | process killed, ConfigError |
| `tool_use` without the `mcp__boathouse__` prefix | killed, ConfigError, never returned |
| API key, auth token or OAuth token in the child env | ConfigError before spawn |
| `authentication_failed` | killed, ConfigError, status `expired` |
| Rate limit `rejected` or `isUsingOverage` | killed, PlanStop. No key fallback exists |
| MCP call: bad token, wrong Host, unknown or reused id, name or input differs, no `_meta` id | 401/403 or an error result; nothing runs |
| Prompt tool: tool outside `mcp__boathouse__` or not in the current list | deny; never `updatedPermissions` |
| No event for the stall window | killed, StreamStall |
| Abort, Stop all, backend turned off | killed; parked calls get error results |
| Process exits mid-call | retryable ProviderError; next call respawns and reseeds |

## Sessions

Fingerprint (`fp`) covers roles, text, tool_use id+name and tool_result ids, not result content or images, so the loop's pruning does not force a respawn. A matching fingerprint writes only the new tail; a mismatch kills the process and seeds one flattened transcript. At most 4 live sessions (LRU), idle 10 min, 6 h with calls outstanding. Optional prewarm pools up to 3 spawned, unwritten processes for 5 min. A changed tool set respawns and reseeds (also adopting a pooled process whose tools differ), because the CLI ignored `tools/list_changed` in testing (2.1.306).

Verified live on CLI 2.1.306: the `review` result shape (`structured_output`, falling back to `result`), and a card held 6 minutes still returned its result.

## Known gaps

- Real CLI output was only measured by the lead; the tests use a scripted stand-in.
- One MCP session per process: a CLI-side MCP reconnect would be refused and end the chat's process (it reseeds on the next turn).
- A model call to a tool name the CLI does not know is answered by the CLI itself; we detect the desync and respawn.
- Images from earlier turns are not replayed after a reseed.
- No Bot-specific context or prompt caching accounting: usage is reported from the CLI's numbers and billed as `subscription`.
