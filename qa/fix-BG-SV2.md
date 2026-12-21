# BG-SV2: server safety tests

Worktree P/wt.noindex/bg-sv2, branch fix/bg-server-safety, base origin/build 68a506a21 (no WIP snapshot for this package, so nothing to merge in).
Owned: the 17 names in baseline/build-68a506a21/bg-sv2.names. All run from packages/server.

## Scope

Every test here guards a safety property. Each was treated as a possible security regression until the cause was shown.
Result of the spec step: **no product bug found, no security regression found.** 15 of the 17 fail for a reason that sits in the test (a later merged change, a heuristic, or the machine). The other 2 pass in a normal run and fail only under INT-1221's environment.
No product code is planned to change. Every test edit keeps the property the test names and keeps (or strengthens) its assertions. No test is deleted, skipped or weakened.

How the cause was found: ran the 14 owning files at origin/build with their own PORT, data root and TMPDIR (15 failures, same set as the baseline minus the 2 environment ones). Then re-ran single files, a probe test (written, run, deleted), and a regenerated golden diffed against the committed one (committed golden restored).

## Findings

Class key: **stale** = a later decision or merged change moved the product on purpose, the test follows it. **env** = depends on the machine or run setup. **heuristic** = the test's static scan over-approximates.

| # | test (file) | class | cause, with file:line and commit | fix plan |
|---|---|---|---|---|
| 1 | approval table golden (approvaltable.test.ts:39) | stale golden | 40 built-in tools were added since the golden was last regenerated, and 6 rows carry an old key. No existing row changed an outcome. Details below. | Regenerate with UPDATE_GOLDEN=1 and review the diff line by line (list below). No gate change. |
| 2 | Mac set to never (gatecore.test.ts:134, regexp at :141) | stale | The message now names the machine: loop.ts:71 "Commands on Mac is set to Never, so Bots can't use it..." (7984ece8d per-machine command level, bbf78b25d). The test still expects the old words "local commands setting on Mac is Never". | Expect /Commands on Mac is set to Never/ and keep every other assertion (no frame, no card, fails before the bridge). |
| 3 | OAuth client from Settings (google.test.ts:109) | env + stale | An embedded owner OAuth client exists (dbbeeaf83, plugins/google/builtin-client.ts, source "builtin"). With no env and no stored client, GET /api/apps/google/client returns configured true, source "builtin" and the client id. The test assumes none. Not in conflict with DECISIONS D3 (that is about new vendor registrations). | In mk() set `builtin.get = () => undefined` (the hook builtin-client.test.ts already uses) and restore it in cleanup. The "builtin" source stays covered by builtin-client.test.ts. |
| 4 | without client credentials the app asks for them (google.test.ts:73) | env + stale | Same embedded client: the row says "Sign in with a Google account." instead of the NEED_CREDS hint (client.ts:~74). | Same stub. Assertions unchanged. |
| 5 | imessage: only messages_send defines skipApproval (imessage.test.ts:865) | stale | The skipApproval assertion still passes. The second assertion pins the list of tools that define `prepare`; two tools added a `prepare` since: files.library_export (26572403e, files/export.ts:54, picks the computer; surface host_write, gateWhenTainted) and watches.watch_create (2c453d34d, watches/tools.ts:19, guards schedule prompts). `prepare` only ever adds a surface or tightens input. | Add 'files.library_export' and 'watches.watch_create' at their positions in the list, each with a comment naming what the prepare does. The skipApproval list and the packages/MCP "built without it" checks stay as they are. |
| 6 | device settings writes (ownergate.test.ts:224, :242) | stale | The body `{plugins:{'claude-code':{maxSessions:3}}}` now returns 400, not 403: maxSessions was removed from the claude-code schema (86761a0c1, store.ts:108 strips it). A removed key is rejected as unknown before the owner-only check. | Replace that body with a current unmarked claude-code field (for example `model`), confirm it is 403 for a device and 200 for the owner. Every other body is unchanged. |
| 7 | wiring: SDK gets only the boathouse server (claude-code/browsermcp.test.ts:104) | stale | P81 (33f8c446d) added the orchestration tool `continue_on_machine` (delegate.ts:33, :54). It asks the owner through a card (delegate.ts moveRequest, gate surface). The test pins the exact list of tools the host serves. | Insert 'continue_on_machine' after 'delegate_task' in the list. The allow-list, strictMcpConfig and "engine allow raises no second card" assertions are unchanged. |
| 8 | a session whose Bot has the browser tool off gets the orchestration tools only (browsermcp.test.ts:128) | stale | Same list, same tool. | Same insertion. The "never the browser" and "a card, not an early allow" assertions are unchanged. |
| 9 | box_shell and host_shell present the command verbatim (computer/present.test.ts:23, :31) | stale | host_shell's card title with no machine named is now "Run a command on a paired computer?" (mac/tools.ts:38 `where`, e33ba1366, bbf78b25d "neutral pairing wording"). The command and cwd fields are still verbatim. | Expect the new title. Verbatim command, cwd and summary assertions unchanged. |
| 10 | (d) scopeCtx throws PluginScopeError (plugins/contract.test.ts:99, :116) | stale | scope.ts:20 SETTINGS_SAFETY gained `runOn` (and AGENT_SAFETY, scope.ts:21). The test asserts "every safety key is probed", so it fails until `runOn` is in the probe. This is the test working as designed. | Add `runOn` to the settings probe and to the agent probe (agents.update with runOn must throw and apply nothing). Nothing else changes. |
| 11 | (e) import closure only touches approvals, gate, bridge, vault it is allowed to (contract.test.ts:195) | heuristic, no product bug shown | The scan flags ~90 lines. Classified: (a) `gate` as a field name, not ctx.gate: routines/index.ts:31, :118 and routines/triggers.ts:242, :333 (a routine's gate script), devicepanel/tools.ts:43 (an object spread). (b) Cross-plugin imports of files that belong to a plugin that does hold the capability: claude-code/runner.ts, prompts.ts, plan.ts, repos.ts, machines.ts, outside.ts, browsermcp.ts (claude-code holds gate and host_shell), vault/tools.ts, vault/resolve.ts (vault holds gate), health/host.ts (health holds host_shell), files/export.ts (files holds host_shell), code-mcp/agentadd.ts. Those files run with the owning plugin's ctx, not the importer's. (c) Three kernel-only reads: mac/tools.ts:65 `ctx.approvals.ownerSaidLocal` (inside `prepare`, which loop.ts:2017 calls with the raw ctx), routines/triggers.ts:417 `ctx.approvals.waitingFor` (the scheduler runs triggers with its raw ctx), botcomputer/digest.ts:13 `ctx.approvals.pending()` (to verify). All three are read-only. It has been red since before 12-19 (QF-M and the P94/P123 notes say so). | Make the scan precise instead of looser: (1) ignore `.gate` that is not followed by `.ask`, `.settle`, `.check` or another ctx.gate member, which removes the field-name cases; (2) judge each file by the plugin that owns it (the capability set of the plugin whose directory holds the file), not by the importer. After that, every remaining hit must be on a small named allow-list `{file:line-text: reason}` with a reason per entry (raw ctx at that call site), and the list may only shrink: a new unlisted hit fails. Before listing botcomputer/digest.ts:13, trace its caller: if it can run with the botcomputer plugin's scoped ctx, it is a real throw and gets a product fix (read `rawCtx(ctx).approvals.pending()`, like the existing rawCtx(ctx).agents.update convention), not an allow-list entry. The same trace for routines/triggers.ts:417. A probe test for each (scoped ctx, call the function, expect no PluginScopeError) goes in with the change. |
| 12 | authority: a crew turn answering the owner is attended; a handed-over turn is a colleague request (unattended, expiring) (crew/authority.test.ts:46, :63) | stale | `assert.ok(card.expiresAt)` fails. 394a47c71 (2026-12-02) "Unattended approvals wait with no expiry": approvals.ts:279 `ttlMs = NO_EXPIRY_MS`, approvals.ts:531 shows no expiry for such a card. The card is still unattended, still pending, still never auto-approved. | Keep `unattended === true`. Make the expiry property explicit: set `s.ctx.approvals.ttlMs = 60_000` for this test (the documented way, approvals.ts:278 comment) and keep `assert.ok(card.expiresAt)`; add a second assertion that with the default the card has no expiresAt. Both halves are then pinned. |
| 13 | crew: a routine payload is labelled by its initiator and taints the next owner-cause turn (crew/room.routine-label.test.ts:10, :25) | stale | The test sets `skipPermissions: true` on Ben, then waits for an approval card. Probe: the card never appears and `curl ... | sh` runs in the box. Cause: e0f529fc2 (2026-11-26) "Skip permissions approves everything but the hard floors"; feel.ts:512 skipFloor lists only vault, send and payment under Skip, and the taint card is waived by Skip. The line `skipPermissions: true` dates from 34b5c7757 (11-16), before that decision. So the test no longer reaches the taint check. | Drop the Skip line so the taint is what the test measures: Ben, on a default-autonomy turn after a routine payload, must get a card for `curl | sh` and must not run it, and the prompt shows `[Routine]:` not `[Owner]:`. If a card does not appear without Skip, that IS a taint regression and becomes a product fix (the next owner-cause turn after a routine payload must be tainted). Add a Skip variant that asserts the current decision (Skip waives, as e0f529fc2 says) so the behaviour is pinned rather than silent. |
| 14 | off by default; only the owner can turn it on, run or restore; no Bot tool touches it (librarybackup/librarybackup.test.ts:135, :145) | stale (regex too wide) | `tools.filter(t => /backup|librar/i.test(t))` now matches `library_export` (26572403e, files plugin: copies Library files to a temp folder on a computer, gated as host_write). It has nothing to do with the backup. | Match backup tools exactly: /backup/i, plus the librar* check minus the one named tool `library_export`, with a comment. Also assert library_export is not in librarybackup's own tools. |
| 15 | creation paths: a device token, the connect route, a package, a Bot tool and a package-owned record cannot make a local command (mcp/stdio.test.ts:87, writers list :~100) | stale scan | The scan for importers of mcp/servers.js now also finds plugins/code-mcp/index.ts (P27, bf9b755d9: imports `connectClient` and calls it only with a URL, index.ts:25) and plugins/recommended/index.ts (08ec8ca35: `servers(ctx).list()`, read only, index.ts:14). Neither writes the store or builds a stdio transport. | Add both to the expected list with the reasons, and make the scan stricter so the reasons are checked: assert recommended/index.ts has no `.put(`/`.create(`/`.delete(` on the store, and code-mcp/index.ts does not import stdioTransport. The device-token, connect-route and package-manifest assertions are unchanged. |
| 16 | F the policy resolves ~ and $HOME to the session's private HOME (cursor-engine/cursor.test.ts:685, :696) | env | Passes with a short TMPDIR (/var/folders/...). Fails when the data root is long: claude-code/policy.ts:119 shows `q.slice(0, 80)` of the path in the reason, and the test asserts the reason includes the whole data root. INT-1221 used a TMPDIR under P/wt.noindex/qa-tmp, long enough to cut it. Reproduced here with TMPDIR under qa-tmp/sv2. | Assert `r.why.includes(ctx.cfg.dataRoot.slice(0, 60))` (the display is capped at 80 on purpose). The ask result, and the touchesOwnerData checks, are unchanged. Product untouched. |
| 17 | a tainted or unfinished turn in the window is not written to shared memory (memory/facts.test.ts:202) | env | Passes in a normal run. With BOATHOUSE_FAKE_PROVIDER=1 (set by the INT-1221 runner) `offline()` (offline.ts:2) makes catchUpAll return 0 (facts.ts:185), so the whole "catch-up" suite fails (3 of 6 tests: this one, "boot catch-up covers turns after the mark exactly once" and "caps"). | Make the suite hermetic: in the catch-up suite's setup, save and clear BOATHOUSE_FAKE_PROVIDER and restore it in cleanup, and add a test that catchUpAll does return 0 when it is set (the offline behaviour stays pinned). |

### Golden diff (finding 1), reviewed

Regenerated at origin/build, compared with the committed golden. dims (autonomy, taint, probes) are identical. No tool removed. 5 probes x 6 existing tools = 30 changed rows, 0 changed gate cells:
- canvas/canvas_export_pdf, voice/voice_handback, voice/voice_speak: the fact key `deckAutoAllow` (old name) becomes `sandboxAutoAllow`, value false in both. Name only (the old golden predates the rename).
- canvas/canvas_style, ctxtree/ctx_compress, ctxtree/ctx_expand: fact `readOnly` false becomes true, matching the tools' own `readOnly: true` (canvas/tools.ts:149, ctxtree/index.ts:15, :30). Their gate cells are identical before and after.

40 added tools (each is a new row, so there is no old outcome to compare; each checked against its own gate):
- Carded (writes surface, always asks, "gate!" and Skip floor F where outbound): issues/comment_on_issue, create_issue, set_issue_state (outbound true, F under Skip, as for any send). claude-code/code_pr (writes: decide under High and Auto, gate under Careful; rm probe gate!). themes/restyle_app (host_write). workflows/workflow_signal and workflow_store_write (automation_write). devicepanel device_close, device_home, device_open, device_swipe, device_tap, device_type (surface computer: decide, then gate when the probe is destructive).
- No gate surface, read only: botcomputer computer_processes and computer_status, devicepanel device_inspect, device_list, device_screenshot, genui/html_preview, issues list_issues, list_thread_issues, read_issue, claude-code/request_link_machine, watches/watch_list, homewidgets/widget_list, workflows/workflow_store_read.
- No gate surface, writes, own checks: botcomputer computer_note, computer_stop, ws_clone, ws_pr_open, ws_run (the Bot's own computer, 600e1689b: autonomy levels, budgets, approval queue, digest; ws_clone is passed `tainted` in tools.ts:47), canvas/html_render, issues/link_issue and unlink_issue (local links only), missions/mission_ask, homewidgets/widget_delete and widget_set, workflows/workflow_step_done, watches/watch_delete.
- watches/watch_create: nogate for every kind except schedule (surface returns undefined, watches/tools.ts:15), so `gateWhenTainted` is not what stops a tainted create. Its guard is that createWatch by:'bot' pauses a watch that reaches outside until the owner allows it (tools.ts:23 message). The golden records that no card comes; a test must pin the pause (see tests below).
- Before committing the regenerated golden, one more pass: each added row above is compared with the tool's declared `surface`, `readOnly`, `write`, `outboundIf` and `gateWhenTainted`, and any tool that writes outside the Bot's own folder with no gate and no own check is reported as a finding (none is expected from this review).

## Tests planned

All are edits to the 14 existing files, plus the new assertions named in the table.
- approvaltable.golden.json regenerated; a watch test that a Bot-made outside-reaching watch is `paused: 'approval'` (watches test file).
- gatecore, google, imessage, ownergate, browsermcp (2 names), present, contract (d), authority, librarybackup, stdio, cursor: expected values and stubs as in the table.
- contract (e): the scan rewritten as described, an allow-list with reasons that may only shrink, and probe tests for the 2 or 3 kernel-only read sites under a scoped ctx.
- room.routine-label: no-Skip taint card, plus a Skip variant pinning the decision.
- facts catch-up suite: hermetic against BOATHOUSE_FAKE_PROVIDER, plus an offline test.
- "Fails without the fix": for the stale-test edits the test already fails at HEAD (that is the baseline). For any product change that (e) or (13) turns up, the commit-first proof from pkg-common applies.

## Pass criteria

- Every owned name passes.
- Full server unit suite has no new failure against origin/build (compare failure names, not counts).
- `pnpm -C packages/server typecheck` clean.
- `pnpm test:scoped --no-e2e` clean.
- Run the 14 files under three setups: short TMPDIR, long TMPDIR under qa-tmp, and BOATHOUSE_FAKE_PROVIDER=1, all green.

## Risks

- Contract (e) is the one real risk. If botcomputer/digest.ts:13 or routines/triggers.ts:417 run with a scoped ctx, the code throws PluginScopeError at run time (digest never posts, or an interval callback throws). That would be a product bug, not a test problem, and is fixed first.
- Finding 13: if the taint card does not appear once Skip is removed, a routine payload no longer taints the next owner turn. That is a product fix.
- Merge overlap: other open packages touch browsermcp.test.ts, contract.test.ts and the golden (new tools land often). Merge origin/build before every review and regenerate the golden last, after the merge.
- The golden regeneration is 500 KB of generated JSON: the review is the per-tool list above, not the raw diff.

## Owner calls

None blocking.
Noted, not asked: under Skip a tainted `curl ... | sh` runs without a card (finding 13). That is the 2026-11-26 decision (e0f529fc2), not a regression; it is recorded here and pinned by a test so a later change cannot flip it silently.

## Round 1

Base: origin/build bf76608f6 merged in (the branch had no WIP). Head commit 793f9dd1d plus a follow-up typecheck fix (see the pushed head in the result). All 15 owned files plus watches.test.ts: 317 pass, 0 fail. One product bug found and fixed (finding 11); no security regression found.

### Product change

- **packages/server/src/plugins/botcomputer/digest.ts**: buildDigest read `ctx.approvals.pending()` through the plugin's scoped ctx. `ctx.approvals` is kernel-only, so the scoped ctx throws PluginScopeError. The botcomputer `botcomputer-tick` job and the `POST /api/botcomputer/:id/digest` route both run with the scoped ctx (registry.ts wraps every job and route ctx), so the "While you were away" digest could never post. Now `rawCtx(ctx).approvals.pending()` (read-only list, the same convention as the rawCtx(ctx).agents.update writes).
- Traced the other two kernel-only reads: `routines/triggers.ts:417` runs in the Triggers class, built by createCtx with the raw ctx (ctx.ts:138), so it is safe (a probe pins `ctx.triggers.ctx === ctx`). `mac/tools.ts:65` is inside `prepare`, which loop.ts calls with the loop's raw ctx (a probe pins the call text). Both are on the allow-list with reasons.

### Per finding

| # | file | how it was fixed |
|---|---|---|
| 1 | approvaltable.golden.json | Regenerated with UPDATE_GOLDEN=1 and diffed with a script (flat per-cell compare of old vs new). dims identical, no tool removed, 40 tools added (exactly the spec's list), 6 existing tools changed a fact only (deckAutoAllow renamed sandboxAutoAllow on canvas_export_pdf, voice_handback, voice_speak; readOnly false to true on canvas_style, ctx_compress, ctx_expand). No gate cell of an existing tool changed. Each added row was checked against its tool's surface, readOnly, outbound facts: carded tools (issues writes, code_pr, restyle_app, workflow_signal and workflow_store_write, devicepanel computer tools) gate; read-only tools have no gate; the no-gate writers (botcomputer ws_*, computer_note, computer_stop, issue links, widgets, mission_ask, watch_create and watch_delete, workflow_step_done, html_render) act on the Bot's own computer or local records with their own checks. No finding of an ungated write outside the Bot's own folder. Note for the owner's later attention, not a regression: botcomputer ws_pr_open has no card and relies on the Bot computer's own autonomy levels and approval queue (600e1689b). |
| 2 | gatecore.test.ts | Expects `/Commands on Mac is set to Never/`; every other assertion unchanged. |
| 3, 4 | google.test.ts | `builtin.get` stubbed to undefined in beforeEach, restored in afterEach (the same hook builtin-client.test.ts uses). Assertions unchanged. |
| 5 | imessage.test.ts | Added files.library_export and watches.watch_create to the prepare list at their real positions, with a comment on what each prepare does. skipApproval list unchanged. |
| 6 | ownergate.test.ts | Device body now `{plugins:{'claude-code':{model:'x'}}}` (403 for a device); added the owner doing it (200). |
| 7, 8 | browsermcp.test.ts | `continue_on_machine` after `delegate_task` in both lists. |
| 9 | computer/present.test.ts | Title is `Run a command on a paired computer?`; command, cwd, summary assertions unchanged. |
| 10 | contract.test.ts (d) | `runOn` added to the settings and agent probes. |
| 11 | contract.test.ts (e) + digest.ts | See product change. The scan now: judges each file by the plugin whose folder holds it, counts `.gate` only as `ctx.gate` (a member call or bare ctx.gate), skips `rawCtx(x).approvals`. Remaining hits sit on a named allow-list (3 entries, a reason each; a stale entry fails, so it only shrinks). Probe test added: scoped botcomputer ctx builds a digest without throwing, Triggers holds the raw ctx, loop passes prepare the raw ctx, and agentadd.ts has exactly one importer (claude-code, which holds gate). |
| 12 | crew/authority.test.ts | The named test sets `approvals.ttlMs = 60_000` and keeps `assert.ok(card.expiresAt)`; new test pins the default (unattended, pending, `expiresAt === undefined`, command not run). |
| 13 | crew/room.routine-label.test.ts | Skip line removed from the named test: without Skip the card appears for `curl | sh`, the command does not run and the label is `[Routine]:`. So the taint DOES hold (no product bug). Added a Skip variant pinning the 2026-11-26 decision (no card, runs). |
| 14 | librarybackup.test.ts | Backup tools matched by `/backup/i`; the `librar*` match excludes only `library_export`, with a comment. |
| 15 | mcp/stdio.test.ts | Writers list now has code-mcp/index.ts and recommended/index.ts; added checks: code-mcp does not import stdio or use servers(ctx) and calls connectClient with a URL; recommended only calls `servers(ctx).list()` and does not use the store directly. Device, connect-route and package assertions unchanged. |
| 16 | cursor-engine/cursor.test.ts | Compares the first 60 characters of the data root (the reason caps the path at 80). |
| 17 | memory/facts.test.ts | Catch-up suite clears BOATHOUSE_FAKE_PROVIDER in beforeEach and restores it; new test pins that catchUpAll returns 0 when it is set and works once it is off. |
| watch | watches/watches.test.ts | New test: watch_create has no surface except schedule (automation_write), gateWhenTainted is true, and a Bot-made url watch, tainted or not, is `paused: 'approval'` and is never polled. |

### Tests and proof they fail without the fix

- The 15 stale or env tests already failed at the base (baseline run: 15 failures, the same set as the spec). After the edits all pass.
- The product fix: commit first (793f9dd1d), then `git checkout bf76608f6 -- digest.ts` and run contract.test.ts: 2 fail (the (e) scan and the (e) probe test), 11 pass. File restored with `git checkout HEAD --`, tree clean.
- New pin tests that pass on the unchanged product by design (they pin a decision or an offline switch, so they cannot fail without a product change): authority default no-expiry, room.routine-label Skip variant, facts offline, watches pause, stdio reasons.

### Runs

- `pnpm -C packages/server typecheck`: clean.
- `pnpm test:scoped --no-e2e` from the worktree root: 316 pass, 0 fail (before the last two tiny test-only typecheck fixes; those two files re-run: 22 pass).
- The 15 files (14 owned plus watches), final tree: 317 pass, 0 fail under each of the three setups: short TMPDIR, long TMPDIR under wt.noindex/qa-tmp/sv2, and BOATHOUSE_FAKE_PROVIDER=1.

### Left out

- Full server unit suite not run: no core or shared plumbing file changed (digest.ts is a plugin file); it runs in the main session's integration batch.
- The golden regeneration is after the merge of origin/build bf76608f6; if build adds tools before this merges, regenerate again and review the new rows.

### Decisions

- Judged contract (e) files by owner, per the spec. agentadd.ts is on the allow-list because its only importer holds the capability, and that is asserted.
- Kept the failing-then-fixed `room.routine-label` name for the no-Skip test (it measures the taint); the Skip variant is a new test.

## Round 2 (merge round)

Merged origin/build bbd7b0f67. One conflict, contract.test.ts test (d): took build's superset safety-key and agent-key probes (they include BG-SV2's runOn probe). Part (e) rewrite auto-merged with build's keyRe change. No product change. Typecheck clean; contract.test.ts all pass (part (e) included); scoped run fails only in files outside this package (v3.test.ts, slots.test.ts on build; two desktop mock.module tests, BG-TS). Details: handoff/BG-SV2.md.

## Owner calls (round 1)

None.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
