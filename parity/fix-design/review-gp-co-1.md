# Parity plan review gp-co 1
Verdict: changes.

Scope: packages PGR-1 to PGR-20, PGR-T1 to PGR-T5, PCO-1 to PCO-23, PCO-T1 (plan.json, git-providers.md, composer.md), read at bf76608f6 from git objects only. Nothing was run.

Checked: 17 alreadyFixed keys of these groups (none false), 23 notApplicable keys (none drops an owner request), about 60 "Confirmed at bf76608f6" claims in code (nearly all true), the file lists against git ls-tree, and the in-flight overlap of every package's files against inflight-files.json and waves.json autoGates (every overlap is gated). All PARTIAL, MISSING and DONE_RED rows of git-review, providers and composer-chat have a package, an alreadyFixed call or a notApplicable call, and all DONE_UNTESTED rows have a test package. The blocking items below are all sub-item level: wrong or missing files, one false gap, one duplicate build, one silent drop, one contradicting test.

## Blocking items

### 1. PGR-17 (per-project provider on/off in both directions): file list misses the files the change needs
- Problem: "In either direction" needs a global per-provider off that a project can override to on. At bf76608f6 there is no global provider off: `projectEngineOn` (packages/protocol/src/projectDefaults.ts:54) only reads `engines[id] !== false`, enforcement is `engineProblem` in packages/server/src/plugins/claude-code/projectdefaults.ts:60 (called from runner.ts:1702), and the picker filter is NewTabCoding.tsx:258 (`ready && projectEngineOn`). The package does not say where the global switch lives. Its files (5) omit the project UI (packages/desktop/src/renderer/src/plugins/claude-code/ProjectDefaults.tsx:117 `setEngine`), packages/server/src/plugins/claude-code/routes.projectdefaults.ts:24 (builds the `engines` view), NewTabCoding.tsx and a global settings location. The section says "shown on the project's settings" but lists no settings file. Rule 8 would stop the agent.
- Fix: name the global switch (a registry row plus a setting key), add ProjectDefaults.tsx, routes.projectdefaults.ts and NewTabCoding.tsx (gated on TAB-1, NM-F1, NM-J1) to `files`, and add a failing test for a provider that is off globally and on in one project.

### 2. PGR-12 (providers-28 update-required notice): the notice has no UI file
- Problem: The merger addition says "show a notice in the model picker ... with the existing update action", and the test is "a model whose minimum is above the installed version shows the notice". The files are only providerupdates/service.ts, registry.ts, antigravity.ts, manifest.ts and protocol clishim.ts. No picker or chip file (ModelPicker.tsx, modelPickerModel.ts, ModelChip.tsx) and no route or hook that gives the renderer the per-model minimum are listed. The package would stop on rule 8.
- Fix: add the picker model file (modelPickerModel.ts for the logic, plus the one component that renders the notice) and the providerupdates route or index file. Gate on NM-S1 and BG-DD, which hold ModelChip.tsx.

### 3. PGR-8 and PGR-14: the P/modelOptions.ts order is inverted
- Problem: PGR-8 (wave 3) says "Options use the descriptor type from PGR-14 (P/modelOptions.ts)" and "PGR-14 first, or this package creates it". PGR-14 creates the file but lands in wave 4. PGR-8's files do not include modelOptions.ts and PGR-8 does not wait for PGR-14. As planned, PGR-8 runs before the type exists and may not create it.
- Fix: either add `PGR-14` to PGR-8's waitsFor, or add packages/protocol/src/modelOptions.ts to PGR-8's files and say PGR-14 extends it.

### 4. PGR-15 and PCO-3: the model-switch note is built twice
- Problem: PGR-15 build item 3 and its test ("a Codex switch writes a timeline note", files timeline.ts and modelswitch.ts) build the "Switched to <model>" note. PCO-3 item 4 and its test ("a model switch writes a note row under the message", same two files) build the same note. plan.json's PCO-3 note says "PGR-15 builds the next-turn switch, not the note rendering (see PGR-15 section)", but the PGR-15 section (git-providers.md:457) was never edited. The two packages have no wait on each other.
- Fix: edit the PGR-15 section and test to drop the note. Keep only the Cursor and Grok next-turn switch there (providers-35). Make PGR-15 wait for PCO-3, or the reverse.

