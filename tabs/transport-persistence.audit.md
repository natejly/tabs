# transport-persistence audit (wt-graph @ fcaede318, 2026-12-19)

Scope: events stream, transcript storage, database, local HTTP auth. Read-only; nothing run. node_modules is absent from the checkout, so Hono internals were taken from memory of its source (flagged where it matters).

## Findings

### transport-persistence-01 (medium, bug) SSE stream that ends on token revoke/expiry leaves its hub subscription and activity-viewer count behind
packages/server/src/http.ts:219-225 (subscribe at 206, `stream.onAbort(off)` at 213, activity count at 202).
The heartbeat loop `break`s when `recheckToken` says `gone`. The code itself notes "ending here is not an abort, so the abort hook never runs" and calls `untrack()` by hand, but `off()` (hub unsubscribe) and the `activityViewers--` hook are only registered through `onAbort`. Hono's streamSSE closes the stream after the callback returns and never fires abort subscribers once `closed` is set.
Scenario: owner revokes a phone (or its 30-day token expires) while it has /events open with `activity=1`. The stream ends, but the Subscriber closure stays in `Hub.subs` forever: every later publish runs `entrySender` (size loop, `JSON.stringify`, queue, a write that fails on the dead stream) for that ghost, with up to 64 held entries each. `ctx.hub.activityViewers` stays +1 permanently, so the activity plugin keeps paying for summary model calls with nobody watching (plugins/activity/index.ts:29,46). Repeats per revoke/expiry.
Tests miss it: sessions-auth.test.ts only checks `sessionCount` (trackSession), not hub subscriber count or activityViewers.
Fix: put the cleanup in a `finally` after the loop (`off(); untrack(); if (wantsActivity) activityViewers--`) and make the `activityViewers--` idempotent.
Confidence: high.

### transport-persistence-02 (medium, security) No Host or Origin validation on the main HTTP app; loopback trust is by socket address only
packages/server/src/auth.ts:15-18 (`isLoopback`), :30-34 (`tailscaleLogin`), :43-47 (`clientKey`); http.ts:144-146; plugins/devices/index.ts:135-139.
The /mcp outside-agent route does check Host and Origin ("DNS rebinding", plugins/claude-code/outside.ts:351-357), but nothing equivalent covers the rest. A browser page open on the owner's Mac reaches 127.0.0.1:4000 as a loopback peer:
- Blind cross-site POST: `/pair/complete` parses with `c.req.json()` regardless of Content-Type, so a text/plain "simple" request needs no preflight. Any website can send three wrong codes and burn the live pairing code (check() clears it after 3), blocking the owner's phone pairing. It never reaches the 10-per-minute limit meaningfully because the key is the shared 'loopback'.
- With DNS rebinding the page is same-origin and can read responses and set any header: `/health` returns `dataRootId` + `pluginHealth` (isLoopback true); sending `tailscale-user-login` is trusted from a loopback socket (auth.ts:31-34) so it is written into the device row `pairedVia` and the audit log; `X-Forwarded-For` rotates the `clientKey`, defeating the per-IP pairing limiter.
All token-gated routes stay protected by the bearer, so this is information leak, spoofed identity and pairing DoS, not takeover. Pairing guess odds stay about 3e-6 per code.
Tests miss it: no test sends an Origin or a foreign Host to /health or /pair/complete.
Fix: one middleware before everything: reject when Host is not `127.0.0.1|localhost|[::1]|<tailnet ip/name>:port`, and reject any request carrying an Origin not in ALLOWED_ORIGINS on non-bearer routes (pair, health, hooks, capture).
Confidence: medium-high (rebinding in current Chrome is partly blunted by Private Network Access, the blind POST is not).

