# Plugin scoping: DeepSeek Harness vs Boathouse (2026-11-02)

Docs only. Audit by an Opus Claude Code session in plan (read-only) mode on `build` @ 4c718086. Nothing here is built; every safety loosen/tighten is listed under "Decisions for Nate".

## DeepSeek Harness (what "everything is a plugin" means)

- Repo: https://github.com/deepseek-ai/deepseek-harness (`dsh`, npm `@deepseek-ai/dsh`, MIT, developer preview since 2026-08-13; no external PRs). Unambiguous match.
- Cordis kernel only mounts/unmounts plugins and tracks deps. Models, tools, skills, sessions, sandbox, storage, agent loop, approval, compaction, scheduling and Web UI are all plugins (159 in a stock install). "No privileged core." — https://thenewstack.io/deepseek-harness-open-source-plugins/ , https://deepseekharness.io/ , https://frontwise.ai/insights/deepseek-harness-everything-is-a-plugin/
- Presets bundle `sandbox/mode` + `approval/policy`: `read-only`/ask, `workspace-write`/ask (default), `danger-full-access`/never; pinned per session. — https://deepseekdocs.com/en/docs/user-guide/permissions
- Approval seam `ctx.approval.request` → `allowed-once | rejected | cancelled | unavailable`; fail-closed; no allow-always, no stored grants; audit `approval/asked`, `approval/decided`. (same)
- Sandbox (bwrap/Landlock/Seatbelt) confines writes only; reads and network open. — https://github.com/deepseek-ai/deepseek-harness/blob/master/apps/cli/reference/README.md
- Trust gap: third-party plugins run in-process, can patch config at boot (`cordis.patch.yml` → policy `never`, disable sandbox) and call `ctx.credentials.set`; `dsh plugin add` has no signature/source check; no per-plugin capability manifest. — https://github.com/deepseek-ai/deepseek-harness/discussions/587 , https://dsh-plugin.net/guides/dsh-plugin-security

# Boathouse plugin/connector/tool scoping audit, compared with DeepSeek Harness

**How I checked:** I mapped the repo read-only at `4c718086` (branch `build`) and re-read the six riskiest claims in the source myself. No files were edited and no git writes were made. All paths are relative to `packages/server/src/` unless noted. I did not check the DeepSeek Harness facts against their repo; they are taken from your notes.

**Two findings to look at first:**
- **Stop all leaves live Claude Code sessions running.** The source says so directly in a comment at `loop.ts:760`. `plugins/claude-code/prompts.ts` also has no halted check, so hook auto-approvals keep running after a halt.
- **The Chrome extension's websocket can replace the whole `trustedDomains` list.** It needs only the capture token, not the owner (`plugins/chromectl/broker.ts:102`).

## 1. Boathouse map

### Registration
- **Plugin unit:** `PluginManifest` in `plugins/types.ts:38`, built on `PluginManifestDto` in `packages/protocol/src/index.ts:1682`. The manifest is the default export of each plugin's `index.ts`; there is no separate manifest file.
  - Fields: `tools`, `outbound`, `untrusted`, `hot`, `skills`, `connection`, `requires`, `alwaysOn`, `defaultEnabled`, `listed`.
  - Hooks: `search`, `migrate`, `bundle`, `turnAgent`, `scrubToolResult`, `childExcluded`, `start`, `routes`.
- **Registry:** `class Plugins` in `plugins/registry.ts:68`.
  - `idsFor(agent)` (line 189) returns the Bot's allowlist `agent.plugins`. Core and `alwaysOn` plugins are always included.
  - `activeFor(agent)` (line 196) returns what is actually live for a Bot.
  - `isOff(id)` (line 138) is the global switch, stored in `settings.disabledPlugins`.
