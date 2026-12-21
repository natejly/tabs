# Fix design: automation and threads (T3 Code and Chrome parity)

Area: routines and scheduled tasks, webhooks, delegate_task, subagents, missions, workflows, the threads and sessions list, projects, archived threads, the command palette, side chats, settle and snooze, keybindings.
Read at build commit bf76608f6, from git objects only. Inputs: merged-rows-3.json (rows automation-* and threads-projects-*), t3-drift-final.json, the three check passes, DECISIONS.md, RULES.md, CLAUDE.md.

How to read this file
- Paths are real paths at bf76608f6. "S" = packages/server/src, "C" = S/plugins/claude-code, "D" = packages/desktop/src/renderer/src, "DC" = D/plugins/claude-code.
- "Confirmed" means I read the code at bf76608f6 for that item. Items marked "per checker" rest on the check report's file:line and were not re-read by me.
- Every fix test listed must fail on bf76608f6.
- Order inside the area: PAT-2 before PAT-3 (both edit C/runner.ts and C/routinerun.ts), PAT-6 before PAT-7 (both edit C/outsidetools.ts), PAT-2 before PAT-12 (SideChat.tsx). Test packages run after the fix package that owns the same files.
- Repo rules for every package: plugin first; no feature code in loop.ts, http.ts, db.ts, prompt.ts or snapshot.ts without a generic hook in its own commit; new chords only in shared/appChords.ts; selects for known option sets; the words "Dev mode" in copy. Account-gated parts are built against fakes, off by default and labelled "unverified" (DECISIONS answer 3).
- Not-started packages named in waitsFor are from PACKAGES-R1.md (their spec files do not yet list files, so the match is by area and by file name in the design docs: design/general-purpose.md, design/tab-complete.md, native-mac/NATIVE-MAC.md). The main session should recheck once those specs exist.

---

### PAT-1: Webhook, schedule and routine-list hardening
kind: fix, size M
Rows: automation-25, automation-21 (fix half only; the coalesce test is in PAT-T1), automation-24 (Edit button, when PAT-T1 shows it is missing it is built there).
Drift keys: server-a:a5799bfd89, mobile:54086c62a5, mobile:6d840bd2e1.
Confirmed gaps:
- a5799bfd89: S/plugins/routines/hookrules.ts coalesce branch (about lines 214-221) sets a timer whose callback calls `fire(t.text)` and ignores the result, while `done('accepted', { seen })` has already saved the dedupe key. A failed fire is blocked for 7 days (DEDUPE_MS).
- 54086c62a5: hookConfigSchema filters path is only `min(1).max(200)` (hookrules.ts:41); `getPaths` treats an empty segment as "stay here" (hookrules.ts:113-126), so `body.` always passes and a typo never matches.
- automation-25: S/plugins/routines/triggers.ts:199-208 rejects a non-reminder once task missed by `ONCE_GRACE_MS` (1 h, triggers.ts:33). S/scheduler.ts `CATCH_UP_MS = 12 h` (line 14) skips older cron slots. T3 runs a missed once task on reconnect and fires a missed repeat once.
- 6d840bd2e1: the empty list is `<EmptyState title="No routines yet...">` in D/components/Lists.tsx:124, with no examples.
Build:
1. Save the dedupe key only when `fire` returns true. For the coalesce path, defer the `seen` write into the timer callback and drop the key if fire fails. A failed delivery logs `dispatch_failed` and can be retried.
2. Validate filter, dedupePath and coalescePath on save with `^(body|headers|query)(\.[^.\s][^.]*)*$` (array `[]` suffix allowed per segment). Paths already stored stay readable; the editor shows the error and the run path keeps the legacy behaviour.
3. A missed once task that is not a reminder runs once at boot or reconnect when it is still in `active` state and was never started (use `lastRunAt` as today); keep the "never run twice" rule (triggers.ts:203). Missed cron: keep "fires once", and raise or remove the 12 h cap for routines through a "catch up if missed" switch that is ON by default, matching T3 (main-session call, DECISIONS "Parity fix plan after revision 2" item 4; the owner can switch it off per routine).
   - Rule F7 does not apply here: a routine is the owner's own instruction to run a model turn at a given time, so catching up a missed run is not "nothing calls a model by itself". No other path is widened: reminders, watches and webhooks keep their rules.
   - It fires once, never more: one run per missed routine however many slots were missed, and the "never run twice" rule (triggers.ts:203) holds across a mid-run restart.
   - The run row shows "Ran late" with the time it was due (for example "Ran late, was due 08:00"), label through `t()`.
   - Two existing tests change on purpose, and the brief says so: `triggers.test.ts:51` (a once task past `ONCE_GRACE_MS` is skipped today; it now runs once) and `triggers-edge.test.ts:389` (the repeat-fires-once case no longer stops at the 12 h cap). They are edited, not deleted; the new assertions are the red tests below.
