# ACP (Agent Client Protocol) as a coding engine: spike

Researched 2026-11-18. Question: could one thin ACP engine plus per-agent command config replace the hand-written Claude Code, OpenCode and Codex adapters behind `CodeEngine` without losing Boathouse's approval guarantees?

**Recommendation: partially. Do not replace Claude Code or Codex. Ship ACP as an additional, Dev-mode "other agent" engine (Gemini, Cursor, Goose, Copilot CLI and the other ~45 agents) behind a leak detector. Consider replacing OpenCode only after a real-turn test shows OpenCode can be held to ask-for-everything over ACP (section 5).** The reason is structural: ACP lets the agent *ask*, it gives the client no way to *make* the agent ask. Our native adapters get their guarantee from controls ACP does not carry (Codex `approvalPolicy: untrusted`, OpenCode per-session rules, Claude `canUseTool` on the SDK itself).

## 1. What ACP is today

| Fact | Value | Source |
| --- | --- | --- |
| Transport | JSON-RPC 2.0, newline-delimited, over the agent's stdio | agentclientprotocol.com/protocol/overview |
| Stable protocol version | **1** ("the current stable ACP protocol version is `1`"). `schema/v2` exists in the repo; the Claude adapter serves v1 and v2 (`CLAUDE_AGENT_ACP_PROTOCOL=auto`). The version is one integer, bumped only for breaking changes; the agent echoes the client's version or answers with its own. | github.com/agentclientprotocol/agent-client-protocol; /protocol/initialization |
| License | Apache-2.0 | same |
| Agent methods | `initialize`, `authenticate`, `session/new`, `session/prompt`; optional `session/load` (`loadSession`), `session/set_mode`, `logout`; notification `session/cancel` | /protocol/overview |
| Client methods | baseline `session/request_permission`; optional `fs/read_text_file`, `fs/write_text_file`, `terminal/*`, `elicitation/create`; notification `session/update` | same |
| `session/update` variants | message/thought chunks, `tool_call`, `tool_call_update`, `plan`, commands, mode and config updates, `usage_update`, `notice`, compaction | /protocol/prompt-turn |
| Permission shape | request `{sessionId, toolCall, options:[{optionId,name,kind}]}`; answer `{outcome:"selected",optionId}` or `{outcome:"cancelled"}`. Kinds: `allow_once`, `allow_always`, `reject_once`, `reject_always`; "the Agent stores 'always' decisions and decides their scope". | /protocol/tool-calls |
| Tool-call kinds | read, edit, delete, move, search, execute, think, fetch, switch_mode, other. Content: text, `diff {path, oldText|null, newText}`, terminal. `rawInput` is optional. | same |
| Cancel | Client sends `session/cancel` (notification) and MUST answer every pending permission request `cancelled`. Agent SHOULD stop LLM calls and tools, MAY send final updates, MUST answer `session/prompt` with stopReason `cancelled`. Nothing says what happens to a tool already running. | /protocol/prompt-turn |
| fs / terminal | Optional client capabilities. A client that omits them tells the agent not to call them ("MUST treat omitted capabilities as UNSUPPORTED"). | /protocol/initialization |
| TypeScript SDK | `@agentclientprotocol/sdk` **2.8.0**, published 2026-11-18; five releases in 16 days (2.4.0 on 11-02). Peer deps `zod ^3.25.76 \|\| ^4` and `@modelcontextprotocol/server ^2.4.0`. | npm registry |

**SDK decision: not added.** The client side we need is ~60 lines (`rpc.ts`), the SDK is on a weekly 2.x cadence and drags two peer dependencies into the server package. Revisit when the cadence slows. No `pnpm-lock.yaml` change.

## 2. Who speaks ACP, and how (checked 2026-11-18)

