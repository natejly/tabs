# Parity plan review tf-rs 1
Verdict: changes.

Scope: terminal-files (PTF-1 to PTF-11, PTF-T1, PTF-T2) and remote-settings (PRS-1 to PRS-11, PRS-14 to PRS-22, PRS-T1, PRS-T2). Everything was read at bf76608f6 from git objects only.

Checked and found sound:
- All four alreadyFixed claims (remote-devices-11, settings-misc-01, settings-misc-02, settings-misc-25) are true.
  - Each of the six named tests is in audit-1219/baseline/build-68a506a21/bg-dl.names (lines 4, 7, 9, 12, 13, 20).
  - The code exists: `main/tailscale.ts` has `parseStatus` and serve handling.
- Every PARTIAL, MISSING and DONE_RED row of terminal-files, remote-devices and settings-misc has a package, a handedToMOS entry or an ownerOptions entry.
- The gaps I spot-checked are real at bf76608f6:
  - `termLinks.ts:6-7`: only backslash-escaped spaces.
  - No `linkHandler` and no `stopOnSettle` anywhere in `packages`.
  - `autoSettleDue` has no running-process check.
  - `Files.tsx:237`: "No preview for this file" for a binary.
  - `reviewComments.ts:95` and `:118`: the chip says "the terminal".
  - `useTermRunning.ts`: fixed 5 s poll.
  - `inspect.ts:171,192,193,199`: unguarded `decodeURIComponent`.
  - `sim.ts:22`: `shutdown` swallows errors.
  - `Parity.swift:222`: "min ago" hard-coded.
  - `main/server.ts`: routes race only at launch.
  - `appearance.ts:132-133`: html gets only data-theme.
  - No `viewmeta` or `allowMissing`.
- Most waitsFor lists are right, because `waves.json` `autoGates` adds the in-flight branches for every shared hard file.

## Blocking items

### 1. PTF-4, PTF-11 and PTF-T2: the file split leaves the viewer text wiring owned by nobody
- **Problem.** PLAN split PTF-4 into PTF-4 (wiring) and PTF-11 (helpers). The two file lists no longer match what the sub-items need.
  - PTF-4 (plan.json) lists `Files.tsx, FileViews.tsx, DocViewers.tsx, docviewers.css, CsvView.tsx, PdfView.tsx, FileViewer.tsx`. It lists none of `lib/csv.ts`, `textFold.ts`, `termText.ts` or `fileText.ts`.
  - PTF-11 lists only those four lib files. It lists none of `CsvView.tsx`, `PdfView.tsx` or `FileViews.tsx`.
  - The PTF-4 section text still holds sub-items 3, 5, 7 and 8.
    - Item 3: `CsvView` and the Files branch call `sniffDelimiter`.
    - Item 5: `PdfView.tsx:117-118` uses `textFold`.
    - Item 7: `NotebookPreview` in `FileViews.tsx:238` calls `stripTerminalControls` and renders `text/markdown`.
    - Item 8: `SHEBANG` in `fileText.ts`.
  - PTF-11 waits for PTF-4, so PTF-4 would import helpers that do not exist yet.
  - Row 44 ("matches across line breaks, hyphenation, ligatures, accents") needs `textFold` wired into `PdfView`. No package does that.
  - PTF-T2 (`notebookPreview.test`, row 48) says it "runs after PTF-4's output fixes", but those fixes are now in PTF-11. PTF-T2 waits for PTF-4 and PTF-5 only.
- **Evidence.**
  - plan.json PTF-4 and PTF-11 `files`.
  - terminal-files.md lines 166-215 (sub-items 3, 5, 7, 8), 434-441 (PTF-11 "Files"), 473-505 (PTF-T2).
  - `FileViews.tsx:238`; `PdfView.tsx:117-118` (per the section).
