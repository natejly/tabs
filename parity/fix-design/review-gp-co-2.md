# Parity plan review gp-co 2
Verdict: changes.

Scope: PGR-1 to PGR-20, PGR-T1 to PGR-T5, PCO-1 to PCO-24, PCO-T1 after revision 1 and the main-session calls (plan.json, git-providers.md, composer.md, PLAN.md "Revision 1" and "Main-session calls on revision 1", DECISIONS "Parity after pass 3" 5 to 8 and "Parity fix plan after revision 1" 3 to 9). Read at bf76608f6 from git objects only. Nothing was run. About 40 file:line facts re-opened, every file in the plan.json lists of these groups checked against git (all "missing" files are new files), the in-flight overlap read from waves.json autoGates. The round-1 items are mostly fixed, but revision 1 wrote several new claims into the sections that are false at bf76608f6 or that have no file behind them. Five blocking items below.

## Round-1 blocking items

| # | Package | Status | Note |
|---|---|---|---|
| 1 | PGR-17 | Fixed, with a new gap (N2) | `codeEnginesOff` is named, files and the PRC-4 and PGR-13 waits added. `engines` is already a tri-state boolean map (projectDefaults.ts:23, server schema `z.record(..., z.boolean())`), so the project half is real. The view type is missing from `files` (N2). |
| 2 | PGR-12 | Fixed in files, with a false gap (N3) | Picker, model, api, route and manifest files added; no overlap with in-flight, wave 0 is right. But part of the build already exists (N3). |
| 3 | PGR-8 / PGR-14 | Fixed | PGR-8 lists and creates `P/modelOptions.ts`; PGR-14 waits for PGR-8. |
| 4 | PGR-15 / PCO-3 | Fixed | The PGR-15 section and test no longer build the note; PCO-3 owns it; PGR-15 waits for PCO-3. `modelswitch.ts` has no note today (checked). |
| 5 | PGR-13 | Fixed in text, new false claim (N1) | The three idle modes are correctly marked as existing (idlecompact.ts:7-18). The rewritten gap (a) is false. |
| 6 | PGR-9 | Fixed | A notApplicable call "providers-23: Tabs-managed OpenCode server" is in plan.json:179 with a reason that holds (agents.ts:14). |
| 7 | PCO-5 | Fixed | The test now uses Mod+Shift+L; Mod+Shift+M stays the mode cycle (ComposerModel.tsx:87 confirmed). |
| 8 | PCO-11 / PCO-14 | Fixed | PCO-11 lists `fieldChords.ts` (TAB-1 creates it and is in `inflight-files.json`, so PCO-5 and PCO-11 are auto-gated on it). PCO-14 drops the second chord (dictation.ts:8 confirmed). |
| 9 | PCO-14 | Fixed | SettingsVoice.tsx and settings.tsx added; annotation hosts split to PCO-24 (PrDetail.tsx, ImageAnnotator.tsx, PickOverlay.tsx exist; PCO-24 waits for PCO-14). |
| 10 | PCO-17 | Fixed | `readAloud.ts` and `ReadAloudBar.tsx` added (speechSynthesis only, readAloud.ts:5,24,52,59 confirmed); PCO-21 and PCO-18 wait for PCO-17; BG-DD restored. |
| 11 | PCO-20 | Still open (N5) | Re-scoped to Bot chat and design-first as asked, but the file list still cannot carry an audio part to a provider wire. |

## New blocking items