| Agent | How invoked | Permission coverage | Auth | Cancel |
| --- | --- | --- | --- | --- |
| **OpenCode** 2.0.20 (installed) | native `opencode acp` | **Verified live (no login, isolated HOME):** `initialize` v1, `loadSession`, session `close/delete/fork/list/resume`, `authMethods:[opencode-login]`, `session/new` returns model and mode options (build, plan). Docs: permission requests offer allow once / always / reject once, with `diff` content; the owner's configured rules still decide *whether* it asks (the default `build` agent allows everything: `docs/opencode-engine.md`). One prompt at a time; no MCP over ACP; subagent (child session) permission requests are tagged. | its own `opencode auth login`; `authenticate` accepts only `opencode-login` | pending permission requests are rejected on cancel (docs) |
| **Claude Code** | Zed's adapter `@agentclientprotocol/claude-agent-acp` **0.108.1** (successor of `@zed-industries/claude-code-acp` 0.16.2, both still on npm). Wraps the Agent SDK. | `canUseTool` becomes `session/request_permission`, but Claude Code applies its own rules first. Read from the 0.108.1 dist: `settingSources: ["user","project","local"]` (the owner's allow rules skip the ask), modes default/acceptEdits/plan/dontAsk/auto/**bypassPermissions (advertised by default)**, `allow_always` options that write rules, client `_meta.claudeCode.options` spread over the SDK options. | `claude /login` or `ANTHROPIC_API_KEY`. A `--hide-claude-auth` flag makes the adapter refuse Free/Pro/Max/Team subscriptions ("must never bill a claude.ai subscription"): Anthropic's terms are a live concern for it too. | SDK interrupt, stopReason `cancelled` |
| **Codex** 0.164.0 (installed) | **no native ACP** (`codex --help` has no `acp`; `app-server` is its own protocol). `@agentclientprotocol/codex-acp` **2.7.0** (successor of `@zed-industries/codex-acp` 0.16.0) wraps `codex app-server`. | Read from the 2.7.0 bundle: modes `read-only` (`on-request`, read-only sandbox), `workspace-write` (`on-request`), `agent` ("auto review": only unsafe actions asked, reviewer `auto_review`), `agent-full-access` (`never`). **No mode uses `untrusted`**, the policy our adapter pins. Permission requests go through the adapter's own extension docs. | ChatGPT login, or `CODEX_API_KEY` / `OPENAI_API_KEY` | `session/cancel` (details undocumented) |
| **Gemini CLI** 0.68.0 (not installed) | `gemini --acp` (older: `--experimental-acp`) | `setSessionMode` changes the approval level (e.g. auto-approve). Docs describe fs as **proxied through the client**, so declining fs may change its behaviour (untested). Docs also say Gemini CLI was replaced by Antigravity CLI for unpaid and Google One users on 2026-06-18. | Google sign-in or API key | `cancel` |
| Others | ~50 listed at agentclientprotocol.com/overview/agents: Cursor CLI, GitHub Copilot CLI (public preview since 2026-01-28), Goose, Kiro CLI, Qwen Code, Kimi CLI, Mistral Vibe, Augment, Junie, Factory Droid, Pi (adapter), and more | not checked per agent; assume "agent decides" | per agent | per agent |

Local tools found: `claude` 2.1.306, `codex` 0.164.0, `opencode` 2.0.20; `gemini` is not installed. Only `opencode acp` was run, in an isolated HOME/XDG, and no prompt was sent. The adapters were read as downloaded tarballs, never run.

## 3. The prototype (`plugins/acp-engine/`)

One engine, any ACP agent command. Not selectable yet: `acp` is not in protocol's `CODE_ENGINES` (the plugin is in BUILTIN, off by default and hidden), and the command comes from `BOATHOUSE_ACP_COMMAND` (a JSON array) until a settings page exists.

- `rpc.ts`: JSON-RPC peer and `startAgent` (own process group, `process.on('exit')` kill). `query.ts`: the `CodeEngine.query`. `perm.ts`: ACP tool call to the Claude tool the policy knows. `fakeacp.mjs`: scripted agent. `index.ts`: registers engine `acp` and the manifest.
- **Handshake:** `initialize {protocolVersion:1, clientCapabilities:{}}` (no fs, no terminal, so the only request an agent can make of us is permission; anything else gets -32601), `session/new {cwd, mcpServers:[]}` (the owner's MCP servers are not passed), or `session/resume` / `session/load` (replay muted) for resume, optional `session/set_mode` pin. A pinned mode the agent does not offer fails the session.
- **`session/update` to SDK messages:** text chunks joined and flushed before each tool call and at turn end; `tool_call` to `tool_use` (execute=Bash, edit=Write/Edit per diff, delete/move=Bash `rm`/`mv`, read, search=Grep, fetch=WebFetch, unknown=`mcp__acp__<title>`, which the policy never auto-allows); `tool_call_update` completed/failed to `tool_result`; `plan` to `TodoWrite`; prompt `stopReason` to `result`.
- **`session/request_permission` to `canUseTool`:** one gate call per file/command with exact text. Allow answers the agent's **`allow_once`**; deny answers `reject_once`; no suitable option, a throwing gate, or any interrupt answers `cancelled`. `allow_always` and `reject_always` are never chosen.
- **Stop:** `close()` sends `session/cancel`, then SIGKILLs the agent's group and every descendant group (reuses `killGroup`). `interrupt()` (owner's Esc) aborts pending asks, sends `session/cancel`, waits 5 s for `stopReason: cancelled`, then kills the group.
- **Leak detector:** a mutating call (execute, edit, delete, move, fetch) that goes `in_progress`/`completed` with no approval from us fails the session with a message naming the cause. It cannot undo the call that already ran.
- **Attended chats only** (`rec.source === 'user'`) unless the agent config says it is metered: ACP never reveals whether the agent bills a subscription. Same rule as Claude plan, OpenCode and Codex.

Results: `packages/server/src/plugins/acp-engine/acp.test.ts`, 21 tests, no network, stable over 3 runs, `pnpm typecheck` clean, `coreimports`/`contract`/`boot` plugin tests pass with the plugin in BUILTIN. They cover translation, exec approve/deny with permission-before-run ordering, edit approve/deny with absolute paths, read, "only allow_always on offer" (answered cancelled), a throwing gate, an fs request refused, interrupt (cooperative, with a pending approval, and a stubborn agent killed after the grace period), Stop killing an approved `sleep 300` in its own group, pinned mode and mode-switch repair, attended-only, sign-in hint, and the leak detector.

Live probe (opt in): `BOATHOUSE_LIVE_ACP=1 npx tsx --test src/plugins/acp-engine/live.test.ts` from `packages/server`. Runs the real `opencode acp` through our engine in an isolated HOME/XDG and a temp git repo: initialize and `session/new` succeed signed out, the first message is a `system/init` with an `ses_` session id, the pid is recorded, the agent is gone after `close()`. Passed. No prompt, no model call.

Not done: real turns on any agent (needs sign-in), settings page, protocol/UI wiring, e2e, an `isProcess` check by the configured command, token usage from real agents (the `usage` field on the prompt response is read if present; v1 does not guarantee it).

## 4. Where approvals leak (adversarial)

1. **The agent decides whether to ask.** The permission request is the agent's courtesy. Claude Code skips it for anything its rules allow (the adapter loads user, project and local settings); Codex's `workspace-write` mode runs in-workspace edits and sandboxed commands with no request; Codex's `agent` mode only asks for "unsafe" actions; OpenCode asks only what its config says. Boathouse's Claude path and our Codex adapter close this with controls ACP lacks. Over ACP the only mitigation is the leak detector (after the fact) and per-agent launch profiles.
2. **Codex loses `untrusted`.** Our adapter asks before every command except Codex's own read-only list and every patch. `codex-acp` has no equivalent. Moving Codex to ACP means in-workspace edits run unasked. **This alone rules out replacing the Codex adapter.**
3. **OpenCode loses session rules.** Our adapter creates each session with `* ask` and denies `execute` (Code Mode, which has a bare `fetch`), `subagent` and `question`. ACP `session/new` has no permission field. Config-level rules (`OPENCODE_CONFIG_CONTENT`) are the only lever and their precedence against the default `build` agent is **unverified**: proving it takes one real model turn, which this spike did not run.
4. **Approving a description, not an action.** `rawInput` is optional. Without it the gate sees `title`, which the agent writes ("Run tests"). The policy and the card would judge a label. ACP also does not bind the approved content to what runs: the same `toolCallId` can be updated afterwards. Native Codex and OpenCode bind approval to the item or request. Mitigation, implemented: an execute call with no `rawInput.command` is gated as `mcp__acp__execute_unspecified` (never auto-allowed), and unknown kinds as `mcp__acp__<title>`. The remaining gap is the update-after-approval case, which only the leak detector and a per-agent profile can narrow.
5. **Persistent "always" decisions.** Every ACP agent can store one. We never pick them, but the owner's own use of the same agent elsewhere (Zed, Terminal) leaves saved rules that skip us. Our OpenCode status already counts these and refuses; that does not generalise. The leak detector turns it into a failed session instead of a silent one.
6. **The agent changes its own mode.** `session/set_mode`, `current_mode_update`, and the `switch_mode` tool kind. The engine restores a pinned mode and gates `switch_mode` as an MCP-style call. An agent that offers `bypassPermissions`/"yolo" by default (Claude adapter, Codex `agent-full-access`) must have the mode pinned, which needs a per-agent profile.
7. **Subagents and child sessions.** OpenCode and codex-acp run children in their own sessions with their own rules. We answer only our `sessionId`'s requests and cancel others, which is safe but means a child's work is invisible in our transcript.
8. **Config is a second path.** The agent's own MCP servers (owner's `~/.claude`, `opencode.json`) and hooks run under the agent's rules. We pass `mcpServers: []`, which does not stop the agent's own.
9. **Reads.** Claude Code and Codex read freely; the leak detector excludes `read`/`search`. Today's adapters make the same call per policy, so this is parity, not a regression.
10. **Cancel is cooperative.** A running tool keeps running until the agent kills it; a stubborn agent ignores `session/cancel`. Our kill covers descendant process groups (a command that `setsid()`s and reparents first escapes, as with the existing adapters).
11. **Auth and terms.** ACP says nothing about who pays. The Claude adapter's own `--hide-claude-auth` flag shows the sensitivity. Attended chats only is the default and an agent only becomes unattended-capable by explicit configuration that it uses an API key.

## 5. What we would lose per adapter

| | Claude Code | OpenCode | Codex |
| --- | --- | --- | --- |
| Approval guarantee | `canUseTool` on the SDK directly vs adapter-mediated, with settings allow rules in between | per-session `* ask` + denies vs config-only | `untrusted` vs `on-request`/`never` modes |
| Cost / tokens | real `total_cost_usd` and `modelUsage` vs ACP v1 `usage_update` (draft RFD for cost) | tokens; same | tokens only today; same |
| Resume | SDK resume vs adapter `session/resume` (v2 baseline) | `session/resume` is native | adapter `session/load` replay only |
| MCP passthrough | per-session MCP gating we own vs adapter-owned | not over ACP | adapter-owned |
| Process control | SDK abort vs adapter's CLI child | one `serve` per Bot vs one `acp` per session | app-server group kill vs adapter + app-server |
| Streaming detail | rich SDK stream (thinking, subagents, partials) vs coarse ACP chunks | commands, diffs, forms | review/goals extensions are AIR-only |

## 6. Migration plan and effort

| Step | What | Effort |
| --- | --- | --- |
| 0 (this PR) | Engine, tests, leak detector, docs | done |
| 1 | `acp` in protocol `CODE_ENGINES`; Dev-mode settings page: command, args, pinned mode, "metered" flag, presets (OpenCode, Gemini, Cursor, Goose); exact `isProcess` by configured command basename; e2e spec | 3 to 4 days |
| 2 | Real-turn QA on Gemini and one more agent in isolated homes: does it ask for exec, edit, delete? what does the leak detector see? record per-agent profiles (pinned mode, env isolation, known skips) in this doc | 3 to 5 days, needs sign-ins |
| 3 | OpenCode decision: real turn over `opencode acp` with `OPENCODE_CONFIG_CONTENT` `* ask`; if it asks for every exec and edit and Code Mode is deniable, retire `opencode/client.ts` (578 lines) in favour of the ACP engine plus a preset; if not, keep both | 2 days, if yes |
| Never | Claude Code and Codex: keep native. | n/a |

Risks: ACP v2 (the SDK is already 2.x and adapters serve both) can change `session/update` shapes and permission options; the engine pins v1 and fails on any other answer. The adapters are third-party and ship weekly; a pinned `npx` version per agent is a supply-chain surface (the command runs with the owner's privileges), so the command stays an owner-only setting and never derives from model output.

## 7. Open questions for the owner

1. Is "any ACP agent in Dev mode, attended chats only, leak detector on" worth the settings page, or is OpenCode, Codex and Claude Code enough?
2. If OpenCode passes step 3, retire its adapter?

## 8. Productionised (feat/acp-engine, coding-orchestration PR 3)

Shipped as a visible "Other agents" card on Settings > Models, not behind Dev mode. Decisions and what changed from the spike:

- **Engine:** `acp` is in `CODE_ENGINES` (PR 0), registered with `enforcesAsk: false` (the agent decides what it asks about). The plugin `acp-engine` is on by default and hidden from the Plugins page like `opencode`. No `@agentclientprotocol/sdk` dependency: the spike's 60-line `rpc.ts` stays, so no lockfile change.
- **Agents:** a list in the plugin's own collection `acp_agents` (not `settings.plugins`, which a paired device can PUT), written only by the owner-only `PUT /api/acp/agents` and re-validated on every read. A custom command is a bare PATH name or an absolute path, never relative. Each entry: a preset (select: Gemini CLI `gemini --experimental-acp`, OpenCode `opencode acp`, Grok, Kiro `kiro-cli acp`; Claude Code and Codex have no ACP preset because the native engines give them real approvals, and registry adapters for them are hidden from Browse with a note) or a custom local command (the only free text), an optional display name, an enable switch. A preset runs the template, never stored text. The Grok args are not confirmed against a real install.
- **Not installed:** the binary is looked up on PATH, the usual install dirs and the login shell. Missing = "Not installed" in the card and a plain refusal at start. Nothing is ever installed or downloaded.
- **Browse agents:** the ACP Registry index is fetched only when the owner opens Browse, cached in memory only, and every entry is validated strictly (id, name, description, exact version, npx or uvx package with an exact version, args as plain tokens). An entry that fails is dropped whole; binary-archive entries are not offered. A pick fills the form (name, command, args); a missing binary shows the install command (`npm install -g <pkg>@<ver>` or `uv tool install <pkg>==<ver>`) with a Copy button for the owner's Terminal. The command name is the package's own name, which the owner can edit.
- **Start by name:** "use gemini for this" (`gemini`, `kiro`, `grok`, `other agent`, `acp`; "codex" and "claude" stay native) maps to engine `acp`; the session's `model` records the agent word, matched to the configured agent at start. A word that matches nothing, or an agent that is switched off, is an error, never another agent.
- **Permissions:** every `session/request_permission` goes to the normal gate, so Ask first shows the approval card and Review/Act decide as for any engine. The answer is always `allow_once` or `reject_once`.
- **Leak detector:** runs in every step, on every update, first and inside a try/catch (a malformed update ends the session). Only `read`, `search` and an empty `think` are non-mutating (an allow-list; `other`, `switch_mode`, made-up and missing kinds count as mutating). A started call must be approved for exactly these gate inputs (a later update that changes the command ends the session), and a tool call under a foreign session id is a leak. In Ask first an unasked call ends the session; in Review and Act it is checked against the policy after the fact (force push or hard reset, unknown tools, rules set to deny or ask, sends/pays/deletes, tainted shell and web calls): if the policy would always have wanted a card, the session ends with the reason, otherwise it is audited and allowed. At most 3 permission requests wait at once. An approval is for the turn it was given in.
- **Attended only:** background and unattended runs refuse with a plain message. **Auth:** an `auth_required` error shows "<agent> isn't signed in. Run its login in Terminal", naming the agent's auth methods; Boathouse never calls `authenticate`.
- **Removed from the spike:** the env command, pinned mode, `unattendedOk`, the hidden/off gating.
- **Unverified with real agents:** no real turn on Gemini, Kiro, Grok or OpenCode ACP (fake agent only); the Grok launch args; whether each agent asks for exec, edit and delete in Ask first; the npx package name equals the installed command for every registry agent.
- **Attended only, per turn:** the engine is `attendedOnly`, and `claude-code/attended.ts` refuses a later message from a Bot or routine (also for a Codex session on a ChatGPT sign-in). **No standing allow:** an engine with `enforcesAsk` false never gets "Always allow for this session" (`mcp__acp__*` names never either).
- **Agent output limits:** stdout is read as UTF-8 and one JSON line is capped at 16 MB (past that the agent is killed and the session fails). The registry download is streamed with a 5 MB cap and ignored seams: `BOATHOUSE_ACP_REGISTRY_FILE` is read only by a sealed test server. Binary lookup is async, cached, and the login shell is `-lc`, not interactive. Boot recovery matches the exact executable recorded at spawn (custom agents included), never a name.
- **Registry entries** are installed only if the binary's realpath sits inside that package's own install dir (npm `node_modules/<pkg>`, uv `tools/<pkg>`); launcher and interpreter commands (npx, sh, node, python, ...) and approval-loosening args (`--yolo`, `--dangerously-*`, ...) are rejected; names have control, bidi and zero-width characters stripped. Intent words match an agent by id, preset, whole label or one whole word of the label, never a substring.
- **The agent labels its own permission options:** `allow_once` and `reject_once` are what the agent says they are; Boathouse picks by `kind` and cannot verify what an option does.
- **Not done:** the plan's one owner card on a Bot-started ACP session naming the limit (agent decides what it asks) touches the start card in `claude-code/tools.ts`, which is being edited for #1043; left for a follow-up.
