# Tabs audit backlog (run of 2026-12-19, code at origin/build fcaede318)

Inputs: 17 per-subsystem verified reports in `audit-1219/tabs/*.verified.md` plus the merged finding list. Nothing here was run; every statement comes from reading code or from the verifiers' reports. `confirmed` means the verifier agreed from the code; `uncertain` means it needs an experiment or a live run first (the package says so).

## 1. Totals

Per subsystem, as reported (before duplicates are merged). C = confirmed, U = uncertain. There are no critical findings.

| Subsystem | Findings | High | Medium | Low | Confirmed | Uncertain |
|---|---|---|---|---|---|---|
| loop-turns | 14 | 0 | 6 | 8 | 11 | 3 |
| context-memory | 15 | 2 | 7 | 6 | 13 | 2 |
| providers-models | 19 | 1 | 11 | 7 | 16 | 3 |
| tools-core | 22 | 3 | 10 | 9 | 21 | 1 |
| gate-autonomy | 10 | 1 | 5 | 4 | 9 | 1 |
| orchestration-bots | 17 | 2 | 10 | 5 | 16 | 1 |
| automation-jobs | 24 | 3 | 7 | 14 | 21 | 3 |
| coding-claude-code | 13 | 1 | 7 | 5 | 12 | 1 |
| coding-engines | 12 | 1 | 4 | 7 | 8 | 4 |
| remote-daemon | 13 | 1 | 4 | 8 | 10 | 3 |
| bots-vms | 17 | 2 | 10 | 5 | 16 | 1 |
| browser-agent | 17 | 1 | 10 | 6 | 14 | 3 |
| browser-owner | 14 | 2 | 6 | 6 | 13 | 1 |
| plugins-mcp | 5 | 0 | 1 | 4 | 4 | 1 |
| transport-persistence | 11 | 0 | 3 | 8 | 10 | 1 |
| ui-chat-shell | 17 | 0 | 5 | 12 | 16 | 1 |
| ui-coding-stage | 15 | 0 | 5 | 10 | 14 | 1 |
| **All, as reported** | **255** | **20** | **111** | **124** | **224** | **31** |

After merging duplicates (section 2): **243 unique items**: 18 high, 106 medium, 119 low; 212 confirmed, 31 uncertain (an item counts as confirmed if any merged id was). 11 of them are in the not-worth-fixing list; the rest are in 36 work packages.

Severity is the verified one (verifiers lowered several, for example coding-claude-code-03 and browser-agent-03).

## 2. Duplicates merged

