# Tabs audit: routines, schedules, triggers, jobs, notifications, restart recovery

Checkout: `/Users/natejly/Desktop/personal-agent/wt-graph` (detached at origin/build fcaede318). Paths below are relative to that checkout.

Method: code reading only. No tests, builds or app runs (the job rules forbid them), so nothing here was reproduced by running it. croner 9.1.0's scheduling was read from its dist file. The five open PRs (#1512, #1513, #1517, #1518, #1519) do not touch any file named below (only #1512 changes one unrelated line of `main.ts`), so none of these findings is fixed by them.

Severity: critical / high / medium / low as defined in the task. Confidence is how sure I am that the code behaves as described.

## Findings

### automation-jobs-01 (high, bug, confidence high) Routine and outcome tools use the hidden run scope as the Bot id
- File: `packages/server/src/tools/routines.ts:61` (also 60, 87, 119, 139, 152; `packages/server/src/plugins/routines/outcomes.ts:34,52,69`)
- Every routine tool reads `c.t.tAgentId`. Inside a routine run that is `rt:<routineId>` (`loop.ts:1018`), inside a heartbeat it is `hb:<agentId>` (`heartbeat.ts:147`).
- Scenario: an outcome routine fires. Its prompt (`outcomes.ts:15`) tells the Bot to tighten the check with `outcome_update`; the tool looks up outcomes for `rt:<id>` and answers "No such outcome". A routine that calls `routine_create` (for example "every Monday, set this week's reminders") passes the approval card, returns "Created routine", and stores a routine owned by `rt:<id>`: `Scheduler.fire` and `Triggers.admit` drop it because no such agent exists, so it never fires and the Bot's list never shows it. `routine_list` in a routine run or a heartbeat (it is in `HEARTBEAT_TOOLS`) always says "No routines.". The 50-routine cap is counted against the scope, so it never applies.
- Why untested: every test builds the tool context with `tAgentId: agent.id` (`routine-messages.test.ts:60`, `plugins/routines/outcomes.test.ts:10`); none runs these tools through `runIsolated`.
- Fix: one helper, used by all of these tools, that returns `c.t.agent.id` when `tAgentId` starts with `rt:` or `hb:` and `tAgentId` otherwise (crew threads keep theirs).

### automation-jobs-02 (high, security, confidence high) `watch_create` with kind `schedule` makes a cron routine without the routine approval surface
- File: `packages/server/src/plugins/watches/tools.ts:10` (routine created at `plugins/watches/engine.ts:143`)
- `routine_create` carries `surface: 'automation_write'`, the pointer-prompt guard and the 50-routine cap. `watch_create` has no surface and no `write` flag, and its `schedule` kind calls `ctx.scheduler.create` with a Bot-written prompt and cron.
- Scenario: the owner sets Routines to "ask every time". A Bot with the Watches app on calls `watch_create {kind:"schedule", cron:"*/15 * * * *", prompt:"..."}` in an untainted turn. No card is raised and an unattended routine now runs every 15 minutes. (Watches is off by default; a tainted turn still gates.)
- Why untested: `watches.test.ts:232` only checks that a schedule watch is a routine and that deleting the watch deletes it.
- Fix: give `watch_create` a surface function that returns `automation_write` when `kind === 'schedule'`, or refuse that kind from the tool and point the Bot at `routine_create`.

### automation-jobs-03 (high, bug, confidence high) After Stop all, or five failed wakes, a Bot's watches never wake it again and the changes are dropped
- File: `packages/server/src/plugins/watches/engine.ts:186` (with `http.ts:312`, `plugins/health/check.ts:74`, `packages/desktop/src/renderer/src/context.tsx:397`)
- Each Bot has one hidden internal "Watch event" routine. `ensureWakeRoutine` returns it without looking at its state.
- Scenario A: the owner presses Stop all. `http.ts:312` pauses every routine, internal ones included. On Resume the desktop counts halt-paused routines from `/api/routines`, which hides internal ones; with no other routines the count is 0, so `resumeHaltPaused` is never sent, and declining the prompt has the same result. The health finding also filters `!r.internal`. The wake routine stays paused with no control anywhere to resume it.
- Scenario B: five wake runs fail in a row (provider outage) and `triggers.ts:429` pauses it.
- Result in both: `ctx.triggers.fire` matches no active routine, `wake` logs "watches are off for this Bot" (wrong reason), and `checkWatch` (`engine.ts:243`) still advances the baseline, so every later change is lost for good.
- Why untested: watch tests use a fresh routine or a stubbed `wakeFn`; no test pauses the internal routine.
- Fix: in `ensureWakeRoutine`, when the hit is paused and Stop all is off, call `ctx.scheduler.update(hit.id, { paused: false })`; and return the old baseline instead of `advance()` when the wake was not accepted.

