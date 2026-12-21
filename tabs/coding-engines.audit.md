# Coding engines audit (Codex, Cursor, Grok, cli-chat) - build fcaede318

Scope read in full: codex-cli/{query,cli,rpc,perm,profile,chan,usage,models,switch,login,status,index}.ts, cursor-cli/{query,cli,parse,args,index}.ts, grok-cli/{query,args,parse,index}.ts, cli-chat/{client,clis,prompt}.ts, cut*.test.ts headers (OpenCode, cursor-engine, acp-engine are removed; ids are only stripped at boot, no live code). Codex protocol checked against the generated app-server schema in refs/t3code/packages/effect-codex-app-server. Cursor docs were not verified: the docs URL redirected to an unrelated host and was not followed.

## Findings

coding-engines-01 (medium, bug) Stop before the turn exists is silently dropped
- codex-cli/query.ts:421-426 (`interrupt` returns when `turnId` is empty), cursor-cli/query.ts:209-213 and grok-cli/query.ts:231-235 (return when `proc` is undefined).
- Scenario: owner presses Stop right after sending. Cursor/Grok spend time in cursorStatus/helpFlags/remoteFacts/startRemoteEngine before spawn (up to 8 s per probe, longer over the bridge); Codex has the gap between the `turn/start` request and `turn/started`. interrupt() resolves instantly, so runner.interrupt (runner.ts:1834) treats it as answered and sets the session idle, then the CLI starts and runs edits and commands in an "idle" session.
- Tests miss it: tests interrupt a running process only.
- Fix: in each query keep a `stopRequested` flag set by interrupt(); check it right before spawn / after `turn/start` returns (then send turn/interrupt or skip the spawn and emit the empty result).
- Confidence: high on code, medium on how often it is hit.