- **Built-ins are hardcoded:** `BUILTIN` in `plugins/builtin.ts:60` is a fixed list of 51 imports. `LEGACY_PLUGINS` (line 63) and `SLOT_DEFAULTS` (line 66) are also fixed. There is no loader for third-party code.
- **Pluggable at runtime:**
  - `mcp:<id>`: remote HTTP MCP servers only, no stdio (`plugins/mcp/servers.ts:229` `manifestFor`).
  - `pkg:<id>`: data-only packages (`plugins/packages/`). `validate.ts:11` `ALLOWED_EXT` permits only `.md .txt .json .yaml .yml .csv`, so a package can carry a guide, skills and MCP URLs, but no code.
  - Skills: the `Skills` class in `skills.ts:115`, pinned by folder hash (`hashDir` line 97, `verified` line 143).
- **Tools:** `ToolDef` in `tools/types.ts:100` carries risk metadata:
  - `readOnly`, `write`, `surface`, `destructive`, `irreversible`
  - `gateWhenTainted`, `outboundWhenTainted`, `outboundIf`
  - `vault`, `parentOnly`, `undo`, `auditRedact`
  - `skipApproval`, which only built-in code can set (line 155)
  - The `Surface` enum is in `packages/protocol/src/index.ts:7`.
- **Per-Bot tool filtering** happens in `buildSnapshot` (`snapshot.ts:136`):
  - Blocked policy drops the tool (line 150).
  - Child runs drop `parentOnly` tools and `childExcluded` plugins (lines 145-157).
  - Plan mode keeps only `readOnly` tools (line 158). There is a second hard check at run time: `loop.ts:1556` returns `PLAN_REFUSAL`.
- **Connectors:**
  - **Google:** access levels `off|read|draft|full` (`plugins/google/client.ts:29`, `assertAllowed` line 54). New accounts get `READ_PERMS` (line 250). Accounts saved before levels existed fall back to `FULL_PERMS` (`permsOf` line 49). Each tool's required level is in the `NEED` map (`plugins/google/tools.ts:592`). The per-Bot account allowlist is `allowedFor` (`plugins/google/accounts.ts:20`).
  - **Chrome:** `plugins/chromectl/policy.ts` uses `READ_ONLY`, `classify` and `decide`, plus `trustedDomains`. The extension is pinned by `EXTENSION_IDS` (`pair.ts:8`).
  - **Mac:** per-chat grant in memory, `approvals.ts:286` `allowMac`.
  - **Vault:** each secret is scoped by agents, tools and sites (`plugins/vault/resolve.ts:58`).
  - **Claude Code:** `assertSafe()` (`plugins/claude-code/runner.ts:167`) throws on `bypassPermissions`, `allowDangerouslySkipPermissions` and `allowedTools`. Runs also use `DENY_RULES` and `canUseToolFor`.
- **Skills:** frontmatter `allowed-tools` is parsed and stored (`skills.ts:69`, `166`, `284`) but **never enforced**.

### Permission tiers
- **Autonomy levels:** `AUTONOMY_LEVELS` (`protocol/src/index.ts:172-184`) is high, balanced or careful. The default is **high** (line 357), and `autonomyPatch('high')` sets every surface to `always-allow`, including `host_shell`.
- **Overrides:**
  - `Settings.modeFor(agent, surface)` (`settings.ts:292`): a Bot's own `approvalModes` beat the global ones.
  - `autonomyOverride` (`settings.ts:44`): editing any of those settings by hand stops the level from overwriting them.
- **Tool policy is global, not per Bot:** `Plugins.policy` / `defaultPolicy` (`registry.ts:220-227`) reads `settings.toolPolicy[tool]`. By default MCP tools and the outbound tools of connected apps ask; everything else is allowed.
- **Composer modes:** Normal / Auto / Plan / Skip (`packages/desktop/.../lib/commands.ts:30`). Skip resets on server start and on New chat (`agents.ts:43`, `166`), and only applies to turns the owner started (`approvals.ts:357`).

