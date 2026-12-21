# coding-engines verified (wt-graph fcaede318)

No open PR (#1512/1513/1517/1518/1519) touches codex-cli, cursor-cli, grok-cli or cli-chat.

## Verdicts
- 01 confirmed (medium). cursor/grok interrupt() is `if (!proc || interrupting) return`; turn() awaits cursorStatus/helpFlags (3-8 s execFile timeouts) before proc is set. The runner (runner.ts interrupt) then goes idle. Codex interrupt() returns on `!turnId` during the turn/start round trip. Test: fake CLI with delayed status, call interrupt() before spawn, assert the spawn never happens.
- 02 confirmed for Grok, uncertain for Cursor (high). cli-chat/clis.ts:67 carries a ponytail note that grok merges the owner's MCP servers. readLine ignores the CLI's own tool calls, so there is no tripwire and no audit in chat. review() has the same exposure. Not in docs for chat (docs/grok-cli-engine.md:36 admits it for the coding engine only). Cursor global allow rules are unproven without a run.
- 03 confirmed (medium). attendedOnly(ctx) in codex-cli/index.ts uses the global codexStatus (no CODEX_HOME). Boot check in query.ts uses the session's own account/read, so only later Bot messages to an owner-started ChatGPT-profile session slip through. Test: default api key, profile chatgpt, assertAttended('agent') must throw.
- 04 uncertain (low-medium). codexEffort maps max to xhigh blindly; Listed has no supportedReasoningEfforts (schema has it, refs/t3code schema.gen.ts:33324). Owner start only passes effort for claude-code; the switch route (modelswitch.ts:31) does reach Codex. Needs a real model/list to show a rejected effort.
- 05 confirmed (medium). delegate.ts:76 listEngines shows ready/models/decides but never attendedOnly; start fails at outside.ts:217. Intended, picker gap only. Fix: add " · attended only: the owner must message it" to the row.
- 06 uncertain (medium). Schema has kind "command"|"writeStdin" and a distinct approvalId, but no stdin text field exists in the params, so the finder's "input" claim is wrong: the card cannot show it anyway. commandCall ignores kind (perm.ts:44). Needs a live Codex stdin approval to see what command holds.
- 07 confirmed (low). query.ts:378 catches any RpcError without mcp_servers, including the -32001 timeout from rpc.ts:43. Test: fake thread/resume that never answers (short timeout), assert message is not "no longer exists".
- 08 confirmed (low). Buffer.toString per chunk in codex-cli/cli.ts:131, cursor-cli/query.ts:28, grok-cli/query.ts:32 (also cli-chat uses readline, which is safe). Test: write a 3-byte char split across two writes.
- 09 confirmed (low). query.ts:407: steer .catch(turn/start) rejection escapes the for-await into boot().catch(fail), fatal. Same for the plain turn/start throw.
- 10 confirmed (low). interrupting only reset on turn/started (query.ts:283); a swallowed 10 s timeout leaves it true. Runner still goes idle because query.interrupt() resolves.

## New
- V1 (uncertain, low) cursor-cli/query.ts:~186 and grok-cli/query.ts:~212: `if (interrupting) result({empty:true})` runs before `if (sawResult) return`. If a Stop lands between the CLI's result line and its exit, two results are emitted for one turn (the stream-final-pairing class of bug). Fix: test sawResult first. Test: fake CLI that prints result then lingers, interrupt during the linger, assert one result.
- V2 (medium, confirmed) cli-chat/client.ts readline has no line-length cap (the coding engines cap at 8 MB); a hostile or buggy CLI line grows memory unbounded in the server. Not run, read only.

## Spot checks of "sound"
- Git hooks off: holds, but routes.git.ts:50 lets a repo opt in to hooks, so "core.hooksPath=/dev/null" is not unconditional.
- Codex approvals never acceptForSession: holds (query.ts:177-184), legacy v1 denied.

## Not covered
Real CLI protocol drift, remoteengine bridge, subagents.ts/goal.ts, claude-plan, models/status for cursor/grok.