- **Fix.**
  - Make PTF-11 first. It has no dependency on PTF-4 once it only adds the pure helpers, and PTF-4 waits for PTF-11.
  - Or move the wiring (`CsvView.tsx`, `PdfView.tsx`, and the notebook part of `FileViews.tsx`) into PTF-11's file list and say so in the section.
  - Rewrite the PTF-4 and PTF-11 sections so each sub-item has exactly one owner.
  - Add PTF-11 to PTF-T2's waitsFor.

### 2. PRS-3 and PRS-21: the machine-hello fields touch files that neither package lists
- **Problem.** Both packages put a new field into the daemon hello and onto the machine row. Their file lists miss the files that carry it.
  - PRS-3 (uptime flag, `computer_load`):
    - The hello is built in `packages/daemon/src/main.ts:122`, and `UcHelloRequest` is defined at `packages/protocol/src/index.ts:2166` (a shared type edit, which the soft-file rule forbids).
    - `computer_load` needs a tool registration file. The section names `delegatemachine.ts`.
    - PRS-3's plan.json files are `machines.ts, balance.ts, health/host.ts, daemon/mesh.ts, daemon/load.ts`. They lack `daemon/main.ts`, `protocol/index.ts` and `delegatemachine.ts`.
  - PRS-21 (SSH targets):
    - Sub-item 4 says the daemon advertises SSH targets in its hello and the machine row carries them.
    - Its plan.json files are `remoteEditor.ts, editorPref.ts, OpenInEditor.tsx, daemon/sshtargets.ts`. They lack `daemon/main.ts`, `machines.ts` and the protocol type.
    - Those files are in PRS-3's list, but PRS-21 does not wait for PRS-3.
    - The old PRS-3 section's sub-item 4 text is the only spec and was cut away from PRS-3's file list.
  - `delegatemachine.ts` and `machines.ts` are also edited by PAT-10 (plan.json), so the collision is real.
- **Evidence.**
  - `git show bf76608f6:packages/daemon/src/main.ts` (hello at line 122).
  - `protocol/src/index.ts:2166`.
  - remote-settings.md PRS-3 section, sub-items 1, 3 and 4; plan.json PRS-3 and PRS-21 `files`.
- **Fix.**
  - Add `daemon/src/main.ts`, `delegatemachine.ts` and a new protocol file for the hello and machine fields (for example `protocol/src/machineHello.ts` plus one export line) to PRS-3.
  - Give PRS-21 the same hello files, and make it wait for PRS-3.
  - Or fold PRS-21 back into PRS-3, which is size S plus S and shares those files.

### 3. PRS-22: file list misses `tabs/main.ts`, and the package is too big for one round
- **Problem.**
  - Sub-item 53b adds `tabs update [version] --channel --allow-downgrade --yes`. At bf76608f6 `daemon/src/tabs/main.ts` dispatches commands in a switch (lines 61-78) and has no `update` case. PRS-22's files list `tabs/update.ts` (new) but not `main.ts`. PRS-7 and PRS-19 do edit `main.ts`, so the wave tool cannot see this collision.
  - `server/plugins/recovery/update.ts` and `daemon/tabs/update.ts` are not at bf76608f6. They are new files, but the PRS-22 section does not say so.
  - One M package holds seven sub-items across 9 files: DB snapshot and restore in the daemon, a remote "Update server" route over the mesh relay, a CLI command, track sync to connected machines, and a schema-aware downgrade block. Rows 53 and 54 are separate behaviours.
- **Evidence.**
  - `git show bf76608f6:packages/daemon/src/tabs/main.ts` (switch, lines 61-78).
  - `git ls-tree`: no `recovery/update.ts` and no `tabs/update.ts`.
  - remote-settings.md PRS-6 sub-items 4 to 7 and PRS-22 stub.
- **Fix.**
  - Add `daemon/src/tabs/main.ts` to PRS-22, and make it wait for PRS-7 so the shared file is ordered.
  - Mark the two new files as new in the section.
  - Split into PRS-22 (snapshot and rollback, `tabs update`, remote update route: row 53) and PRS-23 (track sync and the downgrade block: row 54).

