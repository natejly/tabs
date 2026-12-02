# Friction audit, 2026-11-03

**Window:** logs and DB from 2026-10-25 to 2026-11-03 13:40 ET, with most weight on 10-29 to 11-03. 11-02 and 11-03 were light: 9 root turns and 45 audited tool calls.

**Sources (all read-only):**
- `~/.grokbot-clone/logs/`: `errors.jsonl`, `server.log`, `daemon.log` and `loop*.jsonl`.
- `audit.jsonl` and `local-exec-audit.jsonl`.
- `server.db`, opened with `?mode=ro`.
- Claude Code sessions under `~/.claude/projects`.
- 101 past harness runs in `/tmp/fq-*`.
- QA and design docs, checked against `origin/build` 92d6637b.

**Excluded:** these are known and handled elsewhere: the Chrome card storm, read-only shell probes, the PDF tool, stream logging, TTFT and StreamStall, Fireworks triage, cancel all / worker stop, `autonomy.test.ts`, the memory 280-byte limit, model self-ID, and the brief leading with an event that already started.

## Baseline numbers

- **Model calls:** 2,430 (10-25 to 11-03). 0.4% were retried and 0.2% failed terminally.
- **Turn length:** root turns took 18 s at p50, 137 s at p95 and 1,164 s at most. They used 2 rounds at p50 and 7 at p95.
- **Tool errors:** about 8.5% of tool results (132 error entries in `server.db`).
- **Approval cards:** 113 cards from 10-29 to 11-03. 91 were approved, 1 denied, 5 skipped and 16 expired. Of the 16 expired cards, 10 were in unattended 08:00 routine runs.
- **Model TTFT for user turns:** `gpt-6.1-sol` on the plan took 5.1 s at p50 and 21 s at p95. With an API key it took 2.9 s and 10.5 s.
- **Daemon:** 168 `exiting: unsupervised` events overall, 49 of them in the last 3 days.

## Ranked findings

The ranking weighs how often each one happens against how much it hurts. "Safety" means the fix would change an approval, autonomy, a Skip floor, taint, sends-always-ask, Stop all, or trustedDomains.

| # | Finding | Safety | Plan |
|---|---|---|---|
| 1 | `file_edit` / `canvas_edit` op shape is undocumented | no | fix |
| 2 | Daemon exits "unsupervised" after Mac sleep | no (liveness only) | fix |
| 3 | Routine worker results lost: `No such agent rt:…` | no | fix |
| 4 | Stale checkpoint plan resumes inside routine runs | no | fix |
| 5 | Plan-mode retry repeats errors that can't succeed | no | fix |
| 6 | Google account set to Off is treated as a transient failure | no | fix |
| 7 | Unattended routine runs wait 10 min per ask, then ask again | **yes (tightening)** | decision |
| 8 | Every `server.log` line is written twice | no | fix |
| 9 | Quiet-hours digest test fails 13:00–14:59 UTC | no (test) | fix |
| 10 | `memory_note` rejects for length only after slow work | no | later |
| 11 | Approval card text leaks `_allowed=false` and reads as a block | copy on a card | decision |
| 12 | Shift+Tab in the composer cycles into the Skip dialog | **touches Skip entry** | decision |
| 13 | Slow fixed waits in tests and file-level timeouts | no (test) | later |
| 14 | Small UI papercuts (side panel markdown, sub-12px type, badge, label wording) | no | later |

### 1. `file_edit` / `canvas_edit` calls fail on the op shape (about 20 failures, one 10 KB edit lost)
- **Evidence:**
  - `audit.jsonl` has 12 `unknown op "undefined"` errors and 8 or more `old not found`.
  - On 10-29 from 21:23 to 21:52 the model tried `{text}`, `{replace_all:{text}}`, `{str_replace:{old,new}}` and `{old,new}`. It then said "file_edit keeps failing; falling back to recreating the file".
  - The same thing happened on canvas_edit on 10-22 and 10-28.
- **Impact:** wasted rounds. The model also rewrites whole files, which loses version diffs, and on 10-29 it lost a deck-generator edit.
- **Cause:**
  - `plugins/files/tools.ts` and `plugins/canvas/tools.ts` declare `ops` items as a bare `object`.
  - The descriptions say `str_replace {old,new}` and never show the `op` key.
  - `plugins/versioned.ts:67` reports `unknown op "undefined"`, which doesn't name the missing key.