### transport-persistence-03 (medium, reliability) server.log grows without bound while the server runs
packages/server/src/log.ts:75-77 with packages/desktop/src/main/server.ts:93, paths.ts:50, logic.ts:190.
The desktop starts the server with `BOATHOUSE_STDERR_LOGFILE=1`, so `log.ts` skips its own `append()`/`rotate()` (the 5 MB cap) and relies on the desktop. The desktop calls `rotateLog` only when it spawns or respawns the server. The app and server run for days; a chatty period (errors in a loop, debug level, a plugin retry storm) writes into one file with no cap until the next restart. Loop trace (trace.ts) does rotate, so only server.log is affected. A full disk then also triggers the disk-guard paths.
Tests miss it: redactSinks.test.ts tests `rotateLog` in isolation.
Fix: rotate in the main process on a timer or on size check in `pipeToLog`/the fd path (or let log.ts rotate by truncating when it detects it owns the fd).
Confidence: high.

### transport-persistence-04 (medium, bug) One oversized entry, or a large replay, makes /events reconnect forever
packages/server/src/events.ts:77-79,92-97,124 (`enqueueSSE`, `entrySender` size estimate), http.ts:216-218.
`enqueue`/`latest` call `close('overflow')` when `bytes + size > 4 MB`, even on an empty queue. `entrySender` sizes an entry from its top-level string fields. (a) A single entry whose strings exceed 4 MB (a long assistant_text, tool `output` before ENTRY_OUTPUT_MAX applies to other paths, a `widget` data string) is dropped and the stream is closed at once. (b) Replay writes up to 200 (global) or 1000 (per agent) entries in one synchronous burst; their sizes sum against the same 4 MB, and nothing has drained yet, so about 200 entries of 20 KB close the stream before a single frame is written.
The client reconnects with the same `since`, which never advances because nothing was delivered, so the stream flaps forever with a ~1 s backoff reset by each open. The desktop main-process stream (since=0 at launch) and the renderer's global stream (`getSince` = 0 on first connect) both replay the newest 200 across all Bots.
Tests miss it: sseBackpressure.test.ts uses synthetic tiny frames and a never-resolving writer, not replay-sized bursts or one big frame.
Fix: do not count replay against overflow (await each replay frame, or give replay its own budget), and send an oversized single frame alone rather than closing; or send `resync` instead of closing.
Confidence: medium (depends on entry sizes in real data; the closing logic is certain).

### transport-persistence-05 (low, bug) `updatedSeq` counter is not durable across deletes or a restored backup
packages/server/src/transcript.ts:27-30,43,60-64; db.ts:35-57 (restoreFromBackup); renderer lib/entries.ts:10 and unreadWatcher (lib/entries.ts:41).
`upd` starts at `MAX(updated_seq)` of what is left. Deleting the Bot that held the highest values (`removeAgent`), then a server restart, or restoring from `backups/` after corruption, lowers it below values clients already hold. A still-open renderer then: (1) treats every new entry as a replay in `unreadWatcher.flags` (`updatedSeq <= seen`), so no unread dots or toasts until the counter passes the old value; (2) after a restore, `mergeEntries` keeps the client's cached copy (`e.updatedSeq > prev.updatedSeq` is false) so the restored-then-continued entry never updates on screen; the main-process `SinceCursor` also resumes from a value above the server's whole range and replays nothing. There is no server epoch the client compares.
Tests miss it: restore tests (persistence/db) check data, not client cursors.
Fix: persist the counter in `settings` (kv) and never lower it on boot (`max(kv, MAX(updated_seq))`), and bump it by a large gap after a restore; or send an epoch in `/health` and `since` and reset clients when it changes.
Confidence: medium.

### transport-persistence-06 (low, bug) Pre-migration backup pruning sorts version numbers as strings
packages/server/src/db.ts:107-110 (`pre` regex), :132-133 (`pruneBackups(dir, 3, pre)`, `.sort().reverse()`).
Names are `server-pre-v<N>-<ts>.db`; sorting as text puts `v10` before `v4`..`v9`. Once the schema reaches v10 (6 more migrations), with 3+ older pre-backups present, `pruneBackups` deletes the just-written v10 snapshot first, which is the one the owner needs if v10 goes wrong. Same code that guards migration safety.
Fix: sort by mtime (as `restoreFromBackup` already does) or zero-pad N.
Confidence: high (latent).