| Kept as | Also reported as | Why one item |
|---|---|---|
| orchestration-bots-01 | loop-turns-05 | Owner message preempts an agent turn and carry drops it (loop.ts:553); same one-line fix. |
| context-memory-07 | gate-autonomy-04 | Always-approve rule on a wrapper program (time, timeout, nice...) covers any command; same chatrules.ts scopeFor change. |
| transport-persistence-08 | gate-autonomy-07, remote-daemon-V2 | A code-scoped token reaches /api/approvals/ (list, resolve, deny-all); the transport report has the widest reading (resolve any Bot's approval). |
| providers-models-05 | coding-engines-02 | Grok/Cursor chat and review inherit the owner's other MCP servers outside the Tabs gate. |
| tools-core-04 | bots-vms-06 | python_run/deck runtime install finds node/npm/python only on the process PATH, which lacks Homebrew dirs when started from Finder. |
| tools-core-06 | bots-vms-12 | python_run and deck ignore Stop (no signal on SandboxJob; a box docker exec kill leaves the in-box process). |
| tools-core-11 | browser-agent-17 | web_fetch drops the cut-at-1MB flag for HTML and text. |
| automation-jobs-04 | plugins-mcp-V2 | Webhook limiter keyed on the raw socket address, so one bucket behind a tunnel. |
| automation-jobs-15 | plugins-mcp-V3 | Every rejected webhook writes an unpruned audit row. |
| context-memory-06 | gate-autonomy-03 | Taint from a read, worker await or tainted Library document never reaches the chat latch (turn.sources vs turn.chat). |
| automation-jobs-01 | automation-jobs-V1 | Same root cause: routine/outcome/vault tools key on the hidden rt:/hb: scope instead of the Bot id. |

Related but kept separate: remote-daemon-02 (join dialog consent) and remote-daemon-V1 (link_offer) share a trust path but need different fixes; transport-persistence-V1 (no body cap) feeds transport-persistence-04 (SSE overflow) and sits with it in one package.

## 3. Work packages (ordered)

Order: highest severity first, then how much the package blocks the goal (a Grok Bot that orchestrates coding sessions and browses, without mistakes). Packages touch different files unless a dependency is listed, so independent ones can run in parallel git worktrees. Effort: S under half a day, M about a day, L one to two days, XL more.

### A01. Grok/Cursor chat CLI: isolate config, parse reviews strictly, cap lines

- Severity: high; effort: M; depends on: none
- Findings: providers-models-05, coding-engines-02, providers-models-06, providers-models-15, coding-engines-V2
- Uncertain, verify before coding: providers-models-15, coding-engines-V2
- Change: Run grok/cursor chat and review with an isolated HOME/GROK_HOME holding only sign-in plus the Tabs MCP server (or refuse while the owner has other MCP servers); add a tripwire that fails the turn on any non-tabs use_tool; give reviews no MCP tools; review() accepts only a reply that is exactly one JSON object (or takes the last), else cli_no_json; skip setLast for cumulative CLI usage; 8 MB line cap with kill. Merged duplicate: providers-models-05 = coding-engines-02.
- Touches: packages/server/src/plugins/cli-chat/{clis,client,prompt}.ts, tests

### A02. Claude plan client: fold-reminder respawn, volatile text, slot pinning, error mapping

- Severity: high; effort: L; depends on: none
- Findings: context-memory-01, context-memory-02, providers-models-01, providers-models-02, providers-models-03, providers-models-04, providers-models-16
- Uncertain, verify before coding: providers-models-04
- Change: Tag the fold reminder and skip it in fp(), do not nudge when ctx_compress is not offered, mark ctx_compress/ctx_expand readOnly; hash volatile system text per session and send only on change with a replace note; evict the least-recently-used non-busy session in room(); template-literal SIGNED_OUT; match only real plan wording for PlanStop; review() honours planLimitedUntil plus a small semaphore; give CLI result errors code cli_error so isTransient is false.
- Touches: packages/server/src/plugins/claude-plan/client.ts, plugins/ctxtree/tree.ts, claude.ts, tests

### A03. Loop: steer, cancel, preempt and detached-run correctness

- Severity: high; effort: L; depends on: none
- Findings: loop-turns-01, loop-turns-02, loop-turns-V1, loop-turns-05, orchestration-bots-01, loop-turns-08, loop-turns-12, loop-turns-13, loop-turns-14
- Uncertain, verify before coding: loop-turns-13
- Change: Call steerRead and approvals.withdrawSteer after every queued() splice (edit, remove, cancel); do not return on endsTurn/denial when a steer was taken; carry 'agent' turns when an owner message preempts and mark the exchange failed on abort; guard steerRead/flushMerges with !detached() and hand merges to the new run; scale the per-tool cap from maxRounds or exempt poll tools, with its own continue message; pass the run's session to onSteer; read the steer before reply-end nudges. Merged duplicate: loop-turns-05 = orchestration-bots-01.
- Touches: packages/server/src/loop.ts, stuck.ts, approvals.ts (withdrawSteer), tests

### A04. Bot browser: tab leak, hit-test, sensitive-click classifier, owner-tab blanking, popups

- Severity: high; effort: L; depends on: none
- Findings: browser-agent-01, browser-agent-07, browser-agent-08, browser-agent-09, browser-agent-10, browser-agent-02, browser-agent-12
- Uncertain, verify before coding: browser-agent-07
- Change: closeTarget or always emit the tabId line on tab_new load error and blank landing; pass the abort signal to go() and break on a dialog; hit-test with DOM.getNodeForLocation and recompute facts at run time; reuse kindOf facts plus destructive/consent verbs and unnamed icon buttons in classifyControl; never blank an owner-handed tab (report the move or go back); register Bot popups as tabs or deny and return the URL; report blocked downloads in the action result.
- Touches: packages/server/src/plugins/boathouse-browser/{tool,session,policy}.ts, plugins/claude-code/browsermcp.ts, packages/desktop/src/main/{popups,botRelayShim,web}.ts

### A05. Routine/outcome tools use the hidden rt:/hb: scope; watch_create ungated; paused Watch routine

- Severity: high; effort: M; depends on: none
- Findings: automation-jobs-01, automation-jobs-V1, automation-jobs-02, automation-jobs-03, automation-jobs-11
- Uncertain, verify before coding: automation-jobs-11
- Change: One helper that maps tAgentId rt:/hb: to the real Bot id, used by routine, outcome and vault tools; give watch_create's schedule kind surface automation_write plus the pointer-prompt guard and 50-routine cap; ensureWakeRoutine resumes the internal routine when not halted and checkWatch keeps the baseline when the wake was refused; harden pollGit with -c log.showSignature=false -c gpg.program=false -c core.fsmonitor=false (run the experiment first, it is uncertain). Merged duplicate: automation-jobs-01 = automation-jobs-V1.
- Touches: packages/server/src/tools/routines.ts, outcomes.ts, plugins/vault/resolve.ts, plugins/watches/{tools,engine,poll}.ts

### A06. Claude Code approvals: restart card, WebFetch leak check, git path rules, checkout edits

- Severity: high; effort: L; depends on: none
- Findings: coding-claude-code-09, coding-claude-code-10, coding-claude-code-05, coding-claude-code-04, coding-claude-code-03, coding-claude-code-11
- Uncertain, verify before coding: coding-claude-code-11
- Change: Build the after-restart card from the stored command and offer Approve only when wholeCommandShown holds and the command is one line; compute the web leak check without the tainted condition and taint on WebFetch/WebSearch results; run pathRule on operands of git mv/restore/rm/checkout and rate pull/merge/stash pop gray; apply autoAllowed to edit tools only in an own worktree or scratch; for tainted sessions use settingSources [] or fix the notice wording (live check needed for -11).
- Touches: packages/server/src/plugins/claude-code/{prompts,policy,perms,runner}.ts, tests

### A07. Missions: reachable from desktop and phone, stop/pause/budget semantics, scripted text

- Severity: high; effort: XL; depends on: A03
- Findings: orchestration-bots-02, orchestration-bots-07, orchestration-bots-08, orchestration-bots-09, orchestration-bots-11
- Uncertain, verify before coding: orchestration-bots-07
- Change: denyNonApp for missions routes plus a desktop Mission UI and card for missions.need; onInterrupt pauses the mission (rewrite the two tests that pin today's behaviour); pause/stop/budget stop coding sessions a step started and count their usage; run the budget block while needs_you; carry scripted into runTurn so whereOverride, noteWhere, assertAttended, owner flag and standing grants ignore mission text.
- Touches: packages/server/src/plugins/missions/*, loop.ts (scripted only), packages/desktop/src/renderer (new mission view), tests

### A08. Skip consent copy and browser-permission comment tell the truth

- Severity: high; effort: S; depends on: none
- Findings: gate-autonomy-02, gate-autonomy-01
- Change: Replace 'Routines and background runs still ask' in composerMode.ts, Parity.swift, sidepanel.js and the protocol comment with the real statement (Skip waives cards on routine, heartbeat, task and Bot-to-Bot turns) and name camera/mic/location; fix the stale comment at permission.ts:17-18 (or pass skip:false if the owner reverses the decision).
- Touches: packages/desktop/.../lib/composerMode.ts, ios/.../Parity.swift, extension sidepanel.js, packages/protocol/src/index.ts, plugins/boathouse-browser/permission.ts

### A09. Context budget: model-derived thresholds, retrieval precision, request-time clearing, tool-search state

- Severity: high; effort: L; depends on: A02
- Findings: context-memory-03, context-memory-08, context-memory-09, context-memory-10, context-memory-11, context-memory-13, context-memory-V2
- Uncertain, verify before coding: context-memory-V2
- Change: Derive the fold threshold from the model budget, make buildPrompt keep leading summary pairs and drop oldest open messages, last-resort trim on overflow retry; keyword-only 'strong' needs two content tokens or the all/phrase flag, skip lines already in the wake and inlined files, cap query length; pressure mode clears until under trigger and persists cleared ids; delete toolsloaded on forgetChat/agent delete; pin stores line counts; cap chunks by token estimate; add real-client tests over fake processes.
- Touches: packages/server/src/plugins/ctxtree/tree.ts, plugins/cli-chat/prompt.ts, plugins/retrieval/{store,llama,chunk}.ts, contextguard.ts, toolsearch.ts, plugins/optmem/index.ts, loop.ts (forgetChat)

### A10. Files plugin: oversized or non-UTF-8 text files destroyed by move/rename

- Severity: high; effort: M; depends on: none
- Findings: tools-core-01, tools-core-02, tools-core-03, tools-core-08
- Uncertain, verify before coding: tools-core-03
- Change: put() must not rewrite bytes when the caller did not change text (prev hash big:/err:, or move only): rename on disk and update the index; file_read throws a size error instead of returning an empty body; root-bound readFileSafe with ino/dev check against folder-to-symlink swaps (uncertain, run the threaded test first).
- Touches: packages/server/src/plugins/files/{disk,tools}.ts, tests

### A11. Sandbox runtime, python_run and deck: PATH from Finder, Stop, stale deck, output cut

- Severity: high; effort: M; depends on: none
- Findings: tools-core-04, bots-vms-06, tools-core-06, bots-vms-12, tools-core-14, tools-core-05
- Change: defWhich and the install env search binDirs() (/opt/homebrew/bin, /usr/local/bin, nvm) or use the bundled node; thread an AbortSignal into runSandboxed and SandboxJob to kill the process group and skip adoption/Delivered card when aborted; kill by marker inside a box on abort; deck 'made' filtered through changedSince; return python stdout whole and document the 120 s / 2 GB limits. Merged duplicates: tools-core-04 = bots-vms-06, tools-core-06 = bots-vms-12.
- Touches: packages/server/src/sandbox/runtime.ts, plugins/python/tools.ts, plugins/genui/deck/tools.ts, plugins/computer/backend.ts (binDirs)

### A12. Bot computer (container VM) lifecycle: image upgrade, quit, locks, timeouts, memory, volumes

- Severity: high; effort: L; depends on: none
- Findings: bots-vms-01, bots-vms-05, bots-vms-07, bots-vms-08, bots-vms-11, bots-vms-13, bots-vms-16
- Change: Re-check the image when the display image becomes ready (forget the agent) and change the hint to Settings > Computer > Update; add a stop hook that stops idle boxes and a runtime Tabs started; per-Bot mutex across snapshot/restore/update/reset; default killAfterMs 30 s on base run; colima start --memory sized to the Mac and a cap that sums memGb; reset removes -snap volumes and an orphan sweep at start; image pull gets a long timeout and a clear message.
- Touches: packages/server/src/plugins/computer/{docker,runtime,index,boxes,tool,display}.ts

### A13. Remote computers and joining a server: consent, labels, minted kind, frame ownership

- Severity: high; effort: L; depends on: none
- Findings: remote-daemon-02, remote-daemon-V1, remote-daemon-01, remote-daemon-04, remote-daemon-03, remote-daemon-09, remote-daemon-08, remote-daemon-05
- Uncertain, verify before coding: remote-daemon-V1
- Change: boathouse://join dialog names command execution and file access and shows the origin; serving the daemon is opt-in for non-Tailscale servers; link_offer needs local confirmation; phone/computer kind fixed at mint, not from the body platform; strip control chars and angle brackets from labels and refuse duplicate labels; home level follows only an owner-stored setting; submit() drops frames whose request belongs to another machine; per-source wrong-guess burn for pairing; stable local-machine pick.
- Touches: packages/desktop/src/main/pairing.ts, packages/daemon/src/executor.ts, packages/server/src/{bridge,bridgePermission}.ts, plugins/devices/{index,pairing}.ts

### A14. Owner browser: failure overlay, renderer crash, loopback block, popup grants, hidden-tab prompts

- Severity: high; effort: M; depends on: none
- Findings: browser-owner-02, browser-owner-03, browser-owner-01, browser-owner-05, browser-owner-10, browser-owner-14
- Uncertain, verify before coding: browser-owner-14
- Change: Clear the fail overlay on did-start-navigation/did-navigate; handle render-process-gone and unresponsive with a Reload card; cancel loopback spellings of the app server in the owner session; consume the gesture after an accepted popup and cap popups per tab; do not count a prompt timeout as a dismissal for a hidden tab; handle will-prevent-unload on guests after an Electron check.
- Touches: packages/desktop/src/renderer/src/components/WebTab.tsx, packages/desktop/src/main/{web,popups,sitePermsMain}.ts, tests

### A15. Bot-to-Bot exchanges, crew routing and worker wakes

- Severity: medium; effort: L; depends on: A03
- Findings: orchestration-bots-03, orchestration-bots-04, orchestration-bots-05, orchestration-bots-06, orchestration-bots-V1, orchestration-bots-12, orchestration-bots-13, orchestration-bots-14, orchestration-bots-15, orchestration-bots-16, orchestration-bots-17
- Change: Tell the sender when a replyTo 'me' receiver fails, passes or is stopped; on routing timeout switch the exchange to replyTo 'me'; test /declined routing/ before sig.aborted; wake prompts carry the originating sessionId (mission step, crew) and a step with live workers does not count as ended; sessionOf returns the asked thread; carry the hop chain on the task; crewThreads.interrupt calls stopAllWorkers; recount the concurrency cap right before tasks.start; fail 'thinking' ask exchanges at boot; prune exchanges on save; refuse the main Bot in suggested crews.
- Touches: packages/server/src/{tasks,suggestions}.ts, tools/task.ts, plugins/agents/exchange.ts, plugins/crew/{route,driver}.ts, plugins/botthreads/*

### A16. Claude Code sessions: MCP servers, profiles, worktree delete, start card, caps

- Severity: medium; effort: M; depends on: none
- Findings: coding-claude-code-01, coding-claude-code-02, coding-claude-code-07, coding-claude-code-06, coding-claude-code-08, coding-claude-code-12, coding-claude-code-13
- Change: userMcpServers reads projects[folder].mcpServers and enabled plugins' servers and takes the profile's CLAUDE_CONFIG_DIR; DELETE runs removeWorktree and branch -d (never forced) or unlocks and reports; start summary names 'your own checkout' for worktree none; delete the 'up to 4 run at once' clause from ORCHESTRATE (or add a cap); verifyPr compares the PR repository; startApproved keyed by agent plus tool-use id and cleared in a finally.
- Touches: packages/server/src/plugins/claude-code/{runner,routes.sessions,tools,index,facts,finish,caps}.ts

### A17. Coding engines: Stop races, Codex profile, errors, engine list, Cursor/Grok browser

- Severity: medium; effort: L; depends on: A04
- Findings: coding-engines-01, coding-engines-03, coding-engines-04, coding-engines-05, coding-engines-06, coding-engines-07, coding-engines-08, coding-engines-09, coding-engines-10, browser-agent-03
- Uncertain, verify before coding: coding-engines-04, coding-engines-06
- Change: stopRequested flag honoured before spawn and after turn/start (cursor, grok, codex); attendedOnly takes the Rec and probes with the profile's CODEX_HOME; clamp effort to supportedReasoningEfforts; list_engines marks attended-only engines; writeStdin approvals gated as a distinct never-auto-allowed tool; map only real not-found codes to 'no longer exists'; StringDecoder per stream; catch the steer fallback; reset interrupting on timeout; wire the loopback MCP host into Cursor and Grok or state the limit to the model and owner.
- Touches: packages/server/src/plugins/{codex-cli,cursor-cli,grok-cli}/*, plugins/claude-code/{delegate,outside,browsermcp}.ts

### A18. Taint latch and memory labelling

- Severity: medium; effort: L; depends on: A05
- Findings: context-memory-06, gate-autonomy-03, context-memory-05, context-memory-04, context-memory-V1, context-memory-12, gate-autonomy-05
- Uncertain, verify before coding: context-memory-V1
- Change: Add every turn source to the chat latch in one place (taintFromResult or turn end), including worker awaits and tainted Library documents; conversation_read/ctx_search carry source 'conversation' and memory_note uses sources[0] ?? 'outside'; UPDATE merges keep the target's source or fall back to add; ctx_compress/memory_nap refuse or label summaries in tainted turns; autorecall defangs '<' in recalled lines; vault use-without-asking also asks when turn.chatPrior. Merged duplicate: context-memory-06 = gate-autonomy-03.
- Touches: packages/server/src/{snapshot,autorecall}.ts, tools/{task,documents}.ts, plugins/core/ctxindex.ts, plugins/memory/*, plugins/ctxtree/tree.ts, plugins/optmem/index.ts, plugins/vault/resolve.ts

### A19. Approval routes: code-scope tokens, wrapper always-rules, boot recovery, iOS rule button

- Severity: medium; effort: M; depends on: A16
- Findings: transport-persistence-08, gate-autonomy-07, remote-daemon-V2, context-memory-07, gate-autonomy-04, gate-autonomy-06, gate-autonomy-08, gate-autonomy-09, gate-autonomy-10
- Uncertain, verify before coding: gate-autonomy-10
- Change: Narrow principalScopes.code so it cannot list, resolve or deny-all other Bots' approvals (or add denyNonOwner/scope checks in those handlers); scopeFor unwraps or refuses WRAP programs (time, timeout, nice, nohup, command, xcrun, busybox...), add caffeinate, stdbuf, watch, php, lua, Rscript; recover() writes the unknown outcome only for existing running tool entries; revive() clears chatScope/grant/remember; drop makeRule from the iOS button table; query only pending/approved rows at boot. Merged duplicates: transport-persistence-08 = gate-autonomy-07 = remote-daemon-V2; context-memory-07 = gate-autonomy-04.
- Touches: packages/server/src/{chatrules,approvals,http}.ts, plugins/claude-code/index.ts, ios/.../ApprovalButtons.swift

### A20. Crash recovery and resume

- Severity: medium; effort: L; depends on: A03
- Findings: loop-turns-06, loop-turns-07, loop-turns-10, loop-turns-11, loop-turns-04, loop-turns-03, automation-jobs-07
- Uncertain, verify before coding: loop-turns-04, loop-turns-03
- Change: Dismissing a held turn clears inflight:<agentId> and holdResume returns true without a notice for dismissed; resumed owner turn passes plain:true; keep a taken message in the persisted queue until its history row exists; repair text says the call may have partly or fully run; gate place() on bootGate (confirm the order first, -04 is uncertain); key the marker per session if the owner wants it (-03 uncertain); journal or flag every in-flight cron routine run killed by quit.
- Touches: packages/server/src/loop.ts (resume paths), plugins/recovery/{index,sync,journal}.ts, plugins/routines/runs.ts

### A21. Bot browser capabilities: coordinates, scroll, history, frames, keys, snapshot size

- Severity: medium; effort: L; depends on: A04
- Findings: browser-agent-04, browser-agent-05, browser-agent-06, browser-agent-11, browser-agent-14, browser-agent-15, browser-agent-16
- Uncertain, verify before coding: browser-agent-04
- Change: Add x/y, button, clickCount, modifiers; scroll by ref or x/y and return position; back/forward/reload actions classified like navigate; snapshot per frame (check Electron behaviour first); name blocked preview ports; show href paths only and size snapshots to the cap; fuller key map (F-keys, ctrl++) and values[] select.
- Touches: packages/server/src/plugins/boathouse-browser/{tool,session}.ts, packages/protocol/src/botRelay.ts

### A22. Providers: OpenAI/ChatGPT plan, local models, Fireworks stream and timeouts, background picker

- Severity: medium; effort: L; depends on: PR #1512
- Findings: providers-models-07, providers-models-08, providers-models-10, providers-models-11, providers-models-12, providers-models-13, providers-models-14, providers-models-17, providers-models-18, providers-models-V1
- Change: Merge PR #1512 first (fixes providers-models-13: n_ctx and per-server routing); then throw on a Fireworks/local stream that ends without [DONE]/finish; review() uses retries 0 and 120 s; lowFallback resolves a real listed id or none and skips cursor:/grok:; backgroundChoices offers connected unattended-capable models; ChatGPT messages for a keyless app, 429 is a plan limit only with body hints and unhinted waits clamp to minutes; markNeedsSignIn only on reauth errors; tablePrice for claude-cli; non-model sentinel for Automatic reviewer; replay encrypted reasoning for OpenAI.
- Touches: packages/server/src/providers/{fireworks,models,background,openai,keys}.ts, plugins/chatgpt/{pay,session}.ts, plugins/local/*, packages/protocol/src/index.ts (REVIEWER_MODEL)

### A23. Bot computer security: ownerEnv exec, xdotool bypass, secrets on screen, remote Stop

- Severity: medium; effort: M; depends on: none
- Findings: bots-vms-02, bots-vms-03, bots-vms-09, bots-vms-14, bots-vms-17, bots-vms-V1
- Change: Force ownerEnv false in the host route; classify xdotool/xte/vnc in box_shell as the computer surface (taint-gated) or split X auth; throw when show:true meets vaultAllows; make GUIDE text conditional on isolation; unique screenshot temp names, normBox in list, single-flight browser ensure, scope host stop to the key's Bot, signal the group even if the leader exited; forward abort to the host and create a placeholder ProcRec before the relay call.
- Touches: packages/server/src/plugins/botcomputer/{remote,procs,index}.ts, plugins/computer/{tools,docker,docker-display,browser}.ts

### A24. Daemon reliability: revoked-computer retry loop, tailnet listener retry

- Severity: medium; effort: S; depends on: none
- Findings: remote-daemon-06, remote-daemon-07
- Change: Back off to minutes or stop serving after a mint 401/403 and rate-limit auth_failure audit per machineId; retry listenExtra on a backoff while a saved host exists and is not bound.
- Touches: packages/daemon/src/transport.ts, packages/server/src/{main,bind,bridge}.ts

### A25. Owner browser UX and missing capabilities

- Severity: medium; effort: M; depends on: A14
- Findings: browser-owner-04, browser-owner-06, browser-owner-07, browser-owner-08, browser-owner-09, browser-owner-11, browser-owner-12, browser-owner-13
- Change: Fix the copy-link table entry and test every id has an action; keep Cmd+I/U/K for editable focus; basic-auth and client-cert prompts (deny on Bot sessions); owner-only display-media handler with a picker; Cmd+P print; confirm then openExternalSafe for mailto/tel; zoom and context menu in popups; release htmlPages registrations and the poll.
- Touches: packages/desktop/src/main/{webMenu,webMenuLogic,web,sitePermsMain,htmlPages,popups}.ts

### A26. Scheduler and routines: queued reruns, cross-run aborts, boot safety, retries, push, digest

- Severity: medium; effort: M; depends on: none
- Findings: automation-jobs-05, automation-jobs-06, automation-jobs-12, automation-jobs-13, automation-jobs-14, automation-jobs-16, automation-jobs-22
- Change: At most one pending payload-less cron fire and set caught for the croner slot; per-run AbortSignal for runIsolated, an externally aborted run is recorded as stopped; try/catch around arm(r) and scheduler.start() in step(); once-routines retry only the cron close-run check and stay running; count only successful pushes; denyNonOwner on routine POST/DELETE; deliver the digest when the last one is over 24 h old.
- Touches: packages/server/src/{scheduler,heartbeat}.ts, plugins/routines/{triggers,index}.ts, plugins/notify/push.ts

### A27. Background jobs, terminal sessions and backups

- Severity: medium; effort: M; depends on: A15
- Findings: automation-jobs-09, automation-jobs-10, automation-jobs-17, automation-jobs-08, automation-jobs-20, automation-jobs-21
- Change: Shift logAt by the sleep gap in sweep; write <log>.exit in session commands and treat tmux: handles like box jobs in recover(); read ALIVE state from the first line only; skip per-file ENOENT/EACCES/too-large in backups, guard listFiles, add a health finding for a stale backup; quarantine unreadable snapshots in prune; fixed temp name or cleanup in the recovery journal.
- Touches: packages/server/src/{tasks,jobs}.ts, plugins/backup/engine.ts, plugins/recovery/journal.ts, health/check.ts

### A28. web_fetch and web_search: cut note, readable text, Brave key, timeout

- Severity: medium; effort: M; depends on: none
- Findings: tools-core-11, browser-agent-17, tools-core-12, tools-core-13, tools-core-19
- Change: Append a cut note and drop unterminated script/style when res.cut; decode by charset; htmlToText keeps anchors as text (url), block newlines and numeric entities; sealed Settings field for the Brave key; 20 s timeout combined with the abort signal. Merged duplicate: tools-core-11 = browser-agent-17.
- Touches: packages/server/src/plugins/web/{tools,index}.ts, settings schema

### A29. Tool schemas and small tool bugs

- Severity: medium; effort: M; depends on: A18
- Findings: tools-core-07, tools-core-09, tools-core-10, tools-core-15, tools-core-16, tools-core-17, tools-core-18, tools-core-20, tools-core-21, tools-core-22
- Change: attread page size min(READ_CHARS, spillChars-1000); plan mode keeps a local read-only web tool; test that built-in property descriptions fit DESC_MAX; write_document with a bad id throws; calendar_update sends explicit [] and ''; drive_search only treats operator-shaped queries as raw; CRLF retry in edit; canvas_style readOnly; declare output_read limit; spill note uses the stored length.
- Touches: packages/server/src/{snapshot,outputs}.ts, tools/{documents,edit,output}.ts, plugins/files/attread.ts, plugins/google/tools.ts, plugins/canvas/tools.ts

### A30. HTTP, SSE and database robustness

- Severity: medium; effort: L; depends on: A19
- Findings: transport-persistence-01, transport-persistence-02, transport-persistence-04, transport-persistence-V1, transport-persistence-05, transport-persistence-06, transport-persistence-07, transport-persistence-10, automation-jobs-23
- Change: try/finally cleanup of hub subscriber and activityViewers on every stream end; Host/Origin middleware and application/json on /pair/complete; exempt replay from the byte budget or send a resync stub; bodyLimit on /api/* and a text max in sendPrompt; persist the updatedSeq counter; sort pre-migration backups by version number or mtime; free-space check and readable error before backup; per-agent last-text rows; snapshot to .part then rename.
- Touches: packages/server/src/{http,events,db,transcript}.ts, tests

### A31. MCP bridge: session map race, package URL checks, plugin scope guard

- Severity: medium; effort: S; depends on: none
- Findings: plugins-mcp-V1, plugins-mcp-V4, plugins-mcp-V5
- Uncertain, verify before coding: plugins-mcp-V5
- Change: Identity check in the session failure handler; resolve package MCP hosts and apply isBlockedIp, redirect 'manual'; guard agents.setMode/grantTool/create/resetModes in scopeCtx or correct the docs (V5 uncertain).
- Touches: packages/server/src/plugins/mcp/servers.ts, plugins/packages/validate.ts, plugins/scope.ts

### A32. Chat shell: reload, streams, cache keys, queued edit

- Severity: medium; effort: M; depends on: none
- Findings: ui-chat-shell-01, ui-chat-shell-04, ui-chat-shell-06, ui-chat-shell-07, ui-chat-shell-08, ui-chat-shell-12
- Change: Keep entries on forced reload and merge; useStreamActive and no stream for readOnly chats; record which key stored belongs to before putChat; set loaded/hasMore from the cache hit; pass queuedTail to Composer; detect tags outside fences only.
- Touches: packages/desktop/src/renderer/src/components/{Chat,Markdown}.tsx, lib/chatCache

### A33. Chat shell: outbox age, approve key, image gate, undo, accessibility

- Severity: medium; effort: M; depends on: none
- Findings: ui-chat-shell-02, ui-chat-shell-03, ui-chat-shell-05, ui-chat-shell-09, ui-chat-shell-10, ui-chat-shell-11, ui-chat-shell-13, ui-chat-shell-14, ui-chat-shell-15, ui-chat-shell-17
- Change: Skip auto replay of outbox entries older than a few minutes and fix the OFFLINE_ERROR copy; ignore e.repeat and require the card in view for the approve key; count preparing images in the send gate (allSettled); keep the model picker open or toast on failure; server/client clock offset for expiry; fixed Undo wording; keyboard toggle for favorites; static reduced-motion highlight; labelled thumbnail button; add the missing tests plus an aria-label ratchet.
- Touches: packages/desktop/src/renderer/src/{lib/outbox.ts,components/Composer.tsx,ComposerModel.tsx,entries/ApprovalCardView.tsx,entries/ToolCard.tsx,styles.css}, uiRatchet.test.ts

### A34. Coding tab UI: live diff, truncation, commit sheet, Esc, polling, timers

- Severity: medium; effort: L; depends on: PR #1518, PR #1519
- Findings: ui-coding-stage-01, ui-coding-stage-02, ui-coding-stage-03, ui-coding-stage-04, ui-coding-stage-06, ui-coding-stage-05, ui-coding-stage-07, ui-coding-stage-08, ui-coding-stage-09, ui-coding-stage-11, ui-coding-stage-12, ui-coding-stage-13, ui-coding-stage-14, ui-coding-stage-15
- Change: Refresh diff and turn list on code:update; cut flag and on-demand fetch for patches over 200 KB; commit the draft's list and show files in the sheet; Esc interrupts a running turn before it closes a split; ref-counted session list timers that keep the old list on error; memoise settled rows; re-pull after a gap; beforeunload on dirty Files; ordered keystroke queue; bounded Expand all; copy path / open in editor; day in usage-limit wait; expander for long assistant text. Rebase after PRs #1518 (CodeSessionTab, Transcript) and #1519 (Stage.tsx) land.
- Touches: packages/desktop/src/renderer/src/plugins/claude-code/**, components/Stage.tsx, lib/codingSessions.ts, packages/server/src/plugins/claude-code/git.ts

### A35. Desktop main: Stop all confirmation and server.log rotation

- Severity: medium; effort: S; depends on: none
- Findings: bots-vms-04, transport-persistence-03
- Change: Retry stop-all with backoff and show 'Stop failed' until the server confirms; rotate server.log by size inside pipeToLog (reopen the stream), same for the dev fd path.
- Touches: packages/desktop/src/main/{control,server,paths}.ts

### A36. Webhooks: per-client limiter and audit volume

- Severity: low; effort: S; depends on: none
- Findings: automation-jobs-04, plugins-mcp-V2, automation-jobs-15, plugins-mcp-V3
- Change: Key the limiter on clientKey(c) (last hop, not the first X-Forwarded-For) and log its /24; do not audit 'disabled', audit rate_limited once per window per key; add audit retention. Merged duplicates: automation-jobs-04 = plugins-mcp-V2, automation-jobs-15 = plugins-mcp-V3.
- Touches: packages/server/src/{hooks,audit}.ts

### Open PRs that already fix or overlap findings

- PR #1512 (feat/local-models-picker) fixes providers-models-13 (n_ctx and per-server routing); its review verdict is ready. Merge it before A22.
- PR #1518 and #1519 touch CodeSessionTab.tsx, Transcript.tsx and Stage.tsx: they overlap ui-coding-stage-04, -05, -07 but fix none of them. Land them first, then A34.
- PR #1513 (fix/unfocused-render) changes BotWebHost, botWeb.ts and motion.css only; PR #1517 (ad-hoc sign fallback) is packaging only and its own review asks for two changes. Neither fixes a finding in this backlog.

## 4. Not worth fixing now

| Finding | Reason |
|---|---|
| browser-agent-13 | Leans refuted (V8 Runtime.evaluate allows eval under CSP by default); only an experiment can settle it. |
| transport-persistence-09 | Uncertain and probably refuted: VACUUM INTO keeps rowids when the table has indexes; one sqlite3 experiment decides. |
| ui-chat-shell-16 | Unmeasured perf; content-visibility already mitigates. Profile first. |
| ui-coding-stage-10 | Duplicate-send on retry not traced to the route; needs a server idempotency read before any work. |
| bots-vms-15 | Disk quota is a new feature, not a defect; product call. |
| providers-models-09 | Fable 5.2 on the Claude plan may be a deliberate omission; ask the owner. |
| remote-daemon-V3 | Millisecond window, not reproduced; low value. |
| remote-daemon-10 | Uncertain; needs the owner to have bound a non-Tailscale CGNAT address by hand. |
| automation-jobs-18 | Needs a real container restart with a reused pid; unlikely. |
| automation-jobs-19 | Depends on whether croner fires after macOS sleep; settle with an experiment before coding. |
| coding-engines-V1 | Uncertain race (interrupt between result line and exit); cosmetic double result. |

## 5. Capability answers

Evidence paths are relative to `/Users/natejly/Desktop/personal-agent/wt-graph`. "Not supported" means no code path was found by grep in the named files; it was not tested live.

**MCP, supported**

- Remote servers over streamable HTTP with an optional bearer token (`packages/server/src/plugins/mcp/servers.ts:88`).
- Local stdio servers, added only by the owner on the home device, run sandboxed by default with folder grants, restart backoff (3 tries) and a 15 minute idle stop (`plugins/mcp/stdio.ts:32`, `plugins/mcp/index.ts:79`).
- Tools only. A changed tool list is held as a pending diff for the owner to accept (`servers.ts` diffTools, `index.ts:48`). The routes are owner-only (`plugins/mcp/apps.ts:106`, per the plugins-mcp verifier).
- Plugin packages can declare MCP servers by URL (max 5) and `mcp_tool` hooks; a package cannot run a local program (`plugins/mcp/servers.ts:182`, `plugins/packages/validate.ts:12`).
- Claude Code sessions get the owner's top-level user MCP servers only, through a strict 0600 `--mcp-config` file (`plugins/claude-code/runner.ts:297-316`).

**MCP, not supported or broken**

- No resources, prompts, sampling, elicitation, roots or OAuth flow: grep for these in `plugins/mcp/*.ts` and `plugins/packages/*.ts` finds nothing. Auth is a pasted bearer token.
- No legacy SSE transport; only streamable HTTP and stdio.
- Claude Code owner sessions miss plugin, project-scope (`projects[path].mcpServers`) and `.mcp.json` servers, and a session on a second engine account gets the Default account's servers and secrets (coding-claude-code-01, -02).
- Package MCP URLs are checked by hostname text only, with no DNS or redirect guard (plugins-mcp-V4); a connect-failure race can orphan a live stdio process (plugins-mcp-V1).
- Cursor and Grok coding sessions get no MCP browser/preview tools (browser-agent-03; `plugins/claude-code/browsermcp.ts:86`). Grok/Cursor chat reaches the owner's other MCP servers outside the Tabs gate (providers-models-05; `plugins/cli-chat/clis.ts:67-79`).

**Plugin formats supported**

- Built-in plugins: a TypeScript `PluginManifest` registered in `plugins/builtin.ts` (`docs/PLUGINS.md` sections 1-2).
- Runtime plugins: `mcp:<id>` (an MCP server) and `pkg:<id>` (an installed package), registered through `ctx.plugins.register` with the same safety checks (`docs/PLUGINS.md` section 1).
- Package zip with `boathouse-plugin.json` format 1: skills (folders with SKILL.md), MCP URLs, hooks, a short guide. Limits: 5 MB zip, 10 MB inflated, 200 entries, 20 skills, 5 MCP, 10 hooks, depth 6 (`plugins/packages/validate.ts:12-14,164`). Optional pinned Ed25519 signing (`plugins/packages/signing.ts`).
- Claude Code plugin import: `.claude-plugin/plugin.json` is mapped. Skills and URL-type MCP servers from `.mcp.json` import (header values never imported). Hooks import only as `mcp_tool` hooks on Stop, Interrupt or SubagentStop; everything else is listed as skipped and never run (`plugins/packages/claudeplugin.ts:5-60`, `validate.ts:158`).
- Not supported: commands, agents, output styles or shell hooks from Claude Code plugins; skill `allowed-tools` is parsed but grants nothing; a package cannot add tools or routes. Hooks of a disabled package do not run (verified).

**How a Bot gets a computer (VM)**

- Each Bot can own a Linux container 'box' on Docker, Colima or Apple container, with a display image (Xvfb, x11vnc, Chromium) and home volumes; `box_shell`, file and computer-surface tools act inside it (`plugins/computer/docker.ts`, `runtime.ts`, `docker/box-display/box-display`).
- Separately a Bot can use a paired computer through the daemon bridge (`packages/server/src/bridge.ts`, `packages/daemon/src/*`), and a host 'botcomputer' with a bwrap sandbox on Linux and only an env scrub on macOS (`plugins/botcomputer/procs.ts:25`).
- Known broken or weak: a box created during the first image build stays on the plain node image, and the hint tells the owner to reset, which wipes the home (bots-vms-01); quitting Tabs leaves boxes and the VM running (-05); no lock between snapshot/restore/update/reset and use (-07); Colima starts with its 2 GB default so the cap is 1 (-11); Bot delete/reset leaves -snap volumes (-13); first start dies at 120 s during the image pull with an empty message (-16); `python_run` and decks cannot install their runtime when the app starts from Finder (tools-core-04); Stop does not end `python_run` or in-box processes (tools-core-06); Xvfb -ac lets `box_shell` drive the logged-in Chromium around the computer-tool gates (bots-vms-03); `show:true` writes a resolved vault secret to the screen (-09); Stop on a Bot hosted on a linked computer cannot interrupt a foreground command (-V1).

**Can the main Bot orchestrate several coding sessions and browser tasks at once**

- Yes in design. `delegate_task`, `task_status`, `task_send`, `task_cancel` and `list_engines` start and steer coding sessions; limits are 4 live helpers per session, 30 starts a minute and 16 in total (`plugins/claude-code/delegate.ts:27-32,97-99`). Worker subagents are capped by `subagentMaxConcurrent`, at most 10 (`settings.ts:119`, `tools/task.ts:50`). The Bot has its own browser tabs under a fixed per-Bot cap (`plugins/boathouse-browser/tool.ts:414-434`), and coding sessions on Claude Code and Codex get a loopback browser MCP.
- Where it breaks: (1) the `code` tool tells the Bot 'up to 4 run at once' but no cap exists on that path (coding-claude-code-08); (2) the worker cap can be passed by parallel calls in one round (orchestration-bots-14); (3) worker and coding-session finish wakes go to Main chat, not the thread that started them, so a mission step ends without its result (orchestration-bots-06); (4) an owner message preempting a Bot-to-Bot turn drops it for good (loop-turns-05 / orchestration-bots-01); (5) a failed `tab_new` in a coding session leaks a tab, and after six the session's browser is dead (browser-agent-01); (6) Cursor, Grok and Codex-on-ChatGPT sessions cannot be started by a Bot, only by the owner, and `list_engines` does not say so (coding-engines-05); (7) Cursor and Grok sessions have no browser (browser-agent-03); (8) crew Stop does not stop background workers (orchestration-bots-13); (9) missions have no desktop UI, return 403 to a phone, and pause/stop/budget never reach coding sessions (orchestration-bots-02, -08, -09); (10) steer handling can leave `steerPending` set or leave a taken steer unanswered (loop-turns-01, -02).

**Which coding engines work and their limits**

- Claude Code is the most complete (policy classifier, worktrees, checkpoints, approvals). Limits: the after-restart approval card shows only the first line of a shell command (coding-claude-code-09), Auto mode auto-approves edits in the owner's checkout (-03), WebFetch is not leak-checked on untainted sessions (-10), deleting a session leaves its worktree locked (-07).
- Codex works with approvals, steer and interrupt. Limits: the attended-only check reads the global account, not the session profile (coding-engines-03); a Stop sent before `turn/start` returns is dropped (-01); effort is not checked against the model (-04, uncertain); writeStdin approvals look like the parent command (-06, uncertain).
- Cursor and Grok CLIs run coding sessions, but a Stop before spawn is dropped (coding-engines-01), they have no browser MCP, and Bots cannot start them (attended-only). As chat models they can call the owner's other MCP servers outside the gate, and their review verdict is the first JSON object in free text (providers-models-05, -06).
- Per-engine code is in `plugins/{claude-code,codex-cli,cursor-cli,grok-cli}/`. Real CLI protocol drift and the remote-engine bridge were not checked (coding-engines.verified.md, 'Not covered').

## 6. What no auditor covered

- Anything run live: no auditor started the app, a real Claude/Codex/Cursor/Grok CLI, Docker/Colima, Electron or a real Chrome. Every 'uncertain' item and every Electron behaviour (iframes in the AX tree, dialog-blocked evaluate, beforeunload, popups) is unproven.
- The iOS app beyond the one approval-button finding, and the retired Chrome extension side panel beyond the Skip copy.
- Renderer settings pages for plugins, MCP and skills; `docs/PLUGINS.md` accuracy beyond hooks and scope; `scripts/sign-plugin.ts`; `versioned.ts`, `pluginhealth.ts`, `builtin.ts`, `recommended/` and the individual built-in manifests; macOS sandbox-exec profile behaviour (plugins-mcp.verified.md).
- Claude subagents and goal code (`subagents.ts`, `goal.ts`), the remote-engine bridge, real CLI protocol drift, Cursor/Grok model and status paths (coding-engines.verified.md).
- OpenAI and local client request builders, heartbeat tool allowlists, optmem background compression concurrency, other insight/chat-prefs paths, approval floors for the wrapper-command finding (context-memory.verified.md).
- Plugins with no auditor: google beyond calendar/drive tools, canvas/documents/genui rendering, Library and file previews, voice and speech, notch and avatar, meetings, memory UI, usage/cost accounting.
- Packaging, CI and release workflows (PR #1517 was reviewed separately), the baseline test failures in `audit-1219/baseline` (not merged into this backlog), and the t3, chrome, protocols and design folders under `audit-1219`, which belong to other jobs.
- Performance was only reasoned about, never measured (ui-coding-stage-05/-12 and transport-persistence-10 need a profile first).