### automation-jobs-04 (medium, reliability, confidence high) Behind a tunnel every webhook caller shares one 30-per-minute bucket
- File: `packages/server/src/hooks.ts:61`
- The per-IP limiter keys on the socket's remote address. The server listens on 127.0.0.1 (plus an optional tailnet address), so any webhook from the public internet arrives through a local proxy or tunnel and every caller looks like loopback.
- Scenario: two webhook routines receive 31 deliveries between them in a minute (a CI burst), or anyone who knows the tunnel hostname posts junk to `/hooks/x` 31 times a minute. All further webhooks get 429 for the rest of the window, with no secret needed to cause it.
- Why untested: `webhooks.test.ts:53` drives the limiter from a single peer and expects exactly this.
- Fix: key the limiter on `clientKey(c)` from `auth.ts`, which already reads `x-forwarded-for` only when the peer is loopback; count the per-IP hit after the secret check for matched routines.

### automation-jobs-05 (medium, bug, confidence high) Cron fires that land while the previous run is still going pile up (to 5) and replay back to back; the first is queued twice
- File: `packages/server/src/plugins/routines/triggers.ts:277` (with `scheduler.ts:59`)
- `admit` queues every fire while the routine is running, cron and manual fires included, and does not move `nextRunAt`. The next 60 s tick's `catchUp` sees the same due time as still pending and fires it again, which queues a second copy.
- Scenario: a 15-minute routine raises an approval card. Waiting on the owner does not count toward the 30-minute cap (`triggers.ts:362`; the wall limit is 12 h). The owner answers two hours later: five more full runs start one after another, each likely raising the same card.
- Why untested: `routines-coalesce.test.ts` and the concurrency tests in `triggers.test.ts` never let a scheduler tick run while a run is in flight.
- Fix: queue only fires that carry a payload (webhook, app event); for a payload-less fire while busy, keep at most one pending entry.

### automation-jobs-06 (medium, bug, confidence high) The 30-minute cap stops the whole Bot, and the other runs it kills are counted as failures
- File: `packages/server/src/plugins/routines/triggers.ts:364`
- The cap calls `ctx.loop.interrupt(agent.id)`. The comment at line 355 accepts that this also stops an owner chat turn. It also (`loop.ts:938-966`) aborts every other isolated routine run of that Bot, cancels its subagents, calls every plugin's `haltAgent`, ends the Bot's pending approval cards, and clears the chat queue with "not sent" notices.
- Scenario: routine A hits 30 minutes while routine B of the same Bot is mid-run. B is aborted with `timedOut` false, so it is recorded as failed: error streak +1, a "did not run: it failed" item and a phone push. The same happens to every routine run in flight when the owner presses Stop in that Bot's chat; five of those pause the routine.
- Why untested: the cap tests run one routine on an otherwise idle Bot.
- Fix: pass a per-run `AbortSignal` into `runIsolated` and abort only that; treat an abort that is not this run's own timeout as "stopped", not as an error.

### automation-jobs-07 (medium, reliability, confidence high) A scheduled routine run killed by a quit, crash or restart is not retried and the owner is not told
- File: `packages/server/src/plugins/recovery/sync.ts:36`
- The journal only records routines that are not cron or are `until` watches. Bot routines all run isolated now (`scheduler.ts:199`), so a plain cron run appears nowhere: not as a `routine` entry and not as a `turn` (the inflight row is keyed by `rt:<id>`).
- Scenario: the 09:00 briefing is mid-run when the app updates or the Mac restarts. `nextRunAt` already moved to tomorrow when the run started (`triggers.ts:367`), so catch-up skips it; `closeStaleRuns` marks the run "Interrupted when the app closed" in run history only. No Resume entry, no notice, no flag.
- Why untested: `recovery.test.ts:180` injects a routine journal entry by hand; nothing checks that a cron run is journaled.
- Fix: drop the `quiet` condition at line 36-37 so any routine run in flight is journaled (auto-resume already leaves routines to the owner), or have `closeStaleRuns` call `flag(...)` for each run it closes.

