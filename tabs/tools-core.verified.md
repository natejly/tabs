# tools-core verified (wt-graph fcaede318)

All 22 finder findings re-read against code. 21 confirmed, 1 uncertain (03, race, unrun). None refuted. No open PR (#1512/13/17/18/19) touches these files.

| id | verdict | sev | note |
|---|---|---|---|
| 01 | confirmed | high | disk.ts get()->row()->text() returns '' over MAX_TEXT (line 176); put() (258) hashes '' != "big:..." so atomicWrite writes 0 bytes; move() (354) and file_edit rename both route here. No guard in tools.ts/V. Repro: disk.test.ts, write 1.1 MiB text file via fs, reconcile, move(id,'b.txt'), assert size stays 1.1 MiB. |
| 02 | confirmed | medium | same put() path; Buffer.from(lossy utf8). Repro: write bytes 0xE9 to a.csv, reconcile, move, assert bytes unchanged. |
| 03 | uncertain | high | hash() readFileSafe is O_NOFOLLOW on last component only; reconcile has no realpath re-check. Needs a live swap loop (threaded test swapping dir<->symlink during reconcile) to settle; reachability depends on the box having rw mount of files folder. |
| 04 | confirmed | high | defWhich searches only process.env.PATH; no PATH augmentation anywhere in server/desktop main (grep). Repro: runtime.test.ts, ensureRuntime with PATH=/usr/bin:/bin and real defWhich, expect node found via /opt/homebrew/bin. |
| 05 | confirmed | medium | python/tools.ts tail(stdout,2000), tail(stderr,1000). Repro: script printing 6000 chars, assert head present. |
| 06 | confirmed | medium | SandboxJob has no signal; raceRun only rejects the wait. Repro: abort signal during runSandboxed sleep, assert no postDelivered and process killed. |
| 07 | confirmed | medium | READ_CHARS=60000 (uploads/limits.ts:6) > default spillChars 25000; loop.ts:2177 spills everything but output_read. |
| 08 | confirmed | medium | file_read returns "version N\n" with empty text; consequence of 01 cause. |
| 09 | confirmed | medium | snapshot.ts:181 `!readOnly && take(server tool)`. May be intentional (comment at :83); product call. |
| 10 | confirmed | medium | clipDesc cuts TRIGGER description (routines.ts:12, ~290 chars) at the last "; " before 200, losing the plugin form. Add a test that built-in property descriptions <= DESC_MAX. |
| 11 | confirmed | medium | res.cut used only in PDF branch (web/tools.ts:162-168). |
| 12 | confirmed | medium | htmlToText strips tags/whitespace, 6 entities only. |
| 13 | confirmed | medium | BRAVE_API_KEY only read from process.env; no Settings reference outside plugins/web and tests. Matters for the Grok/Fireworks Bot goal. |
| 14 | confirmed | low | made = every .pptx in outDir (deck/tools.ts:76), old file counts as built. |
| 15 | confirmed | low | run() falls through to createFile; present() only warns (card), auto-approved paths still create. |
| 16 | confirmed | low | clean() drops [] and opt() drops "". |
| 17 | confirmed | low | regex /\b(contains|=|in parents)\b/ matches plain words (note: ' = ' with spaces never matches \b= so that branch is also mostly dead). |
| 18 | confirmed | low | replaceText exact split match only. |
| 19 | confirmed | low | braveSearch signal only the turn's. |
| 20 | confirmed | low | canvas_style has no readOnly. |
| 21 | confirmed | low | output_read limit read but undeclared. |
| 22 | confirmed | low | outputs.ts put slices to STORE_MAX, spillView prints text.length of the full text. |

## Part 2
Spot-checked "sound" claims: file_search (search.ts:33: -F, --, no -L, no --hidden so .history skipped) holds; outputs store (id regex, agentId match, taint copied to reader in output_read, taint set before spill in loop.ts:2170-2178) holds. deck_view/deckPath (realpath then decks/<job>/ check) and planDag parse/cycle also read: no defects found. No new verifier findings; one note: the Files panel editor on a >1 MiB text row likely gets text '' and can save it back empty (same root as 01; fix in put()).

Not covered: tools/task.ts worker paths, files attach/upload/officesave/routes/review, google OAuth/outbox/mail, imessage host, notify push, mac daemon, provider strict-mode behavior, tool_search/load_tools, reconcile cost.
