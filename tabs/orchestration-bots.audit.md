# Audit: Bots orchestrating (crews, delegation, missions, the main Bot as conductor)

Checkout: `/Users/natejly/Desktop/personal-agent/wt-graph` at `origin/build` fcaede318 (2026-12-13).
Method: read-only code reading and call-path tracing (rg, file reads, git log/diff). No tests, builds or app runs.
Paths below are relative to the checkout. Line numbers are from this commit.
None of the open PRs (#1512, #1513, #1517, #1518, #1519) touch any file named here (`git diff --name-only origin/build...origin/<branch>` checked for all five).

## Headline answer

Can the main Bot start, watch, steer and finish several coding sessions and browser tasks at once and report back correctly? Partly.

- Starting and steering work: `code` (start/message/finish/end), `task`, `ask_bot`, `message_bot` all start and steer correctly, with taint carried parent to child and back.
- Reporting back breaks in five places:
  1. A request the main Bot routes to a specialist that takes over 120 s never comes back to the main chat (finding 04).
  2. An owner message typed to a Bot while it works on a colleague's request aborts that work for good and leaves the exchange open forever (finding 01).
  3. A `replyTo: "me"` sender is never told when the receiver fails, passes or is stopped (finding 03).
  4. Results of background workers and coding sessions always wake the Bot's own 1:1 chat, never the thread that started them (mission step, crew chat) (finding 06).
  5. Missions, the only long-running goal runner, cannot be reached from any shipped client (finding 02).
- Cancellation: Stop all reaches everything. A crew Stop leaves background workers running (13). A Stop inside a mission thread is undone by the mission tick (07). Mission pause, stop and budget never reach coding sessions (08).

## Findings

### orchestration-bots-01 (high, bug) Owner message drops an in-flight Bot-to-Bot turn for good
- File: `packages/server/src/loop.ts:553` (preempt block 550-556; `afterTurn` skipped at 1186).
- Scenario: Bot A sends Bot B a request (`message_bot`, or the main-Bot router's delegate). B's turn runs with initiator `agent` (priority 2). The owner types anything in B's chat. `sendPrompt` preempts the running turn because `PRIORITY.agent < PRIORITY.user`, but `carry` re-queues only `routine` and `task` turns. The `agent` turn is aborted and never re-run. `drainRun` skips `afterTurn` for an aborted turn, so `completeExchange` never runs: the exchange stays `delivered`, a `replyTo: "me"` sender never hears back, and a router delegate spins in `waitReply` until its 120 s timeout and then tells the owner the specialist is "still working".
- Why untested: preempt tests cover routine and task turns only (`proactive.test.ts:73`, `steer.test.ts:342/363`, `loop.test.ts:958`). No test sends an owner message during an `agent` turn.
- Fix: in the carry line treat `agent` like `task` (`{ ...pre, rerun: true }`), so the colleague's request runs again after the owner's turn.
- Confidence: high.

### orchestration-bots-02 (high, missing_capability) Missions cannot be created or driven from any shipped client
- File: `packages/server/src/plugins/missions/index.ts:26` (`own` wraps every route in `denyNonOwner`; create at line 75).
- Scenario: the desktop app has no missions client at all: no reference to `/api/missions` or the `missions.need` widget anywhere in `packages/desktop/src` (the card's own fallback text says "Open the crew's Mission tab", which does not exist). The only client is iOS (`ios/BoathouseKit/Sources/BoathouseKit/Delegation.swift:222-227`, "New mission" in `WorkView.swift`), and the server answers every missions route with 403 for a paired device (`principal.kind !== 'owner'`). So the owner cannot create, start, pause or stop a mission from the Mac or the phone. `docs/ios-parity.md:56` says the phone can.
- Why untested: `missions.test.ts` drives the runner through the routes with the owner token; line 351 asserts the 403 for a device. No desktop e2e spec exists because there is no UI.
- Fix: decide which client owns missions. Smallest: allow full app clients (`denyNonApp`) on list/create/start/pause/resume/stop so the existing iOS screen works, and add a desktop renderer for the `missions.need` card (a `cards` model on the manifest gives a generic card with buttons).
- Confidence: high for the facts (no desktop reference, 403 for devices).

### orchestration-bots-03 (medium, reliability) A `replyTo: "me"` sender is never told when the receiver fails, passes or is stopped
- File: `packages/server/src/plugins/agents/exchange.ts:101` (also `loop.ts:959-964`, `plugins/agents/botmsg.ts:81`).
- Scenario: A sends B a message with `replyTo: "me"` and is told "Its reply will arrive in your chat as a new message". (a) B's turn fails on a model error: `runTurn` returns `''` (`loop.ts:1321-1326`), `completeExchange` marks the exchange `passed` and returns at line 101 with nothing sent to A. (b) B answers NO_REPLY: same. (c) The owner presses Stop on B while A's message is queued: `interrupt` writes a notice for dropped `task` items and marks `user` items unsent, but an `agent` item is dropped silently (`run.queue.length = 0`), and the exchange stays `delivered` forever. A has told the owner it will report back and never does. The comment at `botmsg.ts:23` ("a failed turn never completes the exchange") no longer matches the code.
- Why untested: `botmsg` and `authority` tests cover the replied path and taint only.
- Fix: in `completeExchange`, when `from.replyTo === 'me'` and the text is empty, send the sender a short `agent` message ("B did not answer"). In `interrupt`, for a dropped `agent` item call `completeExchange(ctx, q.from, ..., '')` so the same path runs.
- Confidence: high.

### orchestration-bots-04 (medium, bug) A routed request that takes over 120 s never comes back to the main chat
- File: `packages/server/src/plugins/crew/route.ts:103` (timeout branch; `ROUTE_TIMEOUT_MS` line 14).
- Scenario: concierge is `auto` by default. The owner asks the main Bot for something a specialist owns (a coding job). `routeNote` hands it over with `message_bot` plus the trusted `delegate` flag and waits. After 120 s the main Bot says the specialist is still working. The delegate exchange has no `replyTo`, so when the specialist finishes, `completeExchange` returns at `exchange.ts:101` and nothing reaches the main chat: no message, no notice, no wake. The answer exists only in the specialist's chat and on the exchange card. Any job longer than two minutes is never reported by the conductor, and a later "what did it find?" in the main chat has no data.
- Why untested: `route.test.ts:153` asserts only the timeout notice and that the specialist keeps working.
- Fix: on timeout, patch the exchange to `replyTo: true, replyMode: 'me'` (and set `replyTo` on the queued `from`) so the late reply arrives in the main chat through the existing `completeExchange` path.
- Confidence: high.

### orchestration-bots-05 (medium, bug) Suggest mode: an unanswered "Ask X?" card is reported as "handed to X, still working"
- File: `packages/server/src/plugins/crew/route.ts:101`.
- Scenario: concierge `suggest`. The router calls `message_bot`, which waits in `confirmRoute` (`exchange.ts:69-76`) on the owner's card using the router's 120 s signal. The owner does not answer in time. The gate returns Cancelled, `messageBot` throws "the owner declined routing", and `routeNote` sees `sig.aborted` and takes the timeout branch: audit result `timeout` and a notice telling the main Bot the message "was handed to X, who is still working on it". Nothing was sent (the exchange is saved only after `confirmRoute`), and the card is closed after two minutes.
- Why untested: `route.test.ts:95` covers an explicit decline only.
- Fix: in the catch, treat `/declined routing/` before the `sig.aborted` check (nothing was delivered: answer yourself), or give the Suggest card its own signal without the 120 s timeout.
- Confidence: high.

### orchestration-bots-06 (medium, bug) Worker and coding-session results wake the Bot's main chat, never the thread that started them
- File: `packages/server/src/tasks.ts:294` (also `plugins/claude-code/botwake.ts:70`, `plugins/missions/runner.ts:315-327`).
- Scenario: both wakes call `sendPrompt({ agentId, initiator: 'task' })` with no `sessionId`, although the task row keeps `sessionId` (`tools/task.ts:101`) and a coding session keeps `parent.sessionId` (`plugins/claude-code/tools.ts:459`). (a) Mission step: the Bot starts a background worker or a coding session and ends its turn as the tool text tells it to ("you are woken ... do not poll"). `onTurnDone` counts that as "ended without mission_step_done", retries once, then fails the step or the Bot closes it early. The real result later wakes the Bot's 1:1 chat with no mission context. (b) Crew chat: a member starts a coding session in the group chat; the finish wake goes to that Bot's own chat, so the crew thread never gets the report (workers are keyed under `crew.id` and do return there; coding sessions are not).
- Why untested: `missions.test.ts:295` uses a foreground `task` only. No test starts a background worker or coding session from a non-main thread.
- Fix: pass `sessionId` on both wakes when the origin session is not the Bot's current one and a plugin owns it (`task.sessionId`, `s.parent.sessionId`), and for a crew origin send the wake to the crew id. In `onTurnDone`, do not count a step turn as ended while `workersOf(sid)` has a running task or the step has a live coding session.
- Confidence: high on the routing; medium on how often a model ends the turn early.

### orchestration-bots-07 (medium, reliability) An owner Stop inside a mission thread is undone by the mission tick
- File: `packages/server/src/plugins/missions/runner.ts:228` (missions has no `onInterrupt`; `plugins/missions/index.ts`).
- Scenario: the owner presses Stop on a Bot (or in the step's thread) while a mission step runs. `loop.interrupt` aborts the turn. The missions plugin is not told (`onInterrupt` is implemented only by steerplan). The next tick (250 ms after the Bot goes idle, 4 s grace) sees a running step with no live turn, calls `endedWithoutCall`, and starts attempt 2 with "Your earlier attempt ended without calling mission_step_done. Finish the step". A second Stop marks the step failed and wakes the lead for a replan. Only the mission's own Pause holds.
- Why untested: `missions.test.ts:100/112` uses `loop.interrupt` as a way to end a hanging turn and expects the mission to carry on; the pause test (226) goes through the mission route.
- Fix: implement `onInterrupt` in the missions manifest: when the session belongs to a running mission, call `pauseMission` (steps back to pending, attempts unchanged, note "Stopped by you").
- Confidence: high on the server path; the desktop has no mission UI to check against.

### orchestration-bots-08 (medium, reliability) Mission pause, stop and budget never reach coding sessions
- File: `packages/server/src/plugins/missions/runner.ts:156` (`abortWork`; spend in `plugins/missions/store.ts:26-36`).
- Scenario: a step starts one or more coding sessions. `abortWork` cancels `task` workers and interrupts the step turns only, so Pause, Stop, a budget hit and "crew deleted" leave the sessions running and spending. `spend()` sums `usage_calls` by the step and worker session ids; coding-session usage is recorded without the chat session id (`plugins/claude-code/runner.ts:526`, `plugins/codex-cli/query.ts:237` uses the coding session's own id), so the mission cap never counts it.
- Why untested: the budget test (295) covers a `task` worker only.
- Fix: record the mission step on the session (`parent.sessionId` already holds it), include usage rows of sessions whose `parent.sessionId` is a mission session in `spend()`, and stop those sessions in `abortWork`.
- Confidence: medium-high.

### orchestration-bots-09 (medium, bug) The mission budget is not enforced while the mission waits on the owner
- File: `packages/server/src/plugins/missions/runner.ts:211`.
- Scenario: two steps run in parallel. Step A finishes and needs review, so the mission goes to `needs_you`. Step B keeps running. `tickOne` returns at line 211 (`m.status !== 'running'`) before the budget check at 214-222, so B can spend past the total and daily caps for as long as the review card waits (overnight). The cap is the unattended brake.
- Why untested: the budget tests (271, 295) hit the cap in `running` state.
- Fix: run the budget block before the status return whenever any step is `running` (or call `abortWork` when the mission enters `needs_you` for a review).
- Confidence: high.

### orchestration-bots-10 (medium, security) A colleague's request runs under the receiving Bot's Skip permissions, even from a tainted sender
- File: `packages/server/src/tools/task.ts:146` (also `plugins/agents/botmsg.ts:69-73`, `feel.ts:510`).
- Scenario: Bot A (Ask first) reads a hostile page and is steered to `ask_bot` or `message_bot` Bot B, which has Skip permissions on. The child or the receiving turn runs as B (`t: { ...t, agent: persona }`, source `task` or `agent`). `skipSource()` is true for every source, so the gate returns `standing` for everything except the send, payment and vault floors. A's taint is inherited, but Skip waives taint. Any Bot's untrusted read can therefore reach a Skip Bot's host and file powers with no card. The owner decision is named: "Skip applies on every turn source and waives taint". The missions plugin already refuses exactly this (`missions/index.ts:50`: "Skip is for the chat the owner is watching"), so Bot-to-Bot is inconsistent with it.
- Why untested: `authority.test.ts` covers taint flow and attended/unattended cards, not a Skip receiver.
- Fix: do not apply Skip when the turn was started by another Bot and carries inherited sources (`source === 'agent'` or an asked child with `inheritSources`): pass `skip: false` to the gate there.
- Confidence: medium-high.

### orchestration-bots-11 (medium, security) Text a plugin sends "on the owner's behalf" is treated as owner-typed
- File: `packages/server/src/loop.ts:1273` (also `plugins/claude-code/attended.ts:13`, `loop.ts:2046`).
- Scenario: mission step and lead prompts are sent with `initiator: 'user', scripted: true` (`missions/runner.ts:78`, `134`). `scripted` is stored on the transcript entry only (`loop.ts:589`) and honoured only by `ownerTexts` (`approvals.ts:116`). So for an unattended mission step: (a) `whereOverride(m.text)` runs on the lead-written brief and quoted colleague outputs; "on my Mac" in that text sets the chat's Mac grant (`approvals.noteWhere`), which waives the "Use this computer in this chat?" card for untainted host calls. (b) `assertAttended` returns at once for `source === 'user'`, so an overnight step may start or feed a coding session on a subscription sign-in, which the rule forbids for routines and Bot turns. (c) Standing "Always allow" grants and `skipApproval` allow-lists, documented as "attended owner turns only", apply.
- Why untested: the missions tests cover Skip (471) and the taint fence (206) only.
- Fix: carry `scripted` on `Queued` into `runTurn`; require `!m.scripted` for `whereOverride`/`noteWhere` and for `owner:` in the `notes` hook; pass a flag so `assertAttended` and the `standing` grant treat a scripted turn as unattended.
- Confidence: medium.

### orchestration-bots-12 (medium, reliability) The hop limit and the front-door rule reset across a task wake
- File: `packages/server/src/loop.ts:1316` (`chain: m?.from?.hop`; `plugins/agents/botmsg.ts:40`, `exchange.ts:55`).
- Scenario: A messages B (hop 1). B starts a background worker and ends its turn. The worker's result wakes B with initiator `task`, which has no `from`, so `turn.chain` is undefined and B's next `message_bot` is hop 1 again. Two Bots that each use a worker can pass a job back and forth without ever reaching `maxHops` 3; only the rates (10 per Bot per 10 min, 30 per hour) bound it, which allows an unattended loop of 30 turns an hour indefinitely. For the main Bot the same wake has source `task`, so `conciergeRefusal`'s `source === 'agent'` check no longer stops it passing a colleague's job on.
- Why untested: `authority.test.ts:78` and `:196` cover a crew thread and a direct agent turn, not a wake in between.
- Fix: store the chain on the task (`tasks.start(..., { chain: c.turn.chain })`) and pass it through the finish wake (`sendPrompt({ ..., chain })`), read in `runTurn` next to `m.from?.hop`.
- Confidence: medium-high.

### orchestration-bots-13 (medium, reliability) The crew Stop button does not stop background workers started in the room
- File: `packages/server/src/loop.ts:933` (also `plugins/crew/driver.ts:91-96`).
- Scenario: a member turn in a crew chat starts background workers (keyed under `crew.id`, each with its own abort signal). The owner presses Stop. `interrupt` returns the thread driver's result at line 933, before `stopWorkers` at 938; the driver only aborts the room and sets quiet. The workers keep running and spending. Only the typed words "stop" or "cancel all" call `stopAllWorkers` (`driver.ts:60-64`). Stop all is fine (model and tool calls refuse while halted).
- Why untested: room tests cover Stop for member turns and the quiet set, not workers.
- Fix: in `crewThreads.interrupt`, call `stopAllWorkers(ctx, id)` after `f?.stop()`.
- Confidence: high.

### orchestration-bots-14 (low, bug) The worker concurrency cap can be passed by parallel calls
- File: `packages/server/src/tools/task.ts:65`.
- Scenario: the cap (`subagentMaxConcurrent`, default 4) is checked at lines 50-67, then `await resolveModel` (79, when `model` is given) or `await confirmRoute` (92, every `ask_bot`) yields before `ctx.tasks.start` (101). Tool calls of one round run concurrently, so eight parallel `ask_bot` calls all pass the check. The rate limit is re-checked (`late`), the cap is not. Bounded by 10 asks per 10 minutes.
- Why untested: `authority.test.ts:185` covers the parallel rate limit only.
- Fix: repeat the active-worker count right before `ctx.tasks.start` (no await between).
- Confidence: high.

### orchestration-bots-15 (low, reliability) An `ask_bot` exchange stays "thinking" after a restart
- File: `packages/server/src/tasks.ts:172`.
- Scenario: the server restarts while an `ask_bot` child runs. `recover()` fails the task ("server restarted") but nothing patches the exchange whose id is the task id (`tools/task.ts:110`); `done()` lives only in the dead promise chain. The Activity list and the card show it thinking forever.
- Why untested: restart tests cover the task row and the wake, not the exchange.
- Fix: in the agents plugin's `migrate`, mark `thinking` exchanges of kind `ask` whose task is not running as `failed`.
- Confidence: high.

### orchestration-bots-16 (low, perf) Exchanges are pruned only at boot and scanned in full on every send
- File: `packages/server/src/plugins/agents/exchange.ts:79`.
- Scenario: `pruneExchanges` runs only from `migrate`. `refusal()` (twice per `message_bot`, plus `ask_bot` and the router) loads and filters every exchange row. On an always-on server the collection grows by up to 720 rows a day with no bound until the next restart.
- Why untested: no long-run test.
- Fix: call `pruneExchanges` from `saveExchange` when the count passes `keep`, and filter `refusal()` by time in SQL.
- Confidence: medium.

### orchestration-bots-17 (low, bug) A suggested crew can contain the main Bot, which the crew routes forbid
- File: `packages/server/src/plugins/crew/index.ts:39` (also `suggestions.ts:109`, `plugins/crew/route.ts:72`).
- Scenario: the crew routes refuse the main Bot as a member (`checkBots`, lines 73-77). A Bot's `suggest` of a crew only checks `kind === 'bot'`, and `performSuggestion` calls `createCrew` unchecked, so accepting the card creates a crew with the main Bot in it. If that crew runs a mission, the main Bot's mission prompts pass `routeNote`'s guard (line 72 excludes only `~p` side turns, not other threads; the prompt lists every crewmate by name, so the prefilter always passes) and can be handed to a specialist's 1:1 chat.
- Why untested: `route.test.ts:110` checks a `~p1` side session only.
- Fix: filter or refuse the main Bot in `performSuggestion`; add `t.tSessionId !== main.currentSessionId` to the `routeNote` guard.
- Confidence: medium.

## Checked and found sound
- A Bot's Main thread id equals `currentSessionId` in practice (`botthreads/threads.ts:95` is the only `switchTo` caller), so `message_bot` never hits the 409 read-only path.
- Rate limits are re-checked after the Suggest card (`late`), so parallel sends cannot pass 10 per Bot or 30 per hour.
- Taint flow: sender to receiver (`inheritSources`), replier to sender, room to next speaker, child to parent (`takeSources`, `tasks.finish` sources); a tainted reply is not fed back as a notice.
- Depth is one: children cannot start workers, `message_bot` and `code` are parent-only.
- The hop count continues through crew rooms (`Room.hop`); a Bot-written `@everyone` hands nobody the floor; a tainted room does not wake outbound-capable Bots; `tell_owner` is refused in a tainted room.
- After an owner Stop a crew stays quiet until the owner speaks; `serial()` prevents two rooms per crew.
- Stop all: `interruptAll` runs every plugin `halt` (missions pause, coding sessions stop, browsers close) and model and tool calls refuse while halted.
- A reply to a `replyTo: "me"` message returns to the sender's original session (`exchange.ts:116`), including a mission step thread.
- Foreground `ask_bot`/`task` waits detach on an owner steer (L11) and are bounded by the child's round limit.
- Missions: restart recovery sends an in-flight irreversible call to the owner instead of repeating it; a deleted lead or assignee does not wedge the tick; Skip is refused in mission sessions; upstream outputs are fenced and taint the step turn; replans need the owner.
- Inbox shim: titles and summaries are cleaned and redacted; one wake per Bot per 5 minutes; boot reconcile never wakes.
- Suggestions: accepting a routine still goes through the `automation_write` gate; a tainted turn's promise never becomes a routine.
- Coding-session wakes are deduplicated per state and carry the session's taint sources.

## Not covered
- Desktop and iOS UI for crews, exchanges and the router cards (renderer code not read beyond confirming no missions client).
- `plugins/proactive/{sweep,decide,rules,state,greet}.ts`, `plugins/briefings/*`, `plugins/selfimprove`, `plugins/onboarding`, `plugins/ambition`, `plugins/core/{ctxindex,connect,react,skillroutes}.ts`, `plugins/agents/botid.ts`, `plugins/crew/{migrate,bench,invite}.ts` were not audited line by line in this pass.
- `docs/proactivity-plan.md`, `docs/ambition-design.md`, `docs/personas.md` not compared against code.
- The crew `Room` cost and budget brakes were not re-derived against real usage rows.
- Browser-task concurrency for one Bot (boathouse-browser tab pinning, `haltAgent`) and `code_status` wait behaviour.
- Whether a `finished` coding-session wake that `ownerActive` suppresses (owner typed in the session within 10 minutes, `botwake.ts:59`) is re-sent later; if not, a conductor Bot never learns that session ended.
- Wake flood accounting (`loop.ts:755-775`): task and agent wakes count toward the flood window that then drops routine and heartbeat wakes for 5 minutes; not measured.
- Nothing was executed: every finding is from reading code and tests, none was reproduced.
