# Audit 2026-11-01: agent loops, UX, tooling, agentic capabilities, browser

Branch `feat/audit-1101` from `origin/build` at `8af4c4af` (PR #412 merged). Read-and-run audit; no code was changed.

Method:
- Five parallel area reviews (code read end to end, targeted `node:test` runs, throwaway repro tests outside the repo), then every P0/P1 and most P2 claims re-verified by a second pass against the source and by re-running the repros on this branch. Repro tests live in `~/.claude/jobs/932019f9/tmp/` (not committed); each finding names its repro so a fix batch can port it into the repo as the regression test.
- Isolated server boots on `PORT=4720` with its own `BOATHOUSE_DATA_ROOT`; a throwaway headless Chromium with a patched copy of the extension against a fake broker; no access to the owner's data, Chrome profile or accounts. `pnpm typecheck` passes on this branch.
- Baseline targeted tests all pass: steer/stuck (32), memory/planDag/triggers/outcomes/undo/checkpoint/autorecall/crew/webhooks (83), toolinput/toolsearch/download/mcp/image/files/computer-tool/mac/code, daemon shell/paths/permission/hardening (23), chromectl/pair/ultrafast/decisions/web/fetchpolicy, extension node tests (54), promptbudget, palette, theme-contrast, design-tokens.

Severity: P0 = hang or loss on a core path without restart, or a security hole; P1 = frequent user-visible breakage; P2 = occasional or edge; P3 = polish.

Sections: 1 agent loops (L), 2 UX/UI (U), 3 tooling (T), 4 agentic capabilities (A), 5 browser (B), 6 fix batches, 7 decisions for Nate, 8 verified OK.

Paths are relative to the repo root; `S/` = `packages/server/src`, `R/` = `packages/desktop/src/renderer/src`, `X/` = `clients/browser-extension`.

---

## 1. Agent loops

### L1. Open-plan "effects" dedupe returns STALE results for repeated identical commands (`npm test`, `git status`, …)
- Severity: P1 (also reported as A1 and T4)
- Refs: `S/loop.ts:1480` (`side` = any write/outbound/surface tool), `S/loop.ts:1483-1485` ("Already done in this plan; not run again."), `S/loop.ts:1585` (`noteEffect` on every successful side-effect call), `S/checkpoint.ts:33` (key = tool + canonical input), `S/checkpoint.ts:132-137`, `S/resume.test.ts:19` (asserts the behaviour)
- Evidence: repro `loops/effects.test.ts`. Plan with 3 steps, `box_shell npm test` (FAIL), `box_shell echo fixed > a.txt`, `box_shell npm test` again. Box ran only `["npm test","echo fixed > a.txt"]`; third card is `done` with "Already done in this plan; not run again.\nFAIL 3 tests". Effects are keyed on name+input only and never invalidated by intervening writes, so any run-tests/fix/run-tests loop inside a `todo_write` plan sees stale output. `computer`/`box_shell` also return the "owner is controlling the screen" hold text as a normal result, which `noteEffect` then memoises as a completed effect.
- Fix: keep the dedupe for `hard` (irreversible/outbound/destructive) calls and for effects recorded before the current run started (the crash-resume case); never dedupe reversible `write` tools during a live run. Don't `noteEffect` refusal/hold text (return it as an error). Update `resume.test.ts` to assert outbound-only dedupe.
- Files: `S/loop.ts`, `S/checkpoint.ts`, `S/resume.test.ts`

### L2. A turn that ends with an empty reply ends silently: no message, no error, no nudge
- Severity: P1
- Refs: `S/loop.ts:1255-1291` (every nudge keys on non-empty `finalText`), `BlockStreams.finish` (`isNoReply` not limited to proactive turns)
- Evidence: repro `loops/empty.test.ts`. Owner prompt → `box_shell` → next step returns `[]`, thinking-only, or whitespace. Transcript is `[user_message, tool_call(done)]`, status idle, no assistant_text, no error entry. `NO_REPLY` to an owner message is swallowed the same way. Empty post-tool replies are a known behaviour of OpenAI reasoning models and occasionally Claude.
- Fix: in `converse`, when `!uses.length`, source is user/task, not quiet/child, no `endsTurn` tool ran and `!stripNoReply(finalText).trim()`: nudge once ("Your reply was empty; tell the owner the result"); if still empty post a notice entry. Treat `NO_REPLY` as silent only when `pro` is set.
- Files: `S/loop.ts`, `S/loop.test.ts`

### L3. Crew floor and invite turns leave the member Bot (and the host) stuck at status "thinking"
- Severity: P1
- Refs: `S/loop.ts:1126-1130` (`status()` sets both ids; nothing resets), `S/loop.ts:881`, `S/loop.ts:562` (only idle setters: drain and side finally), `S/plugins/crew/floor.ts:256`, `S/plugins/crew/invite.ts:59`
- Evidence: repro `loops/crewstatus.test.ts`: crew of two, "@Ann hi", floor finishes → `STATUS after floor thinking idle`. Ann stays "thinking" until her next owner turn or restart. `steerack` reads `status !== 'idle'` as "turn running".
- Fix: per-agent live-turn counter in `Loop.runTurn`; set idle for `t.agent.id` and `t.tAgentId` when it reaches zero and no run/side exists.
- Files: `S/loop.ts`, `S/loop.test.ts`

### L4. Kill switch does not stop background workers of an idle Bot, Claude Code sessions, or shell jobs
- Severity: P1
- Refs: `S/loop.ts:705-711` (`interruptAll` only visits Bots with a run/side/burst), `S/loop.ts:696-702` (`stopWorkers` skips shell jobs and CC sessions), `S/http.ts:243-252`, `S/plugins/claude-code/*` (no `halted` check), `S/tasks.ts` (no halted handling)
- Evidence: repro `loops/killsw.test.ts`: `tasks.start(main,'subagent')` with no active run → `interruptAll()` returns 0, task stays `running`, signal not aborted; per-Bot `interrupt()` does cancel it. Claude Code live sessions never pass through `withGuards`, so they continue; sessions can even be created while halted.
- Fix (batched): `interruptAll` iterates `ctx.agents.list()` and calls `stopWorkers` for all; cancel running shell/box jobs in `Tasks` on halt. Decision (D1): add a generic `onHalt` plugin hook that claude-code implements by stopping live sessions and refusing create/resume/steer while halted.
- Files: `S/loop.ts`, `S/tasks.ts` (batched); `S/plugins/types.ts`, `S/plugins/claude-code/{index,runner}.ts` (decision)

### L5. Plugin `turnEnd` hooks (memory-capture model call, box scan) run inline: Bot stays "thinking", next message waits
- Severity: P2
- Refs: `S/loop.ts:1078` (`await this.turnEnd`), `S/loop.ts:1090-1098`, `S/plugins/memory/facts.ts:44-60`, `S/plugins/computer/index.ts:135-141`, `S/providers/openai.ts` (`review` passes no signal)
- Evidence: repro `loops/turnend.test.ts` with a 2.5 s review: reply visible at 188 ms, status `thinking` and `hasActiveRun` true until 2.7 s; a second owner message returns `mode:'steered'` into a finished turn. With real providers (30 s header timeout × 3 + 90 s idle on OpenAI, 120 s Anthropic) a slow low-model holds every Bot for minutes after each reply.
- Fix: fire `turnEnd` hooks after the run is released (`void Promise.allSettled`, keep `signal`), or race each against ~5 s. Pass a signal/timeout into `openai.review`.
- Files: `S/loop.ts`; `S/providers/openai.ts` (in the provider batch)

### L6. Stop pressed while a mid-turn message is being triaged leaves a ghost message in the persisted queue; it runs after the next restart
- Severity: P2
- Refs: `S/loop.ts:453-457`, `S/loop.ts:467-478`, `S/loop.ts:404-406` (`place` enqueues onto an aborted run), `S/loop.ts:879` (drain finally persists the dead queue), `S/loop.ts:757-770` (`resume()` restores `queue:<agent>`)
- Evidence: repro `loops/race1.test.ts`: `{mode:'queued'}`, 1 model call, kv `queue:<id>` = `[{"messageId":"b","text":"also B"}]`; never processed this session, replayed as a new turn at next boot.
- Fix: in `place()` and the side-finally re-place, never enqueue onto an aborted run (await `active.done` and start fresh, or drop and clear kv). Clear `queue:<id>` in `interrupt()` and when drain exits aborted.
- Files: `S/loop.ts`, `S/steer.test.ts`

### L7. An owner message preempts a running routine or task-wake turn and that turn is never re-run
- Severity: P2
- Refs: `S/loop.ts:368-374` (P1 preempt aborts `cur`; only followers carried), `S/steer.test.ts:318` (asserts the routine is dropped)
- Evidence: existing test shows `calls = ['user']` after an owner message during a routine run. The scheduler has already recorded `lastRunAt` and "fired", so nothing runs until the next slot. A worker-result wake (initiator `task`) is dropped the same way although `allowWake` says task results are never dropped.
- Fix: re-enqueue the preempted `Queued` into `carry` for `routine` and `task` initiators.
- Files: `S/loop.ts`, `S/steer.test.ts`

### L8. Daily-budget / halted refusal in an owner turn shows "Something went wrong; try again"
- Severity: P2
- Refs: `S/claude.ts:288`, `S/claude.ts:297` (plain `Error`), `S/claude.ts:455-480` (`describeApiError` falls through), `S/loop.ts:981-983`
- Evidence: repro `loops/budget.test.ts`: `describeApiError(new Error('Daily spend limit reached…'))` → `{"message":"Something went wrong; try again","code":"internal"}`; same for "Boathouse is stopped…".
- Fix: typed `BudgetError`/`HaltedError` from `withGuards.before`; `describeApiError` returns the real text with code `budget`/`halted`.
- Files: `S/claude.ts`, `S/claude.errors.test.ts`

### L9. No text-history compaction for OpenAI / Fireworks / local models: long chats end in a permanent context-overflow error
- Severity: P2 — decision (D2)
- Refs: `S/contextguard.ts:49-72` (only tool results stubbed), `S/loop.ts:1175`, `S/loop.ts:1186-1194`, `S/plugins/ctxtree/tree.ts:12` and `packages/protocol/src/index.ts:296` (`loop.ctxtree` default false)
- Evidence: code trace. Non-Anthropic providers have no server compaction; `ctxtree` is off by default; once text turns exceed the window every request 400s and `guardContext` clears nothing, so each later message gets an error card until a new chat.
- Fix: enable ctxtree-style folding by default for those providers, or a request-time trimmer that drops the oldest complete turns (tool_use/tool_result kept paired). Default is the owner's call.

### L10. `await r.done` on an aborted run (and crew `await open.done`) is unbounded: one tool that ignores abort wedges the Bot
- Severity: P2
- Refs: `S/loop.ts:376` (waits before the user message is stored), `S/plugins/crew/driver.ts:44-47`
- Evidence: repro `loops/wedge.test.ts`: a box exec that ignores the signal; `interrupt()` then `sendPrompt` → after 1.5 s the user message is not in the transcript and status is `working`; the HTTP request hangs until restart. Docker/Apple backends honour `signal`, but a hung MCP server, bridge call or vault prompt does not.
- Fix: store the user message first; bound the wait (~10 s) then detach the old run (`runs.delete`, keep its signal aborted). Same for the crew floor.
- Files: `S/loop.ts`, `S/plugins/crew/driver.ts`

### L11. Owner steering waits for the end of long tool calls (`claude_code_wait` up to 5 min, foreground task, shell)
- Severity: P2
- Refs: `S/loop.ts:1310-1320` (steer taken only at step/round boundaries), `S/plugins/claude-code/tools.ts` (`claude_code_wait` max 300000 ms), `S/tools/task.ts` (foreground task blocks on the child), `S/steer.test.ts:163`
- Evidence: code trace plus the existing test. `steerack` posts "Got it, folding that in" immediately while the Bot keeps waiting.
- Fix: per-call `steerSignal` on `ToolCtx`, aborted by `place()` when a steer lands; poll/wait tools return early with "interrupted by owner message".
- Files: `S/loop.ts`, `S/tools/types.ts`, `S/plugins/claude-code/tools.ts`, `S/tools/task.ts`

### L12. Plan-mode tool retry is immediate (50 ms) and ignores irreversibility
- Severity: P2
- Refs: `S/checkpoint.ts:7` (`PLAN_RETRY_MS = 50`), `S/loop.ts:1569-1584`
- Evidence: code trace. Any thrown error from `def.run` (timeouts, bridge timeouts, ambiguous outcomes) re-invokes the same call after 50 ms with no `hard` check; the approval covered one execution.
- Fix: skip the retry when `hard` or the error is a timeout; real backoff (1–2 s) otherwise.
- Files: `S/loop.ts`, `S/checkpoint.ts`

### L13. Cron routine can be silently dropped by the wake-gap limiter after already logging "fired"
- Severity: P3
- Refs: `S/scheduler.ts:160-175`, `S/loop.ts:598-615` (`allowWake` 30 s gap / 5-per-minute)
- Fix: queue routine wakes for the gap, or don't mark fired and surface `wake_dropped`.

### L14. `autoResume: 'auto'` has no attempt counter: a poison turn can crash-loop the server
- Severity: P3
- Refs: `S/loop.ts:748-770`, `S/loop.ts:963`, `S/plugins/recovery/index.ts:60-71`
- Fix: resume-attempt count in the inflight record; hold for the owner after 2 boots.

### L15. Shared per-Bot `turnModel` leaks the fast voice model into concurrent turns; Bot-wide checkpoint is clobbered by other chats
- Severity: P3
- Refs: `S/settings.ts:249,274-277`, `S/checkpoint.ts:23` (`plan:<agentId>` single slot), `S/tools/plan.ts`
- Fix: key `turnModels` and the checkpoint by (agent, mSessionId).

### L16. `claude_code_wait` returns immediately while a session is `waiting`, inviting a tight poll loop
- Severity: P3
- Refs: `S/plugins/claude-code/tools.ts` (`news` includes `waiting`), `S/stuck.ts:36` (poll tools exempt from repeat detection)
- Fix: block until the state changes when the only news is an already-reported `waiting`.

---

## 2. UX / UI

### U1. Plain mode (Dev mode off) hides the whole Undo path; "View activity" opens General
- Severity: P1 (nav bug batched; Undo visibility is decision D5)
- Refs: `R/pages/Settings.tsx:85` (`cur` whitelists only `routines`/`memory`), `R/pages/Settings.tsx:601` (`navigate('activity')`), `R/lib/nav.ts:11` (`PLAIN_HIDDEN` includes `activity`), `R/components/Chat.tsx:389` (tool groups render `null` outside Dev mode), `R/components/entries/ToolCard.tsx:96`
- Evidence: verified in source. Settings > Autonomy (always visible) has a "View activity" button that resolves to page `activity`, which `visibleSettingsPages(false)` drops and `cur` doesn't whitelist, so the click lands on General. Tool cards with the Undo button are `null` outside Dev mode; the default posture is High, so a hands-off action cannot be undone from plain mode. iOS has no Undo.
- Fix: whitelist `activity` in `cur` (or remove it from `PLAIN_HIDDEN`). Decision: render a one-line "Ran X · Undo" row for `tool.undo` entries outside Dev mode.
- Files: `R/pages/Settings.tsx`, `R/lib/nav.ts` (batched); `R/components/Chat.tsx` (decision)

### U2. Shift+Tab in the composer turns on "Skip permissions" with no confirmation, and traps reverse-Tab
- Severity: P2 — decision (D6)
- Refs: `R/components/Composer.tsx:152` (`setMode(next, false)` bypasses confirm), `R/components/Composer.tsx:393`, `R/lib/commands.ts:32-35`, `R/lib/shortcuts.ts:36` (cheat sheet says Normal/Plan only)
- Evidence: verified in source. Three Shift+Tab presses from Normal enable Skip without the "Skip permissions?" dialog that every other path shows; keyboard users cannot leave the textarea backwards.
- Fix: confirm when the next mode is `skip` (or skip over it in the cycle); drop plain Shift+Tab or bind it only when empty; fix the cheat-sheet row.

### U3. No "reconnecting / server unreachable" state anywhere after boot (desktop)
- Severity: P2
- Refs: `R/useEvents.ts:26,57` (backoff and watchdog, no exposed state), `R/context.tsx:353,435` (only the boot splash), `ios/BoathouseKit/Sources/BoathouseKit/ConnectionState.swift:3`, `X/sidepanel.js:179`
- Evidence: if the bundled server restarts or a remote server drops, avatars keep `working`/`waiting`, streaming freezes, and nothing explains why until a send fails. iOS and the extension both have a banner.
- Fix: track `connected` in `useEvents`, expose via `useApp()`, show a warn Banner after ~3 s, dim status dots while offline.
- Files: `R/useEvents.ts`, `R/context.tsx`, `R/App.tsx`

### U4. White label on red destructive-confirm buttons: 1.66–2.91:1 in 7 of 11 themes
- Severity: P2
- Refs: `R/styles.css:229` (`.btn.danger.primary { … color: #fff }`), used at `R/pages/Settings.tsx:541`, `R/components/apps/AppDetail.tsx:94`, `R/components/apps/VaultView.tsx:159`, `R/pages/SettingsPlugins.tsx:88`
- Evidence: measured `#fff` on `--bad`: dark 2.87, midnight 2.87, rose-pine 2.91, high-contrast 2.78, mocha 2.32, solarized-dark 2.20, nord 1.66. Light themes pass. The guard test checks tokens, not stylesheet literals.
- Fix: `--bad-fg` token per theme (or `color: var(--bg)`); extend `theme-contrast.test.ts` to cover it.
- Files: `R/styles.css`, `packages/protocol/src/themes.ts`, `packages/desktop/src/test/theme-contrast.test.ts`

### U5. Polled panels set an error on one failed poll and never clear it; several have no dismiss; Approve/Deny can double-fire
- Severity: P2
- Refs: `R/pages/Settings.tsx:613-620,649` (Waiting, Standing), `R/components/SetupChecklist.tsx:24-26,61`, `R/pages/SettingsComputer.tsx:90,108`; correct pattern at `R/pages/SettingsDevices.tsx:17`
- Evidence: `load = () => api.x().then(setRows).catch(e => setErr(...))` on 1.5–6 s intervals; the success branch never clears `err`, so one failed poll (server restart, sleep/wake) leaves a red banner after recovery; two Banners have no `onDismiss`; `act()` has no busy state so a double-click sends a second resolve that 409s and sticks.
- Fix: `setErr(null)` on success; `onDismiss`; disable a row's buttons while its `act` is in flight.
- Files: `R/pages/Settings.tsx`, `R/components/SetupChecklist.tsx`, `R/pages/SettingsComputer.tsx`

### U6. Editing a "Correction" deletes the old memory before saving the new one
- Severity: P2
- Refs: `R/pages/Settings.tsx:733-736,750`
- Evidence: `await api.deleteMemory(row.id); await api.remember(main.id, text)`; a failed `remember` loses the correction. Delete has no confirm (the Memory page uses `askConfirm`).
- Fix: remember first, then delete; `askConfirm` on Delete.
- Files: `R/pages/Settings.tsx`

### U7. Contrast guard misses text on selected-row tint and status badges on surface-2 / hover
- Severity: P2 — decision (D7, palette values)
- Refs: `packages/desktop/src/test/theme-contrast.test.ts:4`, `packages/protocol/src/themes.test.ts:24`, `R/styles.css:191,200,316,327`, `R/lib/appearance.ts:28`
- Evidence: `--text-3` on `--accent-soft` selected rows: mocha 4.00, nord 4.30, light 4.44 over surface; 8/11 themes under 4.5 over surface-2. Status text on its own soft tint over surface-2/hover: solarized-dark 3.60, nord 3.70, latte 3.85, light 4.12. Bare tokens all pass (full table in the UX appendix below).
- Fix: extend `themes.test.ts` to composite tints over `surface2`/`surfaceHover`; nudge the failing tokens or lighten the selected-row tint.

### U8. iOS: new/empty chat is blank, and a failed transcript load is swallowed
- Severity: P2
- Refs: `ios/Boathouse/Views/Chat/ChatView.swift:44,66`, `ios/Boathouse/App/AppState.swift:443,461-462` (`catch {}`), desktop `R/components/Chat.tsx:376`
- Evidence: no empty state in `Views/Chat`; any non-401 load failure is silent, so an uncached chat looks empty with no Retry.
- Fix: empty state (avatar, "No messages yet", starters); per-chat `loadError` with Retry.
- Files: `ios/Boathouse/Views/Chat/ChatView.swift`, `ios/Boathouse/App/AppState.swift`

### U9. iOS Permissions page lacks the autonomy level and "Always ask me before" list; Approve on a row without a hash does nothing
- Severity: P2 (feedback fix batched; autonomy picker is decision D8)
- Refs: `ios/Boathouse/Views/Parity/SettingsPagesView.swift:96,169`, desktop `R/pages/Settings.tsx:570,593`, `docs/ios-parity.md:38`
- Evidence: `AutonomySettingsView` has only Waiting, Standing, Trusted domains; `answer()` is `guard let h = r.actionHash else { return }` (silent). Parity doc marks #272 Done.
- Fix: show an error/toast when `actionHash` is missing; mark the gap in `docs/ios-parity.md`. Decision: level picker on the phone.
- Files: `ios/Boathouse/Views/Parity/SettingsPagesView.swift`, `docs/ios-parity.md`

### U10. iOS has no Undo, Usage page or content search; `docs/ios-parity.md` is stale in both directions
- Severity: P3
- Refs: `docs/ios-parity.md:42`, `ios/Boathouse/Views/Sidebar/SidebarView.swift:30`, `ios/Boathouse/Views/Parity/Shared.swift:99`
- Fix: refresh the table against current build.

### U11. Chat error banner has no Dismiss; "Retry" reloads the transcript instead of retrying the failed action
- Severity: P3
- Refs: `R/components/Chat.tsx:173,376`, `R/lib/bus.ts:50`, `R/components/entries/reactions.tsx:34`

### U12. Terminal keystrokes and a failed message restore are dropped silently
- Severity: P3
- Refs: `R/components/code/CodingTerminals.tsx:18`, `R/components/code/CodeSessionPage.tsx:36`, `R/components/Composer.tsx:271`

### U13. Input, checkbox and switch borders are 1.4–2.3:1 against their surface (3:1 needed for controls)
- Severity: P3 — decision (D7, hairline look vs WCAG 1.4.11)
- Refs: `R/styles.css:243,247,268,293`

### U14. Reduced motion freezes spinners; whole-row opacity dims text below AA; `.screen-exit` rests at .35
- Severity: P3
- Refs: `R/styles.css:146,364,1330,432,897,844`

### U15. Empty-state copy: Inbox ignores active filters; raw `empty-state` div in Details; generic "Nothing yet."
- Severity: P3
- Refs: `R/pages/Inbox.tsx:98`, `R/components/RightPane.tsx:233`, `R/pages/SettingsMemory.tsx:76`

### U16. Single-click permanent delete in Trash; onboarding wizard closes on any stray click
- Severity: P3
- Refs: `R/components/BotFiles.tsx:163,175`, `R/components/onboarding/Onboarding.tsx:113,125`

### U17. Naming and icon drift: "agent" in owner copy, sparkle icons
- Severity: P3
- Refs: `R/components/BotEditor.tsx:81`, `R/components/viewers/FileEditor.tsx:267`, `R/pages/Settings.tsx:62,271`, `R/components/code/ReposSettings.tsx:132`, `R/components/Switcher.tsx:21`, `ios/Boathouse/Views/Sidebar/SidebarView.swift:317`

### U18. With no API key, the chat shows "Something went wrong; try again"; the real message is log-only and stale
- Severity: P1 (found by the second pass on the isolated server)
- Refs: `S/claude.ts:124` (`NO_KEY_MESSAGE`, plain `Error`), `S/claude.ts:136`, `S/claude.ts:479-480` (`describeApiError` fallback), `R/lib/nav.ts:6-11` (`models` is not Dev-gated)
- Evidence: `POST /api/sendPrompt` on a fresh data root with no key → transcript entry `{"kind":"error","message":"Something went wrong; try again","code":"internal"}`; server.log has the actionable text. That text says "Settings → Providers (turn on Dev mode in Settings → General)", but the page is `models` and has not been Dev-gated since PR #284. A first-run user who skipped the wizard gets a dead end.
- Fix: typed `ConfigError` for the missing key, mapped by `describeApiError` to the real message with code `config`; update the hint to "Settings → Models".
- Files: `S/claude.ts`, `S/claude.errors.test.ts`

---

## 3. Tooling

### T1. Strict mode turns every free-form object parameter into "empty object only" (`file_edit` is hot and strict)
- Severity: P1
- Refs: `S/snapshot.ts:109-123` (`closeObjects` adds `additionalProperties:false` to every object node, including ones with no `properties`, and overwrites schema-valued `additionalProperties`), `S/snapshot.ts:200-201` (strictSet), `S/claude.ts:209-212` (global strict fallback on 400), `S/plugins/files/tools.ts:310` (`ops: { type:'array', items:{ type:'object' } }`), `S/plugins/canvas/tools.ts` (canvas_edit), `S/plugins/genui/tools.ts` (ui_edit, ui_render.data, ui_set_data.data), `S/plugins/vault/tools.ts:134` (vault_http.headers)
- Evidence: repro `strictparam.mts` on an Anthropic snapshot prints `file_edit strict=true` with `"items":{"type":"object","additionalProperties":false}`. Strict tool use validates input exactly against the schema, so that item schema admits only `{}` and the model cannot emit `{op:"str_replace",old,new}`. `file_edit` is in `hot`, so it is always among the 20 strict tools. If the API instead rejects the schema with a 400 mentioning "strict", `claude.ts:209` sets `strictOn=false` for the whole process and every tool silently loses strict (look for "[claude] strict tools rejected" in server.log). Either outcome is a defect. Not confirmed with a live call (no key in the audit environment).
- Fix: in `closeObjects`, mark any object node with no non-empty `properties` (or with a schema-valued `additionalProperties`) as `bad` and leave it alone. Add a snapshot test that no strict tool contains an object node without properties.
- Files: `S/snapshot.ts`, new test beside `S/snapshot.golden.test.ts`

### T2. Stop does not stop a tool that ignores the signal, and there is no per-tool deadline
- Severity: P1
- Refs: `S/loop.ts:1550-1577` (`def.run` awaited with no race), `S/plugins/computer/docker.ts:189,424` (execRun/mustRun without killAfterMs or signal), `S/plugins/computer/docker.ts:489-493`, `S/plugins/web/tools.ts:133` (web_fetch ignores signal), `S/plugins/mac/exec.ts:13-19`
- Evidence: repro `stopslow.mts`: tool ignores `c.signal`, `interrupt()` at 413 ms, turn idle after 4053 ms, card ends `done:late result`. A frozen Docker Desktop or Apple `container` daemon hangs every box tool and Stop cannot free the turn. `web_fetch` has only a 15 s socket-idle timeout.
- Fix: race `def.run` against the turn signal in `runTool` (reject "Cancelled", report `cancelled`) and a generic deadline (10 min). `killAfterMs` (30–120 s) on docker `ensure`/`state`/`mustRun`; thread `c.signal` into box file ops and web_fetch.
- Files: `S/loop.ts` (loop batch); `S/plugins/computer/docker.ts`, `S/slots.ts`, `S/plugins/computer/tools.ts`, `S/plugins/web/tools.ts` (box batch)

### T3. Numeric and boolean strings pass validation, then handlers silently drop them
- Severity: P2
- Refs: `S/tools/validate.ts:6-18`, `S/tools/types.ts:186` (`optNum` rejects strings), `S/tools/range.ts:19`, `S/tools/output.ts:13-14`, `S/plugins/computer/tools.ts:45,55`, `S/plugins/mac/tools.ts:57,159`, `S/tools/task.ts:202`, `S/tools/routines.ts:75,91,94`
- Evidence: repro `coerce.mts`: `validateInput(box_shell,{timeoutSec:'600',background:'true'})` is valid; `optNum('600')` → undefined; `readRange(text,{from:'10'})` returns all 200 lines. Consequences: shell runs with the 120 s default, `background:"true"` runs foreground, `output_read {offset:"8000"}` re-reads chunk 0, `routine_update {paused:"true"}` says "Updated" and changes nothing.
- Fix: coerce once in `validateInput` (in place, documented): `"600"`→600 for `type:number/integer`, `"true"/"false"`→boolean. Keep "only reject what is clearly wrong".
- Files: `S/tools/validate.ts`, `S/toolinput.test.ts`

### T4. (merged into L1)

### T5. Image-bearing tool results are interleaved between tool messages in Chat Completions and Responses payloads
- Severity: P2
- Refs: `S/providers/fireworks.ts:34-38`, `S/providers/openai.ts:29`
- Evidence: repro `chatorder.mts`: parallel `computer` (screenshot) + `box_shell` → Chat messages `assistant > tool(a) > user > tool(b)`; Responses `function_call_output > user > function_call_output`. Chat Completions requires every `tool` message for an assistant's `tool_calls` to follow it directly → 400 or mangled prompt on Fireworks/vLLM templates.
- Fix: collect result images and push them as one user message after the last result; no `flush()` between consecutive results.
- Files: `S/providers/fireworks.ts`, `S/providers/openai.ts`, their tests

### T6. Model-supplied regular expressions run on the server thread (ReDoS)
- Severity: P2
- Refs: `S/plugins/optmem/optmem.ts:158-162`, `S/routing.ts:37-41`, `S/tools/task.ts:239` (`check.pattern`)
- Evidence: `/(a+)+$/i.test('a'.repeat(28)+'!')` measured at 17.5 s on this machine, 32 chars 50.8 s; blocks every Bot, SSE and approvals. A `vm.runInNewContext` with `timeout:200` aborted it in ~200 ms.
- Fix: helper in `util.ts` that compiles/tests through `vm` with a 200 ms timeout and a ~200-char cap; use at both sites.
- Files: `S/util.ts`, `S/plugins/optmem/optmem.ts`, `S/routing.ts`

### T7. (merged into A6)

### T8. Duplicate tool name `ctx_search` (core and ctxtree) is sent twice when both opt-ins are on
- Severity: P2
- Refs: `S/plugins/core/ctxindex.ts:183`, `S/plugins/ctxtree/index.ts:37`
- Evidence: repro `dup.mts`: `contextIndex=true, ctxtree=true` → `dups ['ctx_search']`, two defs. Providers reject duplicate names, so every turn of that Bot 400s.
- Fix: rename ctxtree's tool or make its `when` false when the context index is on; add a uniqueness test across `BUILTIN`.
- Files: `S/plugins/ctxtree/index.ts`, new test

### T9. Backgrounding a process inside a foreground shell holds the call until timeout, then kills it and reports a timeout
- Severity: P2 — decision (D4)
- Refs: `packages/daemon/src/shell.ts:35-47` (waits for stdio close), `S/plugins/mac/tools.ts:37-59` (no `background`), compare `S/plugins/claude-code/merge.ts:30`
- Evidence: repro `shellbg2.mjs`: `sleep 8 & echo started` returns after 8019 ms; `sleep 100 &` with `timeoutSec:3` → `timedOut:true` at 3005 ms and the process group is SIGKILLed. `host_shell "npm run dev &"` can never survive.
- Fix: resolve on shell `exit` plus a 1 s drain grace; don't kill the group after a clean exit. This leaves owner-started background processes running, which is a behaviour change.

### T10. Box file tools have no timeout, no cancel, no read size bound, and write non-atomically
- Severity: P2
- Refs: `S/plugins/computer/docker.ts:424-430,489-493`, `S/plugins/computer/tools.ts:70-79,103-116`
- Evidence: `box_read_file` = `cat` through `mustRun` with no `killAfterMs`/signal; `box_write_file` = `cat > "$1"` (truncated file on kill); `~/` not expanded in the quoted `"$1"` so `box_write_file ~/notes.md` creates `/home/box/~/notes.md` (other paths use `boxPath`). By inspection.
- Fix: `timeout -k 5 60` + signal; `head -c` 5 MB with truncation note; tmp+mv writes; `normBox` for `~/`.
- Files: `S/plugins/computer/docker.ts`, `S/slots.ts`, `S/plugins/computer/tools.ts`

### T11. On non-Anthropic models `box_shell` tells the Bot to use a `computer` tool that is not offered
- Severity: P2
- Refs: `S/plugins/computer/index.ts:58` (`forProvider` drops computer/handoff off Anthropic), `S/plugins/computer/tools.ts:28`
- Fix: `describe()` that omits the browsing sentences when the provider has no `computer` tool.
- Files: `S/plugins/computer/tools.ts`, `S/plugins/computer/index.ts`

### T12. One malformed MCP tool schema poisons every request; oversized schemas are silently blanked
- Severity: P2
- Refs: `S/plugins/mcp/servers.ts:15,86-90`, `S/claude.ts:209` (`tools\.\d+` regex also disables strict globally), `S/snapshot.ts:200` (MCP schemas bypass `closeObjects`)
- Evidence: code trace. Nested invalid schema → provider 400 on every turn of every Bot with the server on; >20 KB → replaced by `{type:'object'}` with no notice.
- Fix: structural validation at list time, drop only the offending tool and tell the owner in Apps; narrow the strict-fallback regex; description prefix for oversized schemas.
- Files: `S/plugins/mcp/servers.ts`, `S/claude.ts`, `S/mcp.test.ts`

### T13. `host_shell` timeoutSec is not clamped
- Severity: P3
- Refs: `S/plugins/mac/tools.ts:57`, `S/plugins/mac/exec.ts:27`, `packages/daemon/src/executor.ts:104`
- Fix: clamp 1..3600 like box_shell.

### T14. write_document and file tools: `.md.md`, silent new-file on wrong id, unhelpful "id must be a string", `canvas_style` not readOnly
- Severity: P3
- Refs: `S/tools/documents.ts:10,61`, `S/plugins/files/tools.ts` (~262), `S/plugins/canvas/tools.ts`

### T15. web_fetch: 3xx without Location returns an empty success; non-UTF-8 pages garbled
- Severity: P3
- Refs: `S/plugins/web/tools.ts:98-106`

### T16. host_read_file decodes binary as UTF-8 and pulls up to 100 MiB for a 100k-char result
- Severity: P3
- Refs: `S/plugins/mac/exec.ts:36-40`, `packages/daemon/src/executor.ts:117-121`

### T17. Missing timeouts: Keychain `security` calls, `rg --version` probe, download length check, `ensureDeno` without signal
- Severity: P3
- Refs: `S/plugins/backup/crypto.ts:16,26`, `S/plugins/files/search.ts:17`, `S/download.ts:35-47`, `S/plugins/code/run.ts:36`

Schema check appendix: 167 tool variants (135 base, 134 distinct names — the extra is T8). All names match `^[a-zA-Z0-9_-]{1,64}$`; ajv 8 strict: 0 failures; no top-level `oneOf/anyOf/allOf/$ref`, no `required` key missing from `properties`, no array without `items`, no description over 1500 chars. Only `core/suggest.kind`, `selfimprove/improvement_ideas.action`, `deck/deck_build.lang` lack a property description. With every built-in on: 81 tools (OpenAI) / 83 (Anthropic). Strict-ineligible on Anthropic: only `computer` and `chrome` (minItems/maxItems); six tools mis-translated per T1.

---

## 4. Agentic capabilities

### A1. (merged into L1)

### A2. Plan state is per turn: "Build" wipes its own checkpoint and every follow-up turn makes a new plan card
- Severity: P2
- Refs: `S/plugins/core/widgets.ts:183-186`, `S/loop.ts:917` (`clearCheckpoint` on any owner message), `S/tools/plan.ts:70-85`, `S/tools/types.ts:32`
- Evidence: repro `a2.test.ts`: `submit_plan` → Build runs `todo_write` then `sendPrompt('Plan approved…')`, which clears the checkpoint; the build turn starts with no plan open and the transcript holds two plan cards. Across turns, retrying a failed step leaves downstream `failed` (`p1.test.ts`).
- Fix: seed `planEntryId` from the newest plan entry/checkpoint at continuation; `keepPlan` flag on the Build prompt.
- Files: `S/loop.ts`, `S/tools/plan.ts`, `S/plugins/core/widgets.ts`

### A3. Cancelling one plan step fails every step after it (default chain deps)
- Severity: P2
- Refs: `S/tools/planDag.ts:164-175`, `S/checkpoint.ts:36-46`, `S/tools/plan.ts:46`
- Evidence: repro `p1.test.ts`: `[a completed, b cancelled, c, d]` → `s3 failed (because s2 cancelled)`, `s4 failed`, checkpoint dropped.
- Fix: treat `cancelled` as satisfied for dependencies.
- Files: `S/tools/planDag.ts`, `S/tools/planDag.test.ts`

### A4. A turn that ends normally with an open plan step is treated as "interrupted" at next boot
- Severity: P2
- Refs: `S/loop.ts:803-811,788-795`, `S/checkpoint.ts:119-122`, `S/plugins/recovery/index.ts:60-72`
- Evidence: repro `p2.test.ts`: plan with one in_progress step, final text answer, idle → `interruptedOf(agent)` still returns a plan resume; every restart shows a "was mid-turn" Recovery card, and with `autoResume:'auto'` the plan is re-run days later with reversible steps auto-approved.
- Fix: clear/mark the checkpoint finished on normal completion; require the `inflight:<id>` marker in `interruptedOf`.
- Files: `S/loop.ts`, `S/checkpoint.ts`

### A5. The "Your memory" block is frozen for the whole chat; new notes never appear, deleted or purged notes stay
- Severity: P1
- Refs: `S/plugins/optmem/index.ts:111-119,165-173`, `S/plugins/memory/index.ts:125` (comment claims the next wake shows them), `S/agents.ts:165`, `S/http.ts:217`
- Evidence: repro `m1.test.ts`/`m2.test.ts`: turn 1 pins the wake by session id; a note written between turns is absent from turn 2 ("Your memory is empty"); after `purgeSource` removes a `web:evil` note from the store, turn 2's system prompt still contains it. The main chat lives for weeks, so captured facts, other Bots' notes, owner edits and revocations never reach it.
- Fix: per-scope version bumped on append/supersede/tombstone/edit/purge, compared in `readPin`; at minimum drop the pin in remove/edit/purgeSource/tombstone.
- Files: `S/plugins/optmem/index.ts`, `S/plugins/optmem/optmem.ts`, `S/plugins/memory/index.ts`

### A6. `memory_recall` skips hybrid search for any query containing `?`, `(`, `$`, `+`
- Severity: P1 (also T7)
- Refs: `S/plugins/memory/index.ts:79-84`
- Evidence: repro `m4.test.ts`: "where does Nate live" → 1 match; "where does Nate live?" → "No match."; "Nate lives in Boston (where he works)" → "No match."; "what is the $ budget" → "No match." The regex guard treats the query as a pattern and bypasses hybrid; "C++ projects" raises "bad regex".
- Fix: hybrid first; regex only as fallback when hybrid is empty and the query compiles (or require `/…/`).
- Files: `S/plugins/memory/index.ts`, `S/memory.test.ts`

### A7. Auto-captured owner facts pile up as duplicates and contradictions; one extra model call per owner turn
- Severity: P1
- Refs: `S/plugins/memory/facts.ts:44-79`, `S/plugins/memory/decide.ts:23-56` (`setDecider` never called), `S/plugins/memory/index.ts:126`
- Evidence: repro `m3.test.ts`: "I live in Boston" / "I live in Boston MA" / "I moved to Denver" → shared memory `['Owner lives in Boston','The owner lives in Boston, MA','Owner moved to Denver']`; a `memory-capture` review runs after every clean owner turn including "hi".
- Fix: `captureTurn` → `rememberLine(ctx, agent, fact, {scope:'owner'})` (UPDATE/SUPERSEDE/NOOP); gate extraction by `sizeOf`/length; delete the dead `setDecider` path.
- Files: `S/plugins/memory/facts.ts`, `S/plugins/memory/decide.ts`, `S/memory.test.ts`

### A8. Memory written from untrusted content is shown verbatim in the wake, while autorecall excludes it
- Severity: P2 (labelling batched; gating is decision D9)
- Refs: `S/plugins/memory/index.ts:60-65`, `S/plugins/optmem/optmem.ts:99`, `S/autorecall.ts:32`, `S/plugins/memory/decide.ts:119-143`
- Evidence: repro `m2.test.ts`: a bot-scope note with `source:'web:evil'` appears in the system prompt with no untrusted marker; a tainted note can SUPERSEDE a clean line.
- Fix: render sourced lines as "(from web)" and refuse SUPERSEDE/UPDATE of a clean line by a tainted note. Decision: gate `memory_note` on tainted turns.
- Files: `S/plugins/optmem/optmem.ts`, `S/plugins/memory/decide.ts`

### A9. After a bulk import the wake hides most old memory behind "(uncompressed)" and demands hundreds of nap calls
- Severity: P2
- Refs: `S/plugins/optmem/optmem.ts:113-156,259-274`, `S/plugins/memory/index.ts:184-186`
- Evidence: repro `w1.test.ts`: 400 raw memories → 56 of 96 wake lines read `#a-b (uncompressed)`, 397 naps pending, done one at a time by the main model.
- Fix: compress server-side on the low model after import/migrate/purge; show first lines instead of the literal "(uncompressed)".
- Files: `S/plugins/optmem/optmem.ts`, `S/plugins/optmem/index.ts`

### A10. Plain statements and time-less reminders become permanent recurring routines without confirmation
- Severity: P1
- Refs: `S/plugins/routines/index.ts:27-36` (ignores `intent.action`), `S/feel.ts:290-314,232-250`
- Evidence: repro `i1.test.ts`/`i3.test.ts`: "remind me to call mom", "remind me in 10 minutes", "maybe check my inbox every day sometimes", "We deploy daily and the build keeps breaking…", "I go running every day…" each create an active daily `0 9 * * *` routine; "tell me when you are done with the refactor" creates an hourly watch (up to 200 runs). The model is told "do not ask them to confirm it".
- Fix: create only when `action === 'create'` and the time parsed; time-less reminder → nothing, let the model ask once; never default a one-off to a cron. Negative tests for the sentences above.
- Files: `S/plugins/routines/index.ts`, `S/feel.ts`, `S/plugins/proactive/proactive.test.ts`

### A11. Reminder time parsing: weekday ignored, `tomorrow` is +24 h, only `at H(:MM) am/pm` understood
- Severity: P2
- Refs: `S/feel.ts:253-285`
- Evidence: repro `i2.test.ts` at Sun 23:30 ET: "remind me on friday at 3pm" → one-shot Monday 3 PM.
- Fix: parse weekdays/relative durations via Intl in the target zone; return undefined when unsure.
- Files: `S/feel.ts`

### A12. A day's spend cap pauses every routine and reminder permanently
- Severity: P1
- Refs: `S/ctx.ts:88-92` (`onBudgetRefusal` persists `paused`), `S/claude.ts:288-297`, `S/usage.ts:209-224`, `S/http.ts:253-258`
- Evidence: repro `r1.test.ts`: cap $1, one $2 call refused → both routines `paused`; after `clearPauses` and a raised cap they are still paused. Reminders (no model call) are paused too.
- Fix: don't persist a pause for budget refusals; `fireRoutine`/`Scheduler.fire` check `usage.isPaused` and record "skipped (budget)"; never pause reminders.
- Files: `S/ctx.ts`, `S/scheduler.ts`, `S/plugins/routines/triggers.ts`, `S/budget.test.ts`

### A13. Trigger events are dropped when the routine's previous run is still going; Gmail mail is lost for good
- Severity: P1
- Refs: `S/plugins/routines/triggers.ts:209,212-218`, `S/plugins/google/gmail-trigger.ts:100-103` (cursor saved BEFORE `fire()`), `S/hooks.ts:76-77`
- Evidence: repro `r2.test.ts`: with the first webhook run held open, a second event → 1 model call and audit `trigger_dropped: busy`; webhook still returns 202.
- Fix: bounded per-routine pending queue drained when the run finishes; advance the Gmail cursor only when `fire()` accepted; 429/503 from the webhook when dropped.
- Files: `S/plugins/routines/triggers.ts`, `S/plugins/google/gmail-trigger.ts`, `S/hooks.ts`

### A14. Outcomes cannot report, never record a result, and run unscoped in the main chat
- Severity: P1 (outcomes-only routing batched; moving all cron routines is decision D10)
- Refs: `S/plugins/routines/outcomes.ts:14-16,33-35`, `S/scheduler.ts:159-175`, `S/tools/routines.ts:131-144`, `S/plugins/routines/index.ts:9-12`
- Evidence: repro `o1.test.ts`: `outcome_set` creates a plain cron routine; the run has 59 tools but no `routine_report`; after the run `lastResult` is `null`, `runs` 0.
- Fix: `isolated` flag on the routine that `Scheduler.fire` honours by routing through `fireRoutine`; set it for outcomes; persist the last verdict.
- Files: `S/scheduler.ts`, `S/plugins/routines/outcomes.ts`, `S/plugins/routines/index.ts`

### A15. A routine due while the app is closed is silently skipped (only repeating reminders catch up)
- Severity: P2
- Refs: `S/scheduler.ts:28-37,164-175`
- Fix: boot catch-up for every active cron routine whose persisted `nextRunAt` is past (fire once if < ~12 h overdue, else notice).
- Files: `S/scheduler.ts`

### A16. Every main-chat message pays hidden model calls: a blocking router plus memory capture
- Severity: P2
- Refs: `S/plugins/crew/index.ts:45`, `S/plugins/crew/route.ts:50-79`, `S/plugins/memory/facts.ts:57`, `packages/protocol/src/index.ts:213`
- Evidence: repro `c1.test.ts`: one extra Bot, "thanks for that" → reviews `['main-router','memory-capture']`; the router runs before the main model starts.
- Fix: skip `pickBot` and capture for `sizeOf==='chat'`.
- Files: `S/plugins/crew/route.ts`, `S/plugins/memory/facts.ts`

### A17. `request_handoff` in an unattended run waits forever with no card and wedges the routine
- Severity: P2
- Refs: `S/plugins/computer/handoff.ts:47-57`, `S/plugins/computer/control.ts:76-97`, `S/toolpipeline.ts:68-72`, `S/plugins/routines/triggers.ts:219-238`
- Evidence: repro `h1.test.ts` (quiet routine turn): 0 widget cards, 1 push, handoff pending; `waitHandoff` has no timeout and `Triggers.running` keeps the id, so every later fire is "busy".
- Fix: return "No owner view here" when `c.widget` is empty or source isn't `user`, or post an Inbox item; ~30 min timeout.
- Files: `S/plugins/computer/handoff.ts`, `S/plugins/computer/control.ts`

### A18. Handoff push attaches a screenshot to ntfy for login, 2fa, captcha and help
- Severity: P2 — decision (D11)
- Refs: `S/plugins/computer/handoff.ts:46-56`
- Fix: text-only by default; opt-in screenshot.

### A19. Merge flow tests the branch, not the merged result
- Severity: P2
- Refs: `S/plugins/claude-code/merge.ts:115-146`
- Evidence: QA runs in the session worktree, then `merge --no-ff` into the target with no QA on the merged tree; `qaCommandFor` can pass with only typecheck.
- Fix: re-run QA in `target` after the merge commit; reset to ORIG_HEAD on failure; warn "no tests ran".
- Files: `S/plugins/claude-code/merge.ts`, `S/plugins/claude-code/merge.test.ts`

### A20. Undo covers few tools; `routine_delete` and routine edits have none
- Severity: P3
- Refs: `S/tools/routines.ts:75,99-113`, `S/toolpipeline.ts:160-169`

### A21. Ambition "outside judge" accepts any finished tool call as a check
- Severity: P3
- Refs: `S/plugins/ambition/index.ts:32-38,63`

### A22. Consistency gaps: Codex repo trust (decision D12), concierge block uncapped, self-improvement export unlabelled, workers always `effort:'low'`
- Severity: P3
- Refs: `S/plugins/codex/index.ts:70-82`, `S/plugins/crew/concierge.ts:14-30`, `S/plugins/selfimprove/index.ts:51-71`, `S/tools/task.ts:113`

---

## 5. Browser

### B1. Extension reconnect race: duplicate `connect()` calls make the control socket flap forever
- Severity: P0
- Refs: `X/control.js:33-36` (`if (ws || pairing …)` after an await; `ws` assigned only after a second await), `X/control.js:44`, `X/control.js:54-61` (`onclose` sets `ws = null` unconditionally), `X/control.js:425-430` (overlapping callers: top-level `connect()`, `runtime.onStartup`, `permissions.onAdded`, `storage.onChanged`), `S/plugins/chromectl/broker.ts:41,51-52`
- Evidence: verified in source. Live repro in real Chromium (`browser/sc_dup.mjs`, forced `connect(); connect();`): socket #2 never sends hello → 4401 after 5 s, no usable connection for 30 s, then a new socket every ~1 s forever; `tabs_list` at +36 s and +74 s both time out. `dupconn.mjs` (vm run of the real background.js) opened 37 sockets in 70 s. `send()` always uses the global `ws`, so the first socket never says hello; the stale `onclose` nulls the live socket.
- Fix: synchronous `connecting` flag before any await; `const sock = ws = new WebSocket(…)`; ignore events when `ws !== sock`; `if (ws === sock) ws = null` in onclose; one reconnect timer; `send(sock, …)`. Add a vm test that calls `connect()` twice and asserts one socket.
- Files: `X/control.js`, new `X/control.test.mjs`

### B2. Two Chrome profiles fight for the single server socket, one swap per second forever
- Severity: P1 — decision (D13)
- Refs: `S/plugins/chromectl/broker.ts:27,51`, `X/control.js:60`, `S/plugins/chromectl/pair.test.ts:167` (multi-profile pairing is supported)
- Evidence: live repro `sc_two.mjs`: `hello replaces previous`, `closed 4000`, repeat every second; commands time out about half the time.
- Fix: extension stops auto-reconnecting on 4000 and shows "Another browser is connected"; server either one socket per device id with tab-owner routing or a deterministic winner.

### B3. "Always ask" classifier is a short English keyword list; Enter-to-send, delete, submit, reply, share, book and confirm run unprompted on trusted sites
- Severity: P1 — decision (D14)
- Refs: `S/plugins/computer/password.ts:7-13`, `S/plugins/chromectl/policy.ts:45`, `S/plugins/chromectl/tool.ts:107-108`, `X/control.js:215-229`
- Evidence: `classify()` on a trusted site: `key` Enter on "Message #general" → not sensitive; click "Delete account", "Submit", "Confirm", "Book now", "Reply", "Share", "Withdraw funds", "Sign out", "Enviar" → `allowed:true`, no `sensitive`. False asks: "Sort order" → payment, "Post a job" → send. Contradicts "Never send as the owner on your own".
- Fix: Enter/Ctrl+Enter on textarea/contenteditable/role=textbox → `send`; classify the form's submit label for inputs; extend verbs and add languages. The owner picks the verb list and prompt frequency.

### B4. A click lands on whatever is on top, while the safety check and the Bot read a different element
- Severity: P1
- Refs: `X/control.js:182-187,215-225,320-326`, `S/plugins/chromectl/tool.ts:42-47`
- Evidence: live `sc_overlay.mjs`: "Subscribe newsletter" under a full-screen cookie overlay; `click ref 1` returns `Clicked.` and the handler never ran. A hostile page can stack a transparent "Buy now" over a harmless ref: `info` classifies the harmless one, the click triggers Buy (clickjacking bypass of the sensitive gate).
- Fix: `document.elementFromPoint(x,y)` after `scrollIntoView`; require `hit === el || el.contains(hit) || hit.contains(el)` else error "covered by <text>"; `info` classifies the hit element.
- Files: `X/control.js`, `S/plugins/chromectl/tool.ts`

### B5. No way to hand a login wall, captcha or 2FA to the owner when using their Chrome; the Bot loops or gives up silently
- Severity: P1 — decision (D15)
- Refs: `S/plugins/chromectl/tool.ts:85-91`, `S/plugins/chromectl/decisions-browser.ts:52`, `S/plugins/chromectl/ultrafast-browser.ts:56`, `S/plugins/computer/handoff.ts:6-28` (sandbox only), `S/plugins/vault/tools.ts:34-77`
- Evidence: no detector, no handoff action and no prompt rule for sign-in/captcha/2FA on the `chrome` tool or `browse` agents; an SSO redirect to another registrable domain closes the tab the owner would have needed.
- Fix: `chrome` action `handoff` (activate tab, notify + Inbox item, wait for Done/URL change with timeout); one-sentence rule in tool description, `browse` PROMPT and Ultrafast RULES; cheap detector; don't close the tab on an SSO redirect from a trusted origin.

### B6. `type` inserts at the caret and never replaces existing text
- Severity: P1
- Refs: `X/control.js:327-331,231-237`, `S/plugins/chromectl/ultrafast-browser.ts:181-183`, compare `S/plugins/vault/tools.ts:68-70`
- Evidence: live `sc_type.mjs`: input `value="old"`, `type NEW` → `"NEWold"`, again → `"NEWNEWold"`. Ultrafast's "fills a field that is empty or wrong" is exactly the broken case.
- Fix: select contents in `focusScript` unless `append:true`; echo the resulting value.
- Files: `X/control.js`, `S/plugins/chromectl/tool.ts`, `X/msg-guard.js`

### B7. `read_page` stops at 300 elements in DOM order; `find`, scroll and Ultrafast cannot reach the rest
- Severity: P1
- Refs: `X/control.js:178-207` (cap at 193), `S/plugins/chromectl/tool.ts:58-64` (`find` filters the truncated list), `S/plugins/chromectl/ultrafast-browser.ts:36-45`
- Evidence: live: 450 buttons → 303 lines, hint "scroll, or use find" is false; the list is not viewport-aware.
- Fix: page-side `find`; rank by viewport proximity; `viewport_only`/`offset`; "showing 300 of 450".
- Files: `X/control.js`, `S/plugins/chromectl/tool.ts`, `X/msg-guard.js`

### B8. A command in flight on a replaced socket hangs for the full timeout; no heartbeat; `ask()` has no timeout
- Severity: P2
- Refs: `S/plugins/chromectl/broker.ts:51-52,58-65,97`, `S/plugins/chromectl/fake-ext.ts:20` (closes synchronously, hides it), `X/control.js:66-73`
- Evidence: repro `browser/realws.test.ts` with real `ws`: command on socket A, B replaces A → settled `timeout` after 3001 ms of a 3000 ms timeout (30 s default, 70 s for `confirm`). No ping/pong, so a half-open socket after sleep stays `connected`.
- Fix: reject pending commands of the replaced socket with `not_connected`; ws ping every 20 s with a 10 s pong deadline; 10 s timeout in `ask()`; make FakeExt.close async.
- Files: `S/plugins/chromectl/broker.ts`, `S/plugins/chromectl/fake-ext.ts`, `X/control.js`

### B9. `navigate` with an explicit `tabId` can navigate any tab in Chrome, not just the Boathouse group
- Severity: P2
- Refs: `X/control.js:287-291,135-145`, `X/msg-guard.js:30`
- Evidence: live `sc_misc.mjs`: `navigate {url, tabId:<ungrouped tab>}` succeeded. Needs a guessed/leaked id, hence P2; violates the stated group invariant.
- Fix: resolve through `tabFor(a.tabId)`.
- Files: `X/control.js`

### B10. Password-field detection and `read_page` are blind to iframes and shadow DOM
- Severity: P2
- Refs: `X/control.js:154,191,215-229`, `S/plugins/chromectl/policy.ts:45`
- Evidence: live: framed and shadow-root password inputs are not listed; after a coordinate click `info` reports `isPassword:false`, so typing into them runs without asking on a trusted site.
- Fix: walk open shadow roots; per-frame scripts (`allFrames`) with frame-prefixed refs; cross-origin frames treated as password-sensitive.
- Files: `X/control.js`, `S/plugins/chromectl/tool.ts`, `S/plugins/chromectl/policy.ts`

### B11. `read_page` sends input values to the model, including card number and CVC
- Severity: P2
- Refs: `X/control.js:200`, compare `S/plugins/computer/pagemap.ts:8` (sandbox masks `password|cc-number|cc-csc|cc-exp|cc-name`)
- Evidence: live: `autocomplete=cc-number value="4111 1111 1111 1111"` → `[1] textbox "" value "4111 1111 1111 1111"`.
- Fix: same mask plus one-time-code/current-password/new-password and card/cvv/iban/ssn names; print `[hidden]`.
- Files: `X/control.js`

### B12. The MCP route ignores "halted", "Your Chrome" off, and the per-tool Block policy
- Severity: P2
- Refs: `S/plugins/chromectl/mcp.ts:17-33`, `S/toolpipeline.ts:99-101`, `S/plugins/registry.ts:138`
- Evidence: repro `browser/mcp-off.test.ts`: halted + `disabledPlugins:['chromectl']` → `callChrome(navigate)` returns the page title. The kill switch does not stop browser control from a Claude Code session.
- Fix: refuse at the top of `callChrome` when halted, plugin off, or policy `block`; tests for each.
- Files: `S/plugins/chromectl/mcp.ts`, `S/plugins/chromectl/chromectl.test.ts`

### B13. Chrome's own "Cancel" on the debugging infobar is ignored, and the debugger is never detached when idle
- Severity: P2
- Refs: `X/control.js:241-256,413,426`
- Fix: `canceled_by_user` → `setStopped(true)`; detach after ~10 s idle; rebuild `attached` from `debugger.getTargets()` on startup.
- Files: `X/control.js`

### B14. MV3 service-worker lifecycle: reconnect depends on the worker staying alive; session state lost on restart
- Severity: P2 (state persistence and message batched; `alarms` permission is decision D16)
- Refs: `X/control.js:8,60-61,430`, `X/manifest.json:7-14`
- Evidence: live `sc_sw.mjs`: after `stopAllWorkers`, no reconnect for 40 s until a tab navigated; meanwhile the server says "Ask the owner to install the Boathouse extension".
- Fix: persist `current` in `chrome.storage.session`; NOT_CONNECTED says "installed but not connected" when paired. Decision: `alarms` permission with a 30 s reconnect alarm.
- Files: `X/control.js`, `S/plugins/chromectl/broker.ts`

### B15. Bad or revoked control token: retries the same token every 30 s forever, never re-pairs; UI only says "Not connected"
- Severity: P2
- Refs: `X/control.js:34-43,60`, `X/panel-core.js:116-121`, `S/plugins/chromectl/broker.ts:49`
- Fix: on 4401 for a local server clear `token` and `pair()` once; store `lastClose` and show the reason in the panel.
- Files: `X/control.js`, `X/panel-core.js`, `X/sidepanel.js`

### B16. Silent or misleading results: error pages, PDFs, JS dialogs and `target=_blank` tabs
- Severity: P2
- Refs: `X/control.js:128-151,176,320-326`, `S/plugins/chromectl/tool.ts:65-71`
- Evidence: live: `navigate http://nonexistent.invalid/` returns success; a PDF tab returns empty text `ok`; a `_blank` click reports the old tab and the new tab is never site-checked; no `javascriptDialogOpening` handling so `alert`/`beforeunload` freeze commands until the 30 s timeout.
- Fix: detect error pages; PDF message; `tabs.onCreated` with `openerTabId` in the group → report, switch, site-check; enable `Page` domain and auto-dismiss dialogs; "still loading" after the cap.
- Files: `X/control.js`, `S/plugins/chromectl/tool.ts`

### B17. Ultrafast treats BLOCKED (login wall, error page) as "fall back to the slower loop", which keeps every observation
- Severity: P2
- Refs: `S/plugins/chromectl/ultrafast-browser.ts:56,160`, `S/plugins/chromectl/decisions-browser.ts:120-149`
- Fix: BLOCKED with a login/captcha reason returns `Blocked: <reason>`; `runBrowse` keeps full outputs only for the last 2 observations.
- Files: `S/plugins/chromectl/ultrafast-browser.ts`, `S/plugins/chromectl/decisions-browser.ts`, tests

### B18. Speed: fixed sleeps and polling dominate (click ~420–470 ms of which 400 ms is a sleep)
- Severity: P3
- Refs: `X/control.js:128-133,323,334,342`, `S/plugins/chromectl/tool.ts:40-46`

### B19. Browser UX papercuts: focus stealing, one shared "current" tab across Bots, "New tab" asks, duplicate group titles
- Severity: P3 — decision (D17)
- Refs: `X/control.js:8,107-111,139,188,305`, `S/plugins/chromectl/policy.ts:10,43`, `S/plugins/chromectl/broker.ts:89-103`

### B20. web_fetch: silent truncation at 20 000 chars, JS-only pages look empty, no escalation hint on 401/403/429
- Severity: P3
- Refs: `S/plugins/web/tools.ts:101-105,123`

### B21. Test coverage: fakes hide B1/B4/B6/B7/B8/B16; no behavioural tests for control.js; no extension/server version handshake
- Severity: P3
- Refs: `S/plugins/chromectl/fake-ext.ts:20-49`, `X/msg-guard.test.mjs:120`, `packages/desktop/src/main/extensionFolder.ts:10-12`
- Fix: promote the audit's `live_head.mjs` harness to `packages/desktop/e2e/pr/chrome-ext.spec.ts`; send `version` in hello.

---

## 6. Fix batches

Eight independent batches; file sets do not overlap. Items marked "decision" in sections 1–5 are excluded (see section 7). Each batch should port the named repro tests from `~/.claude/jobs/932019f9/tmp/` into the repo as its regression tests. The machine-readable form is `docs/research/audit-1101-batches.json`.

| # | Batch | Priority | Findings |
|---|---|---|---|
| 1 | `loop-turn-lifecycle` | P1 | L1, L2, L3, L4 (interruptAll/tasks part), L5 (loop part), L6, L7, L10, L11, L12, T2 (loop part), A2, A3, A4 |
| 2 | `provider-schema-errors` | P1 | T1, T5, T8, T12, L8, U18, L5 (openai.review signal) |
| 3 | `memory-recall-capture` | P1 | A5, A6, A7, A8 (labelling), A9, A16, T6 |
| 4 | `routines-triggers-budget` | P1 | A10, A11, A12, A13, A14 (outcomes only), A15 |
| 5 | `box-tools-handoff` | P2 | T2 (docker/web parts), T10, T11, A17 |
| 6 | `tool-input-merge-qa` | P2 | T3, A19 |
| 7 | `ux-states` | P1 | U1 (nav), U3, U4, U5, U6, U8, U9 (feedback + doc) |
| 8 | `chrome-extension-control` | P0 | B1, B4, B6, B7, B8, B9, B10, B11, B12, B13, B14 (non-manifest), B15, B16, B17 |

Suggested order: 8 and 1 first (the P0 and the loop), then 2/3/4 in parallel (disjoint files), then 5/6/7.

---

## 7. Decisions for Nate (not batched)

These either need a product call or would change a safety or permission check.

- **D1 (L4)** Should "Stop all" terminate live Claude Code sessions and refuse new ones while halted? They are resumable, but it ends in-progress coding work. Recommendation: yes, via a generic `onHalt` plugin hook.
- **D2 (L9)** Default history trimming/folding for OpenAI, Fireworks and local models (drops older conversation from what the model sees; transcript unchanged). Recommendation: enable ctxtree-style folding by default for providers without server compaction.
- **D3 (L1/T4 scope)** Batch 1 keeps the effect dedupe for `hard`/outbound tools and for crash-resume, and drops it for reversible write tools (shell, computer) during a live run. Confirm that scope; the tested no-double-send guarantee is preserved.
- **D4 (T9)** Let `host_shell` return when the shell exits even if a backgrounded child is still running. Today the child is always killed; the change leaves owner-started background processes alive on the Mac.
- **D5 (U1)** Show a one-line "Ran X · Undo" row for hands-off actions outside Dev mode. Adds visibility, loosens nothing; it is a plain-mode scope call.
- **D6 (U2)** Shift+Tab reaches "Skip permissions" without the confirm dialog. Either confirm on the keyboard path too, skip over `skip` in the cycle, or drop plain Shift+Tab. Recommendation: confirm on the keyboard path and keep Mod+Shift+M.
- **D7 (U7, U13)** Palette: text-3 on selected rows and status badges on surface-2 under 4.5:1 in several themes; form-control borders under 3:1 everywhere but high-contrast. Design call on tokens vs the hairline look.
- **D8 (U9)** Let the phone change the autonomy level (reading is fine; raising autonomy from the phone is a trust decision).
- **D9 (A8)** Gate `memory_note` on tainted turns (a Bot that read a web page could persist an instruction into its own memory). Labelling tainted lines is batched; gating changes autonomy behaviour.
- **D10 (A14)** Route all cron routines through the quiet isolated runner (changes what shows in chat). Batch 4 switches outcomes only.
- **D11 (A18)** Handoff push sends a screenshot to ntfy for login/2fa/captcha/help. Recommendation: text-only by default.
- **D12 (A22a)** `codex_run` accepts any absolute repo path (gated only by host_shell approval); `claude_code_start` is limited to owner-approved repos. Align Codex with `matchRepo`?
- **D13 (B2)** Multiple Chrome profiles: one active browser (loser shows "Another browser is connected") or per-profile routing.
- **D14 (B3)** Browser "always ask" verb list and Enter-to-send: tightening that adds approval prompts on trusted sites. Pick the verb list and whether Enter in a composer always asks.
- **D15 (B5)** Owner-Chrome handoff flow for sign-in/captcha/2FA: new owner-facing notifications and tab focus.
- **D16 (B14)** Add the `alarms` permission to the extension manifest for a reconnect alarm after service-worker suspension.
- **D17 (B19)** Browser focus behaviour (tabs created `active:true`) and multi-Bot tab ownership.

Carried over from earlier QA, still open: parallel Claude Code approval glow (QA-1028), crew-thread owner bubble tint (QA-1028), fresh-install autonomy display (qa-1025).

---

## 8. Verified OK (spot list)

- Loop: stuck ladder (note 2 / block 3 / halt 5, per-tool caps 40/60), nudges bounded by persistence, `maxRounds` with `tool_choice:none` on the last round, steer take/unsteer on every path, tool_use/tool_result pairing on stuck/denial/cutoff/lastRound paths, provider retry (4 attempts, jittered 0.5–8 s, Retry-After ≤30 s, no retry on quota/auth/context), 90 s stream watchdogs, idempotent task finish, crew floor caps, scheduler tick unref'd, approval TTLs.
- Tooling: `closeCall` 20k cap + redaction, invalid JSON args answered not executed, spill/`output_read` paging, files plugin path safety (abs/`..`/symlink/FIFO rejected at every component), tmp+rename writes, 30-day trash, daemon realpath scoping + deny list + 100 MiB cap + group kill, box private-path guards, SSRF pinning in web_fetch/vault_http, MCP https-only + hash pinning + 60 s timeout + untrusted wrapping, code-mode Deno sandbox, image limits.
- Agentic: planDag cycle/parallel/retry within a turn, plan-mode `readOnly` enforced at snapshot and call time, shared-memory writes require a clean owner turn, retrieval degrades to FTS without an embedder, croner wall-clock re-check, webhook constant-time compare + rate limits, Gmail trigger filters and cursor re-read on transient errors, invite once per owner message, Claude Code repo allow-list / serial merge queue / no force-push.
- UX: Modal focus trap + stack, palette dialog semantics, all icon buttons labelled, `:focus-visible` everywhere, bare token contrast passes on all 11 themes (full table below), composer send guards and restore, approval card busy state, select-not-type rule honoured.
- Browser: hello/pair/upgrade-origin/8 MB cap, registrable-domain allowlist and PSL handling, redirect-to-untrusted closes the tab, `vault_fill` sandbox-only, msg-guard allowlist, 403/429/revoke handling, MCP schema equals the `chrome` ToolDef and sits behind ownerOnly.

### UX appendix: bare-token contrast (ratio vs bg / surface / surface-2 / hover; all ≥ 4.5)

| theme | text | text2 | text3 | accent | ok | warn | bad | info |
|---|---|---|---|---|---|---|---|---|
| dark | 16.25/15.22/14.15/13.49 | 9.63/9.02/8.38/7.99 | 6.13/5.74/5.34/5.09 | 6.66/6.23/5.79/5.52 | 8.66/8.11/7.53/7.18 | 9.20/8.62/8.01/7.63 | 6.67/6.25/5.81/5.54 | 7.82/7.32/6.81/6.49 |
| light | 17.77/16.56/15.58/15.04 | 9.06/8.44/7.94/7.67 | 5.59/5.21/4.90/4.73 | 6.34/5.91/5.56/5.37 | 5.57/5.19/4.88/4.71 | 5.52/5.15/4.84/4.67 | 5.64/5.26/4.95/4.78 | 5.90/5.50/5.18/5.00 |
| cream | 14.49/13.39/12.35/11.79 | 8.21/7.58/6.99/6.68 | 5.89/5.44/5.02/4.80 | 5.71/5.28/4.87/4.65 | 5.62/5.20/4.79/4.58 | 5.58/5.15/4.75/4.54 | 6.06/5.60/5.17/4.94 | 6.17/5.71/5.26/5.03 |
| midnight | 17.80/16.77/15.73/15.16 | 10.55/9.94/9.32/8.99 | 6.72/6.33/5.94/5.72 | 7.29/6.87/6.44/6.21 | 9.48/8.93/8.38/8.08 | 10.07/9.49/8.90/8.58 | 7.31/6.88/6.46/6.22 | 8.56/8.07/7.57/7.30 |
| solarized-light | 12.05/10.61/9.75/9.38 | 7.74/6.82/6.26/6.03 | 5.92/5.21/4.79/4.61 | 6.04/5.32/4.89/4.70 | 5.84/5.14/4.72/4.54 | 5.85/5.15/4.73/4.55 | 6.02/5.30/4.87/4.68 | 5.87/5.16/4.75/4.57 |
| solarized-dark | 12.25/10.61/9.07/8.09 | 8.39/7.27/6.21/5.54 | 6.86/5.94/5.08/4.53 | 6.86/5.94/5.08/4.53 | 6.86/5.94/5.08/4.53 | 6.83/5.91/5.05/4.51 | 6.82/5.91/5.05/4.51 | 6.86/5.94/5.08/4.53 |
| nord | 10.84/8.73/7.49/6.91 | 9.25/7.45/6.39/5.90 | 7.18/5.79/4.96/4.58 | 7.53/6.06/5.20/4.80 | 7.58/6.11/5.24/4.84 | 8.00/6.44/5.52/5.10 | 7.52/6.06/5.19/4.80 | 7.52/6.06/5.20/4.80 |
| rose-pine | 13.39/12.50/11.51/11.20 | 9.93/9.27/8.53/8.30 | 6.46/6.03/5.55/5.40 | 8.43/7.88/7.25/7.05 | 10.37/9.68/8.91/8.67 | 10.77/10.06/9.26/9.01 | 6.07/5.67/5.22/5.08 | 10.37/9.68/8.91/8.67 |
| catppuccin-mocha | 11.34/10.38/9.42/9.04 | 9.26/8.48/7.69/7.38 | 5.81/5.32/4.83/4.63 | 8.07/7.39/6.71/6.44 | 11.03/10.10/9.16/8.79 | 12.91/11.82/10.72/10.29 | 7.08/6.49/5.88/5.65 | 7.79/7.13/6.47/6.21 |
| catppuccin-latte | 7.06/6.57/6.04/5.59 | 6.80/6.32/5.81/5.39 | 5.70/5.30/4.87/4.52 | 5.69/5.29/4.87/4.51 | 5.71/5.31/4.88/4.52 | 5.72/5.32/4.89/4.53 | 5.71/5.31/4.88/4.52 | 5.71/5.31/4.88/4.52 |
| high-contrast | 21.00/19.80/18.42/17.40 | 21.00/19.80/18.42/17.40 | 15.91/15.00/13.96/13.18 | 14.88/14.02/13.05/12.33 | 15.87/14.96/13.92/13.15 | 14.88/14.02/13.05/12.33 | 7.57/7.13/6.64/6.27 | 11.16/10.52/9.79/9.25 |

Failing pairs the guard does not cover (U4, U7, U13): `#fff` on `--bad` (dark 2.87, midnight 2.87, rose-pine 2.91, high-contrast 2.78, mocha 2.32, solarized-dark 2.20, nord 1.66); `text3` on accent-soft over surface-2 under 4.5 in 8/11 themes (mocha 3.63, nord 3.79, solarized-dark 3.93); status text on its own tint over hover (solarized-dark 3.60, nord 3.70, latte 3.85, solarized-light 4.00, cream 4.02, light 4.12); `border-strong` vs surface 1.49–2.00 (high-contrast 5.89).