### 4. PRS-19: the `previewTunnel` limit is called not applicable on a false premise
- **Problem.** The notApplicable entry says "Tabs has no preview tunnel feature to limit". Tabs has one.
  - `packages/desktop/src/renderer/src/lib/previewTunnel.ts` and `test/previewTunnel.test.ts` exist.
  - PTF-1 sub-item 4 reuses `api.forwardPort` and the forwarded-ports setting.
  - DECISIONS answer 3 names tunnels and port forwarding as built features.
  - The row (remote-devices-58, PARTIAL) is "no limits schema", and the owner said to build every row. DECISIONS accepts only five reasons for not building, and none fits.
- **Evidence.**
  - `ls-tree` shows `lib/previewTunnel.ts` and `test/previewTunnel.test.ts` at bf76608f6.
  - plan.json notApplicable key "remote-devices-58: previewTunnel limit".
  - DECISIONS.md line 6.
- **Fix.** Remove the call. Add a `previewTunnel` (port forwarding) member to the `limits` schema in PRS-19, enforced where the forward starts, with a test that it refuses with the policy reason. If PRS-19 is too big, put it in the same package that holds the `clients` limit.

### 5. PRS-10, PRS-9, PRS-14 and PRS-15: protocol `index.ts` type edits are not in the file lists
- **Problem.**
  - PRS-10 changes `density: 'compact' | 'default' | 'comfortable'` (`protocol/src/index.ts:236`) to a 12-20 px interface size with migration of the old values. That is a shared type edit.
  - PRS-9 (title instructions, start-from-remote) and PRS-14 (usage consent switch) add Settings or CodeConfig fields.
  - PLAN.md softFiles says shared type edits in `protocol/src/index.ts` are not allowed in a soft package. Their sections list `P/index.ts`, but plan.json lists it for none of them. Only PCO-2 and PBS-11 list it.
  - So the wave tool does not serialise these edits against each other or against the in-flight packages that change `index.ts` (QF-C1, QF-F1, QF-E2, QF-M, MA-3, NM-D1, GP-2, INT-1, INT-2, NM-S1).
- **Evidence.**
  - `protocol/src/index.ts:236`.
  - remote-settings.md PRS-10 "Files", PRS-9 "Files".
  - plan.json `files` for PRS-9, PRS-10, PRS-14 and PRS-15, and PLAN.md "Soft files".
- **Fix.** Add `packages/protocol/src/index.ts` to the `files` of every package that changes a field of the Settings or CodeConfig interface. Or put each new field in a new protocol file plus one export line, as the soft rule requires. For the PRS-10 `density` change, which cannot be a new file, keep `index.ts` in the list so it is gated and ordered.

### 6. PGR-13 (settings-misc-54): the Codex background-compaction switch has no page to live on
- **Problem.**
  - PRS-15 moved the Codex compaction Labs flag to PGR-13 and said "a registry row next to the other compaction rows".
  - `pages/SettingsLabs.tsx` is hand-written JSX: one `SettingRow` per switch, each with its own handler. A registry row alone shows nothing on the Labs page.
  - PGR-13's plan.json files are `runner.ts, ccopts.ts, idlecompact.ts, sessionctl.ts, codeClaude.ts, settings-registry.ts, CodingEngine.tsx, CcStartOptions.tsx, tab/claude.ts`. They do not include `SettingsLabs.tsx`.
  - Row settings-misc-54 ("Labs lacks ... Codex background compaction") is then only half covered.
- **Evidence.**
  - `git show bf76608f6:packages/desktop/src/renderer/src/pages/SettingsLabs.tsx` (the 5 hand-coded rows).
  - plan.json PGR-13 `files`.
  - remote-settings.md PRS-15 "PLAN.md change".
