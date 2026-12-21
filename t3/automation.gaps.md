# T3 automation area vs Tabs (wt-graph, 2026-12-19)

Searches run: graphify skipped (direct reads); rg for hmac, coalesce, gateScript/prefilter, powerSaveBlocker/keepAwake, request_secret, ui://|ext-apps|McpApp, oauth, LaunchAgent/openAtLogin, doctor/vacuum/reclaim, disabledSkills, modelMention, mcpUrl; read plugins/{routines,missions,watches,mcp,claude-code(delegate,outside,browsermcp,runner,elicit),vault}, daemon/src/service.ts, docs/t3-orchestration.md.

| id | status | Tabs evidence | gap / proposal | effort | verify | value |
|---|---|---|---|---|---|---|
| automation-01 | partial | plugins/missions (durable DAG plan, recoverMissions at boot, owner review cards) | no code-defined workflows, hot reload, versions. Keep missions as the answer; do not build TS runtime | L | fake_only | low |
| automation-02 | missing | none (missions/plan.ts has dependsOn/review/effects only) | no step/sleep/invoke primitives; skip | L | fake_only | low |
| automation-03 | partial | missions assign steps to Bots that run sessions; claude-code/delegate.ts | no typed `returns` contract | M | live | medium |
| automation-04 | partial | routines/triggers.ts cron, once, webhook, plugin events; watches plugin polls repo/PR/issue/CI | no issue/PR opened trigger on a routine (watch covers it), no daily-with-weekdays UI | S | fake_only | low |
| automation-05 | partial | missions/card.ts setNeed cards; claude-code/elicit.ts forms | no generic multiple-choice question with timeout/withdraw | M | live | low |
| automation-06 | missing | none | signals/store; skip | M | live | low |
| automation-07 | missing | only MAX_RUNS_PER_HOUR 30, mission parallel 2, session cap | no named pools | M | live | low |
| automation-08 | partial | routines ERRORS_TO_PAUSE 5, RETRY_MS, failure cards (failures.ts) with Run now; missions needs_you | no 5/20/80 min auto-resume ladder | S | live | low |
| automation-09 | partial | watches (GitHub PRs, issues, CI); claude-code/forge, gh.ts | no wait-until-merge inside a plan | M | fake_only | low |
| automation-10 | partial | Routines UI + mission view (e2e feat-agent-details-routines, feat-crews-3-library-routines) | no unified Needs you / All runs page | M | live | low |
| automation-11 | missing | none | skip with 01 | M | live | low |
| automation-12 | missing | daemon cli is unrelated | skip | M | live | low |
| automation-13 | missing | outside.ts exposes sessions only | skip | S | live | low |
| automation-14 | missing | none | skip | S | live | low |
| automation-15 | partial | routines + scheduler.ts: cron/once/webhook, timezone, pause/resume, run now, delete; isolated runs | a routine prompts a Bot, not a coding session; no per-task model/engine/worktree/repo. Add a routine action "start coding session" calling claude-code ownerstart | M | live | high |
| automation-16 | partial | routine `isolated` flag = fresh session vs Bot chat | no explicit new-thread-each-run / continue-one-session choice for coding sessions | S | live | medium |
| automation-17 | partial | claude-code steer/queue exist per session | routines have no queue vs steer option | S | live | low |
| automation-18 | have | routines/triggers.ts stripNoReply + worthReporting suppress quiet runs | none | S | live | low |
| automation-19 | partial | watches plugin read-only command watch wakes only on change | no per-routine gate command before a timed run | S | live | medium |
| automation-20 | partial | routines webhook: secret URL /hooks/:id?k=, regenerate, 8 KB cleaned payload, taint | no {{body.x}} templating | S | live | low |
| automation-21 | partial | 30 runs/hr cap, PENDING_MAX 5 | no HMAC, filters, dedupe, coalesce, offline hold | M | fake_only | low |
| automation-22 | partial | routineruns store (runs.ts) | no raw delivery log | S | live | low |
| automation-23 | partial | tools/routines.ts routine_create/update/delete for Bots | coding-session agents and outside agents have no schedule tools: add to claude-code/delegate.ts ORCH set | S | live | medium |
| automation-24 | partial | agent details routines | none on a coding session | S | live | low |
| automation-25 | have | scheduler.ts catchUp (repeat fires once), SLEEP_GAP_MS, once grace | none | S | live | low |
| automation-26 | partial | daemon/src/service.ts LaunchAgent + systemd for paired-computer daemon | main server lives in the Electron app; no login-start service for it or `status/restart` | M | live | medium |
| automation-27 | not_applicable | Linux OOM; Tabs is Mac-first | | S | live | low |
| automation-28 | partial | claude-code/memory.ts low-memory refusal; plugins/health disk warnings | no sidebar notice naming heavy agents with force-stop | M | live | low |
| automation-29 | missing | none | skip | M | live | low |
| automation-30 | missing | only desktop/main/meetings.ts powerSaveBlocker | hold sleep inhibitor while a session/routine runs: powerSaveBlocker in desktop main fed by running-session count | S | live | high |
| automation-31 | have | claude-code/runner.ts autoResume (cut sessions continue, 10 min gap), recover.ts 3 per 5 min | none | S | live | low |
| automation-32 | missing | migrations/backups only (docs/shipping.md); no doctor/reclaim | skip | S | live | low |
| automation-33 | have | claude-code/delegate.ts delegate_task, task_status wait, task_send, task_cancel; limits 4/16 | no role, no shared isolation | S | live | low |
| automation-34 | have | delegate.ts list_engines, engine+model+effort (engines.ts) | none | S | live | low |
| automation-35 | missing | none | composer @model chip; renderer composer | S | live | low |
| automation-36 | partial | claude-code/machines.ts, remotespawn.ts, peers.ts: sessions on paired Macs | delegate_task has no machine target | M | needs_account | low |
| automation-37 | have | e2e feat-cc-subagent-group, feat-details-subagent-cards, feat-subagent-done-state | none | S | live | low |
| automation-38 | partial | subagent cards in details | no Stop subagent, no open-as-tab | S | live | low |
| automation-39 | missing | none | skip | S | live | low |
| automation-40 | partial | outside.ts start_session; Bot `code` tool; botwake.ts wake on completion | no batch create, no attachments | S | live | medium |
| automation-41 | partial | outside.ts list_sessions/session_status/send_message/stop_session/finish_session | no search/organize/queue/configure/transfer tools | M | live | low |
| automation-42 | missing | none | outputSchema on delegate_task + submit tool | M | live | medium |
| automation-43 | have | commit 09848b37e background tasks hold session open; e2e fix-background-tasks-always | none | S | live | low |
| automation-44 | partial | vault_request (Bots), elicit.ts | coding sessions cannot ask owner for a secret card | M | live | medium |
| automation-45 | partial | claude-code/move.ts, handoff.ts, scratch.ts | no in-session move-to-worktree tool | M | live | low |
| automation-46 | have | claude-code/outside.ts /mcp, bho_ tokens, repo scopes; e2e feat-outside-agents-mcp | loopback only (no cloud) | S | live | low |
| automation-47 | missing | OutsideAgents.tsx only | skip | S | live | low |
| automation-48 | partial | per-token repo scopes + owner approval cards | no read-only/auto levels | S | live | low |
| automation-49 | missing | none | skip | M | fake_only | low |
| automation-50 | missing | none | skip | S | live | low |
| automation-51 | partial | plugins/mcp/servers.ts http + stdio.ts local servers (Bots); owner sessions read ~/.claude.json (runner.ts userMcpServers) | Bot coding sessions get only `boathouse` (strictMcpConfig) | M | live | medium |
| automation-52 | partial | sealed token/env (secrets.ts) | no ${VAR} refs | S | live | low |
| automation-53 | partial | runner.ts userMcpServers reads Claude config for owner sessions | no import UI | S | live | low |
| automation-54 | partial | elicit.ts link cards | no per-server sign-in state | M | needs_account | low |
| automation-55 | missing | none | skip | L | needs_account | low |
| automation-56 | missing | none | skip | M | live | low |
| automation-57 | missing | stdio write is owner-only by design (servers.ts) | skip, deliberate | S | live | low |
| automation-58 | missing | none | skip | S | live | low |
| automation-59 | missing | none | skip | M | live | low |
| automation-60 | missing | plugins/mcp/present.ts is only a card | MCP Apps renderer | L | needs_account | low |
| automation-61 | have | toolsearch.ts tool_search; browsermcp.ts boathouse host | none | S | live | low |
| automation-62 | partial | send_to_owner (sendmedia.ts), boathouse_browser incl preview_open, rename tool | no html_render, device_*, project tools | M | live | low |
