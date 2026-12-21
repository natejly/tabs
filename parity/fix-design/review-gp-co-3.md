# Parity plan review gp-co 3
Verdict: changes.

Scope: PGR-1 to PGR-20, PGR-T1 to PGR-T5, PCO-1 to PCO-24, PCO-T1, plus the two precursors these groups depend on most (PRC-1 composer, PRC-4 settings keys) after revision 2 and the main-session calls on it. Read at bf76608f6 from git objects only; nothing was run. I re-opened the cited lines of the five round-2 fixes (settings.ts:186, idlecompact.ts:7-17, runner.ts:955-965 and :1693-1697, sessionctl.ts:131, routes.attach.ts:62, profiles.ts:15, codex-cli notices/rpc/cli/fakecodex, compat.ts:32, lib/updates.ts:44, api.ts:329, loop.ts:572, files/attach.ts, wire.ts:88-96, Composer.tsx). I also re-derived the same-wave hard-file check from plan.json and waves.json with a read-only script: 161 packages, no two packages share a hard file in one wave, every waitsFor points to an earlier wave. All five round-2 blocking items are fixed. Two new blocking items are flaws in the precursor contracts that revision 2 wrote (class 6).

## Round-2 blocking items

| # | Package | Status | Note |
|---|---|---|---|
| N1 | PGR-13 | Fixed | Gap (a) struck; settings.ts:186 is the range refine. Profile files (profiles.ts, routes.profiles.ts, engineProfiles.ts, ProfilesCard.tsx) are in plan.json and PGR-13 waits for PGR-11 (waves: PGR-11 wave 1, PGR-13 wave 5). Codex trigger is a spike with a "not built" outcome; codex-cli rpc.ts and cli.ts are listed. Facts hold: runner.ts:959 and sessionctl.ts:131 send `/compact` through `steer`; notices.ts has only `thread/compacted`; idlecompact.ts checks `claude-code` only. |
| N2 | PGR-17 | Fixed | `plugins/claude-code/api.ts` is in plan.json; `source` field and the existing-test updates are stated; PGR-15's test file is renamed `projectdefaults-model.test.ts`. |
| N3 | PGR-12 | Fixed | Rewritten to the picker notice only. Verified that manifest.ts models, compat.ts:32, service.ts, SettingsCliUpdates.tsx:66, `useProviderUpdates` (lib/updates.ts:44) and `api.providerUpdates` (api.ts:329) exist. Files hold only modelPickerModel.ts and ModelPicker.tsx for the notice. |
| N4 | PCO-16 | Fixed | Raw-audio files and tests struck; rows are composer-chat-55 (destinations) and settings-misc-49; composer-chat-57 is PCO-20's alone. |
| N5 | PCO-20 | Fixed | `files/attach.ts` and `loop.ts` are in plan.json; rule F5 stated (one generic hook, own commit, only if step 1 finds no other path); the wave tool gates it on loop.ts holders. See the citation note below. |
| 1-10 | (round 1 carry-overs) | Still fixed | Revision 2 touched none of them in a way that reopens them. |

## New blocking items

### B1. PRC-1: the ComposerPart contract has no channel for the things the packages built on it must do
- Packages: PRC-1 (contract), and through it PCO-1, PCO-6, PCO-7, PCO-9, PCO-13, PCO-14 and PCO-22.
- Problem: revision 2 struck the host file `tab/Composer.tsx` from nine PCO sections and fixed the contract as `ComposerPart { useState(ctx): void; keys(e, ctx): boolean; banners(ctx); controls(ctx); gates(draft, ctx) }`, `PartCtx` "read only", and a host loop for each (precursors.md:11). Three things the packages need cannot be said in it.
  1. Field props and events. PCO-1 must remove `maxLength={50_000}` (tab/Composer.tsx:358), add a large-paste to file rule and a folder-drop rule. In the host these are JSX props on the field and the shell: `maxLength` at :358, `onPaste` at :362, `onDragOver` at :327. `keys` covers only `onKeyDown`. PCO-6 (paste and drop of attachments) and PCO-13 (pasted-secret guard) need the same slots. The section for PCO-1 says "a new key handler outside the new hook" is blocking, yet the hook `composerInput.ts` is not a `ComposerPart` and nothing in the contract feeds it into the field. An agent following rule 9 cannot edit Composer.tsx, so it either breaks rule 9 or stops.
  2. Part state. `useState` returns `void`, and `banners`, `controls` and `gates` receive only `PartCtx`, which is read only. A part's own state (attachment list from `useAttach`, queued-edit state, review chips, dictation status) cannot reach its own `controls` or `gates`, and no other part can read it. In the real file these are shared locals (`text`, `refs`, `mods`, `caret`, `att`, `editing`).
  3. `Draft` is never defined, so a `{ replace: Draft }` gate cannot carry the extras (`CodeSendExtras`: attachments, mentions, reviews) that a send needs.
- Evidence: precursors.md:11 (contract), composer.md:21 and :34 (PCO-1 files and "hook that holds 1 to 6"), tab/Composer.tsx:327, :358, :362 and the shared locals at :95-130 at bf76608f6.
- Fix (edit precursors.md and the PRC-1 section only): (a) `useState(ctx)` returns the part's state `S`; the host stores it and passes it back as `ctx.self` and as `ctx.parts[id]` to every later hook and to `banners`, `controls`, `gates`; (b) add `fieldProps?(ctx): Partial<FieldProps>` (merged in list order, a conflict on one prop is a duplicate-id style test failure) and `onPaste?`, `onDrop?`, `onDragOver?` slots with the same first-true-wins rule as `keys`; (c) define `Draft = { text: string; extras: CodeSendExtras }`; (d) the fake-part tests pin (a) to (c). This is a precursor change, so it must land in revision 3 before PRC-1's brief is written.

