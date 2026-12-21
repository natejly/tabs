# MOS design: main-session calls after review 6 (2026-12-20, about 23:10)

**Why these calls.** Reviews 5a, 5b, 6a and 6b all failed.
- Every round found another background path that the existing code already runs and the design's list missed: engine views on a timer, llama-server version checks, the health plugin's lookups, and the local plugin's re-lists of a remote host.
- Listing paths by hand will not converge.
- These calls change the method: one restated rule, a fail-closed test that catches any path, and a pin to the tree that build is about to become.

**Checked by the main session.** The timed Claude status (claude-plan/status.ts:57-88) does spawn `claude -p`. But it sends only the `get_usage` control request, never a user message. So it starts no model turn and spends no tokens. That is status work, not a paid call.

## Call 7: one rule for background work (it replaces the numbers in call 2 of calls-5)

**Owner actions and "by itself".**
- Opening a settings page, pressing Refresh, and Use are owner actions.
- "By itself" means everything else: boot, timers, the 20 s route refresh, page polls, /health and /api/health/summary, watchers, and any other path the owner did not trigger.

**The rule:**

- **(a) No model turns by itself.** Nothing starts a model turn or spends tokens by itself.
  - Status work is allowed: version and presence checks, auth status, the usage control request, model lists and rate-limit reads.
  - A test proves that no automatic path sends a user message to any engine.
- **(b) No switches by itself.** Nothing changes the chosen model or a Bot's route by itself. Call 5 stands.
- **(c) A plugin that is off runs nothing and contacts nothing,** not even a presence lookup. This covers the engine fingerprints too (review 6a, non-blocking item 5).
- **(d) Plugins that are on use one interval.**
  - Automatic status work for each source runs at most once per provider-check interval. That is the existing setting general.provider-check (providerCheckMinutes): T3's provider health interval, default 5 minutes, which the owner can change.
  - Every lookup keeps its answer, a miss too, until one of these happens: the interval passes; the owner opens a page that shows the source; the owner presses Refresh; or the binary or PATH changes.
  - The 20 s route refresh and the page polls read caches only. When a binary's path or mtime changes, its lookup may run again once.
  - The new setting models.source-interval is dropped (review 6a, non-blocking item 1).
  - Every "10 minutes" in calls-5 call 2 becomes this interval. That covers connected-ChatGPT upkeep, the Cursor and Grok model-list cache, and MOS's own page-open floor.
- **(e) Hosts.**
  - An address that is not loopback is contacted by itself only for a route the owner turned on, and at most once per provider-check interval.
  - Loopback servers may keep their 30 s poll.
  - A saved key is sent only to the host it belongs to.
  - This decides conflict C1 as option (b), at the provider-check interval, and MOS-0d is accepted.
  - The 20 s route refresh reaches the local plugin through providerInfo('local') (keys.ts:45). On that path it uses the cache-only reader for hosts that are not loopback (review 6a, blocking item 2).
- **(f) What owner actions run.**
  - Opening the Models or Orchestration page runs the light probes for the sources that page shows, once per page open. The page's own 60 s poll counts as automatic and reads caches.
  - Refresh and Use run what they name.
  - Revision 6's reading of call 2c is confirmed: the Models and Orchestration pages, not the model picker.
- **(g) watchStartEngines** (claude-code/index.ts:159, startengines.ts:46 and 92-93) already runs at the provider-check interval.
  - Under (d) it is allowed for plugins that are on.
  - Under (c), its runs for plugins that are off are fixed.
  - It goes in the inventory (review 6a, blocking item 1).
- **(h) llamaInfo** (retrieval/llama.ts:31-50) re-probes a miss every 15 s. Under (d) a miss is kept for the interval. MOS-0 fixes this, and it applies only while the local plugin is on (review 6a, blocking item 2).
- **(i) The Cursor case.** Revision 6 left one case as it is: with the Cursor plugin on and only a program named `agent` installed, `agent --version` and `agent --help` run once per binary and mtime. That is accepted under (d).

