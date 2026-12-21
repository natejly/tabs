# T3 Code and Chrome parity: merged fix plan

Pin: build commit bf76608f6. Merger output of the eight area designs (git-providers, composer, terminal-files, remote-settings, browser-shell, automation-threads, chrome-behavior, chrome-visual) plus precursors.md. Machine form: `plan.json` (same folder). Each package's full section lives in exactly one place, under the heading `### <ID>: <title>`, in the file named by the package's `section` field in plan.json. Merged-away ids stay as short "moved to" headings in their old place.

Totals after Revision 3 (the last section): see its tool outputs (161 packages, counts unchanged from Revision 2). Totals after Revision 2: 161 packages (123 fix, 34 test, 4 precursor), 14 waves at cap 14, 147 gated; 492 of 492 rows and 110 of 110 change items covered. Totals after Revision 1 (see the sections below; the numbers in "Tool outputs" below are the first merge and are superseded): 160 packages (122 fix, 34 test, 4 precursor), 14 waves at cap 14, 144 packages gated on outside packages. Coverage: 492 of 492 required rows and 110 of 110 change items covered, 0 not covered. First merge totals: 155 packages (118 fix, 34 test, 3 precursor), 15 waves at cap 14, 137 packages gated on outside (in-flight or queued) packages. Coverage: 492 of 492 required rows and 110 of 110 change items covered.

## Rules for every spec and fix agent (rules F)