### B2. PRC-4: the standing baseline test forbids default changes that two packages are required to make
- Packages: PRC-4 (contract), PCO-2, PBS-11 (and any later "T3 default" flip).
- Problem: precursors.md:58 pins every default in `settingsKeys.baseline.json` and keeps the standing suite in "subset form: every baseline default is unchanged ... so later packages may add rows and keys but never remove or change one". Two packages in the plan change an existing default on purpose. PCO-2 flips `richComposer` from false to true (protocol index.ts:777; its test "richComposer defaults to true"). PBS-11 flips `autoFloatPreview` (index.ts:754, false) and changes the `get()` line at settings.ts:454. Each of those fix-package tests must fail on the parent (rule F4) and pass on the child, while PRC-4's standing test must stay green. They cannot both hold. The agent's only way out is to edit the fixture, which PRC-4 lists as a blocking review item ("any change to an existing key, default or schema").
- Evidence: precursors.md:58 and :60; composer.md PCO-2 build item 3; plan.json PBS-11 notes; index.ts:754 and :777 at bf76608f6.
- Fix: add one allowed-changes list to the contract: `settingsKeys.baseline.json` carries `intended: { "<key>": { "default": <new>, "by": "<pkg>", "reason": "<T3 row>" } }`; the standing test accepts a changed default only when it matches an `intended` entry, and a package that flips a default adds its one entry (soft file, one line). State that PCO-2 and PBS-11 each add their entry, and that `get()` equality on the fixture is compared on keys not in `intended`.

## Class checks with no blocking finding

- (2) False already-fixed or not-applicable: none found. Revision 2 added none in these groups; the range check (settings.ts:186), the manifest half (PGR-12), the OSC build (not mine) and composer-chat-30 all hold. The unchanged n/a list for providers-18 (Pi and OpenCode), providers-23, composer-chat-57 (WAV limits) is consistent with the code read.
- (3) Dropped rows: none. PGR-13 lost the range-check build because it exists; its three remaining gaps (per-account override, Codex idle compaction, background compaction) each have a place; providers-16 and -17 stay in PGR-13. composer-chat-57 and settings-misc-52 sit in PCO-20; composer-chat-55 splits PCO-16 (destinations) and PCO-18 (families); composer-chat-54 splits PCO-14 and PCO-24; settings-misc-48 splits PCO-14 and PCO-19.
- (4) Duplicates and incompatible edits: none. modelswitch.ts (PCO-3 then PGR-15) and the profile files (PGR-11, PGR-13, PGR-20) are sequenced by waits or waves. The key and cloud.ts sharing of PCO-16 and PCO-17 is ordered (PCO-17 waits PCO-16).
- (5) Owner rules: nothing breaks one in the sections. See the PGR-13 spike note below.
- (7) Same hard file in the same wave: none (script above). The wave tool covers every listed file; the gaps are listed as non-blocking.

## Non-blocking

- PCO-20: the revision-2 text cites `files/attach.ts:126` for the image block; that line is in `addAttachment` (the size check). The block is built near :213 (`native.push({ type: 'image' ...})`). A generic hook already exists in loop.ts: `claimImages` is called through `ctx.plugins.list().find((p) => p.claimImages)` at loop.ts:572. Step 1 of PCO-20 should look at extending that plugin-claim path first; it likely needs no new loop.ts hook.
- PGR-13 spike (c): "if the owner's installed Codex is present, a throwaway repo" runs a real Codex turn on the owner's account and, with the default CODEX_HOME, under the owner's login. Rule 11 isolates the Tabs data root, not the CLI's home. Restrict the spike to fakecodex.mjs; a real-account run belongs to the ownerQA list. The same applies to the PGR-13 item-2 spike on the real Agent SDK.
- PGR-17 and PGR-15 both change the project defaults shape (`projectEngineOn` vs the model override fields); the waves put PGR-15 first (wave 5 vs 11) but PGR-17 does not list PGR-15 in waitsFor. Add it.
- PGR-13's `effectiveCompaction(settings, profile)` is called at runner.ts:959 (idle timer, has only the record `s`) and routes.attach.ts:62; the call sites need the session's profile id and `getProfile` lookup (runner.ts:1697 already does that at start). The spec agent should name how the record carries it.
- PCO-15 section Files still names `P/index.ts` and `S/settings.ts`, and PCO-22 names `S/settings.ts`; rule 10 forbids editing these for a new key and plan.json lists neither. Strike from the sections.
- PCO-16 section waitsFor says "after PCO-14"; plan.json has PCO-15 (the tool also serialises on SettingsVoice.tsx and DictationHost.tsx). Make the text agree.
- The coding-tab fallback of raw audio (CLI engines take no audio part) is a scope cut that has no DECISIONS line. The main session should record it.
- PGR-12 and MOS-10 both touch the model picker (notice row vs entries and badge). PGR-12 is wave 0; MOS-10 is outside this plan. The main session orders them.
- composer.md lines 386-387 still say composer-chat-55 and -58 are "Not applicable"; plan.json no longer lists them (carried from round 2).
- PCO-5 `files` still lists `tab/ModelChip.tsx` with no stated change; PCO-1, PCO-8 and PCO-9 chord files (`tab/keys.ts`) are not named; test files are absent from `files` (rule F1). All left to the spec agents.