### N1. PGR-13: gap (a) is false and the per-account override has no file
- Problem 1: Item 4(a) and its test ("99,999 and 1,000,001 refused, 100,000 and 1,000,000 accepted") say `codeAutoCompact` has no 100,000 to 1,000,000 range check. At bf76608f6 packages/server/src/settings.ts:186 already is `z.number().int().refine((n) => n === 0 || (n >= 100_000 && n <= 1_000_000), 'Use 0 or 100000 to 1000000')`. The server half of that test passes on the parent, so rule F4 fails. CodingEngine.tsx:55 is a select, so the control cannot send an out-of-range value either.
- Problem 2: Item 4(b) (per-account override of auto-compact and idle mode) needs a field on the stored profile. Accounts live in `StoredProfile` (S/plugins/claude-code/profiles.ts:15), `EngineProfile` (P/engineProfiles.ts) and the route and card (routes.profiles.ts, ProfilesCard.tsx). All four are PGR-11's files, none is in PGR-13's `files`, and PGR-13 does not wait for PGR-11. Rule 8 stops the agent. Also item 4(c): at bf76608f6 compaction is the text `/compact` sent through `steer` (runner.ts:962; the on-return caller is routes.attach.ts:62), so idlecompact.ts's engine check is only half the change; whether a Codex session understands that text is not stated, and no codex-cli file is listed.
- Fix: drop (a) and its test (say the range check exists at settings.ts:186). For (b) add the four profile files and `waitsFor` PGR-11. For (c) state how a Codex compaction is triggered (spike: does Codex take `/compact` through the same steer path; if it needs `thread/compact/start`, add the codex-cli file) or drop (c) to a spike with a "not built" outcome as item 2 does.

### N2. PGR-17: the project view type is outside the file list
- Problem: Item 2 makes `CC/routes.projectdefaults.ts` return "the resolved value and where it came from". The response type is `ProjectDefaultsView` in packages/desktop/src/renderer/src/plugins/claude-code/api.ts:11 (`engines: {id,label,on}[]` is built at routes.projectdefaults.ts:24). That file is not in PGR-17's `files`. Rule 8 stops the agent. PGR-2 already lists the same file, so the wave tool would serialize them once it is listed.
- Fix: add `packages/desktop/src/renderer/src/plugins/claude-code/api.ts` to PGR-17's files and re-run waves. Also: the existing test `CC/projectdefaults.test.ts` (exists, lines 3, 16-18) and `P/projectDefaults.test.ts` need the `projectEngineOn` signature change; PGR-15 says "a new CC/projectdefaults.test.ts", which would overwrite it (see non-blocking).

### N3. PGR-12: the manifest half of providers-28 already exists
- Problem: The section says "Add per-model minimum CLI versions to manifest.ts" and tests "the route carries the minimum". At bf76608f6 manifest.ts already has `models: [{driver, match, minCli}]` (three entries), compat.ts:32 `updateRequired(m, driver, installed)`, service.ts:61 puts `updateRequired` in every provider row, protocol index.ts:1408 types it, and SettingsCliUpdates.tsx:66 prints "Needs X or newer for ... models". The "route carries the minimum" test passes on the parent. What is missing is only the picker notice (row evidence: "missing ... update-required notices" in the picker). The picker needs the row data: `api.providerUpdates()` is in R/api.ts:329 and the hook `useProviderUpdates` is in R/lib/updates.ts:44, neither is in `files` (RCC/tab/api.ts is a different file).
- Fix: rewrite the PGR-12 note and test: manifest, compat, service and the route are already built; build `updateRequired(modelId, rows)` in modelPickerModel.ts and the notice row in ModelPicker.tsx, reading the existing hook or `api.providerUpdates`. Drop manifest.ts, index.ts and tab/api.ts from `files` unless a change there is named; add R/lib/updates.ts if the hook changes.

### N4. PCO-16: tests and files in the section still build raw audio
- Problem: Revision 1 moved raw audio to PCO-20 and says so in Build item 3 and plan.json, but the section's `Files` line still lists `S/providers/caps.ts`, `S/plugins/claude-code/attach.ts`, `R/plugins/claude-code/tab/Composer.tsx` and `R/components/Composer.tsx`, and its Tests still include "raw audio is refused for a model without the audio flag and falls back to dictation" and "raw audio reaches an audio-capable model as an audio part". plan.json (the lock) has none of those files, so a package that follows the section cannot pass its own tests and must stop on rule 8. Rows list composer-chat-57 under PCO-16 as well as PCO-20.
- Fix: strike both test lines and the four files from the PCO-16 section, set its rows to composer-chat-55 only (PCO-16 builds the destinations; PCO-18 builds the model families), and move composer-chat-57 to PCO-20 alone.