### 5. PGR-13 (providers-18): part of build item 4 already exists, so its test passes on the parent
- Problem: Item 4 and its test ("the compaction modes decide as T3's table") treat "When you return", "Before the cache expires" and "Never" as new. They exist at bf76608f6: packages/server/src/plugins/claude-code/idlecompact.ts has `type Mode = 'never' | 'on-return' | 'before-expiry'`, `compactOnReturn` and `compactBeforeExpiry` (lines 7-18). Protocol index.ts:389 and :792 hold `codeIdleCompaction`. tab/model.ts:79-80 already shows "Compacting the context before its cache expires". The row note "no Never/before-expiry modes found" was wrong. What is missing: the 100k to 1M range on `codeAutoCompact`, the per-account override, Codex support (idlecompact.ts is Claude only: `engine === 'claude-code'`), and the Labs background compaction.
- Fix: rewrite item 4 and its test to those four gaps, and say the three modes are already built.

### 6. PGR-9 (providers-23): "managed server" is dropped without a call
- Problem: The row says "no managed server, external Server URL, version detection, variants". PGR-9 item 6 builds version detection, Server URL (attach) and variants. A Tabs-managed OpenCode server is neither built nor listed in notApplicable (the only providers-23 call is OpenCode 2 backgrounding).
- Fix: add a notApplicable call "providers-23: Tabs-managed OpenCode server" with a reason (Tabs runs `opencode acp` per session over stdio, so there is no server to manage), or build it.

### 7. PCO-5: a test contradicts the Mod+Shift+M not-applicable call
- Problem: PCO-5 test "Cmd+Shift+M opens the model menu in the coding composer" asks for the chord that the plan's own notApplicable entry (providers-28 open key) rejects. At bf76608f6 Mod+Shift+M is the composer's mode cycle (ComposerModel.tsx:87 comment: "T3's is Mod+Shift+M, which is this composer's mode cycle, so Mod+Shift+L"). Building the test would reassign a live chord.
- Fix: change the test to the chord PCO-5 actually assigns in fieldChords.ts. Keep Mod+Shift+L and Mod+Shift+K as the picker keys. State in the section that Mod+Shift+M stays the mode cycle.

### 8. PCO-11 and PCO-14: a new chord is needed but no chord file is in `files`
- Problem: PCO-11 adds "Copy thread (mod+Shift+C, in fieldChords.ts or appChords.ts as the scope decides)". PCO-14 adds "mod+Shift+D alongside the current mod+D". Neither package lists fieldChords.ts or appChords.ts. Rule 6 says chords live only there. The PCO-14 part is also stale: dictation.ts:8 already says "⌘D or ⌘⇧D toggles dictation". Mod+Shift+C is Chrome's inspect-element chord, so check it against appChords.ts.
- Fix: decide the scope now. Add fieldChords.ts to PCO-11 (a composer-scoped chord) and drop the Mod+Shift+D item from PCO-14.

### 9. PCO-14 (dictation behaviour): the file list does not cover the stated scope
- Problem: Build item 1 is a mode select in Settings > Voice, but the files omit R/plugins/voice/SettingsVoice.tsx and settings.tsx (PCO-15, 16, 17 and 19 all edit SettingsVoice.tsx). Item 4 is "dictation in review comment boxes, diff or file annotations, PR comments and browser annotations". Only ReviewChips.tsx is listed. The components that host those boxes (ReviewSelection.tsx, the diff and file annotation boxes, PrDetail.tsx, the browser annotation UI) are not. Eight files cannot cover five items plus those hosts in one round.
- Fix: add SettingsVoice.tsx. Narrow item 4 to the coding review-comment box (ReviewChips.tsx, ReviewSelection.tsx), or move the annotation hosts to a new package with its own file list.

### 10. PCO-17 (cloud read aloud): the player files are not in `files`
- Problem: The test is "a cloud TTS fake returns audio and the player plays it". At bf76608f6 R/lib/readAloud.ts is entirely `speechSynthesis` (lines 5, 24, 52-75, 114) and ReadAloudBar.tsx listens for `voiceschanged`. A cloud voice needs an audio-element player path in readAloud.ts. PCO-17's files (speech.ts, index.ts, key.ts, cloud.ts, SettingsVoice.tsx, registry) have none of the renderer files. PCO-21 owns them but runs after PCO-17.
- Fix: add R/lib/readAloud.ts (the audio-source path only) to PCO-17 and say PCO-21 builds on it. The same applies to PCO-18's local voices.