- **Fix:**
  - Give `ops` an item schema with an `op` enum.
  - Normalize the common wrong shapes: `type` in place of `op`, `{old,new}`, `{text}`, and a nested `{str_replace:{…}}`.
  - Make the error text show the expected shape.

### 2. The local daemon exits after every Mac sleep (168 times, 26 on 11-02 alone)
- **Evidence:**
  - Each exit is followed by a respawn, a credential re-mint and a reconnect.
  - Over 11-01 to 11-03 there were 39 `disconnected` and 14 `poll failed` events.
  - On 11-02 the exit at 13:18:08.196 came 50 ms before a routine StreamStall, so it lines up with a wake.
- **Impact:** after each wake, Mac shell, Mac files and iMessage calls fail or wait until the daemon reconnects.
- **Cause:**
  - `daemon/src/state.ts` exits when the supervisor heartbeat file is more than 90 s old.
  - Electron main writes that file every 30 s.
  - After sleep, both timers resume together, and the daemon's 10 s check can run first and see a heartbeat that is hours old.
- **Fix:**
  - When the daemon's own check tick arrives much later than scheduled (it was suspended), skip that one check so Electron can write the heartbeat.
  - Electron also writes the heartbeat on `powerMonitor` `resume`.
  - An orphaned daemon still exits on the next tick, and the `inflight === 0` guard is unchanged.

### 3. Routine worker results are lost: `No such agent rt:<routine>` (11-03 08:01)
- **Evidence:**
  - At 08:00:23 the dashboard routine's parent turn ended "quiet".
  - Its worker updated the board to v7 and finished at 08:01:56.
  - `errors.jsonl` then logged a loud `wake: No such agent` (botId `rt:dd4b2a60…`), and the inbox got "Background job result not delivered".
- **Impact:** the board changed, but the owner got no summary and saw an error item instead.
- **Cause:** routine runs use an ephemeral `rt:<id>` agent (`loop.ts`). `tasks.ts` sends the finished result back to it with `sendPrompt`, which throws once the run is gone.
- **Fix:** when the target is an ended `rt:` run, deliver the result to the routine's owning Bot as a quiet routine report, or drop it without a loud error. This adds no new turn.

### 4. A stale plan from earlier chat work resumes inside the daily routine (10-30, 10-31)
- **Evidence:**
  - At 08:00:15 on 10-30 and 10-31, the dashboard routine's turn ran `todo_write` with leftover deck-rebuild todos.
  - It then called `claude_code_start`. That card was taint-forced and expired after 600 s, both days.
- **Impact:** a daily read-only refresh tries to rebuild last week's deck, and it leaves a dead outbound card each morning.
- **Cause:** checkpoint resume in `loop.ts` matches on `sessionId` with `nextStep(todos)`, and routine turns share the owner's session.
- **Fix:** don't resume a chat checkpoint plan in a turn whose source is `routine`. Note that #3 and #4 are in the same area.

### 5. Plan-mode retry repeats errors that can't succeed (23 of 132 tool errors)
- **Evidence:** these outputs ended with "Retried once":
  - `allows Off for Calendar`
  - `Unknown account "all"`
  - `Too long: N bytes`
  - `The session is already running` (5 times)
  - `Google sign-in expired`
- **Impact:** each one costs a duplicate Google or LLM call plus a retry delay. memory_note repeated its 8–18 s decide work.
- **Cause:** `loop.ts` retries any thrown error once for planned steps.
- **Fix:** retry only errors that look transient: network errors, timeouts, 429 and 5xx. The retry happens after the gate, so approvals don't change.

### 6. A Google service set to Off for one account counts as a transient failure
- **Evidence:**
  - The Yale account has Calendar set to Off.
  - `calendar_events` failed with `allows Off for Calendar` on 10-26 and 11-02. Both times the 08:00 dashboard routine was asking for both accounts.
  - Proactive and briefings re-log it after every restart: about 40 lines since 10-25, with gtasks hitting the same check.