4. Empty-state examples in Lists.tsx: three example routines (daily summary, weekday standup reminder, weekly review) that prefill the routine editor (new pure list in D/lib/routines.ts, labels through `t()`).
Files: S/plugins/routines/hookrules.ts, S/plugins/routines/triggers.ts, S/scheduler.ts, S/triggers.test.ts, S/triggers-edge.test.ts (existing tests, edited on purpose), D/components/Lists.tsx, D/lib/routines.ts, D/plugins/routines/WebhookSettings.tsx, D/plugins/routines/RoutineCard.tsx, S/plugins/routines/index.ts (revision 3: the create and update schema gets the optional `catchUp` field; the `Routine` type in protocol index.ts:1101 gets the same one-line optional field in its own commit, the single shared-type edit allowed there; unset means ON, so after more than 12 h of downtime every existing routine catches up once on upgrade, and the PR text says so). PAT-1 does NOT build the Edit button (automation-24 is PAT-T1's, built only if its test shows it missing); AutomationsSection.tsx is not in this package's files (revision 3). Tests beside them (including the existing `triggers.test.ts` and `triggers-edge.test.ts`).
Tests (all fail on bf76608f6):
- hookrules.test.ts: a coalesced delivery whose `fire` returns false leaves no `seen` key and a retry within the window is accepted (today it returns `duplicate`).
- hookrules.test.ts: save refuses `body.`, `body..x`, `.body`, `headers.` and accepts `body.a.b`, `body.items[].id`; a stored legacy `body.` still loads.
- triggers.test.ts: a once task (not a reminder) 3 h old fires once at boot and never twice after a mid-run restart.
- scheduler test: a repeat routine missed for 20 h fires exactly once, the run row carries the due time ("Ran late"), and with the switch off it does not fire.
- triggers-edge.test.ts (edit of :389) and triggers.test.ts (edit of :51): changed on purpose as above.
- lib/routines test: the example list ids are unique and each prefill is a valid routine draft.
Blocking review items: the dedupe key must never be saved before delivery succeeds; legacy paths must not make an existing webhook stop working; no change to the 30 runs per hour cap or to HMAC checks; strings are translated.
waitsFor: none in flight touches these files. Not-started: none found.

### PAT-2: Scheduled and delegated coding runs
kind: fix, size M
Rows: automation-15, automation-18, automation-33.
Drift keys: mobile:4cd2f0fcee.
Confirmed gaps:
- automation-15: `codeSchema` in S/plugins/routines/index.ts:24 has repoId, engine, model, effort, destination, sessionId, send, settle. No per-task permission mode, no workspace strategy (project folder or new worktree). `startCodeRun` in C/routinerun.ts passes neither.
- automation-18: C/runner.ts `conclude` (lines 660-667) calls `finish.discard` when `wantsSettle(m)`; the session is deleted instead of moved to Settled, and pinned or snoozed sessions are not excepted.
- automation-33: delegate_task (C/delegate.ts) takes task, title, engine, model, effort, machine, outputSchema only. No role, no shared (no new worktree) isolation, no wait mode, no interaction mode, no clientRequestId.
- 4cd2f0fcee: C/sidechat.ts `sideChat` creates `uid()` each call; a retry after an unknown start-turn outcome makes a duplicate side chat.
Build:
1. Routine code target gets `mode` (a select of the existing permission steps) and `workspace` (`new` or `current`); the editor in D/plugins/routines/CodeTarget.tsx uses selects; the run passes both through `ownerstart`.
2. A quiet scheduled run that ends with NO_REPLY and no changes moves to Settled (`settledAt`, quiet) instead of being discarded. Pinned and snoozed sessions and any with a linked PR are never settled by this rule. The existing discard stays for sessions the run itself created with `destination: 'new'` only when the owner turned "Delete quiet runs" on (new setting, default off).
3. delegate_task: `role` (free label shown on the helper), `isolation: 'new' | 'shared'`, `wait: boolean` (blocks like task_status wait up to the existing cap), `mode`, and `clientRequestId`. A repeat call with the same id returns the same task.
4. New C/requestid.ts: a small per-ctx map clientRequestId to session id (24 h), used by delegate_task and by `sideChat`. The renderer sends one id per click (D/plugins/claude-code/tab/askSideChat.ts, routes.side.ts).
Files (revision 1, review bs-at item 1: C/runner.ts added, build step 2 edits `conclude` there, runner.ts:661-667, where `finish.discard` runs when `wantsSettle`; the intentional old design is the comment at runner.ts:663 "a quiet scheduled run leaves no session behind", which this package reverses on purpose behind the "Delete quiet runs" switch, and the PR says the default changes): C/runner.ts, C/routinerun.ts, S/plugins/routines/index.ts, C/delegate.ts, C/sidechat.ts, C/routes.side.ts, C/requestid.ts (new), C/finish.ts (settle helper), D/plugins/routines/CodeTarget.tsx, DC/tab/askSideChat.ts, tests beside them.
Tests (fail on bf76608f6):
- routinerun.test.ts: `mode` and `workspace` reach `ownerstart` (today there is no such field and zod strips it).
- routinerun.test.ts: a quiet NO_REPLY run is settled, not discarded; a pinned one and a snoozed one are left alone.
- delegate.test.ts: same clientRequestId twice returns one task; `isolation: 'shared'` starts in the parent folder; `wait` returns the result.
- sidechat.test.ts: two calls with one clientRequestId create one session.
Blocking review items: no new free-text field where a select applies; sessions are never deleted when the owner has touched them (pinned, snoozed, with unpushed work); idempotency map is bounded; delegate limits (4 and 16) still hold.
waitsFor: QF-M (touches C/delegate.ts), QF-H (C/runner.ts, now listed). Not-started: none found.

### PAT-3: Settle, snooze and resume correctness
kind: fix, size M
Rows: automation-31, threads-projects-43.
Drift keys: server-a:c4b146bbc9, server-a:8b66aa9c29 9fc81c7a4b f5b0910400 afc2d1a659 5f87471233 (the f5b0910400 sub-item only; the rest is under "already fixed"), shared:b3b92d51aa.
Confirmed gaps:
- c4b146bbc9: C/lifestate.ts:16-26 `autoSettleDue` checks live, waiting, phase, pinned, snoozed, never, but not a watched PR (`linkedPrs` with `watch`), while C/prwatch.ts `pollWatches` keeps polling it.
- f5b0910400: C/runner.ts:2304-2316 `autoResume` checks only `waiting`, `sdkSessionId` and the 10 minute gap, then `resume()` with a prompt, which calls `reactivate(s)` (runner.ts:2095) and clears `settledAt` and `snoozedUntil`. A settled or snoozed session cut by a restart wakes itself. (`archived` is refused by `refuseArchived` and returns false.)
- automation-31: the resume prompt is fixed text, with no note that background tasks and subagents were stopped (runner.ts:2144, 2304). Basic tests only (finishflow.test.ts:370, thinflow.test.ts:194).
- threads-projects-43: runner.ts:756 pauses until reset or snoozes; no "Snooze until reset" choice that wakes by itself when the reset time passes (CodingEngine.tsx:49 snooze waits for the owner).
- b3b92d51aa: reset time comes only from provider text via `resetAt`; the Cursor engine's `totalPercentUsed` window and single-pool Antigravity quota (S/plugins/usage/limits.ts:50-55) are not read.
Build:
1. `autoSettleDue` skips a session with an active PR watch (new pure helper from prwatch, imported by lifestate; no cycle through ctx).
2. `autoResume` skips settled, snoozed (future `snoozedUntil`), pinned-away and `autoSettle:'never'`-irrelevant cases: it resumes only sessions that were running when cut, and passes `extra` so `reactivate` does not clear `settledAt` or `snoozedUntil` for a system resume.
3. Resume prompt adds the line "Background tasks and subagents were stopped by the restart" when the cut session had any (`tasks` list), and the session timeline gets the same note.
4. "Snooze until reset" choice in CodingEngine.tsx limit recovery (select: Resume at reset, Snooze until reset, Off); the wake is automatic at `at`.
5. `resetAt` falls back to a per-engine window map: Cursor exhausted window to its reset time, Antigravity single pool to the pool reset (fake-fed, unverified label for Antigravity).
Files: C/lifestate.ts, C/runner.ts, C/prwatch.ts, C/limitpolicy.ts, C/flags.ts, S/plugins/usage/limits.ts, DC/CodingEngine.tsx, tests (lifecycle.test.ts, robust.test.ts, finishflow.test.ts, limitpolicy.test.ts).
Tests (fail on bf76608f6):
- lifecycle.test.ts: `autoSettleDue` false with a watched PR, true after unwatch.
- finishflow.test.ts: a settled session and a snoozed session cut by a restart are not resumed and keep `settledAt`/`snoozedUntil`; a running one is.
- finishflow.test.ts: the resume prompt names stopped background tasks.
- limitpolicy.test.ts: Cursor exhausted window gives a reset time; "Snooze until reset" resumes by itself at that time under an injected clock.
Blocking review items: no resume of work the owner settled; no change to the 10 minute crash-loop gap; `runner.ts` edits stay inside plugin code (no core files); fake Antigravity data labelled unverified.
waitsFor: PAT-2 (revision 1, review bs-at item 1: both edit C/runner.ts and C/routinerun.ts; PAT-2 first), QF-H (touches C/runner.ts). Not-started: none found.

### PAT-4: Workflow engine API parity
kind: fix, size L
Rows: automation-03, automation-05, automation-08, automation-09.
Drift keys: server-a:ecd58acbcb.
Confirmed gaps:
- S/plugins/workflows/engine.ts:22-39 `AgentSpec` has brief, bot, returns, mode, workspace, environment, issue, model, timeoutMin, untrusted. Missing: project (or continue-thread) target, baseRef, title, quiet, interaction mode.
- engine.ts:53 `ask(name, { question, options, timeout })` only. Missions have requireReason, descriptions and answeredBy (missions/runner.ts:371-403); workflows have no kind, data, links, choice descriptions, requireReason or answeredBy.
- Auto-resume ladder 5/20/80 min exists only in S/plugins/missions/runner.ts:325-331 and is untested; workflow runs need a manual Resume (engine.ts:241).
- No `issues.*` or `pullRequests.*` in the workflow API; the PR wait (`waitMerged`, plan.ts:63, runner.ts:362) has no test.
Build:
1. AgentSpec: `project` (project id, or `thread: <session id>` to continue), `baseRef`, `title`, `quiet`, `interaction: 'ask' | 'plan' | 'auto'` mapped to the existing mode set.
2. ask: `kind` ('choice' | 'text' | 'confirm'), `data`, `links`, `options` as `{ value, description }`, `requireReason`, and the answer carries `answeredBy`. The workflow card in D/plugins/workflows/FreeAnswer.tsx and RunPane.tsx shows them.
3. A workflow run that fails on a transient error resumes by the same 5/20/80 minute ladder when the owner opted in (shared helper with missions; setting stays opt-in).
4. `issues.get/list/comment` and `pullRequests.get/list/wait` through the existing forge layer, with the issue text fenced as untrusted; a partial tracker listing (scope error) returns `incomplete: true` instead of an empty list (ecd58acbcb).
5. Mission ladder and PR wait get their tests here because the shared helper moves.
Files: S/plugins/workflows/engine.ts, agent.ts, index.ts, servers.ts, tools.ts, S/plugins/missions/runner.ts, D/plugins/workflows/FreeAnswer.tsx, D/plugins/workflows/RunPane.tsx, tests (workflows.test.ts, missions.test.ts).
Tests (fail on bf76608f6):
- workflows.test.ts: an agent step with `project` runs in that project; `title` and `baseRef` reach the start; `quiet` is honoured.
- workflows.test.ts: ask with `requireReason` refuses an answer without a reason and journals `answeredBy`.
- workflows.test.ts and missions.test.ts: failed run resumes at 5, 20 and 80 minutes under a fake clock; stops after the last.
- workflows.test.ts: `issues.list` with a scope error returns `incomplete: true`; issue body is fenced.
- missions.test.ts: `waitMerged` waits until the PR is merged and ends on close.
Blocking review items: the replay journal stays deterministic (new fields are journaled); labs gate (index.ts:48) unchanged; untrusted text is fenced; no new core-file code.
waitsFor: QF-M (touches S/plugins/missions/runner.ts). Not-started: none found.

### PAT-5: Workflow triggers and the tabs CLI
kind: fix, size M
Rows: automation-04, automation-12, automation-50, threads-projects-57.
Confirmed gaps:
- automation-04: S/plugins/workflows has no cron, webhook or trigger code. A workflow cannot own a schedule or a webhook, and nothing starts one on an issue or PR opened event (S/plugins/watches/engine.ts polls repo, PR, issue, CI and wakes a Bot).
- automation-12: daemon/src/tabs/workflow.ts has list, show, run, answer, resume, cancel, logs, signal, signal-all, store. Missing: hooks, questions, `list --tag` and `--subject`. tabs.test.ts:109 covers only list, show, answer, cancel, logs.
- automation-50: daemon/src/tabs/thread.ts has start/send/show/list/configure/stop; `--worktree` is a boolean (line 78), no `--generate-title`.
- threads-projects-57: daemon/src/tabs/project.ts `project add` takes only `--label`; no `--track <folder>` for multi-repo projects (routes.multirepo.ts exists).
Build:
1. Workflow definitions may declare `triggers`: `schedule` (cron, once, timezone), `webhook` (secret URL, same HMAC and filters as routines through a shared helper, not a copy), and `watch` (a watches-plugin event: issue opened, PR opened, CI failed) that starts a run. Owner-only enablement per definition; off by default. Registered through the routines plugin's trigger hook.
2. `tabs workflow hooks list|add|remove`, `questions` (pending asks across runs), `list --tag <t> --subject <s>` (tags and subject come from the definition header).
3. `tabs thread start --generate-title` and `--worktree <base>` (still accepts the bare flag); `tabs project add <path> --track <folder>` (repeatable).
4. Not applicable sub-items are under "Not applicable".
Files (revision 1: S/plugins/routines/hookrules.ts added, because "webhook through a shared helper, not a copy" edits it; PAT-5 waits for PAT-1, which also edits hookrules.ts and triggers.ts): S/plugins/routines/hookrules.ts, S/plugins/workflows/loader.ts, index.ts, S/plugins/watches/engine.ts, S/plugins/routines/triggers.ts (generic registration only), daemon/src/tabs/workflow.ts, thread.ts, project.ts, C/routes.multirepo.ts, docs/cli.md, tests (workflows.test.ts, tabs.test.ts).
Tests (fail on bf76608f6):
- workflows test: a schedule trigger fires a run at the fake time; a webhook with bad HMAC does not; a watch event starts a run exactly once.
- tabs.test.ts: `workflow hooks`, `questions`, `list --tag` parse and call the right routes; `thread start --worktree main --generate-title` sends baseRef and the title flag; `project add <path> --track a --track b` posts the folders.
Blocking review items: webhook secrets never in logs; trigger code reuses hookrules (no second HMAC); workflow triggers respect the Labs gate and the 30 per hour cap; CLI help text updated.
waitsFor: PAT-4 (same engine files, ordering inside this area), PAT-1 (hookrules.ts and triggers.ts). In flight: none touches these files. Not-started: none found.

### PAT-6: Outside agent access, levels and event stream

PLAN.md note: the guest-request milestone (threads-projects-62) is an ownerOptions entry, not built here.
kind: fix, size M
Rows: automation-13, automation-40, automation-48, automation-49, threads-projects-62.
Confirmed gaps:
- automation-13 (MISSING): no workflow tool in C/outside.ts or C/outsidetools.ts (git grep for "workflow" finds 0 lines); workflow_signal and store tools exist only for Bots (S/plugins/workflows/tools.ts).
- automation-40: `start_sessions` caps at 5 per call (outside.ts:98-105); T3 allows 20.
- automation-48: D/../protocol/src/codeSession.ts:61 has three levels (readonly, ask, auto) against T3's five; pair codes are not level-prefixed (outside.ts:447); no per-request mode limit header, no 30-day token expiry, no session permission-mode cap.
- automation-49 and threads-projects-62: C/outsidetools.ts:119 `session_events` is a per-session cursor poll; C/eventstream.ts is per session; no cross-session stream, no webhook delivery, no workflow or PR-watch milestones.
Build:
1. Outside tools `workflow_list`, `workflow_run`, `workflow_status`, `workflow_signal` (levels: run needs `auto`; read needs `readonly`). Off unless Labs workflows are on.
2. Raise the `start_sessions` cap to 20 and keep the parameter budget under the red-test ceiling (see handoff.test.ts, owned by BG-SV1).
3. Five levels (read-only, ask, auto-edit, auto, full) with a level prefix on pairing codes, a per-request `x-tabs-mode` header that can only lower the level, a 30-day token expiry with "Renew" in OutsideAgents.tsx, and a cap by the session's own permission mode.
4. A cross-session milestone stream (`events_since` cursor across sessions, plus an optional outbound webhook per token with HMAC) with milestones: run settled, needs input, input resolved, PR-watch wake, workflow run started, paused, ended. (Guest request is under "Not applicable".)
Files: C/outside.ts, C/outsidetools.ts, C/eventstream.ts, packages/protocol/src/codeSession.ts, DC/OutsideAgents.tsx, S/plugins/workflows/tools.ts (shared read helpers), tests (outside.test.ts, outsidetools.test.ts, eventstream.test.ts).
Tests (fail on bf76608f6):
- outsidetools.test.ts: `workflow_run` exists and is refused at `readonly`; `start_sessions` accepts 20 and refuses 21.
- outside.test.ts: pair code carries its level; a header cannot raise the level; an expired token (30 d, fake clock) is refused; a token above the session's permission mode is capped.
- eventstream.test.ts: a stream of two sessions plus a PR-watch wake and a workflow end returns all milestones in order with a cursor; a webhook delivery is signed.
Blocking review items: no new way for an outside agent to answer approval cards (existing deliberate rule, outside.test.ts:90 comment); tokens stay hashed at rest; webhook targets are owner-set, never taken from an event; the parameter-budget test must stay green.
waitsFor: PAT-4 (workflows/tools.ts), BG-SV1 (owns the handoff.test.ts parameter-budget red test; PAT-6's cap of 20 can move that budget, and there is no file overlap, so the tool cannot gate it: the explicit wait is restored in revision 1). In flight: none touches these files. Not-started: none found.

### PAT-7: Session host tools: typed output, secrets, approvals list, project tools
kind: fix, size L
Rows: automation-42, automation-44, automation-61, automation-62, threads-projects-61.
Confirmed gaps (per checker unless noted):
- automation-42: C/typedoutput.ts:12-55 asks for a fenced JSON block and checks it; no submit tool, no correction loop, no schema on `send_message`.
- automation-44: C/secrettool.ts:18-70 asks for one named secret; no multi-field, no sign-in URL, no timeout, no 1Password reference (P117 secret refs exist).
- automation-61: no remembered-approvals list with Revoke and Reset (the session host list in delegate.test.ts:92 has none).
- automation-62 and threads-projects-61: the session host serves html_render, device_*, send_to_owner, rename_session, list_projects, request_secret. Absent: project create, clone, update, delete, theme, widget, environment, issue tools. Outside agents also have no project CRUD, handoff or import tools.
Build:
1. `submit_result` tool with the output schema; a result that does not validate returns the validation error to the agent for up to 2 corrections; `send_message` accepts `outputSchema`.
2. `request_secret` takes `fields: [{ name, label }]`, `signInUrl`, `timeoutMin`, and a `ref` form (`op://` and the secret-provider ref) resolved through the existing provider, built against fakes and labelled unverified.
3. Settings card "Remembered approvals" listing each remembered rule with Revoke and Reset all.
4. New C/projecttools.ts shared by the session host (browsermcp.ts) and outside tools: project create, clone, update, delete, list; issue list and get; `list_computers`; `show_widget`; `set_theme` limited to an owner approval card. Delete and clone ask the owner every time.
5. Handoff and import tools for outside agents (use the same approval cards).
Files: C/typedoutput.ts, C/secrettool.ts, C/browsermcp.ts, C/sessiontools.ts, C/outsidetools.ts, C/projecttools.ts (new), C/delegate.ts, D/plugins/claude-code/ (remembered approvals card), tests (typedoutput.test.ts, secrettool.test.ts, delegate.test.ts, outsidetools.test.ts).
Tests (fail on bf76608f6):
- typedoutput.test.ts: bad output gets the error back, a corrected one passes, a third bad one fails the task.
- secrettool.test.ts: multi-field schema, timeout expiry, and a fake `op://` ref resolves without the plain value reaching the transcript.
- outsidetools.test.ts: `project_create` and `project_delete` exist and need an approval card.
- delegate.test.ts: session host tool list includes the new tools and stays under the parameter budget.
Blocking review items: no secret value in any transcript, log or tool result; project delete is never auto-approved; new tools respect Skip and the taint rules; remembered approvals never cover send, delete, invite or pay.
waitsFor: PAT-6 (revision 1, review bs-at item 2: both edit C/outsidetools.ts; this section orders PAT-6 first), QF-E2, GP-2, INT-1, INT-2 (all touch C/browsermcp.ts), QF-M (C/delegate.ts), BG-SV1 (parameter-budget red test). The remembered-approvals card is a new file, `packages/desktop/src/renderer/src/plugins/claude-code/RememberedApprovals.tsx` (no existing card at bf76608f6; a search of the renderer finds none), now named in plan.json files. Not-started: INT-7 (coding tabs through the gateway), GP-3 stays in flight on gate.ts only (no overlap).

## PAT-8: reserved (merged into PAT-5 and PAT-6)
No package. The id is left unused so the others keep their numbers.

### PAT-9: Keep-awake and memory protection preview

REVISION 2 STRIKE: automation-26, build item 2 (the login service) and the files recovery/service.ts and docs/cli.md named below belong to PRS-6, not here. Build only what plan.json lists for PAT-9.

PLAN.md change (item A): the packaged-app login service and status (automation-26; recovery/service.ts and the docs/cli.md service part) moved to PRS-6, which builds the same launchd service, so it is built once. This package keeps keep-awake (automation-30) and the memprotect preview (automation-27). Size is now S.
kind: fix, size M
Rows: automation-26, automation-27, automation-30.
Confirmed gaps:
- automation-30: desktop/src/main/keepAwakeLogic.ts `wantAwake(keepAwake, runs, tasks)` holds the sleep blocker only while a run or turn is busy. No 60 s grace after the last one ends, and an armed PR watch does not hold it. (confirmed)
- automation-26: S/plugins/recovery/service.ts installs a launchd agent for the main server but reports unsupported inside the packaged Electron app (service.ts `status()`); docs/cli.md:35 says no login service. daemon/src/service.ts covers only the paired-computer daemon.
- automation-27: daemon/src/memprotect.ts and cli.ts:240 apply directly with no preview step; only paired daemon children are deprioritised; the test uses a fake sudo.
Build:
1. Keep-awake: a 60 s grace timer before releasing the blocker, and a running PR watch or armed routine within 5 minutes holds it. Pure logic in keepAwakeLogic.ts, driven by an injected clock.
2. Login service for the packaged app: use `app.setLoginItemSettings` plus a launchd agent that starts the packaged binary headless (path from `process.execPath`), with status and restart in Settings and `tabs service status|restart`. Owner confirms install. Public Electron API only.
3. `tabs memprotect preview` prints exactly what apply would write and run (no execution), and apply requires the preview hash.
Files: packages/desktop/src/main/keepAwake.ts, keepAwakeLogic.ts, S/plugins/recovery/service.ts, packages/daemon/src/memprotect.ts, cli.ts, docs/cli.md, tests (main/keepAwake.test.ts, keepawake/awake.test.ts, recovery service.test.ts, memprotect.test.ts).
Tests (fail on bf76608f6):
- keepAwake.test.ts: blocker is held 60 s after the last busy task and then released; held while a PR watch is armed.
- service.test.ts: status in a packaged-app context reports installed or not (today it reports unsupported).
- memprotect.test.ts: preview returns the plan and touches nothing; apply without the matching preview hash is refused.
Blocking review items: install of the login item is owner-confirmed and reversible; no privileged command runs at preview; no launchctl text in a test corpus run (RULES rule 2: tests parse, never execute).
waitsFor: none in flight touches these files. Not-started: none found.

### PAT-10: Subagents, host pressure, Move to a roomy computer and quit

PLAN.md addition (item A): this package owns "Move to a roomy computer" (remote-devices-23, the HostPressure action; files delegatemachine.ts, machines.ts, balance.ts, lib/hostPressure.ts and its test), taken from PRS-3 so HostPressure is built once. PRS-3 builds only the uptime flag and `computer_load`.
kind: fix, size M
Rows: automation-38, threads-projects-64, threads-projects-65.
Confirmed gaps (per checker):
- automation-38: no per-subagent Needs approval or Needs input badges; D/plugins/claude-code/tab/SubagentTab.tsx has no Stop; codeTabParity.test.ts:154 tests Stop on a shell task, not a subagent; no Open on machine for a subagent of a remote session.
- threads-projects-64: D/components/HostPressure.tsx:49-79 has Force stop and hide, but no per-thread "Move to another machine" (Roomy sets only the default computer).
- threads-projects-65: desktop has hold-to-quit and double press (main/events.ts:129 quit mode, windowLifecycle holdToQuit); the Direct quit option is missing.
Build:
1. Subagent rows show Needs approval and Needs input badges from the parent's pending cards; Stop on SubagentTab ends that subagent only; Open on machine opens the child on the owning computer.
2. HostPressure rows get "Move to <computer>" (select of paired computers, uses the existing continue-on-machine route).
3. Quit mode setting gets Direct (quit at once) beside hold and double press. Revision 1 (review bs-at item 3): the mode is a closed enum in seven places, so all are listed and changed together: new `packages/protocol/src/quitMode.ts` holds `type QuitMode = 'hold' | 'double' | 'direct'` and a normaliser (one export line in P/index.ts, and one-line edit of the existing field at index.ts:292 to `quitMode: QuitMode`, default at :742 unchanged); S/settings.ts:137 (`z.enum`) and :423 (the normaliser that today maps everything but `double` to `hold`); P/settings-registry.ts:68 (row keywords); D/main/state.ts:16; D/main/windowLifecycle.ts:53 (`holdToQuit` mode type) and windowLifecycleLogic.ts; D/main/events.ts:129 (`body.quitMode === 'double' ? 'double' : 'hold'` would silently turn `direct` into `hold`); R/pages/Settings.tsx:414 (the Segmented options). Direct means Cmd+Q quits at once with no hold or second press.
Files: D/plugins/claude-code/tab/SubagentTab.tsx, D/plugins/claude-code/tab/Tasks.tsx, D/components/SubagentTab.tsx, D/components/HostPressure.tsx, R/lib/hostPressure.ts, P/quitMode.ts (new), P/index.ts (two one-line edits), S/settings.ts, P/settings-registry.ts (soft), D/main/state.ts, D/main/windowLifecycle.ts, D/main/windowLifecycleLogic.ts, D/main/events.ts, R/pages/Settings.tsx, S/plugins/claude-code/delegatemachine.ts, machines.ts, balance.ts, tests (subagentModel.test.ts, hostPressure.test.ts, windowLifecycleLogic.test.ts, a server settings normaliser test, an events mapping test).
Tests (fail on bf76608f6): subagentModel badges from a pending approval; Stop calls the subagent stop route not the shell route; hostPressure Move lists only reachable computers; quit mode `direct` quits on first press; the server normaliser keeps `direct` (today it becomes `hold`); the events.ts mapping keeps `direct`.
Blocking review items: Stop never ends the parent; quit setting is a select; copy translated.
waitsFor: PRS-3 (revision 1: Move to a roomy computer reads the load data and the machine row that PRS-3 adds; both edit machines.ts and delegatemachine.ts), LG-RAIL (HostPressure.tsx), NM-D1 and NM-S1 (main/events.ts); not-started NM-D2 (window behaviour round 2), NM-G1.

### PAT-11: MCP servers and skill switches for every engine
kind: fix, size M
Rows: automation-51, automation-59, automation-61 (tool_search sub-item is not applicable; see list).
Confirmed gap: C/runner.ts:1331 hands servers only to Claude Code and Codex; cursor-cli, grok, ACP and Cursor SDK engines get none. Per-session MCP and skill switches exist (code-mcp/model.ts, deny `Skill(n)` at model.ts:256, tested code-mcp.test.ts:86) but a delegated child does not inherit them (no copy in delegate.ts).
Build:
1. Each engine adapter declares how it takes MCP servers (config file, flag or none); the runner passes the session's gateway entry through that capability, not by engine name (model agnostic).
2. A delegated child and a side chat inherit the parent's per-session MCP and skill switches; the owner can override in the helper's card.
Files: C/runner.ts, C/delegate.ts, C/engines.ts, S/plugins/code-mcp/index.ts, S/plugins/code-mcp/model.ts, S/plugins/cursor-cli/, tests (code-mcp.test.ts, delegate.test.ts, engine tests).
Tests (fail on bf76608f6): a fake cursor-cli session receives the gateway entry; a child started by delegate_task has the parent's denied servers and skills.
Blocking review items: gating is on engine capability, not engine name; gateway stays off by default behind the owner switch (DECISIONS 2026-12-19); servers still go through the approval gate.
waitsFor: QF-E2, GP-2, INT-1, INT-2 (code-mcp/index.ts and browsermcp.ts), QF-H (runner.ts), QF-M (delegate.ts). Not-started: INT-7, MA-4 (tool capabilities).

### PAT-12: Sessions list: pills, menus and labels

REVISION 2 NOTE: the old six-build list kept below as reference is NOT this package's. PAT-12 builds only rows threads-projects-02 (non-guest) and -03 (pills, window-title extension, row layout); PAT-18 owns old builds 1, 2 and 5 and PRS-9 owns build 6. The window-title mirror extends the existing path (App.tsx:94 `titleWithStatus`, gated by `screenReaderWindowTitle`, status of the open chat only, screenReader.ts:57) to the new pills and the front coding tab, and its test must fail on the parent (a test of the Limited pill label alone would not).

PLAN.md change, revised in revision 1 (review bs-at item 4): only the GUEST parts of rows threads-projects-02 and -16 (the Guest Request and Guest pills and the Share with guest menu entry) are ownerOptions and are not built. The non-guest parts of both rows are built: row 02 (Limited pill, Pending Approval versus Awaiting Input, elapsed time on Working, window-title mirror) here; row 16 (Hand off group, Pop out, Turn into project) in the new PAT-18. Thread title generation (threads-projects-28; autotitle.ts) moved to PRS-9 and is not built here. The package was too big (six builds), so it is split: this package keeps builds 3 and 4 (pills, window title, row layout); PAT-18 takes builds 1, 2 and 5 (scratch label, project icons, menu groups) and the drift keys.
kind: fix, size M
Rows: threads-projects-02 (non-guest pills), threads-projects-03.
Drift keys: none (mobile:4e5b93afcf and mobile:5b8ded7516 moved to PAT-18).
Revision 1 files: DC/sessions/SessionsPanel.tsx, DC/sessions/pills.ts, packages/protocol/src/codeRowLayout.ts, D/renderer/src/App.tsx (the window title: App.tsx:94 sets `document.title` from `titleWithStatus`, and the main window follows the page title, there is no `page-title-updated` handler in main/window.ts or main/index.ts, so the mirror is a renderer change; if a test shows the main window does not follow it, stop and add the main file per rule 8), C/sessiontools.ts (the agent-settable layout tool; waits for PAT-7 which also edits it), new P/settingsKeys/pat-12.ts and S/settingsKeys/pat-12.ts (the owner switch, default off), tests.
Waits: PAT-7 (sessiontools.ts), PRC-4, and the gates in the waitsFor line below.
The text below is kept as reference; builds 1, 2, 5 and the drift keys are PAT-18's.
Confirmed gaps:
- 4e5b93afcf: one scratch folder is named 'scratch' (SessionsPanel row), 'scratch folder, no project' (DC/tab/CodeSessionTab.tsx:341), 'Scratch' (DC/scratch.ts:8) and 'No Repo' (D/components/NewTabCoding.tsx:452, :482). (confirmed)
- 5b8ded7516: MoveProjectDialog in DC/tab/SideChat.tsx:47 lists projects without icons; C/repoicon.ts serves them.
- threads-projects-02: DC/sessions/pills.ts:10-20 has no Limited pill, no Pending Approval versus Awaiting Input split, no elapsed time on Working, no window-title mirror.
- threads-projects-03: packages/protocol/src/codeRowLayout.ts:5-17 lacks project icon, computer, terminals, issues, running subagents, and agent-settable layout.
- threads-projects-16: the row menu has no Hand off group (Move to project is drag only), Pop out, or Turn into project.
- threads-projects-28: C/autotitle.ts has rename and regenerate; T3's title instructions (global and per project) are missing; `regenerateTitle` is untested.
Build:
1. One exported translated label for a scratch project (D/plugins/claude-code/scratch.ts) used by all four places.
2. Project icon in MoveProjectDialog rows and in the sessions row (repoicon through the existing route).
3. Pills: Limited (usage limit pause), Pending Approval, Awaiting Input, Working with elapsed time, mirrored to the window title for the front coding tab (public Electron title API).
4. Row layout gains project icon, computer, terminals, linked issues, running subagents; an agent can set the layout through a session-host tool (owner setting, off by default).
5. Row menu: Hand off group (Move to project, Turn into project, Continue on another computer, Pop out).
6. Title instructions: a global and a per-project text used by autotitle; `regenerateTitle` tested.
Files: DC/sessions/SessionsPanel.tsx, DC/sessions/pills.ts, packages/protocol/src/codeRowLayout.ts, DC/tab/SideChat.tsx, DC/scratch.ts, DC/tab/CodeSessionTab.tsx, D/components/NewTabCoding.tsx, C/autotitle.ts, C/scratchops.ts, tests (sessionPills.test.ts, codeRowLayout.test.ts, autotitle.test.ts, scratch label test).
Tests (fail on bf76608f6): scratch label constant used by all four surfaces (source test plus value test); pills for a limit-paused and an approval-waiting session; layout accepts the new keys; menu has the Hand off group; autotitle uses project instructions.
Blocking review items: Chrome and native-Mac rules for menus stay (NSMenu through the shared menu path); translated strings; no new hard-coded colours.
waitsFor: GP-5 (SessionsPanel.tsx, CodeSessionTab.tsx), TAB-1 (NewTabCoding.tsx). Not-started: GP-4, GP-6a (SessionsPanel scope), TAB-5, TAB-3 (autotitle), NM-F1 and NM-J1 (NewTabCoding), NM-B2.

### PAT-18: Row menu groups, Pop out, Turn into project, project icons, one scratch label

Revision 1 (review bs-at item 4): split from PAT-12. Kind fix, size M. Rows: threads-projects-16 (non-guest parts only; the Share with guest entry stays in ownerOptions). Drift keys: mobile:4e5b93afcf, mobile:5b8ded7516.
Build: (1) one exported translated label for a scratch project (DC/scratch.ts) used by the SessionsPanel row, CodeSessionTab.tsx:341, scratch.ts:8 and NewTabCoding.tsx:452 and :482; (2) project icon in MoveProjectDialog rows (DC/tab/SideChat.tsx:47) and in the sessions row, through the repoicon route (C/repoicon.ts); (3) the row menu: Hand off group (Move to project, Turn into project, Continue on another computer, Pop out), built through the shared native menu path, with Pop out calling the existing popout path (D/main/popout.ts, R/lib/popout.ts) and Turn into project creating a project from the scratch folder (C/scratchops.ts).
Files: DC/sessions/SessionsPanel.tsx, DC/tab/SideChat.tsx, DC/scratch.ts, DC/tab/CodeSessionTab.tsx, D/components/NewTabCoding.tsx, C/scratchops.ts, C/repoicon.ts, R/lib/popout.ts, D/main/popout.ts, tests (scratch label test, sessionsMenu test, scratchops test).
Tests (fail on bf76608f6): the scratch label constant is used by all four surfaces (source test plus value test); the row menu has the Hand off group with the four entries; Turn into project makes a project from a scratch folder; MoveProjectDialog rows carry the icon.
Blocking review: Chrome and native-Mac menu rules (NSMenu through the shared menu path); translated strings; no new hard-coded colours; no guest entry.
waitsFor: PAT-12 (SessionsPanel.tsx), GP-5 (CodeSessionTab.tsx), TAB-1 (NewTabCoding.tsx). Not-started: GP-4, GP-6a, TAB-5, NM-F1, NM-J1, NM-B2.

### PAT-13: Command palette: order, activity time, archived matches, palette actions

PLAN.md split (items A and B): this package keeps the palette (order helper, activityAt, archived word matching, palette actions; rows threads-projects-12 without the guest action, threads-projects-38; drift mobile:7170b6bf34, mobile:3e68467487, web-b:5ee2fad260; files palette.ts, Omnibox.tsx, omnibox.ts, sessions/model.ts, ArchivedSessions.tsx). Full-text search (CJK, quoted phrases, recent searches; threads-projects-10; server-a:1207078db5 447ef92d59 c8d5e8f2c0; search.ts, searchindex.ts) moved to PAT-16. The `@model` chip mention (automation-35; mentions.ts) moved to PCO-10. The Share-with-guest palette action is ownerOptions.
kind: fix, size L
Rows: threads-projects-10, threads-projects-12, threads-projects-38, automation-35.
Drift keys: server-a:1207078db5 447ef92d59 c8d5e8f2c0, mobile:7170b6bf34, mobile:3e68467487, web-b:5ee2fad260.
Confirmed gaps:
- 7170b6bf34: DC/ArchivedSessions.tsx:13-15 `archivedMatch` tests the whole query as one substring per field, so "fix login" misses "login fix". (confirmed)
- 3e68467487: DC/palette.ts:34 lists `cfg.repos` in config order; the sessions list sorts by `prefs.projectOrder` (SessionsPanel.tsx:349-357). (confirmed)
- 5ee2fad260: D/components/Omnibox.tsx:46 `lite` uses `sessionAt` = `endedAt ?? startedAt ?? createdAt` (DC/sessions/model.ts:18) for order and recency, not the last message or run activity.
- 1207078db5: C/search.ts FTS5 `unicode61 remove_diacritics 2` handles accents but a CJK run is one token, so a part of a word misses.
- threads-projects-10: C/search.ts:61 has no quoted-phrase match and no recent searches.
- threads-projects-12: palette lacks snooze and wake, archive, project settings, pin project, show linked items and subagents, triage.
- threads-projects-38: `tabs triage` and its playbook exist (daemon tabs/misc.ts:169); no palette action opens a no-project thread with the playbook and the machine-facts file.
- automation-35: D/lib/mentions.ts and DC/tab/mentions.ts:10,:37 make a text token, no chip and no provider-qualified `@provider/model` form; mentionctx.test.ts:5 covers only the server sentence.
Build:
1. archivedMatch splits on whitespace and requires every word in the joined title, project, engine, branch text. One shared `matchWords` helper used by the palette too.
2. Palette projects use the same order helper as the list (new `projectOrder` pure function shared with SessionsPanel).
3. Session `at` for the palette is the latest message or run event time (new `activityAt` on the session summary, computed server-side where the last event time is known).
4. FTS5 index adds a CJK bigram column (or the trigram tokenizer), migrating the index in place; quoted phrases and a bounded recent-searches list (local, clearable).
5. Palette actions: snooze and wake, archive, project settings, pin project, show linked items and subagents, Triage (opens the no-project thread with the playbook).
6. `@model` becomes a chip in the coding composer, with the provider-qualified form; the picker path is tested.
Files: C/search.ts, C/searchindex.ts, DC/palette.ts, D/components/Omnibox.tsx, D/lib/omnibox.ts, DC/sessions/model.ts, DC/ArchivedSessions.tsx, DC/tab/mentions.ts, D/lib/mentions.ts, tests (searchindex.test.ts, omnibox.test.ts, archivedSessions test, mentionctx.test.ts).
Tests (fail on bf76608f6): "login fix" finds "Fix the login"; palette project order equals list order with a custom `projectOrder`; palette ranks a session by last message time; searching a Japanese substring and a quoted phrase finds the row; palette offers snooze, archive, triage; picking a model from `@` inserts a chip with a qualified id.
Blocking review items: search migration cannot lose the existing index (rebuild path tested); palette actions use the existing session routes (no new core code); recent searches are stored locally only.
waitsFor: GP-1 and GP-5 (DC/palette.ts), NM-S1 (DC/tab/mentions.ts). Not-started: NM-F3 and NM-J2 (Omnibox.tsx), TAB-5 (composer mention flow), GP-4.

### PAT-14: Keybindings, keyboard navigation and announcements

REVISION 2 STRIKE (review bs-at non-blocking, double-build risk): everything below that builds F6 focus memory, the `ThreadAnnouncer`/ThreadAnnouncer.tsx coding-tab announcer, row threads-projects-50, and the two tests "F6 returns to the last area" and "background thread announced" is NOT this package's (PBS-7 and PCO-4 own them). plan.json PAT-14 rows have no threads-projects-50. `lib/screenReader.ts` is read only here. Build only what plan.json lists.

PLAN.md change (item A): focus memory (threads-projects-50) moved to PBS-7 and the coding-tab announcer (ThreadAnnouncer, publishThreadStatus) moved to PCO-4. This package keeps rows threads-projects-44, 45, 46, 47 and the drift keys web-a:f10e4bcd05 and web-b:556edda61d; shortcuts only in appChords.ts and keybindings.ts. Drop ThreadAnnouncer.tsx from the file list.
kind: fix, size L
Rows: threads-projects-44, threads-projects-45, threads-projects-46, threads-projects-47, threads-projects-50.
Drift keys: web-a:f10e4bcd05, web-b:556edda61d.
Confirmed gaps:
- f10e4bcd05 and 556edda61d: D/pages/SettingsShortcuts.tsx RuleEditor filters on `LABELS`, key and `show(key)` only; unbound rows show `t('Unbound')` but that word is not searched; no "Always" label for an unconditional rule and the `when` text is not searched. (confirmed)
- threads-projects-44: shared/keybindings.ts:21-107 has rules, `when`, rebind; no keybindings.json file, one key per command, fewer context flags, no merge-defaults rule.
- threads-projects-45: search, record, when text field, conflicts, unassign and JSON edit exist; a visual `when` editor is missing, the page is untested. The per-command Reset button already exists (SettingsShortcuts.tsx:93).
- threads-projects-46 (DONE_RED): chords exist; the red tests "every app chord has a description" and the cheat-sheet test are owned by BG-DL (bg-dl.names lines 2, 7, 8). This package builds nothing for them and must not touch those tests.
- threads-projects-47: appChords has `agent:1-9`, `section:1-3`, prev and next tab, Alt+Up/Down; no Nth coding-session jump and no hold-to-show hints.
- threads-projects-50: keyRules.ts:19-60 F6, F2, Shift+F10 untested; no per-area focus memory; ThreadAnnouncer.tsx announces the open chat only, `publishThreadStatus` (lib/screenReader.ts:65) is unused.
Build:
1. Keybindings: a `keybindings.json` in the settings folder (import, export, read at start, merge with defaults: a user entry replaces the default for its command, `-command` removes it), several keys per command, more `when` flags (editorFocus, terminalFocus, webFocus, codingTab, composerFocus). Settings page shows a `when` editor built from a select of known flags joined with and, or and not.
2. Search haystack adds the Unbound word and the `when` text; unconditional rows show Always.
3. New chord ids in shared/appChords.ts only: `session:1-9` (Nth coding session in the list) and hold-Mod hints on the rows.
4. Focus memory per area (F6 cycles), and ThreadAnnouncer announces background thread status through `publishThreadStatus`.
Files: D/pages/SettingsShortcuts.tsx, packages/desktop/src/shared/keybindings.ts, shared/appChords.ts, D/lib/keyRules.ts, D/lib/keynav.ts, D/components/ThreadAnnouncer.tsx, D/lib/screenReader.ts, tests (keybindings.test.ts, keyRules tests, keynav.test.ts, settings shortcuts page test).
Tests (fail on bf76608f6): typing "unbound" or "always" or a `when` word finds rows; the merge-defaults rule; two keys for one command; `session:3` opens the third coding session; F6 returns to the last-focused area; a background thread finishing is announced.
Blocking review items: no chord outside appChords.ts; no collision with reserved Cocoa chords (NM-058 test in appChords.test.ts); rebind UI stays a select where the set is known; BG-DL's tests are not edited.
waitsFor: KB-1 (shared/keybindings.ts, appChords tests), BG-DL (red chord tests), NM-D1/NM-S1 not needed. Not-started: NM-F1 and NM-I1 (SettingsShortcuts.tsx), NM-D2 (RESERVED_COCOA in appChords.ts), TAB-6 (settings).

### PAT-15: Settings scope chain and default permissions

PLAN.md split and addition (items A and B): this package is the one owner of the settings scope chain (settings-misc-03, taken from PRS-9) and of default permissions (settings-misc-26b), with threads-projects-53 and 54; files projectdefaults.ts, flags.ts, P/projectDefaults.ts (and its test), ProjectDefaults.tsx and a registry row. The project file keys, actions editor and import scan (threads-projects-19, 36, 55, 56; providers-66 Pi history) moved to PAT-17. stopOnSettle and "action output opens in a terminal" are built in PTF-10; nothing here rebuilds them.
kind: fix, size L
Rows: threads-projects-19, threads-projects-36, threads-projects-53, threads-projects-54, threads-projects-55, threads-projects-56.
Confirmed gaps:
- threads-projects-53: C/projectdefaults.ts:15-27 `ProjectDefaultsSchema` has model, fallbackModel, workspace, autoPull, mergeMethod, commitStyle, commitNotes, submodules, responseStreaming, engines, mcp, disabledSkills. No `permissions` default. (confirmed)
- threads-projects-54: resolve chain is project, all, default (projectDefaults.ts:35-50); no project-file layer, no environment selector, no Mixed state.
- threads-projects-55: C/projectfile.ts:19-30 reads 30 actions from `.tabs/project.json` but not icon, `stopOnSettle`, previewUrl, keybinding; no Settings editor; output goes to a note not a terminal.
- threads-projects-56: projectfile.ts reads actions, layout (:58) and ignoreRepositories (:67) only; no iconPath, thread mode, submodule or sparse keys, no JSON schema.
- threads-projects-19: C/flags.ts:12-17 has settle and closeIdleShells (no test); `stopOnSettle` is missing (see -55). The closeIdleShells test is in PAT-T3.
- threads-projects-36: protocol codeImport.ts:2 `NATIVE_ENGINES` has claude-code and codex only; no Pi scan.
Build:
1. `permissions` default (select of the existing steps); a project-file layer in the chain (file, then project, then all, then default); a computer selector and a Mixed display when computers differ.
2. Project file keys: icon, thread mode, submodule and sparse settings, previewUrl, action keybinding, `stopOnSettle`; publish a JSON schema; a Settings editor for actions; action output opens in a terminal tab.
3. `stopOnSettle` stops the named action when its thread settles (hook in C/projectactions.ts `runAutomatic(..., 'settle')`, already present at line 38).
4. Pi session scan in C/importscan.ts and importconv.ts, built against a fake Pi store, off by default, labelled unverified (DECISIONS answer 3).
Files: C/projectdefaults.ts, C/projectfile.ts, C/projectactions.ts, C/flags.ts, C/importscan.ts, C/importconv.ts, packages/protocol/src/codeImport.ts, D/plugins/claude-code/ProjectDefaults.tsx, D/plugins/claude-code/ReposSettings.tsx, tests (projectdefaults.test.ts, projectactions.test.ts, import tests). Revision 1: new keys (default permissions, scope selection) go in P/settingsKeys/pat-15.ts and S/settingsKeys/pat-15.ts (rule 10), so packages/protocol/src/index.ts is no longer edited; the package waits for PRC-4.
Tests (fail on bf76608f6): permissions default round-trips and wins in the right order; file keys parse and a bad key is reported; `stopOnSettle` stops its action on settle; a fake Pi store lists sessions.
Blocking review items: project file is untrusted data (path keys cannot escape the project; previewUrl is validated); no action runs without the existing approval; Pi scan off by default.
waitsFor: QF-M (projectfile.ts, projectactions.ts, ReposSettings.tsx). Not-started: NM-J1 (coding surfaces), TAB-6 (settings).

---

## Test packages

### PAT-16: Full-text thread search: CJK, quoted phrases, recent searches

Split from PAT-13 (PLAN.md item B). Kind fix, size M. Row threads-projects-10. Drift keys server-a:1207078db5 447ef92d59 c8d5e8f2c0.
Build: the search items of the old PAT-13 section above: CJK tokenising, quoted phrases, recent searches, in `search.ts` and `searchindex.ts` (server). No UI file is needed beyond what the old section lists for search.
Files: CC/search.ts, CC/searchindex.ts, new test file for the package.
Tests: CJK query matches a CJK thread; a quoted phrase matches only the phrase; recent searches keep the last N and drop duplicates.
waitsFor: none.

### PAT-17: Project file keys, actions editor, Pi history scan

Split from PAT-15 (PLAN.md items A and B). Kind fix, size M. Ships labelled unverified where it needs a real Pi install.
Rows: threads-projects-19, 36, 55, 56 and providers-66 (the Pi history scan moved here from PGR-18).
Build: the project-file, actions-editor and import-scan items of the old PAT-15 section above: new optional keys in `projectfile.ts`, an actions editor in the repo settings, and the import scan and conversion (`importscan.ts`, `importconv.ts`, `import.ts`, `nativesessions.ts`) including Pi sessions. It reads the `stopOnSettle` and terminal-action fields that PTF-10 builds and does not rebuild them.
Files: CC/projectfile.ts, projectactions.ts, importscan.ts, importconv.ts, import.ts, nativesessions.ts, P/codeImport.ts, R/plugins/claude-code/ReposSettings.tsx, new test files.
Tests: the old PAT-15 test list for those rows, plus a Pi history fixture for the scan.
waitsFor: PTF-10, PAT-15, NM-J1, TAB-6.

### PAT-T1: Scheduled tasks and webhook tests
kind: test, size M
Rows (6): automation-16, automation-17, automation-21, automation-23, automation-24, threads-projects-60.
Tests to write:
- automation-16: `routinerun.ts` destinations new, continue and fresh, follow of a moved session, refusal of a discarded target (routinerun.ts:21-37).
- automation-17: send queue and steer, `alreadyQueued` skip (routinerun.ts:33-35, :68).
- automation-21: coalesce (hookrules.ts:214-221) keeps the latest text and fires once after the window; with the other cases the hookrules suite already has.
- automation-23: schedtools.ts create, update and delete; refused when the owner's agent-schedules switch is off; tainted sessions refused; tool names alone are what outside.test.ts:90 checks today.
- automation-24: AutomationsSection status dot, schedule, switch, Run now. T3 also has Edit and this row's checker says it is absent: if the test shows no Edit, this package builds the Edit action (opens the routine editor).
- threads-projects-60: a webhook event starts a coding session through `startCodeRun` (the thread-target half; the webhook half is tested).
Files: new test files beside C/routinerun.ts, S/plugins/routines/hookrules.ts, C/schedtools.ts; D/plugins/claude-code/tab/AutomationsSection.tsx (only if Edit is built).
waitsFor: PAT-1 and PAT-2 (same files, ordering inside this area). In flight: none. Not-started: none found.

### PAT-T2: Outside agent, host tool and MCP tests
kind: test, size M
Rows (7): automation-40, automation-41, automation-45, automation-47, automation-57, automation-58, threads-projects-39.
Tests to write:
- automation-40: `start_sessions` with 5 sessions and with attachments (6 files); a cap error. (After PAT-6 the cap is 20.) The adjacent red test (code tool parameter budget) is owned by BG-SV1.
- automation-41: outside tools search, configure and transfer (outsidetools.test.ts:31 covers organize, list_queue, session_events only).
- automation-45: `worktree_handoff` action, with the refusal paths of wtlifecycle.test.ts:99.
- automation-47: OutsideAgents.tsx wizard steps and per-client snippet (claude, codex, cursor, other).
- automation-57: agentadd.ts add, replace and remove of an agent-added server and the owner card (gateway.test.ts:51 tests only `resolveValue`).
- automation-58: the global `disabledSkills` rule and the per-project `skillDenyRules` both produce `Skill(name)` deny entries (runner.ts:371 `denyRules`, used at :1337 and :1534). The row's claim "not passed to the engine" is false (see already fixed).
- threads-projects-39: `linkPr` and `unlinkPr` routes and the palette `link-pr` action (routes.prs.ts:23-24).
Files: new tests beside C/outsidetools.ts, C/wttools.ts, D/plugins/claude-code/OutsideAgents.tsx, S/plugins/code-mcp/agentadd.ts, C/runner.ts (denyRules), C/routes.prs.ts.
waitsFor: PAT-6 and PAT-7 (same tools). In flight: BG-SV1 (handoff.test.ts). Not-started: none found.

### PAT-T3: Threads, projects and lifecycle tests
kind: test, size M
Rows (7): threads-projects-04, threads-projects-08, threads-projects-17, threads-projects-22, threads-projects-23, threads-projects-25, threads-projects-52.
Also adds the closeIdleShells test for threads-projects-19.
Tests to write:
- threads-projects-04: NewTabCoding existing-worktree pick, last or project model, "On <branch>" entries (NewTabCoding.tsx:195, :301-304, :469) as pure-logic tests where possible.
- threads-projects-08: send variants start one session per model and group them (SendVariants.test.ts covers only `toggleExtra` and group name).
- threads-projects-17: bulk actions on a multi-selection (SessionsPanel.tsx:300): archive, settle, delete, pin count the selection.
- threads-projects-22: archived session refuses messages in the runner paths (lifecycle.ts:33, store.ts:204, runner.ts:1863, :1962, :2094), not only `refuseArchived`.
- threads-projects-23: undo stack, 5 s window, LIFO, delete undo (lib/undoStack.ts).
- threads-projects-25: groups.ts rename, colour, settle all, ungroup, new session in group; helpers join the parent group (delegate.ts:171).
- threads-projects-52: project pin and archive (CodeRepo `pinned`, `archived`, protocol index.ts:3289; ReposSettings.tsx:199, :202); the row's "no pin or archive" claim is false.
- threads-projects-19: `closeIdleShells` flag (flags.ts:12-17).
Files: new tests beside the files named above.
waitsFor: PAT-3, PAT-12, PAT-15 (same behaviour may change). In flight: GP-5, TAB-1 touch SessionsPanel.tsx and NewTabCoding.tsx; not-started: GP-4, GP-6a, NM-J1.

---

## Not applicable

Each key is "<row id>: <sub-item>".

- automation-27: Linux-only OOM protection for the main server and for children that are not paired-daemon children. Reason: macOS has no oom_score_adj or systemd-oomd path; Tabs's main server is an Electron app. The daemon protection (P119) stays as built; the preview step is built in PAT-9.
- automation-51: MCP servers for remote sessions. Reason: a remote session runs under the other computer's own Tabs and MCP settings; the gateway is loopback only (DECISIONS: gateway off by default behind the pairing gates). Engines other than Claude Code and Codex are built in PAT-11.
- automation-61: tool_search in the coding-session host. Reason: the engines load and defer their own tools (Claude Code defers natively); Tabs's host list is small and under a parameter budget. The remembered-approvals list is built in PAT-7.
- automation-62: feedback tool. Reason: Tabs has no outside feedback service to send to (RULES: needs an outside service that does not exist here).
- threads-projects-02: Guest Request and Guest pills. Reason: Tabs has no guest-sharing subsystem (no hit for guest sessions in server, protocol or the coding plugin; the browser "guest" hits are webview guests) and guest sharing needs a hosted relay. Owner-visible: the main session should decide whether guest sharing is wanted as its own feature.
- threads-projects-16: Share with guest menu entry. Reason: same as above.
- threads-projects-12: Share with guest palette action. Reason: same as above.
- threads-projects-62: guest-request milestone. Reason: same as above.
- threads-projects-65: iPad and Android parts of quit behaviour. Reason: Android is out of scope (DECISIONS question 8); an iPad app has no quit command. The Direct quit option for the desktop is built in PAT-10.
- automation-26: "status and restart for the main server" as a new feature. Reason: plugins/recovery/service.ts already has launchd install, status and restart (service.test.ts); only the packaged-app path is missing, built in PAT-9.
- automation-04: a daily with weekdays UI. Reason: it exists (see already fixed).

## Already fixed

- automation-04: weekdays in the routine editor. D/lib/routines.ts:85 `FREQUENCIES` (the checker saw the same).
- threads-projects-45: per-command Reset. D/pages/SettingsShortcuts.tsx:93 shows Reset for a changed or unbound command.
- automation-58: "disabled skills are not passed to the engine". C/runner.ts:371 `denyRules` adds `Skill(name)` for global `disabledSkills` and per-project `skillDenyRules`, used at runner.ts:1337 and :1534 (Claude only). Only the test is missing (PAT-T2).
- threads-projects-52: "no project pin or archive". packages/protocol/src/index.ts:3289 `pinned` and `archived` on CodeRepo, controls at D/plugins/claude-code/ReposSettings.tsx:199, :202. Only the test is missing (PAT-T3).
- automation-25: tests for the once-grace and repeat-fires-once exist (triggers.test.ts:51, triggers-edge.test.ts:389, routine-messages tests); the behaviour gap is built in PAT-1.
- server-a:8b66aa9c29 9fc81c7a4b afc2d1a659 5f87471233 (the sub-items other than f5b0910400): PR watch dispatch and remote wakes are guarded by synchronous design, C/prwatch.ts:150-151 `st.busy` and C/delegatemachine.ts:75-76 `ticking`. T3 has a settle slot queue; Tabs has none to protect. The f5b0910400 sub-item is built in PAT-3.

## Owner QA (final status NEEDS_REAL_ACCOUNT)

- automation-36: delegate_task to a second paired computer (machine argument, fake peers only in mesh.test.ts:30).
- automation-54: agent MCP server sign-in against a real OAuth server.
- automation-55: MCP gateway with a real OAuth HTTP MCP server.
- automation-60: MCP Apps render and call flow with real Claude Code.
- threads-projects-31: move a thread to a second paired computer (movecode.ts, fake pack only).
- threads-projects-37: coding-agent sign-in steps (CodingAgents.tsx) with real accounts.

## Coverage check

Every row id from the item list appears in a package, in a test package, in "not applicable" or in "already fixed": automation-03, 04, 05, 08, 09, 12, 13, 15, 16, 17, 18, 21, 23, 24, 25, 26, 27, 30, 31, 33, 35, 38, 40, 41, 42, 44, 45, 47, 48, 49, 50, 51, 57, 58, 59, 61, 62; threads-projects-02, 03, 04, 08, 10, 12, 16, 17, 19, 22, 23, 25, 28, 36, 38, 39, 43, 44, 45, 46, 47, 50, 52, 53, 54, 55, 56, 57, 60, 61, 62, 64, 65. Drift keys: all 20 appear (see each package's "Drift keys" line, plus "Already fixed" for the four covered commits of the last key).