1. New tests go in new test files named for the package (for example `composerParts.test.ts`, `PCO-22` tests in `composerBanners.test.ts`), unless an existing test file must be extended because the behaviour already has tests there.
2. Registry and catalog entries (settings-registry.ts rows, command lists, palette actions, key tables) go next to related entries, never at the end of a list. This is what makes the soft files soft.
3. Every new or changed English string gets its key in all 10 shipped locales, properly translated (no English copies, no machine placeholder text).
4. A fix package's tests must fail on the build the package starts from (show the red run). A test package's tests pass on the parent unless they expose a missing part; that missing part is then built in the same package and named in its section.
5. No feature code in core files (loop.ts, http.ts, db.ts, prompt.ts, snapshot.ts). If a package needs a hook there, add one generic hook in its own commit first, then build the feature outside the core file.
6. Shortcuts live in `packages/desktop/src/shared/appChords.ts` (field-level chords only in the existing `fieldChords.ts`). No second list of chords.
7. Product rules: Chrome numbers and behaviour win for the browser (with Tabs's own colours); native Mac look; Liquid Glass on by default (the off look is not changed); general purpose by default, with pull request surfaces only in coding tabs; model agnostic (capabilities are data, never model-name checks); nothing calls or switches to a paid model by itself; account-gated integrations are built against fakes, off by default and labelled "unverified".
8. A package edits only the files in its plan.json `files` (the list is what the wave tool uses to avoid collisions). Test packages list a product file only for a gap they are known to build; if a package finds it must touch a file that is not in its list, it stops, says which file, and the main session re-runs `waves.mjs` before the package continues.
9. Packages that list a module under `composerParts/`, `webtab/` or `webparts/` work there, not in `plugins/claude-code/tab/Composer.tsx` (the coding composer), `components/WebTab.tsx` or `main/web.ts`, once the precursors PRC-1, PRC-2 and PRC-3 have merged. What a module may contribute and how the host merges it is the contribution contract in precursors.md (revision 2): `ComposerPart` (useState returns the part's state, which reaches the part's own members as `ctx.self` and any part's through `ctx.parts[id]`; fieldProps; keys, onPaste, onDrop, onDragOver, first true wins; banners, controls, gates over `Draft = {text, extras}`; setters and refs are in `PartCtx`), `WebTabPart` (useEffects returns the state; keys, menuItems, overlays; `WebTabCtx` defined by PRC-2) and `WebPart` (install and installOnce with cleanup, `scope`, ctx with popup, profile and priv), run in list order by host loops that the precursors build and pin (revision 3). If a package needs something the contract cannot say (a new export or shared state of web.ts, a prop the host does not pass), it stops under rule 8 and names the host file. A section's Files line that still names a host file means the part module named in plan.json (revision 2 struck them). This rule does NOT cover `renderer/src/components/Composer.tsx` (the 728-line Bot composer, used by seven packages): it stays a hard file and the wave tool serialises those packages.
10. A package that adds a setting key lists new files `packages/protocol/src/settingsKeys/<package>.ts` and `packages/server/src/settingsKeys/<package>.ts` plus one line in each folder's barrel `index.ts` (soft file, revision 2), waits for PRC-4, and does not edit the `Settings` interface, `protocol/src/index.ts` defaults or the `SettingsStore.get()` block of `server/src/settings.ts` for a NEW key: a clamp, enum or default-on rule goes in the server fragment's `normalize` member, which `get()` spreads (revision 2). Changing an EXISTING key's normaliser edits that one line and says so (PBS-11). Registry rows go in `settings-registry.ts` (soft) or the fragment. No test may hold a literal registry count; the existing output is pinned by the recorded baseline fixture of PRC-4. A package that flips an EXISTING default on purpose (PBS-11, PCO-2) adds one `intended` entry to `settingsKeys.baseline.json` in its own commit (revision 3); no other change to a baseline value is allowed.
11. Test isolation for every agent: its own `PORT`, its own `BOATHOUSE_DATA_ROOT`, its own `--user-data-dir` and a per-package `TMPDIR`; never port 4000, `~/.boathouse` or `~/.grokbot-clone`; never touch the installed app.
12. Before review and again before the final test run, merge `origin/build` into the package branch. Run `pnpm typecheck && pnpm test:scoped` for the package (CLAUDE.md "Working on this repo"), plus its own scoped spec `packages/desktop/e2e/pr/<branch-slug>.spec.ts` for UI work. Never run the full suite (`pnpm e2e`, `pnpm test`, `pnpm test:full`) per package; it runs nightly. A package that adds a part module or a settings fragment also runs the folder's staleness test by name, because `pnpm test:scoped` matches tests by file stem and would skip it (revision 3): `tsx --tsconfig tsconfig.web.json --experimental-test-module-mocks --test src/test/composerParts.test.ts` (and `webtabParts.test.ts`, `webparts.test.ts`), or `settingsKeys.test.ts` in protocol and server. When a package changes `ui.tsx` or a CSS token (many PCV packages), regenerate `docs/ui/REFERENCE.md` with `pnpm ui:ref`. Branch off `build` and open the PR into `build`, never into main. Never run `pnpm package`; never push to main or build.
13. Locale key-set parity: after any string change run `node scripts/i18n.mjs extract` (rewrites `packages/desktop/i18n/en.json`), then `node scripts/i18n.mjs check` (the hard-coded-text ratchet against `i18n/baseline.json`, and a stale catalog), then `node scripts/i18n.mjs release-check` (every shipped locale in `packages/desktop/src/shared/locales/`, the 10 locales de, es, fr, ja, ko, pl, pt-BR, ru, sv, zh-Hans, has every key of `i18n/en.json` with the plural forms the language needs). Never run `baseline` to raise the ceiling. These are the real commands at bf76608f6 (docs/shipping.md:66); do not invent another check.
14. Safety rules in `recovery/briefs/RULES.md` apply to every agent: no shell heredocs or destructive command text, files only through Write and Edit, the tool guard is not worked around.
15. A precursor's `index.ts` keeps an explicit ordered list of the moved modules; later modules are one line each in a soft `extras.ts` barrel, composed after the list by a pure `compose()` sorted by an exported `order` (see precursors.md). NO `import.meta.glob` (Vite only; the server, protocol and desktop unit tests run under tsx; revision 2), and a staleness test fails a module missing from its barrel. Revision 3: `types.ts` and `compose.ts` (and `host.ts` in the renderer folders) are leaf files that import no part; contract tests import only those, live in `packages/desktop/src/test/`, and the "real index" check is a source-reading test, because the real parts import CSS and `electron`, which cannot load under tsx.

## Changes made by the merger

Main session judgements applied (DECISIONS "Parity after pass 3", items 5 to 8):
- All designer not-applicable calls accepted except the six listed below.
- providers-62 (speech post-processing model override): built, in PCO-15 (composer dictation package). The per-project text-generation half stays in PGR-15.
- settings-misc-29 (custom text-generator provider add UI): handedToMOS; removed from PRS-T2.
- composer-chat-55 and composer-chat-58 (extra local speech model families, local neural voices): built as one design-first L package, PCO-18, placed late (waits PCO-15, 16, 17, 21). Step 1 checks whether `server/plugins/local/runtime.ts` and `plugins/retrieval/llama.ts` can host them. No signing, entitlement or packaging step; models download only when the owner turns one on.
- providers-28 update-required model notices: built in PGR-12 (per-model minimum CLI versions in the manifest and a notice). Picker entries, New badge, Provider settings and Add provider are handedToMOS (MOS-10). The "Mod+Shift+M open key" part stays not applicable.
- Guest sharing (threads-projects-02, -12 guest action, -16, -62) and remote-devices-16 drag-to-link: moved from notApplicable to ownerOptions with reasons. PRS-5 (local guest links, remote-devices-32, Labs, off by default) is kept; it is the same feature family, so the main session may drop it with the ownerOptions.

(A) Duplicates removed, each behaviour built once:
- Dictation and voice: PRS-12 and PRS-13 removed (moved to PCO). PCO-14 (modes, selection safety; adds the settings-misc-48 shortcut mode), PCO-15 (tuning and cleanup; adds settings-misc-51 and providers-62 speech override), PCO-16 (destinations; adds settings-misc-49), PCO-17 (cloud read aloud; adds settings-misc-53). New PCO-19 (microphone list and tests, settings-misc-48), PCO-20 (raw audio, composer-chat-57, settings-misc-52), PCO-21 (read-aloud text and navigation, absorbing PBS-6), PCO-18 (local models, design first).
- Managed policy: providers-46 caps moved from PGR-17 to PRS-19. PGR-17 keeps providers-09 and providers-55.
- Compaction: the Codex compaction Labs flag moved from PRS-15 to PGR-13.
- Focus memory: threads-projects-50 moved from PAT-14 to PBS-7. The coding-tab announcer moved from PAT-14 to PCO-4.
- Mentions: automation-35 (`@model` chip) moved from PAT-13 to PCO-10.
- Tab menu: the Chrome-order tab menu with Reading List and Copy Links (chrome-behavior-049) moved from PCB-8 to PBS-1; PCB-8 waits for PBS-1.
- Site-info chip: the Dangerous certificate-error state moved from PCB-4 to PCV-8 (new, with 078, 079, 083). PCV-5 keeps the profile chip and page actions and now waits for PCB-3 (replacing an id that matched no package).
- Heavy-thread move: "Move to roomy computer" built once in PAT-10 (remote-devices-23); PRS-3 keeps the uptime flag and computer_load.
- Settings scope chain and default permissions: PAT-15 is the single owner (settings-misc-03, settings-misc-26 default permissions, threads-projects-53, 54); PRS-9 narrowed to thread title instructions, start from remote, and title generation (threads-projects-28, moved from PAT-12).
- stopOnSettle and project actions in terminals: PTF-10 is the single owner; PAT-17 reads them.
- Login service: automation-26 moved from PAT-9 to PRS-6.
- Pi history scan: providers-66 moved from PGR-18 to PAT-17 (with the other import-scan code).
- Removed: PRS-R1 (hold-only; remote-devices-11, settings-misc-01, -02, -25 are alreadyFixed, red only through BG-DL-owned tests; re-run tailscaleServe, settingsPages, settingsRegistry and shortcuts tests after BG-DL merges), PBS-6 (into PCO-21), PRS-12 and PRS-13 (into PCO).

(B) Size splits (more than about 8 items or 12 product files; same-file S packages were not merged because none shared files and behaviour):
- PCO-4 into PCO-4 and PCO-23. PCO-5 into PCO-5 and PCO-22. PCO-16 into PCO-16 and PCO-20. PCO-17 into PCO-17 and PCO-21.
- PGR-5 into PGR-5 and PGR-19. PGR-11 into PGR-11 and PGR-20.
- PTF-3 into PTF-3 and PTF-10. PTF-4 into PTF-4 and PTF-11.
- PRS-3 into PRS-3 and PRS-21 (plus PAT-10). PRS-6 into PRS-6 and PRS-22. PRS-17 into PRS-17 and PRS-20.
- PBS-2 into PBS-2 and PBS-12. PAT-13 into PAT-13 and PAT-16. PAT-15 into PAT-15 and PAT-17. PCV-5 into PCV-5 and PCV-8.
- Test packages with 11 or more rows: PBS-T3 into T3a and T3b; PCB-T3 into T3a and T3b; PCB-T4 into T4a and T4b; PCV-T1, T2, T4, T5 into a and b. Tests with 10 rows in one area (PGR-T4, PCO-T1, PTF-T2, PRS-T2, PCB-T2, PCV-T6) are kept whole with a note.
- Left over the limit on purpose: PTF-1 (20 drift items, one area), PTF-7 (22 drift items, the extractors), PGR-T4 (13 files), PRS-19 (13 files, small edits), PRS-20 (14 files, one-line formatter swaps), PRC-1 (15 files, new modules).

(C) Soft files: see below.

(D) Precursors: see below.

(E) Dependency chains shortened. The dry run ended with PRS-9, PRS-10 and PRS-8 alone in waves 14 to 16; after the merger the longest tail is the Chrome visual test chain (waves 12 to 14), which is held by shared CSS files (browserstrip.css, toprail.css), not by logical waits. Waits dropped because they were file-only (the wave tool serialises hard-file overlap): PTF-2 and PTF-3 on PTF-1, PTF-5 on PTF-3, PCB-3 on PCB-2, PCB-4 on PCB-6, PCV-3 on PCV-2, PCV-T2b on PCV-T2a, PCV-T4b on PCV-T4a, PCV-T5b on PCV-T5a. Explicit waits on in-flight packages were dropped everywhere: the wave tool gates a package automatically on any in-flight branch that shares one of its hard files, and the gated count (137) is that result. Explicit waits on queued (no-branch) ids are kept, because the tool has no file list for them. All MOS ids (MOS-5, MOS-8) were removed from every waitsFor; ordering against the MOS packages is the main session's job. Logical waits kept: test packages on the fix packages they assert, PTF-5 on PTF-4, PTF-6 on PTF-5, PCB-2, PCB-3 and PCB-7 on PCB-1, PCV-2 to PCV-7 on PCV-1, PCV-8 on PCV-5 and PCB-6, PCO-20 on PCO-16, PCO-18 on PCO-15, 16, 17 and 21, PAT-17 on PTF-10 and PAT-15, PGR-19 on PGR-3 and PGR-4.
- Test packages with no known gap now list no product file (rule 8), so they do not hold CSS or component files: PCV-T4a, T4b, T5a, T5b, T7, PCB-T3b.

## Soft files

Only files that two or more packages touch and whose edits are independent, merge-clean entries are soft. Locale JSON files and `*.baseline.json` are soft automatically in the wave tool.
- `packages/desktop/e2e/pr/settings-registry.snapshot.json` (Revision 1): a sorted-key snapshot, regenerated by each key-adding package; order independent.
- `packages/protocol/src/settings-registry.ts`: a flat list of one-line `e(id, label, target, opts)` rows (532 lines). Sixteen packages add a row each next to related entries; edits merge without conflict. Rule 2 applies.
- Revision 2: the barrels `packages/protocol/src/settingsKeys/index.ts`, `packages/server/src/settingsKeys/index.ts`, `composerParts/extras.ts`, `webtab/extras.ts` and `webparts/extras.ts` (one line per module, alphabetical, with a staleness test). Also in plan.json softFiles.
- `packages/protocol/src/index.ts`: a barrel (3827 lines): `export * from './x.js'` lines near 3182 to 3195 and 3773 to 3790, plus independent one-line defaults (`richComposer` near 777, `autoFloatPreview` near 754). Packages add a new protocol file plus one export line, or flip their own default. Shared type edits in this file are not allowed in a soft package (put the type in a new protocol file).

Kept hard (shared, not independent): appChords.ts, runner.ts, WebTab.tsx (until PRC-2), main/web.ts (until PRC-3), Composer.tsx (until PRC-1), every CSS file, and shared existing test files.

## Precursors

Specified in `precursors.md`. Each is mechanical and behaviour-preserving, with characterization tests that pass before and after the move, in its own commit. Each waits for every in-flight package that touches its files (gated automatically) and for the queued ids in its waitsFor. They go first in the wave order.
- PRC-1: split `claude-code/tab/Composer.tsx` (10 packages) into `composerParts/` modules with a folder-loading index.
- PRC-2: split `components/WebTab.tsx` (12 packages) into `webtab/` modules with a folder-loading index.
- PRC-3: split `main/web.ts` (8 packages) into `webparts/` install modules with a folder-loading index.
- PRC-4 (Revision 1): settings-key extension point (`settingsKeys/` folders in protocol and server, derived registry-test invariants, rule 10).
No precursor (judged, Revision 1): BrowserStrip.tsx, window.ts, NewTabCoding.tsx, SettingsVoice.tsx and webGuard.ts. Their packages are few and touch different regions, or a split would change behaviour (webGuard is a security file); the wave tool serialises them by hard file. The 728-line Bot composer stays hard for the same reason. The PRC-1 placeholder modules are hard files until a package fills them.
Declined, with reasons: runner.ts (8 packages; the hooks would be feature specific, not mechanical); addressbar.css and toprail.css (8 packages each; cascade order and Chrome numbers change, so not behaviour-preserving; sequenced by the wave tool instead); settings-registry.ts and protocol index.ts (declared soft instead).

## Final lists (full text with reasons and evidence is in plan.json)

notApplicable (63 keys, all designer calls accepted except the six above): providers-28 open key; providers-39 four mode names; providers-02 HOME override; providers-12 T3 MCP tools over ACP; providers-18 Pi and OpenCode compaction; providers-23 OpenCode 2 steering; OpenCode interrupt guard and compaction middleware; Codex auth file half; existsSync probes; git-review-55 agents starting 20 guides; providers-46 policy settings and templates; composer-chat-30 caps (main session to confirm: reason is code-level, not in DECISIONS.md); composer-chat-27 feedback card; composer-chat-61 hosted landing page; composer-chat-57 Antigravity and ACP WAV limits; web-b:35614a3276; server-b CRF and BPE decode; terminal-files-10 Windows and Linux paste; terminal-files-58 absolute host read and path completion; terminal-files-47 epub-preview page; remote-devices-08 relay hosting, -32 T3 Connect unlink, -48 Windows scheduler, -57 Windows GPO, -58 connect, telemetry and layout limits (previewTunnel is built in PRS-19; struck in revision 2); browser-preview-01 Mod+Shift+J, -26 passkeys; desktop-shell-46 page fullscreen in panel, -11 Android tab; terminal-desktop:fa1236bb44; automation-27 Linux OOM, -51 remote MCP, -61 tool_search, -62 feedback tool, -26 as a new feature, -04 weekdays UI; threads-projects-65 iPad and Android; chrome-behavior-001 Isolated window, -015 file URL, -016 print preview, -029 Cast and Apple Events, -032 Guest profile, -034 Extensions, -035 Report Unsafe Site, -057 Cast, -075 translate and install icons, -100 saved HTTP credentials, -114 history sync; chrome-visual-066, -069, -003 fixed first-tab x, -033 USB and recording dot, -042 live tear-off, -070 Google avatar, -079 Safe Browsing label, -081 install and cast icons.

alreadyFixed (52 keys): providers-04, providers-65 Codex MCP sign-in, git-review-27; composer-chat-01, 21, 24, 27, 29, 30, 31, 38, 45, 46, 53, 56, 63, 34 (each noted with the package that builds the remaining half); browser-preview-31, -26 Basic Auth, -20, -04, -22, -21 HTML half, -24, -37; desktop-shell-42, -22; automation-04, -58, -25 tests, and the PR watch dispatch and remote wake items (server-a:8b66aa9c29 and others); threads-projects-45, -52; chrome-behavior-001, -009, -012, -013, -014, -016, -057, -061, -107, -108, -109, -112, -018; chrome-visual-042 reorder step, -098; remote-devices-11, settings-misc-01, -02, -25 (red only through BG-DL tests).

handedToMOS (2): settings-misc-29 custom text-generator provider add UI (decided by design/models-orchestration-settings.md); providers-28 picker entries, New badge, Provider settings and Add provider (MOS-10).

ownerOptions (5): threads-projects-02 Guest Request and Guest pills; threads-projects-12 Share with guest palette action; threads-projects-16 Share with guest menu entry; threads-projects-62 guest-request milestone; remote-devices-16 drag-to-link on the environments map. All of the first four need a hosted relay.

ownerQA (48 rows): git-review-59, 60, 63; providers-01, 21, 22, 24, 25, 26, 27, 56, 59; composer-chat-54, 60, 63; terminal-files-26, 56; remote-devices-18, 33, 35, 36, 37, 38, 39, 43; settings-misc-30, 31, 38; browser-preview-18, 50, 51, 52; desktop-shell-29, 36, 37, 48, 49, 52; automation-36, 54, 55, 60; threads-projects-31, 37; chrome-behavior-028, 081, 108, 110. All 41 rows with status NEEDS_REAL_ACCOUNT are in this list.

## Tool outputs of the first merge (superseded: the current outputs are in Revision 1 at the end)

### waves.mjs plan.json inflight-files.json waves.json --cap 14

```
packages 155, waves 15 (cap 14)
wave 0: 11 — PAT-1 PGR-6 PRS-6 PAT-16 PGR-12 PRS-T2 PAT-9 PGR-17 PRS-18 PRS-21 PRS-3
wave 1: 14 — PRC-1* PRC-2* PRC-3* PCV-1* PCO-15* PGR-4* PTF-4* PAT-4* PGR-3* PAT-15* PBS-3* PCB-5* PGR-11* PGR-16*
wave 2: 14 — PGR-1* PGR-15* PRS-17* PRS-7* PTF-1* PBS-11* PAT-7* PGR-13* PGR-9* PAT-10* PAT-13* PAT-14* PAT-T3* PBS-8*
wave 3: 14 — PGR-2* PTF-10* PTF-2* PCO-3* PGR-8* PAT-12* PBS-9* PBS-T3a* PCB-9* PCO-10* PCO-2* PGR-18* PRS-1* PRS-14*
wave 4: 14 — PAT-11* PBS-12* PBS-T3b* PCO-4* PGR-10* PGR-14* PRS-11* PRS-4* PRS-5* PRS-9* PTF-7* PTF-9* PGR-7* PRS-10*
wave 5: 14 — PAT-2* PAT-3* PTF-3* PCO-12* PRS-15* PRS-16* PRS-T1* PTF-8* PCB-1* PCV-3* PCO-16* PCV-6* PAT-6 PBS-2*
wave 6: 14 — PRS-2* PRS-8* PCV-2* PTF-5* PCB-4* PCV-7* PCO-22* PGR-19* PBS-10* PBS-4* PAT-17* PAT-5 PAT-T1* PBS-5*
wave 7: 14 — PCB-6* PBS-1* PGR-5* PBS-T2* PCO-1* PCO-11* PCO-19* PCO-5* PCO-7* PCO-9* PGR-T2* PRS-19* PTF-T1* PGR-20
wave 8: 11 — PCV-4* PBS-7* PCO-13* PGR-T1* PRS-20* PTF-11 PCV-T1a* PGR-T4* PAT-T2 PCO-T1* PTF-6*
wave 9: 11 — PCO-14* PCO-23* PGR-T3* PRS-22* PCB-3* PCO-17* PBS-T1* PCB-T2* PTF-T2* PCV-T1b* PCV-T7*
wave 10: 5 — PCO-6* PCB-7* PCV-5* PCO-21* PCV-T3*
wave 11: 11 — PCO-8* PGR-T5* PCB-8* PCB-T4a* PCB-T4b* PCV-8* PCO-18* PCV-T4a* PCV-T4b* PCV-T5a* PCV-T6*
wave 12: 5 — PCB-2* PCO-20* PCB-T3a* PCB-T3b PCV-T5b
wave 13: 2 — PCB-T1* PCV-T2a*
wave 14: 1 — PCV-T2b*
gated on outside packages (*): 137; gates: NM-H3 NM-H2 TAB-4 TAB-5 TAB-7 TAB-1 NM-J2 NM-E NM-K NM-S2 QF-C1 NM-G2 NM-D2 NM-B2 LG-RAIL NM-S1 BG-DD NM-I1 MA-3 NM-D1 QF-H NM-J1 QF-M NM-F1 TAB-6 MA-4 GP-2 MA-5 INT-5a INT-5b NM-F3 TAB-8 QF-F1 INT-7 QF-E2 INT-1 INT-2 NM-G1 GP-4 GP-1 GP-5 KB-1 GP-6a NM-H1 TAB-3 NM-I2 INT-4 QF-I TAB-2 GP-7 INT-8 QF-A MA-2
```

No "waitsFor ids not found anywhere" line: no unknown ids, and no MOS id remains in any waitsFor. A star marks a package gated on an outside package; the main session launches it only after its gates merge and re-runs the tool. Wave 0 is small because most packages share a hard file with an in-flight branch; the tool lists which one in waves.json (`autoGates`).

### plancov.mjs plan.json merged-rows-3.json t3-drift-final.json

```
packages 155 {"fix":118,"test":34,"precursor":3}
required rows 492, not covered 0
change items 110, not covered 0
covered only by a non-package list: 16
  browser-preview-26 (notApplicable, alreadyFixed)
  chrome-visual-066 (notApplicable)
  chrome-visual-069 (notApplicable)
  providers-04 (alreadyFixed)
  browser-preview-31 (alreadyFixed)
  desktop-shell-42 (alreadyFixed)
  remote-devices-11 (alreadyFixed)
  settings-misc-01 (alreadyFixed)
  settings-misc-02 (alreadyFixed)
  settings-misc-25 (alreadyFixed)
  settings-misc-29 (handedToMOS)
  threads-projects-02 (ownerOptions)
  threads-projects-16 (ownerOptions)
  threads-projects-62 (ownerOptions)
  web-b:35614a3276 (notApplicable)
  terminal-desktop:fa1236bb44 (notApplicable)
keys that match nothing: 0
```

## Notes for the main session

- (Superseded: PRS-5 was moved to ownerOptions on 2026-12-20, see "Main-session calls on revision 1".)
- The precursors speculate about module names from the file structure at bf76608f6; each starts by reading the file and fixing the list to the areas that exist. If an area cannot be moved verbatim it stays and the package says so.
- Drift keys in PRS-17 and PRS-20 are listed in both; PTF-11 holds all PTF-4 drift keys (the section says to add a server file if server-a:f522f52209 needs one).
- composer-chat-30 not-applicable (no caps on purpose) is code-level, not in DECISIONS.md; please confirm.
- `PAT-8` is a reserved heading in automation-threads.md and is not a package.

## Revision 1 (after five reviews: gp-co, tf-rs, bs-at, cb-cv, plan)

Every blocking item was fixed in the group files and plan.json, or refused with evidence at bf76608f6. Main-session judgments are in DECISIONS.md "Parity after pass 3", items 5-8. Package id changes: PRS-21 merged into PRS-3 (stub left); new PCO-24, PRS-23, PAT-18, PBS-13, PCB-10 and precursor PRC-4; PCB-1 and PBS-T3b cut down.

gp-co (git-providers and composer):
- providers-09 and -55 (per-provider global off): PGR-17 rewritten as `codeEnginesOff` plus a tri-state `engines[id]` in project defaults; files and PRC-4/PGR-13 waits added.
- Model-switch note built twice: now only in PCO-3 (PGR-15 drops it, waits for PCO-3). Model lists: PGR-8 creates `P/modelOptions.ts`, PGR-14 extends it and waits for PGR-8. PGR-12 files added so ModelChip.tsx is not edited (no NM-S1 gate).
- PGR-13 item 4 rewritten from verified gaps (idle modes already exist at idlecompact.ts:7-18); its Labs switch moved to PRS-15.
- Mod+Shift+M stays the mode cycle (PCO-5 uses Mod+Shift+L); Copy thread (PCO-11) is a field chord in fieldChords.ts; PCO-14 drops the second dictation chord (Cmd+D exists, dictation.ts:8), annotation hosts split to PCO-24; PCO-17 and PCO-16 stale moved items struck; PCO-20 re-scoped to Bot chat (audio part, provider wires) and design-first.
tf-rs: PTF-11 now first and owns the pure helpers; PTF-4 owns the wiring (one owner per sub-item); PTF-T2 waits for PTF-11 and PTF-4; PTF-2 wait on PTF-1 restored. PRS-19 gains the `previewTunnel` limit in `devices/ports.ts` (the not-applicable call for remote-devices-58 was refuted: `lib/previewTunnel.ts`, `ports.ts:93`); PRS-3 absorbs PRS-21 (SSH targets); PRS-22 is row 53 only and PRS-23 holds row 54; PRS-9 section matches plan.json; PRS-10 keeps `density` and adds `interfaceTextSize`; stale MOS ids stripped; PRS-15 builds the Labs row.
bs-at: PAT-2/3/5/6/7 waits and files corrected; PAT-10 lists the full Direct-quit file set (new `P/quitMode.ts`, quitMode occurrences in settings.ts:137 and :423, index.ts:292 and :742, settings-registry.ts:68, state.ts:16, events.ts:129, windowLifecycle.ts:53, Settings.tsx:414) and waits for PRS-3; PAT-12 split (PAT-12 keeps pills, window-title mirror and row layout; PAT-18 the menu groups, scratch label and project icons). REFUSED in part: the reviewer said the window-title mirror needs a main file; at bf76608f6 `App.tsx:94` sets `document.title` and no `page-title-updated` handler exists in main/window.ts or main/index.ts, so it is a renderer change. A remembered-approvals card does not exist at bf76608f6, so PAT-7 builds a new `RememberedApprovals.tsx`. PBS-12 restores the two BP-20 builds (default on for Linux server and linked computers, off for local darwin; marker only when on; TermView OSC honours openLinksIn) and drops the contradicting test line; PBS-T3b split into fix package PBS-13 (pickers, locale hand-off, login-shell PATH import) and a test package for the pure extractions.
cb-cv: the htmlPages path takes only HTML and PDF at bf76608f6 (htmlPage.ts:18, index.ts:195, links.ts:43, BrowserStrip.tsx:289-293), so PCB-10 extends it to images and text and owns Cmd+O and file drops; PCB-1 split (PCB-1 chords, PCB-10 the rest, waits for PCB-3), with appMenu.ts, webGuard.test.ts and an explicit BG-DL wait; tab width and overflow has one owner, PCV-2 (`tabWidths`, 6 px overlap, e2e floor fixed), PCB-8 waits for it and builds Paste and go; PCV-T2a tests it. Site-info chip states only in PCV-8 (PCB-4 keeps the file icon, PCV-5 loses rows 078, 079, 083 and SiteInfo.tsx); PCB-2 owns `main/shareMenu.ts`, PCV-5 consumes it; PCB-T3a pins only the 34 px bar and builds no CSS; chrome-behavior-100 now built (safeStorage Save password, off by default); PiP injected by the guard (`executeJavaScript`/`insertCSS` from `webparts/pip.ts`), not a preload (webGuard.ts:16-17); -018 line number corrected to appChords.ts:8.
plan: PRC-4 and rule 10 settle the settings-key and registry-count findings (literal counts 356 and 288 at settings-registry.test.ts:67-68 become derived invariants; the e2e snapshot is a soft file); PRC-1 to 3 keep an explicit ordered list plus a glob after it, with tests that record the actual registration order (rule 15); rule 9 clarified (the Bot composer stays hard); rules 11 to 14 added (isolated ports and data roots, merge origin/build, `pnpm test:scoped` plus the e2e spec, never `pnpm package` or push to main, 10-locale key parity, RULES.md safety). Not taken: nothing was declined except the title-mirror claim above.
One note on process: early in this revision one read-only `node -e` call read plan.json; every other command was one of the two tools or a read of git objects, grep, or sed.

### waves.mjs plan.json inflight-files.json waves.json --cap 14

```
packages 160, waves 14 (cap 14)
wave 0: 10 — PAT-1 PTF-11 PGR-6 PRS-3 PRS-6 PAT-16 PGR-12 PRS-T2 PAT-9 PRS-18
wave 1: 14 — PRC-4* PRC-2* PRC-1* PRC-3* PCV-1* PGR-4* PTF-1* PAT-4* PGR-8* PAT-2* PCO-3* PBS-13* PBS-3* PCB-5*
wave 2: 14 — PGR-3* PGR-11* PGR-16* PRS-17* PTF-10* PBS-11* PAT-13* PAT-14* PBS-12* PBS-8* PBS-9* PCO-10* PCO-2* PGR-10*
wave 3: 14 — PGR-1* PTF-3* PAT-11* PBS-T3a* PCO-4* PGR-18* PRS-1* PRS-4* PTF-7* PTF-9* PGR-7* PRS-16* PRS-T1* PTF-8*
wave 4: 14 — PGR-2* PCO-12* PCB-1* PCV-2* PCO-15* PAT-15* PAT-6* PCB-6* PCV-6* PRS-7* PTF-4* PBS-2* PCO-22* PGR-19*
wave 5: 14 — PRS-2* PCV-3* PGR-13* PCB-4* PCV-7* PCO-14* PGR-15* PRS-5* PTF-2* PGR-5* PBS-10* PBS-4* PGR-9* PAT-10*
wave 6: 14 — PAT-3* PBS-1* PAT-5 PAT-T1* PBS-5* PBS-T2* PBS-T3b* PCO-1* PCO-11* PCO-7* PCO-9* PGR-14* PGR-T2* PRS-14*
wave 7: 14 — PCV-4* PBS-7* PCB-9* PCO-13* PCO-5* PGR-T1* PRS-11* PRS-20* PGR-20 PRS-8* PCV-T1a* PRS-19* PGR-T4* PAT-17*
wave 8: 14 — PCO-23* PCO-6* PRS-9* PRS-10* PCB-2* PCO-16* PAT-7* PTF-5* PBS-T1* PTF-T1* PCO-24* PRS-15* PRS-22 PCV-T1b*
wave 9: 12 — PCO-8* PGR-T3* PCB-3* PCB-T2* PCO-19* PAT-12* PAT-T2 PCV-T2b* PTF-6* PTF-T2* PCV-T7* PRS-23*
wave 10: 6 — PCO-T1* PCV-5* PCB-10* PCO-17* PCV-T3* PAT-T3*
wave 11: 9 — PGR-17* PCB-7* PCO-20* PCO-21* PCV-8* PCV-T4a* PCV-T4b* PCV-T5a* PCV-T6*
wave 12: 6 — PGR-T5* PCB-8* PCB-T4a* PCB-T4b* PCO-18* PCV-T5b
wave 13: 5 — PAT-18* PCB-T1* PCB-T3a* PCB-T3b PCV-T2a*
gated on outside packages (*): 144
```

No "waitsFor ids not found anywhere" line and no cycle. The gate list is in waves.json (`autoGates`). Wave 0 has PRS-3, PTF-11 and PGR-12 only because they share no hard file with an in-flight branch.

### plancov.mjs plan.json merged-rows-3.json t3-drift-final.json

```
packages 160 {"fix":122,"test":34,"precursor":4}
required rows 492, not covered 0
change items 110, not covered 0
covered only by a non-package list: 14
keys that match nothing: 0
```

(threads-projects-02 and -16 are now covered by PAT-12 and PAT-18 rows, so the list dropped from 16 to 14.)

## Main-session calls on revision 1

Source: DECISIONS.md "Parity fix plan after revision 1", items 4 to 9 (items 3 and 10 were already in the plan: PRC-4 and rules 10 to 15, and scheduling). Applied by the merger on 2026-12-20. Where this section and earlier text in this file disagree (the PRS-5 lines in "Changes made by the merger" and "Notes for the main session", and the tool outputs above), this section wins. The group files are changed to match; plan.json is the source of truth.

1. **Item 4, chrome-behavior-100 (saving HTTP-auth passwords): built, split out of PCB-5.**
   - The conditions are written in chrome-behavior.md under PCB-5, "chrome-behavior-100: conditions": B1 asks before saving, with "Never for this site"; B2 Electron safeStorage only, never plain text in settings, logs, crash reports, snapshots, exports or sync, and no password ever returned to the renderer; B3 no plain-text fallback, saving off with a note when encryption is unavailable or an existing file could not be read; B4 owner's own browsing only, with no fill and no save in a Bot session (`isBotSession`) or an owner tab a Bot or agent is driving (`isGuestHanded`), checked again at fill time; B5 no Bot tool, MCP tool, plugin, route or `tabs` command can read, list or submit one, and `botLoginCopy` never includes the store; B6 Settings lists the saved sites and deletes at once; B7 fill only the same origin and realm. Each has a named test.
   - Files needed, as asked: the safeStorage store (`main/authStore.ts`, `authStoreLogic.ts`, over the existing `seal.ts` and `sealLogic.ts`), the HTTP-auth dialog (`main/pageDialogs.ts` and `shared/pageDialogs.ts`; the plan had only the shared one, and the login handler is in the main one), the Bot or agent check (`main/handedGuests.ts` and `web.ts`, read only), the Settings page (`BrowserSettings.tsx`), and the IPC pair (`main/ipc.ts`, `preload/index.ts`).
   - It no longer fits one agent and one round next to PCB-5's popup list, site info and storage view, so it is split: **PCB-5 keeps rows 096 to 098; new fix package PCB-11 builds row 100.** PCB-11 waits for PCB-5 (BrowserSettings.tsx), QF-C1, NM-D1 and NM-S1. PCB-T4a waits for PCB-11 (same `pageDialogs.ts`). The stale not-applicable line for row 100 in chrome-behavior.md is struck.
2. **Item 5, PRS-5 (local guest links): moved to ownerOptions.** The package is removed from plan.json. ownerOptions gets `remote-devices-32: local guest links for one thread (was PRS-5)` and `settings-misc-54: Guest links switch on the Labs page`. The only waitsFor that pointed at it (PRS-15) is gone, and with it the SettingsLabs.tsx conflict that existed only because of PRS-5. Its section in remote-settings.md is marked "MOVED TO ownerOptions" and kept as design history. The not-applicable reason for remote-devices-32 no longer says "built in PRS-5". The PRS-5 line in "Notes for the main session" above is superseded.
3. **Item 6, remote-devices-15 (per-area read and operate levels): built as new package PRS-24.**
   - It did not fit the package that owns device scopes. PRS-1 (devices/index.ts, pairing.ts, SettingsDevices.tsx) already has 12 files and nine sub-items, and PRS-2 edits the same server files. So PRS-24 is new, waits for PRS-1, PRS-2, QF-F1 and NM-S1, and has no settings key.
   - Files at bf76608f6: `server/src/auth.ts` (`scopeAllows` at :99 gets the method), `server/src/http.ts` (:175 the one caller, and :204; generic one-line hook in its own commit), `server/src/plugins/types.ts` (:104, new optional `principalReadPosts`), `server/src/plugins/devices/index.ts` (:23 device row, :390 `principalScopes`), `pairing.ts`, `devices.test.ts`, new `levels.test.ts`, new `protocol/src/pairLevel.ts` plus one export line in `protocol/src/index.ts` (soft; no shared type edits), and for the settings side `SettingsDevices.tsx`, `devices.ts` and `renderer/src/api.ts` (`pairStart` at :625). Absent level means operate, so today's behaviour is unchanged.
   - Tests: a read-level device gets 403 and a `scope_denied` audit line on mutating routes and 200 on reads; it can only narrow; a device cannot raise its own level. **PRS-T1 moved the row from "report" to a real test:** `levels.routes.test.ts` walks the real route table of all five areas and asserts every non-GET route fails at read level (read-only POSTs are listed in `principalReadPosts` and asserted to change nothing). PRS-T1 waits for PRS-24.
4. **Item 7, settings-misc-43 (Diagnostics): T3 shows it without a developer gate, so Tabs shows it too.**
   - Evidence: merged-rows-3.json says "page stays behind Dev mode per BACKLOG-2 section 2". In T3 (git objects of refs/t3code, data only), `SettingsPanels.tsx` has a Diagnostics section on the Maintenance page with a "View diagnostics" button, `routes/_chat.settings.diagnostics.tsx` is a plain route, `SettingsSidebarNav.tsx` lists it as a detail page of Maintenance, settingsSearch.ts finds it, and none of them checks a developer mode. In Tabs at bf76608f6 `Settings.tsx:202-205` puts `DiagnosticsPage` on `advanced/server`, which `lib/nav.ts` lists in ADVANCED_PAGES (Dev mode only). "Match T3 fully" overrides the earlier cut.
   - So PRS-T1 tests that Tabs shows it (`diagnosticsGate.test.ts` and an e2e spec), not the gate. The removal is built in **PRS-20**, the only package that lists `pages/Diagnostics.tsx`: move `DiagnosticsPage` to the `advanced` block, retarget the 13 `diagnostics.*` registry rows, add `DIAGNOSTICS_PAGE` to `lib/nav.ts`. PRS-20 now waits for PAT-10 (same `Settings.tsx`) and PRS-T1 waits for PRS-20. No server change: `/api/health/diagnostics` has no gate.
5. **Item 8, terminal-files-58: the not-applicable call stands.** PTF-1's section now says so, with the reason: Go to file and the folder browser (`/api/claude-code/browse`) already cover path completion, so a second route would repeat them. The batch metadata route and `allowMissing`, which the row also needs, stay built in PTF-1.
6. **Item 9, composer-chat-30: not applicable, no package.** The plan.json reason now cites `packages/desktop/src/renderer/src/lib/uploads.ts:3` at bf76608f6 ("There are no count or size limits: files go to the server as-is."). The resize toggle is already fixed (lib/image.ts). composer.md says the same.

### Tool outputs after these calls

`node tools/waves.mjs parity/fix-design/plan.json parity/verify-1220/inflight-files.json parity/fix-design/waves.json --cap 14`

```
packages 161, waves 14 (cap 14)
wave 0: 10 — PAT-1 PTF-11 PGR-6 PRS-3 PRS-6 PAT-16 PGR-12 PRS-T2 PAT-9 PRS-18
wave 1: 14 — PRC-4* PRC-2* PRC-1* PRC-3* PCV-1* PGR-4* PTF-1* PAT-4* PGR-8* PAT-2* PCB-5* PCO-3* PBS-13* PBS-3*
wave 2: 14 — PGR-3* PGR-11* PGR-16* PRS-1* PRS-17* PTF-10* PBS-11* PAT-13* PAT-14* PBS-12* PBS-8* PBS-9* PCO-10* PCO-2*
wave 3: 14 — PGR-1* PRS-2* PTF-3* PBS-T3a* PCO-4* PGR-10* PGR-18* PRS-4* PTF-7* PTF-9* PGR-7* PRS-16* PTF-8* PCV-2*
wave 4: 14 — PGR-2* PCO-12* PCB-1* PCO-15* PCV-3* PAT-15* PAT-6* PCV-6* PRS-7* PTF-4* PBS-2* PCB-11* PCO-22* PGR-19*
wave 5: 14 — PAT-11* PCB-4* PCV-7* PAT-10* PBS-1* PCO-14* PGR-15* PRS-24* PTF-2* PGR-5* PBS-10* PBS-4* PGR-9* PAT-5
wave 6: 14 — PGR-13* PCB-6* PCV-4* PAT-T1* PBS-5* PBS-7* PBS-T2* PCB-9* PCO-1* PCO-11* PCO-7* PCO-9* PGR-T2* PRS-9*
wave 7: 14 — PAT-3* PBS-T3b* PCO-13* PCO-5* PGR-T1* PRS-11* PRS-14* PGR-20 PRS-10* PRS-8* PCV-T1a* PCB-3* PCO-16* PTF-5*
wave 8: 14 — PCO-23* PCO-6* PGR-14* PCB-2* PAT-7* PRS-19* PGR-T4* PAT-17* PBS-T1* PCO-19* PTF-T1* PCO-24* PRS-15* PCV-T1b*
wave 9: 11 — PCO-8* PGR-T3* PRS-20* PCB-T2* PAT-12* PCB-10* PRS-22 PAT-T2 PCV-T2b* PTF-6* PCV-T7*
wave 10: 9 — PCO-T1* PCV-5* PCB-7* PCO-17* PTF-T2* PCV-T3* PRS-T1* PAT-T3* PRS-23*
wave 11: 11 — PGR-17* PCO-20* PCB-8* PCO-21* PCV-8* PCB-T4a* PCB-T4b* PCV-T4a* PCV-T4b* PCV-T5a* PCV-T6*
wave 12: 7 — PGR-T5* PCB-T1* PCO-18* PCB-T3a* PCB-T3b PCV-T2a* PCV-T5b
wave 13: 1 — PAT-18*
gated on outside packages (*): 145
```

There is no "waitsFor ids not found anywhere" line and no cycle. The full gate list is in waves.json (`autoGates`).

`node tools/plancov.mjs parity/fix-design/plan.json parity/verify-1220/merged-rows-3.json parity/verify-1220/t3-drift-final.json`

```
packages 161 {"fix":123,"test":34,"precursor":4}
required rows 492, not covered 0
change items 110, not covered 0
covered only by a non-package list: 15
keys that match nothing: 0
```

The list of 15 grew by one: remote-devices-32 is now covered only by notApplicable (its T3 Connect part) and ownerOptions (local guest links). Counts: 123 fix (PRS-5 out, PRS-24 and PCB-11 in), 34 test, 4 precursor, 161 in all; 14 waves at cap 14; waves.json and the group files were regenerated or edited to match. Nobody has checked these changes yet; design C (the verification round) still comes next.

## Revision 2 (after design C: reviews gp-co-2, tf-rs-2, bs-at-2, cb-cv-2, plan-2)

Every blocking item below was fixed in the group files, plan.json and this file. No reviewer item was refused: each claim was re-opened at bf76608f6 (git objects only) and held. The calls on revision 1 (DECISIONS "Parity fix plan after revision 1" items 3 to 9, and "Parity after pass 3" items 5 to 8) are kept unchanged. Package count is unchanged (161); no id added or removed.

### gp-co (git-providers and composer)

1. PGR-13, gap (a) false, override has no file, Codex trigger unsaid. FIXED. (a) the 100k to 1M check exists at settings.ts:186 (refine on `codeAutoCompact`), so the build and its test are struck. (b) the per-account override needs `StoredProfile` (S/plugins/claude-code/profiles.ts:15), `EngineProfile`, routes.profiles.ts and ProfilesCard.tsx: the four files are now in plan.json for PGR-13 and it waits for PGR-11 (PGR-11 has no waits, no cycle); the override is optional fields on the profile and a pure `effectiveCompaction(settings, profile)`. (c) the Codex trigger is a spike: first a `/compact` text turn through `steer` against fakecodex.mjs (runner.ts:962 and sessionctl.ts:131 use that text), else one `compact` request in `codex-cli/rpc.ts` and `cli.ts` (both now listed); if neither works, recorded as not built with the evidence. routes.attach.ts (the on-return caller, :62) is listed.
2. PGR-17, view type outside the files. FIXED. `plugins/claude-code/api.ts` (ProjectDefaultsView, api.ts:11) added to plan.json and the section; `engines[]` gains `source`; the existing server `projectdefaults.test.ts` and `projectDefaults.test.ts` are updated for the `projectEngineOn` signature, and the new test file is now PGR-15's `projectdefaults-model.test.ts`, so nothing overwrites the existing one.
3. PGR-12, manifest half exists. FIXED. Verified: manifest.ts has `models[{driver,match,minCli}]`, compat.ts:32 `updateRequired`, service.ts:61, protocol index.ts:1408, SettingsCliUpdates.tsx:66. The section, note and tests now cover only `modelUpdateNotice` in modelPickerModel.ts and the notice row in ModelPicker.tsx, reading the existing `useProviderUpdates` hook (R/lib/updates.ts:44). manifest.ts, providerupdates/index.ts and tab/api.ts left the files.
4. PCO-16, raw audio files and tests left behind. FIXED. The four files and two tests are struck from composer.md, the section's Rows and size agree with plan.json (composer-chat-55 and settings-misc-49), and composer-chat-57 is PCO-20's alone (plan.json already had it so).
5. PCO-20, no path for an audio part. FIXED. `S/plugins/files/attach.ts` and `S/loop.ts` are in plan.json. Step 1 must say whether a path needs no loop.ts edit; otherwise ONE generic attachment-to-block hook in loop.ts in its own first commit (rule F5) and the audio builder outside it. loop.ts and files/attach.ts being listed make the wave tool gate PCO-20 on their in-flight holders.
6. Round-1 item 11 (PCO-20) is the same as 5.

### tf-rs (terminal-files and remote-settings)

7. PRS-3, bridge.ts missing. FIXED. `server/src/bridge.ts` is in plan.json (PRS-3 is now gated on QF-F1 by the tool); `hello()` copies `oftenOffline` and `sshTargets` typed through `machineHello.ts`; the test is a new `bridge.hello.test.ts`, with a hello without the fields leaving the row unchanged. Facts: bridge.ts:172-188 and :591.
8. PRS-22, route has no mount. FIXED. `recovery/index.ts` added (one import, one registration; QF-H now gates PRS-22); the route and its linked-server forward take an optional `channel`; the daemon gets the data root as `--data-root` (daemon/src/cli.ts:43,56); tests in new files, not tabs.test.ts (non-blocking 5 also done).
9. PRS-23, no carrier and no schema source. FIXED. The carrier is PRS-22's route with `channel` (recovery/update.ts is listed in PRS-23). The schema source is read-only: the target's migration count from `git show <target>:packages/server/src/db.ts` (`MIGRATIONS`, db.ts:76) by a pure `migrationCount`, and the current `PRAGMA user_version` read read-only under `--data-root`; unknown means refuse unless `--allow-downgrade`; db.ts is never edited; new tests `update.schema.test.ts` and `update.channel.test.ts`.
10. Round-1 items 2 and 3 are items 7 to 9.

### bs-at (browser-shell and automation-threads)

11. PBS-12, OSC build already exists. FIXED. Verified TermView.tsx:210 -> TermPane.tsx:70 `openUrl(u, false)` -> useChatLinks.ts:13-20. Build (2), `termOsc.test.ts` and TermView.tsx are struck; the default-on build and its two browsershim tests stay; PBS-T1 BP-19 is the single owner of the OSC test and now lists TermPane.tsx. The reworded English select description at boathouse-browser/index.ts:47 is noted for the 10 locales (rule F3), and the e2e spec is listed.
12. PBS-13, moot locale build. FIXED. Verified protocol index.ts:243-244 and :717, context.tsx:218 `resolveLocale`, systemPrefs.ts:16-20, workspace.ts:21 `remoteOnly`. The locale hand-off, its test and desktop-shell-34 are out of PBS-13 (rows 33 and 43 stay; systemPrefs.ts left the files); the client-only and locale tests are marked as passing on the parent and live in PBS-T3b, which owns row 34 (plancov still covers it). PBS-T3a's DS-34 line no longer says to build it.
13. Round-1 items 5 and 6 are items 11 and 12.

### cb-cv (chrome-behavior and chrome-visual)

14. PCB-10, file list. FIXED. Added Stage.tsx, webtab/keys.ts, main/webparts/nav.ts (the page-content drop: the `nav` handler at web.ts:110-117 refuses a dropped `file:` URL today), appMenu.ts, `test/links.test.ts` and the real `test/htmlScope.test.ts` path; the wrong `main/htmlScope.test.ts` is gone. A new predicate `isPageFileName` serves the picker and drops; `osHtmlFile` stays html only (it gates `app.on('open-file')` at index.ts:250; links.test.ts:76 stays green). Mailto uses the existing `desktop.openExternal` (ipc.ts:368, allowlist external.ts:1 has mailto), so ipc.ts and preload are NOT edited. Unknown types are ignored, never opened. Stated as entry gates over a scheme whose `typeOf` already maps the kinds (htmlPage.ts:27-30). It also waits for PBS-12 (same htmlPage files).
15. PCV-2, strip rewrite breaks code and specs. FIXED. The section now deletes the `data-cut` markers and the `.bs-scroll` scroll CSS, keeps `.bs-scroll` as a plain box so stripHit.ts:17 works, keeps the Bot list `.bs-bot-list` and its `wheelX` exactly as they are (Chrome has no Bot row, so it stays one package), states the overflow limit (floor widths, 6 px step floor, extra tabs behind the last; Cmd+1..9, Cmd+Alt+arrows and tab search reach any tab), and rewrites all three specs (feat-chrome-tabs, desktop-reliable-title-bar-9f83, feat-browser-tabs; all in plan.json).
16. PCB-10 and PCV-5 build one popup. FIXED. PCB-10 builds only the chord and the action "open the toolbar profile chip's menu"; `ProfileSwitcher.tsx` is gone; PCV-5 exports `openProfileMenu()` from a new `lib/profileMenu.ts` (listed); PCB-10 waits for PCV-5 (no cycle).

### plan

17. PRC-4 and PRC-1 to 3 use `import.meta.glob`. FIXED. No glob anywhere (server and protocol run under tsx; plugins/registry.ts:24 and viewsLib.ts:17 already say so). Replacement: a pure `compose()`, the explicit ordered list, and a one-line-per-module soft barrel (`extras.ts`, settingsKeys `index.ts`), a staleness test per folder and a test that loads the real index under tsx. The five barrels are in softFiles; rule 15 rewritten.
18. PRC-4 output not pinned. FIXED. A baseline fixture `settingsKeys.baseline.json` is recorded from the unmodified code before the move (registry ids with target and tier, `DEFAULT_SETTINGS`, the server schema key set, `SettingsStore.get()` on a fixed stored object); the PR shows an exact-equality run (the recorded counts that the old 356 and 288 pinned, taken from the fixture) and the standing suite keeps the subset form (nothing removed or changed).
19. No slot for the per-key normaliser; PBS-11 does nothing. FIXED. The server fragment has a `normalize(s, defaults)` member that `get()` spreads after its own block. PBS-11 verified: settings.ts:454 `autoFloatPreview: s.autoFloatPreview === true` forces false on a fresh install, so PBS-11 now lists `server/src/settings.ts`, changes that line to `!== false`, waits for PRC-4, and tests through `SettingsStore.get()`. PRC-4 states its own `Settings` header edit as the one allowed exception and merges `origin/build` first. PAT-10 and PCO-2 also wait for PRC-4.
20. No contribution contract for composerParts, webtab, webparts. FIXED. precursors.md now defines `ComposerPart`, `WebTabPart` and `WebPart` and the host loops (list order, first true wins on keys, gates block or replace, install with cleanup), pinned by fake-part tests. The host files are struck from the Files lines of 9 PCO sections, 5 PBS sections and 9 PCB sections (marked "revision 2"); rule 9 points at the contract.
21. PRS-17, PRS-20, PCB-10 file lists. FIXED. `test/native-mac-guards.test.ts` added to PRS-17 and PRS-20 (NM-S1 now gates both); PCB-10 as item 14. PRS-20 also gets its title ("Diagnostics outside Dev mode") and the row settings-misc-43.
22. Round-1 items 2 and 4 of the plan reviewer are items 17 to 20.

### Non-blocking items taken

PRS-24: optional `method` parameter and a note that WebSocket upgrades are out of scope; PCB-T3b waits for PCV-3; PBS-T1 lists TermPane.tsx; struck stale text in PAT-14, PAT-9, PAT-12, PBS-T3a, the previewTunnel not-applicable lines (remote-settings.md, PLAN.md) and the PRS-5 note; PCO-16 size agreement; PBS-12 e2e spec listed; PCB-10 waits for PBS-12; PGR-15 test file renamed so the existing one is not overwritten. Not taken in revision 2 itself (cheap but outside the blocking set): PAT-1 catch-up default (a main-session call), PCB-11 test seam names, PCB-7 view-source note, PCB-1 WebToolbar note, PTF-4 and PCV-2 size labels, rule 12 and 13 command names, PRS-19 UI file list. All seven are now done: see "Main-session calls on revision 2" below.

### Tool outputs after revision 2

`node tools/waves.mjs parity/fix-design/plan.json parity/verify-1220/inflight-files.json parity/fix-design/waves.json --cap 14`

```
packages 161, waves 14 (cap 14)
wave 0: 9 — PAT-1 PTF-11 PGR-6 PRS-6 PAT-16 PGR-12 PRS-T2 PAT-9 PRS-18
wave 1: 14 — PRC-4* PRC-2* PRC-1* PRC-3* PCV-1* PGR-4* PTF-1* PAT-4* PGR-8* PAT-2* PCB-5* PGR-11* PCO-3* PBS-12*
wave 2: 14 — PGR-3* PBS-13* PBS-3* PGR-16* PRS-17* PRS-3* PTF-10* PAT-13* PAT-14* PBS-8* PBS-9* PCO-10* PGR-10* PGR-18*
wave 3: 14 — PGR-1* PRS-1* PTF-3* PAT-11* PBS-T3a* PCO-4* PRS-4* PTF-7* PTF-9* PGR-7* PRS-16* PTF-8* PCV-2* PCO-15*
wave 4: 14 — PGR-2* PCO-12* PCB-1* PCV-3* PAT-15* PAT-6* PCV-6* PRS-7* PTF-4* PBS-2* PCB-11* PCO-14* PGR-19* PTF-2*
wave 5: 14 — PRS-2* PGR-13* PCB-4* PCV-7* PAT-10* PBS-1* PGR-15* PGR-5* PBS-10* PBS-4* PGR-9* PAT-5 PAT-T1* PBS-5*
wave 6: 14 — PCB-6* PAT-3* PCO-22* PCV-4* PRS-24* PBS-11* PBS-7* PCB-9* PCO-1* PCO-2* PCO-5* PCO-9* PGR-T2* PRS-9*
wave 7: 14 — PBS-T3b* PCO-11* PCO-23* PCO-7* PGR-14* PRS-11* PRS-14* PGR-20 PRS-10* PRS-8* PCV-T1a* PCB-3* PCO-16* PAT-7*
wave 8: 14 — PCO-13* PGR-T1* PCB-2* PTF-5* PRS-19* PGR-T4* PAT-17* PBS-T1* PBS-T2* PCO-19* PCO-T1* PRS-15* PAT-12* PAT-T2
wave 9: 10 — PCO-6* PRS-20* PCB-T2* PTF-T1* PCO-24* PRS-22* PCV-T1b* PTF-6* PCV-T7* PAT-T3*
wave 10: 8 — PCO-8* PGR-T3* PCV-5* PCB-7* PCO-17* PTF-T2* PCV-T3* PRS-23*
wave 11: 13 — PGR-17* PCO-20* PCV-T2b* PRS-T1* PCB-10* PCO-21* PCV-8* PCB-T4a* PCB-T4b* PCV-T4a* PCV-T4b* PCV-T5a* PCV-T6*
wave 12: 4 — PGR-T5* PCB-8* PCO-18* PCV-T5b
wave 13: 5 — PAT-18* PCB-T1* PCB-T3a* PCB-T3b PCV-T2a*
gated on outside packages (*): 147
```

No "waitsFor ids not found anywhere" line and no cycle. (The gate list printed by the tool is in waves.json `autoGates`. Checked there: PRS-3 is gated on QF-F1, PRS-22 on QF-H, PRS-17 on NM-J1 and NM-S1, PRS-20 on NM-J1, LG-RAIL, NM-D1, NM-S1 and BG-DD, and PCO-20 on QF-E2, QF-I, MA-3, BC-3, GP-2, INT-1, INT-2, TAB-1, TAB-2 and BG-DD, which now includes the holders of loop.ts and files/attach.ts.)

`node tools/plancov.mjs parity/fix-design/plan.json parity/verify-1220/merged-rows-3.json parity/verify-1220/t3-drift-final.json`

```
packages 161 {"fix":123,"test":34,"precursor":4}
required rows 492, not covered 0
change items 110, not covered 0
covered only by a non-package list: 15
keys that match nothing: 0
```

Nobody has verified revision 2. Heads-up for scheduling: PBS-11, PCO-2 and PAT-10 now wait for PRC-4, PGR-13 waits for PGR-11, PCB-10 waits for PCV-5 and PBS-12, and PCB-10 has moved to wave 11.

## Main-session calls on revision 2

Source: DECISIONS.md "Parity fix plan after revision 2", item 4 (PAT-1), plus the non-blocking items that revision 2 left. Applied by the merger on 2026-12-20. The group files and plan.json are changed to match; plan.json is the source of truth. Package count (161) and wave count (14) are unchanged; no id added or removed.

### Changes

1. **PAT-1: "catch up if missed" stays on by default, matching T3** (automation-threads.md, PAT-1 item 3 and its tests; plan.json PAT-1 notes).
   - The open-question wording is gone (review bs-at-2 asked for a default off or a cap; the main session ruled).
   - Rule F7 does not apply to a routine: it is the owner's own instruction to run a model turn at a time, so catching up a missed run is not "nothing calls a model by itself". Reminders, watches and webhooks keep their rules; the switch is per routine and the owner can turn it off.
   - It fires once, never more (one run per missed routine however many slots were missed; the "never run twice" rule at triggers.ts:203 holds across a restart). The run row shows "Ran late" with the time it was due.
   - `triggers.test.ts:51` and `triggers-edge.test.ts:389` change on purpose; the brief says so. Both files exist at bf76608f6 as `packages/server/src/triggers.test.ts` and `triggers-edge.test.ts`; nobody else lists them, so they are added to PAT-1's `files` (the wave tool still puts PAT-1 in wave 0).
2. **PCB-11 test seam names** (chrome-behavior.md): `decideAuthFill`, `shouldOfferSave` and `savedRows` in `authStoreLogic.ts`, `isAppSender` for the IPC line; no new e2e spec (PCB-T4a stays rows 101 and 102). The B2 builders test must name the builders it runs; a name search at bf76608f6 found no export, snapshot or sync function by an obvious name, so none was invented and the spec agent lists them. `snapshot.ts` is read, never edited.
3. **PCB-7 view-source note** (chrome-behavior.md): `viewSource.ts` writes a page and opens it through the existing file-mode path (`htmlPage.open`, WebTab.tsx:125), because `guardWebAttach` refuses a src that is not `isWebNav` (webGuard.ts:15). No new scheme, no `shared/webUrl.ts` or `index.ts` edit.
4. **PCB-1 WebToolbar note** (chrome-behavior.md): the Home function is a pure `homeTarget(settings)` in `lib/webTab.ts` (already in PCB-1's files); WebToolbar.tsx:131 already honours the setting and is not edited.
5. **Size labels**: PTF-4 is L in plan.json (its section already said L); PCV-2 is L in plan.json and its section (it deletes the scroll model and rewrites three e2e specs; still one package).
6. **Rules 12 and 13 command names** (this file): rule 12 names `pnpm typecheck && pnpm test:scoped`, `e2e/pr/<branch-slug>.spec.ts`, no full suite per package, `pnpm ui:ref` for `ui.tsx` and CSS token changes, branch off and PR into `build`. Rule 13 names `node scripts/i18n.mjs extract`, `check` and `release-check` (en.json, baseline.json, locales folder), never `baseline` to raise the ceiling. All verified in CLAUDE.md, package.json and scripts/i18n.mjs at bf76608f6.
7. **PRS-19 UI file list** (remote-settings.md): no Environments or NewTabPage file is listed. A refused forward returns the policy reason as the error of `POST /api/mesh/forward`. Callers of `api.forwardPort`: `palette.ts:17` (toasts the error), `BrowserStrip.tsx:375` and `NewTabPage.tsx:149`. The last two were not checked; the spec agent reads them, and if one swallows the error it stops and names the file (rule F8). This is the part that was only half cheap, so it is a stop rule and not a file edit.

Skipped: none. Nothing was skipped as not cheap; items 2 and 7 each leave one named check to the spec agent, because the answer needs a code read that is not worth doing in the merger.

### Tool outputs after these calls

`node tools/waves.mjs parity/fix-design/plan.json parity/verify-1220/inflight-files.json parity/fix-design/waves.json --cap 14`: packages 161, waves 14 (cap 14), gated on outside packages 147. No "waitsFor ids not found anywhere" line and no cycle. Wave sizes 9, 14, 14, 14, 14, 14, 14, 14, 14, 10, 8, 13, 4, 5 (PTF-4 now prints before PAT-15 in wave 4, same wave as before). waves.json regenerated.

`node tools/plancov.mjs parity/fix-design/plan.json parity/verify-1220/merged-rows-3.json parity/verify-1220/t3-drift-final.json`:

```
packages 161 {"fix":123,"test":34,"precursor":4}
required rows 492, not covered 0
change items 110, not covered 0
covered only by a non-package list: 15
keys that match nothing: 0
```

Nobody has verified these changes beyond the two tools.

## Revision 3 (after design D: reviews gp-co-3, tf-rs-3, bs-at-3, cb-cv-3, plan-3)

tf-rs-3 and cb-cv-3 passed with no blocking item. gp-co, bs-at and plan raised five blocking contract flaws and three round-2 items that point at them (N1, N2, N4). Each claim was re-opened at bf76608f6 (git objects only) and held; none was refused. The main-session calls (DECISIONS "Parity after pass 3" items 5 to 8, "Parity fix plan after revision 1" items 3 to 9, "after revision 2" items 3 and 4) are kept unchanged. Package count (161), wave count (14) and the gated count (147) are unchanged; no id added or removed. All contract text is in precursors.md "REVISION 3".

### Blocking items and what was done

1. **gp-co B1, PRC-1 (and PCO-1, 6, 7, 9, 13, 14, 22): ComposerPart cannot carry field props, paste, drop or dragover events, a part's own state, or `Draft`.** FIXED, not refused. Verified: tab/Composer.tsx at bf76608f6 has `maxLength={50_000}` at :358, `onPaste` at :362, `onDragOver`, `onDragLeave` and `onDrop` on the shell at :327, and the shared locals at :95-130 (`editing` :104). The contract now has `fieldProps(ctx)` merged over the host's base props in list order (a part may override a base prop to `undefined`, which is how PCO-1 drops the 50,000 cap; two parts setting one prop is a conflict that throws in dev and test), `onPaste`, `onDrop` and `onDragOver` slots with the first-true-wins rule, `Draft = { text, extras: CodeSendExtras }` (type at protocol, used at Composer.tsx:3 and :96), and the state channel of item 2. The PCO-1 section no longer treats `composerInput.ts` as a part: it is a pure helper that `send.ts`, `keys.ts` and `attach.ts` call, and PCO-1's blocking review item now says "a handler or prop outside the slots".
2. **bs-at item 1, PRC-1 and PRC-2: a part cannot hand its hook state to its own banners, controls, gates, keys, menuItems or overlays.** FIXED, not refused (same defect as gp-co B1 part 2; one fix). `useState?(ctx): S` and `useEffects?(ctx): S` return the part's state; the host collects it by part id for the render and passes every member a ctx with `self` (that part's state) and `parts` (all states by id). The characterization test now has a state-channel case: a fake part's hook state reaches its own banner and gate (and overlay for WebTab), another fake part reads it through `ctx.parts`, and a second render after the state changes shows the new value, which the revision-2 test list would not have caught. PRC-3 needs none (install closes over its own state). Rules-of-hooks: one eslint-disable in `host.ts`. Gates stay synchronous; a part that must wait returns `block` and calls `ctx.send` again (PCO-13 and PCO-20 briefs say so).
3. **plan B1, PRC-1 to 3: the "real index under tsx" test and the fake-part tests cannot load the real parts.** FIXED, not refused. Verified: desktop `test` script (package.json:12) runs `tsx ... --test src/test/*.test.ts src/main/*.test.ts src/renderer/src/lib/talk/*.test.ts`; privateAllow.test.ts:14 mocks `electron` first; CSS is read with readFileSync in tests; buildHealth.test.ts reads sources and parses them with `typescript`. `types.ts`, `compose.ts` and (renderer) `host.ts` are leaf files that import no part (the host takes the list as an argument); contract tests import only those and live in `packages/desktop/src/test/`; the "real index" check is a source-reading test (explicit list equals the recorded order, files equal list plus barrel, no cycle, each part exports `part`), with a `mock.module` load test optional only if cheap. Protocol and server `settingsKeys` import only zod and the protocol, so their real index stays imported under tsx. plan.json lists the new `compose.ts`, `host.ts` and test files for PRC-1 to 3.
4. **gp-co B2 and plan B2, PRC-4 with PBS-11 and PCO-2: the standing baseline forbids default changes that two packages must make.** FIXED, not refused. Verified: protocol index.ts:754 `autoFloatPreview: false` and :777 `richComposer: false`; server settings.ts:454 `autoFloatPreview: s.autoFloatPreview === true`. The fixture gets an `intended` map (key, was, default, getWas, getNow, by, reason), empty at PRC-4. The standing suite compares every key outside the map for equality and pins each entry (the current value equals the entry, `was` equals the baseline, a stale or invented entry fails, a flip without an entry fails). PCO-2 and PBS-11 each add one entry in their own commit; `settingsKeys.baseline.json` is now in both packages' `files` (soft for the wave tool by its `*.baseline.json` rule, so the waves are unchanged) and both sections say so. The fixture's tests are split by import ability: protocol test for the registry and defaults, server test (reads the fixture by relative path) for schema and `get()`.
5. **plan B3 and N4, the three contracts do not fit the code.** FIXED, not refused. Verified: main/web.ts:105 defines `popup`, :132 `if (!guest && !popup) return`, :133 `if (popup) return`, :135 guards the favicon and visit hooks with `!isBotSession && !isProfileSession && !file`, `pinnedGuests` at :327; Composer.tsx:105-106 `code-edit-queued` and `code-insert` call `setEditing`, `setText` and focus the field; WebTab.tsx:441-459 is one capture-listener effect. Changes: `WebPartCtx` gets `popup`, `profile` and `priv` (computed once by web.ts, so no part imports web.ts and no cycle), a `scope` member honoured around the popup return in two phases that keep today's order, and `installOnce` for app-level handlers; the shared state (`pinnedGuests`, `webShare`, `webPick`, `webCapture`, `webAppearance`, `lock`) stays in web.ts and a package that needs it lists web.ts under rule 8. `PartCtx` states that bindings are read-only but setters and refs (setText, setEditing, area, take, send) are in the context; PCO-9's section says its listeners live in queue.ts. `WebTabCtx` is defined: PRC-2's first step writes the member list from the refs and state the effects use and the contract test pins the exact key list; the capture handler stays one host-owned effect that reads the ctx through a ref.
6. **plan round-2 items N1, N2, N4** are items 3, 4 and 5 above.

### Non-blocking items taken (cheap and right)

- plan 1 and 4(b, c): staleness tests skip `*.test.ts`; rule 12 says a package that adds a part or fragment runs the folder's staleness test by name (`pnpm test:scoped` matches by file stem); the PRC-4 fixture is recorded after merging `origin/build`; fragments are leaf modules.
- plan 2: PRC-1 to 3 `files` now list their new tests and the existing ones the sections name (composerLayout, webNav, findDodge, linkBubble, webGuard, recording); PRC-4 lists both settingsKeys tests and the leaf files.
- plan 3(a): the merged `normalize` is spread before the final managed-values assign, so the organisation's values still win.
- plan 7: PRS-20's row id is the plain `settings-misc-43` again; plancov matches it.
- gp-co: PGR-17 now waits for PGR-15 (waves unchanged: 11 against 5); PCO-15 and PCO-22 sections strike `P/index.ts` and `S/settings.ts` and name their settingsKeys files; PCO-16's waitsFor text says PCO-15, as plan.json does.
- bs-at: PAT-1 lists `plugins/routines/index.ts` (the `catchUp` field on the create and update schema, so PAT-1 runs before PAT-2), notes the one-line `Routine` field in protocol index.ts:1101 as its single allowed shared-type edit, notes that unset means ON so every existing routine catches up once after more than 12 h of downtime, and no longer lists `AutomationsSection.tsx` (the Edit button stays PAT-T1's); PRC-1's rules-of-hooks comment and the synchronous-gates note.

### Not taken, left to the spec agents or the main session (class "file lists and test details", DECISIONS revision-2 item 3)

PCO-20's `claimImages` path at loop.ts:572 (the cited `attach.ts:126` is the size check; step 1 looks at the plugin-claim path first); PGR-13 spike limited to fakecodex.mjs with a real-account run in ownerQA; PGR-13's profile id at runner.ts:959; PCO-5 `ModelChip.tsx` and chord files; PCO-16's raw-audio scope cut (the main session should record it); PGR-12 against MOS-10 on the model picker; stale composer.md lines 386-387; PRS-23 SQLite reader, `migrationCount` depth-aware parse, PRS-3 widened hello type, track vocabulary, PRS-19 title, PRS-22 invoker, remote-settings.md stale sentences; PCB-10 carrier (use the `htmlfile:` navigate route, index.ts:198) and `osHtmlFile` second gate at index.ts:197, PCB-2 Help chord ownership, PCV-2 `holdWidths` review item, PCB-7 view-source route, PCB-8 file trim, PCB-11 `isAppSender` review item, the chromeOwner pitfall wording (done in the handoff note), stale Files lines of PCB-2 and PCB-8; PAT-11, PAT-15 and PAT-6 stale rows and the PAT-10 size; PBS-1 file gaps. Each is re-derived by the spec agent at its start commit; rule 8 applies if a new hard file appears.

### Tool outputs after revision 3

`node tools/waves.mjs parity/fix-design/plan.json parity/verify-1220/inflight-files.json parity/fix-design/waves.json --cap 14`: packages 161, waves 14 (cap 14), gated on outside packages 147. No "waitsFor ids not found anywhere" line and no cycle. Wave sizes 9, 14, 14, 14, 14, 14, 14, 14, 14, 10, 8, 13, 4, 5 (same as revision 2; PGR-17 stays in wave 11, PGR-15 in wave 5; PBS-11 and PCO-2 stay in wave 6 and share only the soft baseline fixture). waves.json regenerated.

`node tools/plancov.mjs parity/fix-design/plan.json parity/verify-1220/merged-rows-3.json parity/verify-1220/t3-drift-final.json`:

```
packages 161 {"fix":123,"test":34,"precursor":4}
required rows 492, not covered 0
change items 110, not covered 0
covered only by a non-package list: 15
keys that match nothing: 0
```

Nobody has verified revision 3.
