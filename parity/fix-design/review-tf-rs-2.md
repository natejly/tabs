# Parity plan review tf-rs 2
Verdict: changes.

Scope: terminal-files (PTF-1 to PTF-11, PTF-T1, PTF-T2) and remote-settings (PRS-1 to PRS-4, PRS-6 to PRS-11, PRS-14 to PRS-20, PRS-22 to PRS-24, PRS-T1, PRS-T2). Everything was read at bf76608f6 from git objects only. T3 was read as git objects of refs/t3code (data only). Nothing was run.

## Round-1 blocking items

| # | Item | Status | Evidence |
|---|---|---|---|
| 1 | PTF-4, PTF-11, PTF-T2 file split | fixed | PTF-11 (plan.json) owns `lib/csv.ts, textFold.ts, termText.ts, fileText.ts` and has no waits; PTF-4 waits for PTF-11 and owns CsvView, PdfView, FileViews (NotebookPreview), Files, DocViewers; PTF-T2 waits for PTF-4, PTF-5, PTF-11, PTF-1, PTF-3. Each PTF-4 sub-item has one owner in terminal-files.md:170-187. Gaps are real: `fileText.ts:54` SHEBANG knows sh, python, node only; `PdfView.tsx:117-118` plain substring find; `FileViews.tsx:238` notebook output has no markdown or control-strip path; `Files.tsx:237` "No preview for this file"; `lib/textFold.ts` and `lib/termText.ts` are absent. |
| 2 | PRS-3 and PRS-21 hello fields | still open (partly fixed) | Daemon `main.ts`, `delegatemachine.ts`, `sshtargets.ts` and a new `protocol/machineHello.ts` are now listed and PRS-21 is folded in. But the server file that copies hello fields onto the machine row is still unlisted: new item A below. |
| 3 | PRS-22 file list and size | still open (partly fixed) | Split into PRS-22 (row 53) and PRS-23 (row 54), `tabs/main.ts` added, waits on PRS-7 and PRS-19, new files marked new (`ls-tree` confirms `recovery/update.ts`, `tabs/update.ts` absent). But the route mount and the row-54 mechanism are unlisted: new items B and C below. |
| 4 | PRS-19 previewTunnel not applicable | fixed | The entry is gone from plan.json notApplicable (only connect, telemetry and layout limits remain). PRS-19 builds it in `devices/ports.ts`; `ports.ts:93` is `POST /api/mesh/forward` and `lib/previewTunnel.ts` exists. (Stale text remains in the md files: non-blocking item 1.) |
| 5 | protocol `index.ts` type edits | fixed | PRS-9, PRS-10, PRS-14 and PRS-11 now add keys through `settingsKeys/prs-N.ts` (rule 10, PRC-4); PRS-10 keeps `density` and adds `interfaceTextSize`, mapped from the old value (`appearance.ts:61` applies density as a zoom, so the scale stays in `appearance.ts`). PRS-24 lists `protocol/index.ts` for its one export line, so it is gated. |
| 6 | PGR-13 Labs switch | fixed | The switch is built in PRS-15 (`SettingsLabs.tsx` is listed, as the review's second option said); PRS-15 waits for PGR-13, which has `settingsKeys/pgr-13.ts` for `codeBackgroundCompaction`. PRS-5 is gone, so the SettingsLabs.tsx collision is gone too. |

## New blocking items

### A. PRS-3: the machine row cannot carry `oftenOffline` or `sshTargets` without `server/src/bridge.ts`
- **Problem.** The daemon hello reaches the server at `bridge.ts:591` (`app.post('/hello')`) and `Bridge.hello()` (`bridge.ts:172-188`) builds the `Machine` row from named fields only: `bootId`, `caps`, `capabilities`, `localToolPermissionCeiling` and so on, each copied by hand. A new hello field is dropped there, so `machines.ts`, `balance.ts` (`pickFreest`) and the iOS list never see it. The `Machine` type is at `protocol/index.ts` near 1300. PRS-3's files (plan.json and the section) list neither `bridge.ts` nor a bridge test. The section's own wording ("the machine row carries them") needs the copy.
- **Evidence.** `git show bf76608f6:packages/server/src/bridge.ts` lines 172-195; PRS-3 `files` in plan.json; `inflight-files.json` lines 85-137 (QF-F1) list `bridge.ts`, so the wave tool would gate PRS-3 on QF-F1 once it is listed. Today PRS-3 sits in wave 0 ungated. PRS-2 also lists `bridge.ts`.
- **Fix.** Add `packages/server/src/bridge.ts` and its test file to PRS-3's `files`. In the section, say that `hello()` copies the two new fields (typed through `machineHello.ts`, no edit to the `Machine` interface) and that a hello without them leaves the row unchanged. Re-run waves.mjs: PRS-3 will wait on QF-F1 and be ordered against PRS-2.

### B. PRS-22: the new update route has no mount point, and `recovery/index.ts` is unlisted
- **Problem.** The recovery plugin registers every route inside `routes(app, ctx)` in `plugins/recovery/index.ts` (line 139; the service routes are at 151-162). A new file `recovery/update.ts` serves nothing until `index.ts` imports it and calls it. PRS-22's files list `recovery/update.ts` (new) but not `recovery/index.ts`. The in-flight QF-H touches `recovery/index.ts` (`inflight-files.json` line 506), so the tool cannot gate PRS-22 on it today.
- **Evidence.** `git show bf76608f6:packages/server/src/plugins/recovery/index.ts` lines 139-162; PRS-22 `files` in plan.json and remote-settings.md:515.
- **Fix.** Add `packages/server/src/plugins/recovery/index.ts` to PRS-22 (one import and one registration call, in the section). Re-run waves.mjs. Also list the tabs test file PRS-22 extends (see non-blocking item 5) or use a new test file.

### C. PRS-23: row 54 has no carrier for "track reaches connected machines" and no source for the schema number
- **Problem.**
  - Row remote-devices-54 says T3 "switches connected machines together and blocks a downgrade on schema changes" (merged-rows-3.json 3928). PRS-23 (a) says the Update track switch "also sets the track on connected machines", and lists only desktop main and renderer files plus `daemon/update.ts`. Desktop main talks to its own server. Reaching linked servers needs a server route and a receiving route on each linked server. PRS-23 lists no server file, and PRS-22's route (recovery/update.ts) is specified without a track parameter. The test "track change reaches linked servers" has nothing to run against.
  - (b) reads "the schema number in the update manifest". No update manifest exists at bf76608f6: `daemon/update.ts` fast-forwards a git checkout (`updateCheckout(io, channel = 'build')`, lines 15-23). The only schema number is `user_version` in `server/src/db.ts:97-113`, a core file (rule F5). The agent would have to invent a source, and could end up editing `db.ts`.
- **Evidence.** merged-rows-3.json lines 3922-3931; `daemon/update.ts:15-23`; `server/src/db.ts:97,113`; PRS-23 section remote-settings.md:520-526; PRS-22 section 511-518.
- **Fix.**
  - Say in PRS-22 that the owner-only update route and its linked-server forward carry an optional `channel` (the track), and that the receiving server applies it. Then PRS-23 lists `recovery/update.ts` (and `recovery/index.ts` if it adds a route) and waits for PRS-22 (it already does).
  - State the schema source: a read-only count of the migrations in the target ref's `db.ts` through `git show <target>:packages/server/src/db.ts` in `daemon/update.ts`, never an edit to `db.ts`. Unknown means refuse unless `--allow-downgrade`.
  - Name the new test file for the downgrade case.

## Spot-checks that held (about two thirds of the new or changed items)

- PRS-24: `scopeAllows` is `auth.ts:99`; its two callers are `http.ts:175` and `http.ts:204`; `plugins/types.ts:104` is `principalScopes`; `devices/index.ts:23` is the `scope` field and `:390` the scope map; `DeviceRow` is a JSON row, so a `level` field needs no migration. File list, waits (PRS-1, PRS-2, QF-F1, NM-S1) and core-file handling (the method hook in its own commit, rule F5) match the main-session call, item 6. `QF-F1` covers `auth.ts`, `http.ts`, `bridge.ts` and the devices files in `inflight-files.json`.
- PRS-T1: waits for PRS-24 and PRS-20. `levels.routes.test.ts` walks the route table and fails on a route it has no case for, which is the owner's condition.
- PRS-20 and settings-misc-43: `Settings.tsx:202-205` puts `DiagnosticsPage` on `advanced/server`; `nav.ts` lists that page in `ADVANCED_PAGES`; the 13 `diagnostics.*` registry rows point at `advanced/server` (`settings-registry.ts:365-377`); `Settings.tsx:191` has the `advanced` block to move it to. In refs/t3code (git objects), `SettingsSidebarNav.tsx:132` lists `/settings/diagnostics` under `/settings/maintenance` and neither it nor the diagnostics route has a developer check. The call is applied exactly. PRS-20 waits for PAT-10 (same `Settings.tsx`).
- PRS-19: `previewTunnel` limit enforced at `ports.ts:93`; the not-applicable entry is gone from plan.json; `ports.ts` is in the list.
- PRS-22 and PRS-7 and PRS-19: all three edit `daemon/tabs/main.ts`; the order PRS-7, PRS-19, PRS-22 is explicit, and `tabs/main.ts:61-78` has no `update` case. `tabs/policy.ts` is new, as PRS-7 says.
- PRS-15 and PGR-13: see round-1 item 6.
- PTF-1 section lines 41-42 state the path-completion not-applicable call; plan.json has the entry (line 194). composer-chat-30 (plan.json line 186): `lib/uploads.ts:3` says "There are no count or size limits", so the call is applied exactly.
- DECISIONS items 5 to 9 are applied exactly. PRS-5 is out of plan.json, the two ownerOptions entries exist, and PRS-15 no longer waits for it.
- Coverage of rows whose owner changed: remote-devices-25 (PRS-21 to PRS-3), remote-devices-53 and -54 (PRS-22, PRS-23), remote-devices-58 previewTunnel (PRS-19), remote-devices-15 (PRS-24 and PRS-T1), settings-misc-43 (PRS-20 and PRS-T1), settings-misc-54 (PRS-15), terminal-files rows 40, 44, 45, 48 (PTF-11, PTF-4, PTF-T2). All are built by their new owners, except for the three gaps above.

## Non-blocking items

1. **Stale text.** remote-settings.md (Not applicable table, line 622) and PLAN.md line 87 still list `remote-devices-58: previewTunnel limit` as not applicable. plan.json is right and the PRS-19 section says so. Strike the lines.
2. **PTF-4 size.** The section says size L, plan.json says M. It now owns four viewers' wiring, a new adapter, three new tests and a CSS file. Keep it, but make the two agree.
3. **PRS-19 UI.** The section says the locked forward control shows the policy reason in Environments and NewTabPage, but neither file is listed. The server refusal reason probably reaches the user through the normal error text. Say that, or list the file.
4. **Upgrade routes bypass `scopeAllows`.** WebSocket upgrades authenticate with their own `makeAuthenticate` call (for example `ports.ts:117-135`, the mesh tunnel). PRS-24's route-table test over `app` routes will not see them. The terminal socket refuses scoped tokens already, and the mesh tunnel is for linked servers, so this is low risk. Add one line to PRS-T1's test so the omission is deliberate.
5. **Shared test file.** PRS-22 extends `daemon/tabs/tabs.test.ts`, and PRS-T2 lists it in its `files` with no wait. Give PRS-22 a new test file, or add the wait.
6. **PRS-T1 and `Environments.tsx`.** The remote-devices-16 test extracts pure helpers from `Environments.tsx`, which PRS-1 and PRS-22 edit. It is not in PRS-T1's `files`. Low risk, as PRS-T1 runs late, but list it.
7. **PRS-20 size and title.** It is now about 20 files and holds a behaviour change (the Diagnostics move) under a "Locale-aware sizes" title. Add "and Diagnostics outside Dev mode" to the plan.json title so the next reader finds the row owner. Size M is the top end.
8. **PRS-22 DB ownership.** The DB files belong to the server's data root, which the daemon does not own. The section says "the daemon does it while the service is stopped". Name how the daemon learns the data root path (argument or `server.json`), so the agent does not guess.
9. **PRS-3 protocol export.** The new `machineHello.ts` needs its export line in `protocol/index.ts`. The soft-file rule allows leaving it out of `files`, but PRS-24 lists it. Pick one style.
10. Round-1 non-blocking items I did not reopen: PRS-R1 re-run note, the Linux stance, the PRS-T2 size.
