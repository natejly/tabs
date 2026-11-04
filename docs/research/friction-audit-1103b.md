# Friction audit 2, 2026-11-03 (evening)

**Build tested:** `origin/build` a31fc1c9.

**Method:**
- A headless Claude Sonnet driver ran 12 owner tasks against an isolated server (temp data root, port 4871, fake model provider, no daemon). It could only reach that server, through a wrapper with the URL hard-coded.
- Two scripted passes followed, because the first driver run had gaps: Auto mode was on, so no card ever appeared; some fake tool inputs had the wrong shape; and its upload wrapper could not send form fields.
- Read-only review of the live logs and DB under `~/.grokbot-clone`, opened with `?mode=ro`.

**Excluded, handled elsewhere:** avatar (#500), calendar overlap dedupe, the three approved tightenings, late routine summary, the sleep check.

**Caveat on latency:** the machine's load average was 45-60 during every run, so timings are upper bounds. Nothing below ranks on latency alone.

## Ranked findings

"Safety" means the fix would change an approval, autonomy, a Skip floor, taint, sends-always-ask, Stop all, or trustedDomains.

| # | Finding | Safety | Plan |
|---|---|---|---|
| 1 | Routines paused by Stop all stay off, and nothing reminds the owner | Reminder: no. Auto-resume: **yes** | fix the reminder, decision on the rest |
| 2 | A bad-input tool error tells the model to switch tools | no | fix |
| 3 | `tool_search` loads unrelated tools when asked for an exact name | no | fix |
| 4 | "Mac not connected" text gives three conflicting fixes | no | fix |
| 5 | Stop all's `deniedApprovals` reads 0 with a card pending | **touches the Stop all audit** | decision |
| 6 | A Bot created during a halt loses its setup turn | **touches halt** | decision |
| 7 | Stop drops queued messages with no sign in the chat | no | later |
| 8 | `drive_search` rejects `account: "all"` | no | later |
| 9 | Zero-byte text files upload without a warning | no | later |
| 10 | Tiny PDFs take 0.7-0.9 s to upload | no | later, measure first |

### 1. Routines paused by Stop all stay off, with no reminder (live now)
- **Evidence, live:**
  - The audit log shows `stop-all` and `resume` at 15:36 ET on 11-03, with `resumedHaltPaused: 0`.
  - The owner's only routine, "Refresh assignment dashboard daily", is `state: paused`, `pausedBy: halt`. It will not run tomorrow unless someone resumes it.
- **Evidence, isolated:** after `POST /api/resume`, all three test routines stayed `paused`/`halt`, with `nextRunAt: null`.
- **Cause:** this is intended (E29). Resume offers a one-time desktop dialog, "Resume N routines paused by Stop all?". If the owner dismisses it, or resumes from anywhere else, nothing mentions the routines again.
- **Fix:** a health finding, "N routines still paused by Stop all", in the daily check's inbox item. It only reads state and resumes nothing.
- **Safety:** none for the reminder. Resuming routines automatically would weaken Stop all, so that is a decision, not a fix.

### 2. A bad-input tool error tells the model to switch tools
- **Evidence, isolated:** `file_search` without `q` returned `Invalid input for file_search: missing required 'q'`, then a note saying "Try an alternative: your own computer (box_*); the browser (computer tool); a skill or more tools; a worker (task), or a coding CLI". `ask_owner` got the same note.
- **Evidence, live:** `"description" must be a string` on `task`, plus 9 `old not found` errors on `file_edit` and `canvas_edit` carrying the same advice.
- **Impact:** the right move is to fix the argument and call again. The note points at a browser or a coding CLI instead, which wastes rounds and can start much heavier work.
- **Also:** `errorNudge` appends a period after reasons that already end in one, giving "…The box cannot start.." and "…Compress it further..". This reaches the model and the transcript.
- **Fix:** when the reason is an input error, the note says to fix the input and call again. Strip the trailing period before adding one. The failure counts and the "Too many failures" stop don't change.
- **Safety:** none. This is advice text only.

### 3. `tool_search` loads unrelated tools when asked for an exact name
- **Evidence, live, 37 searches in 5 days:**
  - `+claude_code_resume` returned `Loaded 1 tool: file_create`. The named tool was already loaded, so it was not in the search set, and "code" matched "source code" in `file_create`'s description.
  - `routine_report` was searched for on 11-01, 11-02 and 11-03 by the daily routine's worker: `No tools matched`, then `+routine_report +ambition_plan gmail_read` loaded 5 tools.
  - The routine's own prompt names `routine_report`, the parent passes that on, and a worker never has the tool.
- **Impact:** extra rounds, and unrelated tools stay on the tool list for the rest of the session, which raises prompt size. A worker can also spend steps hunting for a report tool it can't get.
- **Fix:** tokens that look like tool names (`snake_case`, with or without `+`) are matched exactly first.
  - Already available: say so and load nothing.
  - Unknown and no other words in the query: say that tool isn't available here, and that a worker's final message goes back to its parent.
  - Ordinary phrases keep the BM25 search.
- **Safety:** none. Loading a tool doesn't change its gate.

### 4. "Mac not connected" text gives three conflicting fixes
- **Evidence, isolated:** "host_shell is unavailable right now: Your computer needs connecting: Owner's computer is not ready: Not available on this platform: no computer of that kind is paired. Open the Boathouse desktop app on it. Choose or fix a provider in Settings > Plugins. The owner can connect it here: boathouse://connect/mac."
- **Cause:** `plugins/registry.ts` wraps a slot hint in "X is not ready: …" and always adds "Choose or fix a provider". `slots.ts` adds "Not available on this platform". When nothing is paired there is no provider to choose.
- **Fix:** an agent-side slot with nothing paired reads "no computer of that kind is paired. Open the Boathouse desktop app on it", with no provider advice.
- **Safety:** none. Text only.

### 5. Stop all's `deniedApprovals` reads 0 with a card pending
- **Evidence, isolated:** a pending `routine_create` card, then `POST /api/stop-all` returned `deniedApprovals: 0`. The card was denied correctly and the list emptied. `interruptAll` settles the card before `denyAll` counts, so the `kill_switch` audit entry undercounts. Also seen in the previous audit.
- **Fix:** count pending cards before interrupting. Stop all still works; only the record is wrong.
- **Safety:** it edits the Stop all route, so it is a decision.

### 6. A Bot created during a halt loses its setup turn
- **Evidence, isolated:** `POST /api/agents` returned 201 while halted. The log then shows `[botid] role failed: Boathouse is stopped` and a loud `turn` error. Nothing re-runs setup after Resume.
- **Safety:** either fix changes what a halt allows, so it is a decision. Rare.

### 7. Stop drops queued messages with no sign in the chat
- **Evidence, isolated:** two messages queued during a stream, then `POST /api/interrupt`. Both stay in the transcript as `user_message` with no reply and no notice. Dropping them is intended (L6).
- **Fix later:** a notice such as "2 queued messages were not sent".

### 8. `drive_search` rejects `account: "all"`
- **Evidence, live:** 2 errors, `Unknown account "all"`, and the model recovered. Three other read tools accept `all`.

### 9. Zero-byte text files upload without a warning
- **Evidence, isolated:** `empty.txt` returned 200 with `size: 0`. The model would read nothing and has no hint why.

### 10. Tiny PDFs take 0.7-0.9 s to upload
- **Evidence, isolated:** a 565-byte PDF took 0.70-0.90 s, a PNG 5-23 ms, at a load average of about 49. Not measured on an idle machine.

## What worked

- **Cards:** a wrong `actionHash` returned 409 "This card is out of date". Deny recorded `status: denied` and created no routine. A second resolve returned 404 "No pending approval with that id".
- **Cancel all:** the worker was cancelled in under 0.6 s, and the model was told not to restart it.
- **Stop all:** the card was denied, sends returned 409 "Boathouse is stopped. Resume in Settings.", and a message right after Resume worked.
- **Uploads:** a corrupt PDF, a password-protected PDF and an unsupported type each returned a clear 400. A 30 MB PDF and a file name with spaces and an emoji both worked.
- **PDF reads:** `attachment_read` by query and by page image both worked. `export_pdf` and a legacy-shape `file_edit` both worked.
- **Bad input:** no 500s from any bad request.
- **Chrome and Google, not connected:** the errors name the fix and do not stick after a retry.

## Driver claims I checked and dropped

| Claim | Result |
|---|---|
| Attachments always return 404 | The wrapper could not send the `agentId` form field. Uploads work. |
| `web_search` and `web_fetch` are "Unknown tool" | Not offered under the fake provider. `web_fetch` ran in the live audit log. |
| Sending during a stream blocks for 1.7 s | Not reproduced: 4-5 ms, `mode: queued`. |
| Run-now leaves no trace | The run writes a `routine_event`; the fake model's reply is what took about 5 s. |
| Duplicate routines | Only the fake model repeating a call. The live DB has no duplicates. |

## Not covered

- **Real Chrome:** the real extension was not loaded, because it falls back to port 4000. Only the not-connected path was tested.
- **Real Google:** there was no account, so the sends-always-ask floor was not run end to end. The approval table golden test covers it.
- **Real model behavior:** the fake provider doesn't show how a real model reacts to the new notes.
- **Desktop UI:** the server was tested over HTTP, so the Resume dialog was read in code, not seen on screen.
