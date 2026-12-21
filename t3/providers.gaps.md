# T3 parity: providers, models, permissions, usage (audit 2026-12-19)

Searched with graphify-less reads plus rg for: Continue on, fallbackModel, resetsAt/rate_limit, compact/autocompact, ultrathink/ultracode, serviceTier/fast, favorite/hiddenModels/modelOrder, customModels, ACP/acp-registry, update now/brew upgrade, model-manifest/minVersion, approvalPolicy/acceptEdits/permissionMode, fan-out, antigravity/kiro/muse/pi/fx.

Engines now: claude-code, codex, cursor-cli, grok (packages/protocol/src/index.ts CODE_ENGINES). OpenCode, Cursor SDK and ACP engines were cut in faadcdfcc (packages/server/src/plugins/cutengines.test.ts).

| id | status | evidence / gap |
|---|---|---|
| providers-01 | partial | 4 of 10 engines; OpenCode/ACP cut; Antigravity, Kiro, Pi, Muse, fx absent |
| providers-02 | partial | claude-code/profiles.ts (CLAUDE_CONFIG_DIR, CODEX_HOME) for Claude and Codex only; no color/badge, Cursor/Grok none |
| providers-03 | partial | binary path via CodeConfig.cliPath; no per-instance env vars or launch args |
| providers-04 | have | claude-plan/status.ts, codex-cli/status.ts, cursor-cli/status.ts, grok-cli/status.ts (state, version, account, hint) |
| providers-05 | missing | only NOT_INSTALLED hints; no installer |
| providers-06 | partial | Claude OAuth + paste code (claude-plan/signin.ts), Codex device code (codex-cli/login.ts); Cursor/Grok none |
| providers-07 | missing | Claude autoupdater disabled (climgmt.ts DISABLE_AUTOUPDATER), Codex update check off; no update UI |
| providers-08 | missing | no version manifest |
| providers-09 | partial | engines enabled per Bot via plugins list and default-engine; not per repo |
| providers-10..15 | cut | ACP engine cut, faadcdfcc; cutengines.test.ts |
| providers-16 | have | claude-code/runner.ts SDK, profiles.ts, climgmt.ts, bgtasks; Claude auto mode refused on purpose (protocol codeClaude.ts:21) |
| providers-17 | cut | docs/internal-browser-only.md; extension retired |
| providers-18 | partial | /compact Claude only (codeSession.ts slashFor), autocompact next-start toggle (sessionctl.ts); no idle/background compaction |
| providers-19 | have | codex-cli/rpc.ts app-server, login.ts, models.ts, perm.ts untrusted, subagents.ts |
| providers-20 | not_applicable | Tabs uses the real Codex CLI sign-in (CodexStatus.auth chatgpt) |
| providers-21 | partial | cursor-cli/, grok-cli/ drive CLIs by argv; text-only prompts (CODE_ENGINE_ATTACH), no images, no mid-turn steering |
| providers-22 | missing | no antigravity anywhere |
| providers-23 | cut | faadcdfcc |
| providers-24..27 | missing | no pi/kiro/muse/fx |
| providers-28 | partial | tab/ModelChip.tsx menu with model + effort; no favorites, search, shortcuts |
| providers-29 | missing | no favorites/hidden/order |
| providers-30 | missing | no custom model ids |
| providers-31 | partial | efforts low..max, Fast mode (tab/claude.ts); no Codex tiers, Ultrathink |
| providers-32 | have | defaultEngine (engines.ts), startengines.ts, settings default model |
| providers-33 | partial | fallbackModel retries once on limit; claude-code/runner.ts pauseUntilReset; no new-thread swap |
| providers-34 | partial | Bot can call delegate_task several times; no one-prompt fan-out UI |
| providers-35 | have | claude-code/modelswitch.ts (Claude now, Codex next turn) |
| providers-36 | have | claude-code/handoff.ts, tab/Handoff.tsx (Continue on, fork) |
| providers-37 | missing | tab/mentions.ts is files and sessions only |
| providers-38 | have | claude-code/delegate.ts list_engines/delegate_task with engine, model, effort; outside.ts |
| providers-39 | have | one scale Ask first / Auto / Act / Skip (protocol index.ts:293), CODE_CC_MODES |
| providers-40 | have | engines.ts enforcesAsk, codeStart.ts decidesSentence |
| providers-41 | have | claude-code/prompts.ts cards, perms.ts gate |
| providers-42 | have | one gate per session covers subagent calls; codex-cli/subagents.ts, timeline.ts |
| providers-43 | not_applicable | T3-tool specific |
| providers-44 | missing | pushes go through ship contract gate; no hook-naming prompt |
| providers-45 | have | tab/QuestionCard.tsx, elicit.ts |
| providers-46 | not_applicable | enterprise MDM |
| providers-47 | have | delegate.ts owner card when engine does not enforce ask; outside.ts scopes |
| providers-48 | have | claude-code/plan.ts, tab/PlanCard.tsx, Plan first in mode chip |
| providers-49 | have | delegate.ts delegate_task, task_status, task_send, task_cancel |
| providers-50 | have | plan.ts subagent labels, codex subagents.ts, tab/subagentModel.ts |
| providers-51 | partial | tab/AgentsRunning.tsx pill scrolls to the row; no side tab per subagent |
| providers-52 | partial | pages/Usage.tsx by day/model/payer/Bot/feature; Bot spend, not the CLIs' own transcripts; no cache savings |
| providers-53 | not_applicable | Tabs reads no other agent's history |
| providers-54 | partial | providers/models.ts priceOf; no override or alias UI |
| providers-55 | partial | PlanBars for Claude and Codex windows (CcDetails.tsx, CodexStatus); no Cursor/Grok, pace marker, pooling |
| providers-56 | missing | none |
| providers-57 | have | CcDetails.tsx CcUsage, ContextDial; no /usage-limits command |
| providers-58 | have | runner.ts pauseUntilReset, retry.ts resetAt; auto only, no snooze |
| providers-59, 60 | missing | no hubs or HTTP sources |
| providers-61 | partial | GET /api/usage in plugins/usage/index.ts; no CLI |
| providers-62 | have | providers/background.ts, claude-code/autotitle.ts |
| providers-63 | cut | providers/index.ts: pasted API keys and custom endpoints are gone |
| providers-64 | partial | slashFor gives /goal and /compact; commands.ts lists Claude Code commands; no `$` skill search |
| providers-65 | have | plugins/claude-code/ClaudeSetupCard.tsx mcpLogin (Claude only) |
| providers-66 | have | claude-code/import.ts, nativesessions.ts (Claude Code, Codex) |
| providers-67 | have | runner.ts s.step Starting/Thinking, phase.ts |