## Call 8: a fail-closed test owns the class, and the package builds the inventory

- **What MOS-0 owns.** MOS-0 becomes "quiet background": it owns call 7 for the whole server, not only for MOS's own paths.
- **The rig.** It boots the whole server with every plugin loaded, twice: once with all plugins off and once with all of them on. It uses fake timers and fake binaries; claude-plan/fakecli.mjs is the model. It runs:
  - boot;
  - at least three provider-check ticks;
  - the 20 s route refresh and the page polls;
  - /health and /api/health/summary.
- **Fail-closed trip wires.**
  - Any child_process call (spawn, spawnSync, exec, execSync, execFile, execFileSync, fork) fails the test unless an allow-list entry permits it.
  - So does any outbound connection: fetch, http and https requests, net and tls connects, WebSocket.
  - Each allow-list entry names the path (file:line), its trigger, what it runs or contacts, and the part of call 7 that permits it.
  - The fake binaries record stdin, so a user message to any engine fails the test (call 7a).
- **The inventory.**
  - MOS-0's spec agent builds it at its start commit by mechanical search, not from the design. It looks for timers and intervals, plugin start hooks, the route refresh, health and watchers.
  - The design's list is a starting point: watchStartEngines, llamaInfo, health probeBins, the local poll and listedLocal, claude-plan status, ChatGPT upkeep, Cursor and Grok readiness, the Codex and Claude light probes, and the login-shell lookup.
- **Fixes.**
  - Whatever the rig finds that breaks call 7 is fixed in MOS-0.
  - A fix that touches files another in-flight package holds goes to a named follow-up package instead.
  - If MOS-0 then no longer fits one agent and one round, split it by area, with the rig first.
- **How reviews judge this class.** A path the design does not list is blocking only in two cases: the rig as specified would not catch it, or call 7 does not say what happens to it.

## Call 9: pin and order

- **Pin.** The design is pinned to the INT-1223 merged tree, 4f97144ae (worktree P/wt.noindex/int-1223).
  - That is what build becomes when the batch merges.
  - It includes MA-2 (862729add), so the key and pays rules are written against MA-2's code. That settles review 6a blocking item 3 and review 6b blocking item 2.
  - When INT-1223 merges, the main session names the real build commit, and the packages start from build.
- **Order.**
  - No package adds an automatic path before the package that paces it has merged.
  - The pacing lives in exactly one package, and every package that adds an automatic path waits for it. The pacing is the boot pass, the ticks, the per-source floor, power pacing and the second look.
  - Each boundary case is turned on by exactly one named package (review 6b, blocking item 1).
  - MOS-3 waits for the pacing package.

## Call 10: the review-6 non-blocking items are required

- **6a:**
  - 2: memoise Claude's login-shell lookup through the claudeBinary seam.
  - 3: match section 2.5's letters to the calls.
  - 4: covered by call 8.
  - 6: covered by call 7e.
  - 7: fix the header.
- **6b:**
  - 1: claudeBinary honours the deps seam, and tests reset the cli.ts cache.
  - 2: the lease table. BG-DL holds settings-registry.test.ts and moves its counts. TAB-3 and TAB-2b also edit router.ts, so MOS-0c waits for them too.
  - 3: MOS-4's registry import, and its holders.
  - 4: firstUsableModel picks the first model that is not 'key'.
  - 5: the two parity gap lines.
  - 6: the battery lease TTL against the poll.
  - 7: probeBins goes into the inventory.
  - 8: a stated cut line for MOS-1a and for MOS-1c.
  - 9: what lightStatus's first read does.
- Re-check every lease against the branches in flight when you write (`git -C P/app branch -r`).

## Not reopened

- Calls 1, 3, 4, 5 and 6 of calls-5 stand.
- Call 2 stands except where call 7 replaces its numbers.
- Earlier blocking items that depended on the 10-minute numbers are judged against call 7.