### automation-jobs-08 (medium, reliability, confidence high) One vanished, unreadable or over-2-GiB file fails the whole backup, and nobody is told
- File: `packages/server/src/plugins/backup/engine.ts:94` (with `plugins/backup/index.ts:88` and `:127`)
- `listFiles` walks the whole data root (Bot homes, browser profiles, repos). `backup()` then stats and reads each file with no per-file error handling, yielding between files.
- Scenario A: a Bot or a browser profile deletes a temp file between the listing and its turn (minutes on a large root). `statSync` throws ENOENT, the snapshot for every target is abandoned, and the next try is a full interval later. A file over 2 GiB makes `readFileSync` throw on every run.
- Scenario B: a directory disappears or is unreadable during the walk. `listFiles` throws outside the per-target catch, `runs.at` is never written, and `tick` retries every 60 s, taking a full database copy each time.
- In both cases the only signal is the status on the Backups page and a log line: `plugins/health/check.ts` has no backup finding and nothing is pushed.
- Why untested: `backup.test.ts` uses small static fixture trees.
- Fix: in `add`, catch ENOENT/EACCES/too-large per file, skip it and return the skipped paths in the result; wrap `listFiles` in the same handling; add a health finding when the last successful run is older than twice the interval.

### automation-jobs-09 (medium, bug, confidence high) Waking the Mac marks every running job as stalled and wakes its Bot
- File: `packages/server/src/tasks.ts:240`
- Stall detection compares wall-clock time with the last log growth. Routines skip sleep gaps (`triggers.ts:362`); jobs do not.
- Scenario: a build or coding job is running when the lid closes for 20 minutes. On wake the first sweep sees no growth for longer than `jobStallMin` (10) and sends the Bot "stalled" for each running job. That is one model turn per job per wake, and the Bot may kill or restart healthy work.
- Why untested: the stall tests in `jobs.test.ts` advance an injected clock with no sleep gap.
- Fix: in `sweep`, when the time since the previous sweep is over about 2 minutes, add that gap to each running task's `logAt` before `noteGrowth`.

### automation-jobs-10 (medium, bug, confidence high) A terminal session that ends by itself is always reported as failed; remote sessions fail on every server restart
- File: `packages/server/src/tasks.ts:201` (with `plugins/mac/tools.ts:277` and `tasks.ts:172`)
- `host_session_start` registers a watched pid but `startCmd` never writes a `.exit` file, so when the program ends `readExit` returns null and the job closes as failed with "Process ended without an exit status (it was likely killed)", and the Bot is woken with that. For a session on a paired remote Mac (`watchPid` false), `recover()` closes it as failed "server restarted" at every boot although tmux is still running there. An idle interactive session also trips the 10-minute stall wake.
- Why untested: the tmux tests cover the command strings, not the task's life cycle.
- Fix: have the session command write its exit status to `<log>.exit`, and treat `tmux:` handles like box jobs in `recover()` (leave them running; let the sweep or `host_session_stop` close them). Skip the stall wake for `tmux:` handles.