### transport-persistence-07 (low, reliability) Pre-migration backup is unconditional and synchronous; daily backup blocks the event loop
db.ts:79-90 (`migrate` -> `backupDb`), :113-129 (`startDbBackups`), main.ts:34.
`backupDb` is a synchronous `VACUUM INTO` (better-sqlite3). The automatic one skips under 2 GB free, but the pre-migration one does not: on a nearly full disk it throws, `migrate` throws, `openDbOnce` closes the DB and the server never starts; the desktop retries 5 times and shows "Server keeps exiting". Both backups also stall the whole event loop for the copy duration (the `messages` table stores model history including image blocks, so the DB can be large): SSE heartbeats, approvals and every HTTP call freeze, and clients with a 45 s stall watchdog (SSE_STALL_MS) reconnect-storm on a multi-GB DB. `run()` first executes at boot before `serve()`, then hourly checks on the main thread.
Fix: apply the free-space check to the pre backup with a clear refusal message; run the periodic backup off-thread or with the backup API in slices.
Confidence: medium.

### transport-persistence-08 (low, security) The `code` pairing scope reaches `/api/approvals/` including deny-all and resolve for every Bot
plugins/claude-code/index.ts:85 (scope prefix `/api/approvals/`), http.ts:399-409.
A "code" scoped token (another Tabs server linked to drive coding here) is documented as coding sessions only, but the prefix covers `POST /api/approvals/deny-all` (denies every pending approval of every Bot on this server, not just coding ones) and `/api/approvals/:id/resolve` (needs id plus actionHash, so not guessable). The linked server can cancel the owner's unrelated pending asks.
Fix: narrow the prefix to the coding approvals route set, or have deny-all refuse a scoped principal (`denyNonOwner`).
Confidence: medium. Accepted-decision check: docs say scoped tokens reach only declared prefixes; this widens it.

### transport-persistence-09 (low, reliability) FTS index is keyed on `entries.rowid`, which VACUUM may renumber
db.ts migration 2 (comment: "entries_fts rowid = entries.rowid"); backups use `VACUUM INTO`, and `restoreFromBackup` copies one into place.
`entries` has a TEXT primary key, so its rowid is implicit and not guaranteed stable across VACUUM (SQLite docs). If a restored backup's rowids differ from the stored FTS rowids, palette search joins to wrong entries and trigger deletes remove other rows' index entries. Modern SQLite often preserves rowids on VACUUM INTO, so this may never fire.
Fix: after a restore run `INSERT INTO entries_fts(entries_fts) VALUES('rebuild')`-style reindex (delete all + re-insert), or key on an INTEGER column.
Confidence: low.

### transport-persistence-10 (low, perf) `lastTexts` and `lastFailed` scan every entry with json_extract on each call
transcript.ts:166-180, served at http.ts:232-233 and fetched on every client load/reconnect (`onOpen` -> load()).
No index on `kind`; both run a full-table scan parsing JSON per row, and `lastFailed` has no kind index either. On a transcript table in the hundreds of thousands of rows each reconnect costs a synchronous scan on the server thread (better-sqlite3), delaying SSE writes to all clients.
Fix: maintain a small per-agent summary row on `add/update`, or index on (agent_id, seq) with a generated `kind` index and limit to recent rows.
Confidence: medium.

## Checked and found sound (see structured output)
Subscribe plus replay in one synchronous block; frames kept nondecreasing with tail re-queue in `send.latest`; delta encode/decode LRU parity (64 each side) and refusal to apply on base mismatch (resync + reconnect); ticket exchange (single use, 30 s, never in logs as bearer); scoped-token refusal on /events; per-heartbeat revoke recheck; constant-time owner token compare; pairing code attempts (3 wrong burns, per-IP window, address-bound replay); webhook route (digest compare, size cap, rate limits); migration atomicity and refusal of newer DBs; corrupt-DB move-aside never deletes; Tombstones; settings put merge and device-field guards.

## Not covered
See structured output.