### 11. PCO-20 (raw audio, composer-chat-57, settings-misc-52): the file list is far too thin
- Problem: The package sends a recording "as an audio attachment" with files caps.ts, claude-code/attach.ts, Composer.tsx and composerParts/attach.ts. At bf76608f6 no provider wire code has audio parts. There is no `input_audio` or inline audio, and `ModelCaps` (providers/caps.ts) has no audio flag. A new part type, request builders per provider wire, transcript rendering for playback and the Settings > Voice toggle are all needed. Coding-tab sessions run through CLI engines that take no audio part. The package says "coding and Bot composers share the path".
- Fix: re-scope. Either Bot chat only, with protocol part type, provider request builders, the transcript entry, the registry and SettingsVoice rows added to `files` and the size raised to L. Or a design-first package like PCO-18 that checks the wire first. Say plainly that coding tabs fall back to dictation.

## Non-blocking items

- Duplicated text in sections after the splits. PCO-15's Build still lists "ranked microphone priority; Test microphone and Test model buttons" (PCO-19 owns them). PCO-17's Build, Tests and Files still list the click-to-read, paragraph highlight, math-as-words and code-skip items that moved to PCO-21. PGR-15's section still lists the picker, Provider settings, Add provider and New badge items (MOS-10) and `ModelPicker.tsx`, `modelPickerModel.ts` and `keys.ts` ("no key change") in `files`. Those files only widen the gating. Edit the sections.
- PGR-4 (L: three forges, mergeability, fast-forward, Forgejo reviewers, the PR page controls) is the heaviest of the group. The section itself offers a split (PGR-4a GitHub and Forgejo, PGR-4b GitLab and Azure). PCO-3 (windowed transcript plus five other items) and PCO-15 (six items, nine files) are also at the limit.
- PGR-13 item 1 (native Auto): codeClaude.ts:21 says `auto` is "never passed: both approve calls without Boathouse's gate". ccopts.ts:79-80 refuses a settings file that sets `defaultMode: auto`, and bypass.ts puts bypass behind one owner switch. The step name "Auto" also clashes with Tabs's own Auto step. The main session should confirm that an engine-side approver is accepted (and that ccopts.ts keeps refusing settings files). Keep the spike and the "unverified" label. The package needs codeMode.ts or codeClaude.ts to name the step; codeClaude.ts is not in its file list.
- PGR-13 item 3 (Claude browser access, default Off): the extension scan lists folder names under the owner's browser profiles. That is within the secrets rule (no contents), but the tool-guard may block such a path in a test, and the test must use a fixture folder only.
- PGR-9 (ACP registry install): the SHA-256 is taken from the same registry entry as the download URL, so it guards corruption, not a hostile registry. Say so in the card text, and keep the setting Off by default and the owner press.
- PGR-17 item 3 (pace marker): `paceText` already exists (R/lib/planBars.ts:23-29, "points ahead of an even pace"). Build only the tick on the bar and reuse that function.
- Test files are not in plan.json `files`, so the wave tool cannot see overlaps with in-flight test files. Example: PGR-16 extends CC/handoff.test.ts and BG-SV1's files include handoff.test.ts. Keep new test files, per rule 1.
- Citations in alreadyFixed are slightly off but the behaviour is there: composer-chat-21 (model.ts:81 is the usage-limit row, :84 is "Started by session", :82 and :86 are fork and worktree setup); composer-chat-24 (the Allow for this chat button is ApprovalCardView.tsx:496, :210 is Deny).
- PCO-1 puts the logic in both a new composerInput.ts and composerParts/keys.ts and send.ts. Pick one home (the PRC-1 modules).
- PCO-16, PCO-17 and PCO-21 lost their BG-DD gate when they dropped Composer.tsx. composer.md says PCO-14, 16 and 17 must not merge before BG-DD settles its "no mic button, no read-aloud control" composer test. The rule is only kept for PCO-14. Add BG-DD to the waitsFor of PCO-16 and PCO-17, or confirm that neither touches a composer.
- PCO-4, PCO-9 and PCO-8 name coding-tab chords (Alt+Up edit, mod+Shift+Enter send oldest queued) that have no file in `files`. Use the existing tab/keys.ts and list it.
- PCO-6: R/lib/uploads.ts KINDS has no heic, heif or tiff entry, so `checkUpload` refuses a .heic by extension today ("That file type isn't supported"). The package lists uploads.ts, so this is covered, but the first test must start there.