- **Impact:** the board may be missing school calendar items, and the logs are noisy.
- **Cause:** `plugins/google/client.ts` throws for Off. `proactive/sweep.ts` and `briefings/briefings.ts` treat the throw as a failure.
- **Fix:** have the background sources skip accounts whose permission for that service is below Read, without logging an error. The per-account permission check itself is unchanged.

### 7. Unattended routine runs wait 10 min per approval, then ask for the same thing again (safety, decision)
- **Evidence:**
  - Over 10-30, 10-31 and 11-01 the dashboard routine's `browse` ran for about 30 min (1.81–1.85 M ms). Its 600 s cards for Canvas, Gmail and Calendar expired one after another.
  - `claude_code_start` expired at exactly 600 s on 10-30 and 10-31 with the same prompt.
  - In `plugins/chromectl/decisions-browser.ts`, a denial inside the `browse` loop only fails that batch. The `loop.ts` "first denial stops unattended runs" rule never sees it.
- **Why it's a decision:** stopping the run, or auto-denying the remaining asks after one expiry, is a new tightening of the approval flow. See `decisions.md`.

### 8. Every `server.log` line is written twice
- **Evidence:** 264 adjacent duplicate pairs among 732 lines.
- **Cause:**
  - `server/src/log.ts` writes to stderr and also appends to `logs/server.log`.
  - Desktop main pipes the child's stderr into the same file, in both the packaged and dev paths.
- **Fix:** desktop sets an env flag when it redirects stderr to that file, and `log.ts` skips its own append when the flag is set.

### 9. Quiet-hours digest test depends on the time of day
- **Evidence:** `routine-messages.test.ts` "two held work reports make exactly one digest entry" failed in 5 of 101 harness runs. All 5 ran between 13:00 and 14:59 UTC.
- **Cause:** `proactiveExtras()` uses the real clock to decide whether a report is held. The test hardcodes active hours of 12:00–14:00 UTC.
- **Fix:** derive the window from the real `now` (or fake the clock for the whole test).

### 10. `memory_note` length check runs after the slow decide step
- **Evidence:** rejected notes took 7.8–18.7 s each (one took 91.6 s) before returning "Too long".
- **Fix:** check the length first in `rememberLine`.
- **Status:** left for later. It sits next to the excluded 280-byte item and the memory plugin area.

### 11. Approval card intent text reads as a block (decision)
- **Evidence:**
  - Cards for plain navigations said "Tries to open Yale's Canvas, but it's blocked as not allowed".
  - The stored rule label printed `_site="google.com", _allowed=false`.
- **Status:** this is copy on the Chrome approval card, so it's out of scope here (the Chrome cards are excluded). Logged for Nate.

### 12. Shift+Tab in the composer cycles modes into the Skip dialog (decision)
- **Evidence:** `lib/commands.ts` `isModeCycleKey` is wired in `Composer.tsx`. This was design-QA D2 (P1).
- **Problem:** it breaks reverse focus navigation, and a second press opens "Skip permissions?".
- **Status:** it changes how Skip is reached, so it's logged for Nate.

### 13. Test-suite slow paths
- **Slow tests:**
  - `triggers.test.ts` "unattended approval: the card is in the Bot's real chat" takes 30.2 s every run. That is likely the bridge `PICKUP_MS` wait.
  - The `ctxindex` eval takes 22–28 s.
- **Timeouts:** in 5 runs, 9–37 files were cancelled at the 120 s file timeout, and the whole run took 1,000–1,650 s.
- **Fix later:** make the bridge pickup timeout settable in tests. Run harness jobs one at a time.

### 14. UI papercuts, still present on `origin/build`
- **Side panel:** markdown headings use fixed px sizes, and links use `color: inherit` (`sidepanel.css`). Design QA D14.
- **Small type:** five rules are below 12 px: `.rail-badge`, `.folder-more`, `.rail-label`, `.rail-head` and `.file-thumb-tag`. Design QA D18.
- **Attention badge:** the shape and color differ across desktop, the side panel and iOS. Design QA D13.
- **Pending label:** "Waiting for you" and "Needs your OK" are both used.

## Repackage notes

Some DB evidence comes from older builds, and current source already fixes it:
- The Claude Code "stalled" message firing while the session waited on an approval.
- The `already running` resume with no steer hint.
- The owner-facing `denials_stop` wording in routines.
- The worker `["*"]` tools message.

These should go away with the current build. They are not counted above.