- **Fix.**
  - Add `SettingsLabs.tsx` to PGR-13, and make it wait for PRS-5 and PRS-15 (same file).
  - Or move only the Labs switch back to PRS-15, with a waitsFor on PGR-13 for the flag name.

## Non-blocking items

- **remote-devices-15.** The row note says Tabs has an area allow-list and T3 has per-area read and operate levels. PRS-T1 says to "report rather than build". The row is DONE_UNTESTED, so this is not a silent drop. But "build every row" argues for either building read versus operate or recording an owner decision. Suggest the main session put it in ownerOptions.
- **PRS-5 (local guest links).**
  - The package is sized M but holds a new plugin, a public unauthenticated page, an event stream, a guest request queue with limits, a Labs switch, and a mandatory security review. It should be L, or split into store and routes versus page and requests.
  - If the owner drops the guest family (DECISIONS item 6), remote-devices-32 (MISSING) and the guest part of settings-misc-54 then have no package. They must be added to ownerOptions, and plan.json does not yet do that.
- **PRS-R1 removal.** After BG-DL merges, re-running tailscaleServe, settingsPages, settingsRegistry and shortcuts tests is a note in the plan, not a task. Make it a line in the main session's after-merge checklist. If one stays red, the four rows go back to DONE_RED with no owner.
- **Linux handling is inconsistent.**
  - The terminal-files-10 N/A says Tabs is macOS only, and PTF-2 still builds the off-Mac Ctrl+Insert and Shift+Insert keys.
  - PRS-6 builds a systemd unit and PRS-7 builds `/etc/tabs/policy.json` for Linux.
  - docs/shipping.md calls the release workflow "no Windows or Linux". Pick one stance and reword the PTF-2 and PRS-6 sections to match. Not a drop, only inconsistent.
- **PTF-2 and PTF-1** both edit `TermView.tsx` and `TermPane.tsx`. The section says PTF-2 waits for PTF-1, but plan.json gives PTF-2 `waitsFor: [TAB-8]` only. The wave tool separates them (waves 2 and 3), so this is safe today. Restore the explicit PTF-1 wait so a later re-wave cannot swap them.
- **PRS-15 and PRS-5** both edit `SettingsLabs.tsx`. The section says PRS-5 before PRS-15, with no wait in plan.json. Same remark.
- **PTF-T2** waits for PTF-4 and PTF-5 but not for PTF-1 and PTF-3. The section lists them because all four edit `viewroutes.ts`. The tool orders them. Add the waits for clarity.
- **terminal-files-58 "path-completion browse for files" N/A.** The row's own evidence lists it as missing. The reason (Go to file and the folder browser cover the need) is plausible but is a design judgment, not one of the five DECISIONS reasons. The main session accepted the call. Say so in the PTF-1 section.
- **settings-misc-43 (Diagnostics).** PRS-T1 tests "the Dev mode gate" and keeps the page behind Dev mode, citing BACKLOG-2. DECISIONS "Match T3 fully" overrides earlier cuts that put features behind Dev mode. If T3 shows the page always, this is a gap. PRS-T1 should compare with the T3 row before it asserts the gate.
- **Test lists in plan.json.** Packages extend existing shared test files (`termKeys.test.ts`, `reviewComments.test.ts`, `lifecycle.test.ts`, `projectactions.test.ts`, `inspect.test.ts`, `unlock.test.ts`, `display-settings.test.ts`) that are not in their `files`. The wave tool cannot see a collision on them. Low risk, but list them.
- **PRS-T2** (9 rows, 4 test files, 3 CLI modules, and "build what the test shows is missing") is at the top of size M. Settings-misc-22 and -24 may expose real product gaps across several unlisted files. Consider splitting the CLI rows (44 to 47, 51) from the Settings rows (08, 22, 24, 56).
- **PRS-17, PRS-19 and PRS-20** exceed 12 files on purpose (mechanical edits). Accepted.