coding-engines-02 (high, security) Grok and Cursor chat reach the owner's other MCP servers ungated
- cli-chat/clis.ts:66-69 (grok: `--tools search_tool,use_tool` plus `--trust`; the ponytail comment admits grok merges ~/.grok/config.toml, ~/.claude.json, ~/.cursor/mcp.json) and clis.ts:55 (cursor: `--approve-mcps` approves every MCP server it loads; only `Mcp(tabs:*)` is allowed in the project cli.json, the owner's global allow rules are not neutralised).
- Scenario: a Grok Bot reads a web page or message (untrusted) that tells the model to call `use_tool` on the owner's Gmail/Slack/filesystem MCP server. The call goes straight from the CLI, never through Tabs' gate, taint, audit or budget.
- Not an owner decision (only a code comment). Tests miss it: client.test.ts uses fakechat.mjs.
- Fix: run the chat CLI with a HOME/GROK_HOME/CURSOR config dir that contains only the Tabs server (copy sign-in only), or add explicit deny rules for every other `Mcp(*)`; at minimum drop the CLI's chat path when taint is set.
- Confidence: medium (depends on the CLI's config-merge behaviour, which the code itself states for grok).

coding-engines-03 (medium, bug) Attended-only and plan bars use the global Codex account, not the session's engine account
- codex-cli/index.ts:19 (`attendedOnly` calls codexStatus, which probes with the default CODEX_HOME, status.ts:23-33), while sessions run with `profileEnv(...).CODEX_HOME` (query.ts:333). Rate-limit snapshots are kept in one module-level `latest` (usage.ts).
- Scenario A: default account is an API key, the session's profile is a ChatGPT sign-in. assertAttended passes for a Bot message, so a Bot feeds work to a subscription session after boot (only the boot check in query.ts:346 sees the real account). Scenario B (reverse): API-key profile is refused as attended-only because the default is ChatGPT. Also a profile session's `account/rateLimits/updated` overwrites the default account's bars.
- Tests miss it: profile tests do not combine mixed auth types.
- Fix: make `attendedOnly` per record (pass rec, probe with its CODEX_HOME, cache per profile) and key `latest` by profile.
- Confidence: medium.

coding-engines-04 (medium, bug) Effort is never checked against the model's supported efforts
- codex-cli/switch.ts (`codexEffort` maps `max` to `xhigh`), query.ts:99,240-243. `model/list` returns `supportedReasoningEfforts` per model (schema.gen.ts:33324) but `Listed` in models.ts ignores it.
- Scenario: owner or Bot picks effort max/xhigh (or low on a model without it) on a Codex model that does not offer it: `turn/start` fails at the provider and the turn dies, and the sticky effort stays on the thread for later turns (setTurnConfig only validates the model).
- Fix: keep `supportedReasoningEfforts` in Listed and clamp or refuse in setTurnConfig and at the first turn. Cursor and Grok ignore effort entirely (no flag); the UI should say so.
- Confidence: medium.

coding-engines-05 (medium, missing_capability) A Bot cannot start or steer Cursor, Grok or Codex-on-ChatGPT sessions
- cursor-cli/index.ts:18 and grok-cli/index.ts:18 `attendedOnly: true`; outside.ts:217 and attended.ts refuse every non-owner source.
- Accepted decision: docs/cursor-cli-engine.md:91, grok-cli-engine.md:17, codex-engine.md:96 (owner sign-in is a subscription, never an API key). It matters for the stated goal: a Grok Bot orchestrating coding can only use Claude Code or Codex-with-API-key, and a Cursor/Grok engine silently becomes "Not started" for it. Not a defect to fix without the owner; surface it in the Bot's engine picker (it is hidden today: the picker lists the engines as ready).
- Confidence: high.

coding-engines-06 (medium, bug) Codex `writeStdin` approvals are shown as a command run
- codex-cli/perm.ts commandCall and query.ts:178 ignore `kind`. The schema (CommandExecutionRequestApprovalParams.kind: "command" | "writeStdin", distinct `approvalId`) says some approvals are for input to an already-running terminal.
- Scenario: the model writes to the stdin of a running interpreter or ssh session; the card/policy sees the parent command text, so an allow rule that matches that command approves arbitrary stdin, and the owner sees no stdin content.
- Tests miss it: no fixture with `kind`.
- Fix: when `kind === 'writeStdin'` gate a distinct tool (never auto-allowed) and show the input, or decline.
- Confidence: medium (depends on whether 0.164+ sends it under `untrusted`).

coding-engines-07 (low, reliability) Resume failure messages are wrong for timeouts
- codex-cli/query.ts:378: any RpcError not mentioning `mcp_servers` becomes "That Codex session no longer exists". A 30 s `thread/resume` timeout (RpcError -32001, rpc.ts) on a big thread, or a profile rejection, tells the owner the session is gone and invites starting over.
- Fix: map only the not-found code/text; pass timeouts through.

coding-engines-08 (low, bug) UTF-8 split across stdout chunks
- codex-cli/cli.ts:131, cursor-cli/query.ts:28, grok-cli/query.ts:32 decode each Buffer with `toString()`. A multi-byte character split on a chunk edge becomes U+FFFD in that line (corrupted tool output text; JSON stays valid). Use a StringDecoder. cli-chat uses readline and is fine.

coding-engines-09 (low, reliability) Steer fallback can end the session
- codex-cli/query.ts:407: when `turn/steer` fails, `turn/start` runs; if that also throws (a turn that cannot be steered and cannot be doubled), the rejection reaches `void boot().catch(fail)` and the whole session ends fatally instead of queuing the message. Wrap the fallback and surface a notice.

coding-engines-10 (low, reliability) `interrupting` stays true if `turn/interrupt` times out
- query.ts:422-425: the 10 s timeout is swallowed and `interrupting` is only reset by `turn/started`, so a second Stop does nothing until Force stop. Reset it on failure.

## Checked and sound
- Codex approvals: untrusted policy, `boathouse` profile verified via `activePermissionProfile` (boot refuses otherwise), no acceptForSession/amendments, MCP "Allow" only, secret questions never drawn, legacy v1 requests fail closed, patch outside root / .git / .codex / .agents flagged via realpath, escalation floor card, per-approval id dedupe.
- Codex process lifecycle: own process group, descendant groups collected before SIGKILL, exit hook, boot-time reap with ps command check against pid reuse, remote teardown.
- JSON-RPC layer: request timeouts, failAll on exit, unknown server requests answered with -32601, handler throws answered as errors.
- Cursor/Grok: argv `--` before prompt, model id regex, env stripped of keys, 8 MB line cap, tripwire reads the shared policy and git-hook defence (core.hooksPath=/dev/null in routes.git.ts) so a planted hook does not run under Tabs' commit.
- cli-chat: prompt capped at 110 KB for argv, tool results indented and tag-defanged, MCP host parks calls to the loop's gate, max 4 live runs, stall timer, kill on abort.
- Attachments: images refused for Cursor/Grok by `attachRefusal` before reaching argv-only engines; Codex gets data URLs.

## Not covered
- Real CLI protocol drift for Cursor and Grok (docs not fetched; nothing was run).
- remote engine bridge (claude-code/remoteengine.ts), shipself git flow, claude-plan package beyond its use by cli-chat, usage-limit auto-resume in runner retry.ts.
- Codex sub-agent thread linking (subagents.ts) and goal mapping (goal.ts) beyond a read of the call sites.
- Open PRs #1512-#1519: none of the findings above touch their areas by name; diffs not inspected.