### automation-jobs-11 (medium, security, confidence medium) The git watch runs host `git log` inside a repository the Bot controls, honouring that repository's config
- File: `packages/server/src/plugins/watches/poll.ts:48` (environment at `plugins/watches/engine.ts:28`)
- A Bot may create a git watch on a folder in its own home without approval. The poll runs `git -C <that folder> log ...` as the server, outside the command policy and any sandbox. Global and system config are disabled, but the repository's own `.git/config` is not.
- Scenario (not exercised): a Bot that read hostile content writes `log.showSignature = true` and `gpg.program = ./x.sh` into the repo config and adds a commit with a signature header. The next poll makes git start `x.sh` on the host with no approval card. This rests on git running `gpg.program` for `git log` with a custom format when `log.showSignature` is set; I could not run git here to confirm.
- Why untested: `watches.test.ts:46` uses a clean fixture repo.
- Fix: pass `--no-show-signature` and `-c core.fsmonitor=false -c gpg.program=false`, or run the local log through `execQuiet` (the Bot's own sandbox) as the command watch already does.

### automation-jobs-12 (medium, reliability, confidence medium) One bad routine row, or a full disk, stops the server from starting
- File: `packages/server/src/scheduler.ts:43` (called unguarded at `ctx.ts:184`, awaited at top level in `main.ts`)
- `recover()` wraps its first steps in `step(...)` "so one bad row must not crash-loop the server", but `ctx.scheduler.start()` and several calls before it are not wrapped. `start()` arms every stored routine in a bare loop, then `catchUp` and `tickOnce` write rows.
- Scenario: a stored routine whose cron or time zone the current croner/ICU rejects, or a full disk while an overdue one-shot or a 12-hour-late cron routine needs its row updated (`scheduler.ts:66`, `triggers.ts:197-199`). The throw leaves `recover()`, the server never listens, and the desktop restarts it into the same error.
- Why untested: boot tests use valid rows and a writable disk.
- Fix: wrap each `this.arm(r)` in try/catch (log and leave that routine unarmed) and call `ctx.scheduler.start()` through `step`.

### automation-jobs-13 (low, bug, confidence high) One-shot routines never get the one transient retry
- File: `packages/server/src/plugins/routines/triggers.ts:385`
- The retry is skipped when the next run is under 60 s away. For a `once` routine `nextRunAt` is its own (already past) time, so the condition is always true and the retry never happens; a network blip at fire time fails the one-shot permanently (the owner is told).
- Why untested: the retry test uses a cron routine.
- Fix: apply the "next run is close" check only to cron triggers, and add the routine to `running` during the retry wait so `tickOnce` does not close it.

### automation-jobs-14 (low, reliability, confidence high) A failed phone push is never retried and still uses up the hourly allowance
- File: `packages/server/src/plugins/notify/push.ts:86`
- The attempt is counted before the POST, there is one 5 s try, and reminders call it once (`triggers.ts:465`). A late reminder fired the moment the Mac wakes, before the network is back, or during an ntfy outage, never reaches the phone; 20 failures in an hour then block real pushes.
- Fix: count only successful sends, and retry once after about 15 s on a network error.

### automation-jobs-15 (low, security, confidence high) Every rejected webhook request writes an audit row, before any rate limit and even when webhooks are off
- File: `packages/server/src/hooks.ts:56`
- `no()` logs to the audit table and `audit.jsonl` for `disabled` and `rate_limited` too, and the audit log has no pruning. Anything that can reach the port (a tunnel, another local process, possibly a web page posting to localhost) can grow the database and the file without limit.
- Fix: do not audit `disabled`, and log `rate_limited` once per window per key.

### automation-jobs-16 (low, security, confidence medium) A paired device can create and delete routines although editing a routine's prompt is owner-only
- File: `packages/server/src/plugins/routines/index.ts:96` (also `:77`; `scheduler.ts:100`)
- PATCH refuses non-owner principals for prompt, schedule and name, and restore is owner-only, but POST and DELETE have no check. A device token can delete a routine and create a new one with any prompt, stored as `promptBy: 'owner'`, which the Auto check treats as owner-written.
- Fix: add `denyNonOwner` to POST and DELETE, or set `promptBy` to `'owner'` only when the principal is the owner.

### automation-jobs-17 (low, bug, confidence high) A dead box job stays "running" when its log tail has a line starting with ALIVE
- File: `packages/server/src/jobs.ts:61`
- `alive: /^ALIVE/m.test(output)` scans the whole probe output, including the 2000-byte log tail.
- Fix: read the state from the first line only.

### automation-jobs-18 (low, reliability, confidence medium) Box jobs are tracked by pid alone
- File: `packages/server/src/jobs.ts:53`
- After the Bot's computer restarts, the stored pid can belong to another process: the job stays running until the stall wake, and Stop sends a signal to the wrong process. `tasks.recover()` skips box jobs, so nothing corrects it at boot.
- Fix: in the probe, report DEAD when `<log>.exit` exists or `/proc/<pid>/cmdline` does not contain the job's `bh-<id>` path.

### automation-jobs-19 (low, bug, confidence medium) The 12-hour catch-up limit does not apply after sleep, and the owner can get a "skipped" notice for a routine that then runs
- File: `packages/server/src/scheduler.ts:66`
- croner fires its captured target once on wake however late it is. If the tick runs first for a routine over 12 h late it posts "was due while the app was closed and was skipped" and updates the row with `coll.put`, which leaves the croner job (and its pending late fire) in place, so the routine runs anyway.
- Fix: in that branch call `this.save(...)` so the job is re-created, and word the notice for sleep as well as closed.

### automation-jobs-20 (low, reliability, confidence high) `prune` throws on an unreadable kept snapshot
- File: `packages/server/src/plugins/backup/engine.ts:134`
- It runs after the dropped snapshots are deleted and before garbage collection. One damaged older snapshot makes every run report an error and blocks object collection until it ages out (`keep` runs).
- Fix: catch per snapshot, quarantine the unreadable one, continue.

### automation-jobs-21 (low, reliability, confidence high) The recovery journal leaves a temp file behind on every failed save
- File: `packages/server/src/plugins/recovery/journal.ts:73`
- On a full disk `writeFileSync` fails after creating a randomly named temp file, and the 5 s sync retries with a new name each time.
- Fix: use one fixed temp name, or remove the temp file in a catch.

### automation-jobs-22 (low, ux, confidence medium) The digest is never delivered if the Mac is asleep for the whole hour after `digestTime` every day
- File: `packages/server/src/heartbeat.ts:64`
- The comment accepts a one-day deferral when the server is down for that hour. A laptop that is closed at that hour every day never gets the digest. Held messages stay visible in the chat, so nothing is lost.
- Fix: also deliver when the last digest is over 24 h old and the Bot is inside active hours.

### automation-jobs-23 (low, perf, confidence medium) The daily database snapshot blocks the server, and an interrupted one counts as the newest backup
- File: `packages/server/src/db.ts:114` (scheduled at `:129-133`)
- `VACUUM INTO` runs synchronously on the server thread (the Backups app uses the async `db.backup`). On a large database every request and stream stalls for its duration. If the process is killed mid-copy, the partial file's fresh mtime suppresses the next snapshot for 24 h and takes one of the seven kept slots (restore skips it through the integrity check).
- Fix: use `db.backup(out)` to a `.part` name and rename when done.

## Checked and found sound
- Webhook authentication: 256-bit secret, sha256 digest with a timing-safe compare against a dummy for unknown ids, one 404 for every miss, body capped by header and by stream, off by default, secret never serialised in `pub`.
- Webhook, app-event and watch payloads are fenced as data and every routine run is marked `untrusted`.
- Reminders are exactly-once: state is saved before delivery (`triggers.ts:462`); a late reminder is still delivered and marked late.
- Boot catch-up: a cron routine under 12 h late runs once, older ones give a notice; each due time is tried once (`caught`).
- One-shot routines never run twice after a crash mid-run (`triggers.ts:196`), and one missed by over the grace period is closed with a reason.
- croner fires once, late, after sleep (no burst), and `save()` stops the old job so tick and croner do not double-fire an idle routine.
- The 30-minute cap counts awake time and ignores time spent waiting on the owner.
- Budget and plan-limit skips are not counted as errors and do not pause a routine.
- `closeStaleRuns` at boot; `putRun` and `flag` never throw into a run.
- Plugin job runner: single flight per job, skipped while Stop all is on.
- Gmail trigger: the cursor moves only when no routine dropped the batch; per-routine message-id dedupe; a Bot is never woken by an account it may not use.
- Backup crypto and safety: AES-256-GCM, atomic fsync and rename, keychain "not found" told apart from an error, restore refuses a non-empty folder, the live data root and `../` paths, verify before prune, quarantine of a failed snapshot.
- Library backup scheduler: single flight, hourly retry after a failure, owner-only routes.
- Recovery: no unattended re-run of routines or plain turns; Claude Code duplicate guard; journal written by temp file and rename.
- Notify: topic never logged, text redacted, click URL allow-list, hourly limit.
- Task sweep: single flight, rows re-read after a probe.
- Corrupt `server.db` at boot: moved aside, newest backup that passes `integrity_check` restored, refuses to start empty.

## Not covered
- Nothing was run: DST behaviour of croner (skipped and repeated local times), real sleep and wake timing, and the git `gpg.program` path in finding 11 are unverified.
- `plugins/librarybackup/engine.ts` and `drive.ts` (only `index.ts` was read in full).
- `packages/server/src/chaos/*` (file list only).
- `offline.ts`, `upgrade.ts` and `instance.ts` were read earlier but not traced into their callers.
- Desktop notification delivery, the iOS push path, and the desktop's server supervision.
- `standing.test.ts` subject matter (standing grants), `feel.ts` check-in routines, approval revival for `rt:` scopes after a restart.
- The iMessage trigger was only skimmed (it moves its cursor before firing and ignores a dropped event).
- Most in-scope test files were read by test name plus a few excerpts, not line by line.
- The code graph was not queried; call paths were followed by direct reads.