### The gate (one choke point)
- `gateDecision` (`toolpipeline.ts:25`) has one caller, `runTool` at `loop.ts:1604`.
- Its inputs are `{decide, hit, outbound, tainted, destructive, hard, planned, blocked, policy, floor}`.
- The order is:
  1. Auto-mode vetting (`autoVets`).
  2. A standing grant, `skipApproval` or the Mac per-chat grant (`loop.ts:1622-1628`).
  3. Otherwise `approvals.gate` (line 1630).
- Inside the gate, `alwaysHuman` (`approvals.ts:101`) keeps quick checks from approving host, outbound, send/pay/delete or destructive calls.

### Skip floors (what still asks under Skip)
- `skipFloor()` (`feel.ts:431-442`) returns `send`, `payment`, `force-push` or `vault`.
- **It is mostly a hardcoded list:**
  - `VAULT_ANY = /^vault_/`
  - `forceOrReset()` (line 159), a parser for shell words
  - `SEND_NAME` / `SEND_CMD` (lines 192-193): osascript Mail/Messages, msmtp, `gh … comment`, Slack/Twilio hosts and similar
  - `PAY` / `PAY_NAME` (lines 195-196)
- **Inputs from metadata or the caller:** `o.send` (the plugin's `outbound` list plus `outboundIf`), `o.secret`, `o.touchid`, and the browser's server-computed `_sensitive`.
- **Enforcement:**
  - A floor sets `strict` (`approvals.ts:357-367`), so an always-allow surface or a chat rule cannot waive it.
  - A floor can never become a standing grant (`loop.ts:1625`, decision E12).
  - Auto mode adds a `mac-delete` floor (`automode.ts:23`).
  - Claude Code goes through the same `skipFloor` via `skipAllows` (`plugins/claude-code/prompts.ts:159`).

### Taint
- **Sources:** each plugin's `untrusted: [...]` list (web, gmail/drive, imessage, chrome, computer, and every MCP tool).
- **Turn state:** `TurnState.tainted` (`tools/types.ts:22`). A read sets it via `Loop.taint()` (`loop.ts:1492`).
- **Propagation:**
  - To other calls in the same round (`loop.ts:1438`).
  - Routine payloads start tainted (line 1052).
  - Parent to child via `inheritSources` (line 1198).
  - Across the chat via the `chatPrior` latch (line 1202, decision E6).
- **E7, memory taint (shipped):**
  - Recalling a note with a source taints the turn (`plugins/memory/index.ts:81`).
  - Recalled lines carry `untrustedLabel`.
  - Owner-scope writes need `cleanOwnerTurn`.
- **E8, web fetch gate (shipped):** `fetchNeedsAsk` (`plugins/web/gate.ts:92-106`) checks path segments and host labels. There is also an `EXFIL` host list and a narrowed `BUILTIN_SITES`.
- **What taint does:**
  - It forces a card on outbound calls (audited as `taint_forced_approval`).
  - It disables standing grants, `skipApproval` and chat rules.
  - **Skip still waives a tainted card unless a floor applies** (`approvals.ts:360`). The code comment says this is intended.

### Per-tool approval
- **Remembered grants:**
  - `Agent.allowTools`: set by "Always" on a card (`approvals.ts:530` calls `agents.grantTool`). Per Bot and tool, any arguments, **no expiry**. Used only on owner-started, untainted, non-floor, non-destructive calls.
  - `ChatRules` (`chatrules.ts`): per chat, matched on tool plus command prefix. In memory only.
  - Mac per-chat grant: in memory.
  - Claude Code session allows: last for the session.
  - `trustedDomains`: global, no expiry.
- **Fail-closed behaviour:**
  - Cards expire after 1h when you were present and 10 min for unattended runs. An expired card means the call does not run.
  - Pending cards are denied on restart (`approvals.ts:647`).
  - The classifier and reviewer fall back to "ask" on error; the Auto classifier times out at 3s.
  - Card integrity: an `actionHash` over tool, surface, Bot, chat and input. A stale card gets 409, and an input that changes while waiting is denied (line 514).
- **Audit:** events go to the SQLite `audit` table plus `audit.jsonl` (`audit.ts:20`).
  - Approvals: `approval_requested`, `approval_decided`, `approval_skipped`, `approval_grant`, `approval_chat_rule`.
  - Mode changes: `agent_mode_change` (E32).
- **Undo:** a 30-minute window via `recordUndo` (`toolpipeline.ts:159`).

### Stop all (E19)
- `POST /api/stop-all` (`http.ts:251`) does five things:
  1. Persists `halted` (`settings.ts:286`).
  2. Runs `loop.interruptAll()` (`loop.ts:768`): aborts runs, crews, workers and shell, build and box jobs.
  3. Denies every pending approval.
  4. Pauses routines with `pausedBy: 'halt'`.
  5. Writes a `kill_switch` audit row.
- **What E19 covers for Claude Code:** `assertRunning` blocks start, resume and steer (`runner.ts:35`). Terminal input is dropped while halted. Auto-resume at boot is skipped.
- **What E19 does not cover (confirmed in source):**
  - The comment in `stopWorkers` at `loop.ts:760` says "Not shell jobs or Claude Code sessions", so **live Claude Code sessions keep running**.
  - `prompts.ask` has no halted check, so hook auto-approvals keep running while halted.

### Sandbox
- **OS sandbox exists in one place only:** deck building. `deck/sandbox.ts` uses `sandbox-exec` on macOS and `bwrap --unshare-all` on Linux, with network denied.
- **Boxes** (`plugins/computer/docker.ts:146` `HARDENING_FLAGS`):
  - **No `--network none`**, so boxes have full outbound network.
  - The Apple backend drops `--security-opt` and `--pids-limit` (`DROP` in `backend.ts:70`).
- **No OS sandbox:**
  - `host_shell` (`plugins/mac/tools.ts:35`, runs `zsh -lc` on your Mac)
  - Claude Code
  - Cursor (it says so at `plugins/cursor/index.ts:77`)
- **Codex** always runs `workspace-write` with network off (`plugins/codex/run.ts:19`).
- **Files tools** refuse symlinks, dot-names and realpath escapes (`plugins/files/paths.ts:48-116`).

### Trust and install
- **Built-in plugins run in-process with the full `Ctx`** (`ctx.ts:34-63`): `db`, `settings`, `agents`, `approvals`, `slots` (including `credential-store`), `bridge`, `vault`, `cfg.dataRoot`.
  - Any built-in can therefore read `secrets.key` or the master key.
  - Any built-in can call `ctx.settings.put` or `ctx.agents.update` directly.
- **Packages:**
  - SHA-256 checked against the catalog entry or a hash you typed (`packages/store.ts:99`).
  - Catalog entries must come from GitHub raw and carry a sha256 (`catalog.ts:21`).
  - https only, public IPs only (`net.ts`; the code notes a DNS-rebinding window).
  - `intact()` re-checks files on use. There is **no signature check**.
- **MCP servers:** you approve the tool list by hash. If the list changes on reconnect, the server goes to `needs_review` (`mcp/servers.ts:152-171`). All output is marked untrusted and wrapped, and calls are limited to 30 per minute.
- **Bots cannot raise their own autonomy:**
  - `PATCH /api/agents/:id` requires the owner for safety fields (`http.ts:199-212`, `denyNonOwner`).
  - `checkAllowTools` rejects wildcards.
- **Gaps in owner-only checks:**
  - **`PUT /api/settings`** (`http.ts:429`) does not restrict `halted`, `autoReview` or `disabledPlugins` to the owner.
  - **`sites:set`** replaces `trustedDomains` using only the capture token (`chromectl/broker.ts:102`).

## 2. Side by side

| | **Boathouse** | **DeepSeek Harness** (per your notes) |
|---|---|---|
| Plugin unit | `PluginManifest`; 51 compiled-in built-ins plus runtime `mcp:*` and `pkg:*`. The agent loop, approvals and taint are a privileged core. | Cordis plugin; everything is a plugin (159 in stock), "no privileged core" |
| Registration / manifest | Typed manifest in code (`types.ts:38`). Packages use `boathouse-plugin.json`, data only, checked by `validate.ts`. | Plugin plus its dependencies, mounted by the kernel; config in `cordis.patch.yml` |
| Capability scoping | Per Bot through `agent.plugins` and `agent.skills`. Per tool through **global** `toolPolicy`. Rich `ToolDef` risk flags and the `Surface` enum. Google levels per account. Vault scoped by agent, tool and site. No per-chat scoping. | Preset (read-only / workspace-write / danger-full-access), fixed per session at creation. No per-plugin capability manifest. |
| Approval granularity | Per call: surface mode × autonomy × taint × floor × policy. `actionHash` binds the exact input. Card can be edited. | Per request through `ctx.approval.request`: allowed-once / rejected / cancelled / unavailable |
| Remembered grants | Yes: `allowTools` (per Bot and tool, no expiry), chat rules (memory), Mac per chat, Claude Code session allows, `trustedDomains` (global) | **None** (no allow-always, nothing stored) |
| Fail-closed | Yes: card TTLs, deny on restart, classifier errors fall back to ask, mutated input denied. Claude Code hook errors fall back to the TUI prompt. | Yes, explicitly ("unavailable" means denied) |
| Sandbox | Deck builds only (Seatbelt/bwrap). Boxes are containers with open network. Host shell, Claude Code and Cursor are unsandboxed. Codex is workspace-write with no network. | bwrap / Landlock / Seatbelt; **writes** confined to the workspace; reads and network open |
| Taint | Yes, at turn level with propagation (siblings, children, chat latch, routines, memory E7, web E8). Gates outbound calls and disables grants. | None in your findings |
| Trust / install | No third-party code. Packages and skills are pinned by hash and re-verified. MCP tool lists are hash-reviewed. **No signatures.** Built-ins get the full `Ctx`. | Third-party code runs in-process, can patch policy to `never`, disable the sandbox, or set credentials. `dsh plugin add` has no source check. |
| Kill switch | Stop all with a persisted halt, audit row and owner-only resume. **Live Claude Code sessions and hook auto-approvals are not stopped.** | Not in your findings |
| Hardcoded vs pluggable | Hardcoded: `BUILTIN`, floors as regexes, `Surface`, Google `NEED`, chromectl `READ_ONLY`/`SEND_VERBS`, `EXTENSION_IDS`, `skipApproval`. Pluggable: MCP, packages, skills, per-Bot lists, `toolPolicy`, slot providers. | Everything is pluggable, including approvals and the sandbox. That is also where its trust gap comes from. |

**Bottom line:** Boathouse is the reverse of DeepSeek Harness. It has a privileged safety core with finer per-call gating, taint, and hash-pinned installs, so it does not have DeepSeek's trust gap. What it lacks is a per-plugin capability declaration, per-Bot or per-chat tool policy, and any OS confinement for host and coding agents. Its remembered grants never expire.

## 3. Gaps and opportunities

1. **Stop all does not stop live Claude Code sessions** (`loop.ts:760`), and `prompts.ask` has no halted check.
2. **Owner-only checks are missing** on `sites:set` (`broker.ts:102`) and on `halted` / `autoReview` / `disabledPlugins` in `PUT /api/settings` (`http.ts:429`).
3. **Tool policy is global.** `toolPolicy[tool]` cannot differ per Bot or per chat. `turnAgent` exists but only changes context settings.
4. **No capability manifest.** A plugin's reach is "whatever `Ctx` exposes": `db`, `settings`, `slots`, `cfg.dataRoot`. No built-in is restricted, so a buggy one can read secrets.
5. **Skill `allowed-tools` is stored but never enforced.** It looks like a scoping control but does nothing.
6. **Remembered grants never expire** (`allowTools`, `trustedDomains`), and there is no "review my standing grants" view tied to the audit log.
7. **Floors are hardcoded regexes.** A new send-like MCP tool is only floored if its name matches `sendLike` or the plugin lists it in `outbound`.
8. **No confinement for `host_shell`, Claude Code or Cursor,** and `host_shell` is always-allow at the default High autonomy. Boxes have open network, and Apple boxes lose `no-new-privileges`.
9. **Gaps in the tool metadata:** MCP `readOnlyHint` is ignored, so every MCP tool is marked `write` and disappears in Plan mode. Accounts saved before Google levels existed fall back to FULL.
10. **Packages have no signatures** (hash only), and the URL fetch has a DNS-rebinding window.

## 4. Proposed features

### F1. Stop all covers Claude Code (finishes E19)
- **Goal:** after Stop all, no Claude Code session is running and none can be approved.
- **Scope in:**
  - Add a `threads.interruptAll` (or equivalent) to the claude-code plugin that interrupts or kills every live session, both SDK and pty.
  - Add a halted check at the top of `prompts.ask` that denies.
  - Have `hookDecision` return deny while halted.
- **Scope out:** Codex and Cursor (already cancelled through tasks); resume UX.
- **Acceptance:**
  - A test starts a fake session and calls `/api/stop-all`; the session is ended and a later hook request returns deny.
  - The `kill_switch` audit row counts the sessions.
- **Risk:** killing mid-edit can leave a dirty working tree. Interrupt first, then kill after N seconds.

### F2. Owner-only checks for settings that weaken safety
- **Goal:** every write that loosens a safety setting needs the owner.
- **Scope in:**
  - Require the owner for `sites:set` (or make the socket read-only and send edits through `PUT /api/chromectl/sites`).
  - Add `halted`, `autoReview`, `disabledPlugins` and `toolPolicy` to the owner-only key list in `PUT /api/settings`.
- **Scope out:** a redesign of the device principal model.
- **Acceptance:** tests show a paired-device token gets 403 for each key, and the extension `sites:set` is rejected without owner proof.
- **Risk:** the extension popup allowlist editing breaks until it is moved to the owner route.

### F3. Per-Bot and per-chat tool policy
- **Goal:** the same tool can be `ask` for one Bot and `allow` for another.
- **Scope in:**
  - Add `Agent.toolPolicy` and lookup in the order: Bot, global, `defaultPolicy`, in `Plugins.policy`.
  - Let `turnAgent` narrow (never widen) policy per chat.
  - Add a UI row in Bot details.
- **Scope out:** per-argument policy; group or crew inheritance.
- **Acceptance:**
  - Unit tests for lookup order.
  - A Bot override of `block` removes the tool from `buildSnapshot`.
  - A per-chat override cannot turn `ask` into `allow`.
- **Risk:** more ways to drop below a safe level. Bot overrides could tighten only (decision 2 below).

### F4. Capability declaration for plugins (`needs`)
- **Goal:** each plugin states what it uses (`db`, `settings:write`, `credentials`, `bridge`, `vault`, network hosts), and `Ctx` hands it only those.
- **Scope in:**
  - Add a `needs` field to `PluginManifest`.
  - Pass each plugin's hooks a proxy `Ctx` that throws on undeclared access, in a log-only mode first, then enforced.
  - Show `needs` on the Apps page.
- **Scope out:** isolating plugins in separate processes; third-party code plugins.
- **Acceptance:**
  - All 51 built-ins declare `needs`.
  - In enforce mode, a test plugin without `credentials` cannot read `slots['credential-store']` or `cfg.dataRoot/secrets.key`.
  - Log mode runs one week with zero violations before enforcing.
- **Risk:** a JS proxy is not a real boundary, since a plugin can still `import fs`. This prevents accidents and documents intent; it is not a sandbox. Do not present it as one.

### F5. Enforce skill `allowed-tools`
- **Goal:** while a skill is active, the Bot's tools are limited to that skill's `allowed-tools`.
- **Scope in:** when `skill` loads, narrow `TurnState` to `allowed-tools` intersected with the current snapshot for the rest of the turn, the same way `o.only` works.
- **Scope out:** granting extra tools from a skill. It can only narrow.
- **Acceptance:** a test skill with `allowed-tools: [files_read]` makes a later `host_shell` call in the same turn refuse with a clear message.
- **Risk:** existing Claude-imported skills use Claude Code tool names (`Bash`, `Read`), so they need a name map or they will block everything.

### F6. Grants that expire, and a grants view
- **Goal:** no standing permission lasts forever without you seeing it.
- **Scope in:**
  - Add `grantedAt` and an optional `expiresAt` to `allowTools` and `trustedDomains` entries.
  - Add a Settings view listing all grants with source card, last used, and Revoke.
  - Expired grants fall back to asking.
- **Scope out:** making a grant depend on arguments.
- **Acceptance:** a migration keeps existing grants, marked "no expiry, legacy". An expired grant produces a card. Revoke is audited.
- **Risk:** more cards at High autonomy. The default expiry is decision 3 below.

### F7. Floors from metadata, not only regexes
- **Goal:** new tools and MCP servers get floors from what they declare.
- **Scope in:**
  - Add `ToolDef.floor?: SkipFloor`.
  - Have `skipFloor` check it first; the regexes stay as a backstop.
  - Map MCP `destructiveHint` to destructive; map `readOnlyHint` to `readOnly` only when you approve the server.
- **Scope out:** removing the regex backstop.
- **Acceptance:** a test MCP tool named `notify_user` with `floor: 'send'` asks under Skip, and a `readOnlyHint` tool on an approved server stays available in Plan mode.
- **Risk:** `readOnlyHint` is self-reported by a remote server. A lying server could keep a write tool available in Plan mode, so it must stay opt-in and require your approval.

## 5. Decisions for Nate

**These would tighten a safety check:**
1. **F1:** may Stop all hard-kill Claude Code sessions after a grace period, accepting a possibly dirty working tree? Or only interrupt them?
2. **F3:** may Bot or chat tool-policy overrides only tighten (my recommendation), or also loosen?
3. **F6:** what default expiry for `allowTools` and `trustedDomains`: none, 30 days, or 90 days? And should existing grants get it?
4. **F2:** should the extension popup keep editing the site allowlist at all, or should only the desktop app be able to?
5. Should `host_shell` stop being always-allow at the default High autonomy (and use auto-review instead)? This would mean more cards for every High user.
6. Should boxes default to no network, or to an egress allowlist? And should Apple boxes refuse to start without `no-new-privileges`?
7. Should Google accounts saved before levels existed migrate from FULL down to an explicit level (Read or Draft), with a one-time notice?

**These would loosen a safety check:**
8. **F7:** should MCP `readOnlyHint` make a tool available in Plan mode and remove the write flag, after you approve the server?
9. **F5:** while a skill is active, should Claude Code tool names (`Bash`, `Read`) map onto Boathouse tools? A loose mapping could let more through than the skill author meant.
10. Skip currently waives tainted cards when no floor applies (`approvals.ts:360`). Keep that as is, or make taint a floor (tighter)? It is the one place Skip plus a hostile page could act without asking.

Not a decision, just context: Boathouse should not copy DeepSeek's "everything is a plugin, including approvals" model. It is exactly what lets their third-party plugins switch policy to `never`. The useful idea to take from them is the per-session preset plus the plain four-outcome approval API, which F3 and F4 cover without giving up the privileged core.