### N5. PCO-20: the file list cannot get an audio part from the composer to a provider wire
- Problem: Images reach the Bot wire as Anthropic-format blocks built in `S/loop.ts:1339` and `:2168` (core file) and `S/plugins/files/attach.ts:213` (kind image becomes an `image` block); `wire.ts:91-95` then turns those blocks into `Part`s that `openai.ts:37` and `fireworks.ts:36` render. A new audio kind needs (1) a block type through loop.ts, which rule F5 allows only as one generic hook in its own commit, (2) the attachment-to-block mapping in files/attach.ts (uploads.ts already stores audio as kind `other`), (3) the wire parse in wire.ts. PCO-20 lists (3) and the renderers but not loop.ts or files/attach.ts, and says nothing about rule F5. The design-first step lets it stop, but the stop would be certain, not conditional.
- Fix: add `S/plugins/files/attach.ts` to `files`; state in the section that the block type is added through one generic hook in `loop.ts` in its own commit first (rule F5), or that step 1 must find a path that needs no loop.ts edit; wait for any in-flight package holding loop.ts (autoGate will do it once the file is listed).

After N1 to N5, re-run waves.mjs once: PGR-13 gains a wait for PGR-11 (no cycle, PGR-11 has no waits) and PGR-17 gains `RCC/api.ts`.

## Applied calls, checked

- composer-chat-30 (DECISIONS after revision 1, item 9): applied exactly. plan.json:186 cites `lib/uploads.ts:3` and the line reads "There are no count or size limits" at bf76608f6. `prepareImage(file, resize = true)` at lib/image.ts:23 and the registry row `chat.resize-images` (settings-registry.ts:142) make the resize half already fixed. PCO-6 still lists the row but adds no cap; its own blocking line forbids one.
- Pass 3 items 5 to 8: providers-62 is in PCO-15 (speech) and PGR-15 (per-project text model); settings-misc-29 is handedToMOS; composer-chat-55 and -58 are the late design-first PCO-18 with the no-packaging, owner-download rules; providers-28 notices are in PGR-12, picker entries are handedToMOS. All applied. One stale text: composer.md lines 385-386 still say composer-chat-55 and -58 are "Not applicable" (plan.json no longer lists them; non-blocking).
- Items 4 to 8 of the revision-1 calls do not touch these groups.

## Coverage

- composer-chat-57 and settings-misc-52 (raw audio) now sit in PCO-20; the owner builds a Bot-chat audio part, a capability flag and the Settings switch. The coding-tab fallback to dictation is a stated scope cut with the reason "CLI engines take no audio part"; I could not confirm it for Codex, so the main session should accept it knowingly. Nothing else is dropped.
- composer-chat-54 split into PCO-14 (modes, selection safety, send while recording, review box, indicator) and PCO-24 (PR, image and browser boxes): every sub-item has an owner.
- providers-09 and -55 (PGR-17), providers-18 (PGR-13, minus N1), providers-23 (PGR-9 plus the new call), providers-28 (PGR-12 plus MOS-10) all keep their gaps.

## Non-blocking

- PGR-15 section says "a new CC/projectdefaults.test.ts" and PGR-17 "a new CC/projectdefaults-global.test.ts": projectdefaults.test.ts already exists. Extend it, or name PGR-15's file differently.
- PCO-5's section Tests still list the banner stack, Space and U+3000 and registry tests that moved to PCO-22; PCO-22 says "from the old PCO-5 list", which is workable but keep the old text from running twice.
- PCO-5 `files` lists `tab/ModelChip.tsx` but its section text does not say what changes there (it was "model chord" only); if nothing changes, drop it (it widens gating on NM-S1 and BG-DD).
- PCO-1 still puts logic in both `composerInput.ts` and `composerParts/keys.ts` and `send.ts` (round 1 asked for one home).
- PCO-16 is `size M` in plan.json and `L` in its section; PCO-17 is M and L likewise. Pick one.
- PGR-13 is already L with four sub-items; with N1 it gains profile files. Consider moving item 4 (compaction) to its own package if the spike items grow.
- Test files are still absent from `files` (round 1, kept by rule F1); acceptable.
- PCO-8, PCO-9 chord files (Alt+Up edit, send oldest queued) are still not named; use `tab/keys.ts` and list it (round 1, unchanged).
