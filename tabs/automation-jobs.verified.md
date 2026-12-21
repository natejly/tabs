# automation-jobs verified (base fcaede318, read-only, nothing run)

No open PR (#1512 #1513 #1517 #1518 #1519) touches any file named below (checked with git diff --name-only).

## Verdicts
- 01 confirmed (high). loop.ts:1018 sets tAgentId=rt:<id>; tools/routines.ts and outcomes.ts key on it. Same class also hits the vault (V1).
- 02 confirmed (high). watch_create has no surface/write; kind schedule calls scheduler.create. Only gateWhenTainted.
- 03 confirmed (high). ensureWakeRoutine ignores state; /api/resume resumes internal ones only if the owner confirms a visible halt-paused routine; wake() false -> advance() drops the change.
- 04 confirmed, low. Real only behind a local proxy/tunnel (no built-in one). Fix caveat: clientKey trusts the first X-Forwarded-For entry, which a public caller can set, so key on the last hop or the tunnel's own header.
- 05 confirmed (medium). Run start put() moves nextRunAt, but a croner fire during the run queues and leaves nextRunAt at that slot, so catchUp queues it again. routines-coalesce.test.ts covers the busy-Bot queue only.
- 06 confirmed with correction (low-medium). stopWorkers aborts every isolated run of the Bot, as claimed. But an abort during a model stream returns normally (loop.ts:1614), so routine B is recorded as ok/"Ran, nothing to report", not failed. Only an abort that throws counts as an error. Worse in one way: B's work is lost silently.
- 07 confirmed (medium). running() skips plain cron routines; closeStaleRuns only edits run history.
- 08 confirmed (medium). listFiles throws outside the per-target catch, runs.at is not written, tick retries each 60 s with a full db.backup. No backup finding in health/check.ts.
- 09 confirmed, low-medium. Needs a job whose log is quiet at wake; one stalled wake per job (stalledAt), not repeated.
- 10 confirmed (medium). startCmd never writes .exit; recover() treats a remote watchPid=false task as 'server restarted'.
- 11 uncertain (medium). Whether `git log --format` runs gpg.program when log.showSignature is set and a gpgsig header exists is unverified. Experiment: temp repo with that config, a fake gpgsig commit and a marker-writing script, then run the exact argv.
- 12 confirmed (low). ctx.scheduler.start() is the one unguarded call in recover(); trigger needs a cron/ICU rejection or a full disk.
- 13 confirmed (low). armJob sets nextRunAt = trigger.at for once, so the retry guard is always true.
- 14 confirmed (low). The doc comment says "no retries" on purpose; counting failures against the hourly cap is the real defect.
- 15 confirmed (low). audit has no pruning.
- 16 confirmed (low). Inconsistent with the PATCH check; policy text says paired devices act as owner for chat-level controls, so this is a consistency fix.
- 17 confirmed (low). parseBoxProbe applies /^ALIVE/m to the whole output including the tail.
- 18 uncertain (low). Needs a real container restart with pid reuse; low pids reused only for small pids.
- 19 uncertain (low). Depends on whether croner's captured timer fires after a macOS sleep (Node timers use a monotonic clock that stops in sleep, contradicting the comment in triggers.ts). Experiment: fake clock jump over 12 h with an armed croner job, tick, then trigger the job callback.
- 20 confirmed (low). prune() readSnapshot on kept snapshots throws inside the per-target try.
- 21 confirmed (low).
- 22 confirmed (low). A ponytail comment accepts a one-day deferral, not a permanent one.
- 23 confirmed (low). db.ts backupDb uses VACUUM INTO on the server thread; partial file gets a fresh mtime.

## New (verifier)
- V1 (medium): vault checks use c.t.tAgentId (vault/resolve.ts:58,95; vault/tools.ts:91,115), so a secret limited to specific Bots is refused ("not allowed for this Bot") in every routine run and vault_list hides it. Fix: same helper as 01. Test: secret with agents:[bot.id], runIsolated routine calls vault_fill, expects success.

## Spot checks of "sound" claims
- One-shot never twice after a crash: holds (tickOnce lastRunAt >= at -> done).
- Reminders exactly once: holds (put before tx.add/push in fireReminder). Weakness only in 14.
- Webhook auth: holds (dummy digest compare, uniform 404).
- "Scheduler.save() stops the old job, no double fire" holds only for an idle routine; see 05.
