# Handoff: parity fix plan (T3 Code and Chrome parity)

Applies to: build commit bf76608f6 (read from git objects only), plan state after REVISION 3 (2026-12-20, after design D's five reviews; PLAN.md "Revision 3"), on top of revision 2 and the main-session calls on it. The main session's calls on revisions 1 and 2 are kept. Nobody has verified revision 3 yet. Design D: tf-rs and cb-cv passed; gp-co, bs-at and plan found five blocking precursor-contract flaws, all fixed, none refused (history item 8). Counts, waves and gates are unchanged from revision 2 (details below).

## Counts now

- 161 packages: 123 fix, 34 test, 4 precursor (PRC-1 to PRC-4). 14 waves at cap 14; 147 packages gated on outside in-flight packages (revision 2: was 145).
- Rows: 492 of 492 covered; change items 110 of 110. 15 keys are covered only by a non-package list. plancov: "keys that match nothing: 0". waves: no unknown waitsFor id, no cycle.
- Lists in plan.json: notApplicable, alreadyFixed, handedToMOS, ownerOptions (now 7 entries incl. local guest links and the settings-misc-54 guest switch), ownerQA.

## History

1. Design A (wf_38490a62-9c8): 8 area designers wrote the group files; 132 packages. See DECISIONS "Parity after pass 3".
2. Merge: merger wrote plan.json and PLAN.md (first tool outputs there are superseded).
3. Design B (wf_d4c8d18b-1bb): five reviewers found 39 blocking items; revision 1 fixed or refused them (PLAN.md "Revision 1"). 160 packages.
4. Main-session calls on revision 1 (DECISIONS "Parity fix plan after revision 1", items 4 to 9), applied by the merger (PLAN.md "Main-session calls on revision 1"):
   - 4: chrome-behavior-100 built. Conditions B1 to B7 are in chrome-behavior.md under PCB-5; PCB-5 split, new PCB-11 builds it.
   - 5: PRS-5 (local guest links) moved to ownerOptions; PRS-15 no longer waits for it.
   - 6: remote-devices-15 built as new PRS-24 (PRS-1 was full); PRS-T1 has the exhaustive route-table test.
   - 7: settings-misc-43: T3 has no developer gate on Diagnostics, so Tabs shows it too; PRS-20 builds the removal, PRS-T1 tests it.
   - 8: terminal-files-58 path completion: not applicable, stated in PTF-1.
   - 9: composer-chat-30: not applicable, reason cites lib/uploads.ts:3.
5. Design C (five reviews review-{gp-co,tf-rs,bs-at,cb-cv,plan}-2.md) found 19 blocking items plus 7 round-1 carry-overs. Revision 2 (PLAN.md "Revision 2") fixed all of them; none was refused (every claim held at bf76608f6). Main changes:
   - Precursors: NO import.meta.glob (Vite only; server, protocol and desktop tests run under tsx). Pure compose(), explicit list, one-line soft barrels (extras.ts, settingsKeys/index.ts), staleness tests, a real-index-under-tsx test; contribution contracts ComposerPart, WebTabPart, WebPart in precursors.md; PRC-4 records a baseline fixture and adds a server `normalize` slot; host files struck from section Files lines.
   - PGR-13: range check exists (struck); profile files added, waits PGR-11; Codex compaction is a spike. PGR-17 lists renderer api.ts. PGR-12 builds only the picker notice. PCO-16 loses raw audio; PCO-20 lists files/attach.ts and loop.ts (generic hook, own commit, only if needed).
   - PRS-3 lists server bridge.ts; PRS-22 lists recovery/index.ts and a `channel` field; PRS-23 reads schema counts read-only via git show; PRS-17 and PRS-20 list native-mac-guards.test.ts.
   - PBS-12 loses the OSC build; PBS-13 loses the locale build (row 34 is PBS-T3b's); PBS-11 edits settings.ts:454 (SettingsStore.get forced false) and waits for PRC-4.
   - PCB-10: new predicate (osHtmlFile stays html only), webparts/nav.ts for page drops, no ProfileSwitcher (PCV-5's chip menu via lib/profileMenu.ts), waits for PCV-5 and PBS-12. PCV-2 deletes the scroll model, keeps the Bot list, rewrites three e2e specs.
6. Main-session calls on revision 2 (applied by the merger, same counts: 161 packages, 14 waves, 147 gated, 492 and 110 covered):
   - PAT-1: "catch up if missed" ON by default (matches T3); rule F7 does not apply to a routine; fires once; run row "Ran late" with the due time; triggers.test.ts:51 and triggers-edge.test.ts:389 change on purpose (both files added to PAT-1 `files`, they are packages/server/src/triggers*.test.ts). No open-question wording left.
   - Non-blocking items done: PCB-11 seam names (decideAuthFill, shouldOfferSave, savedRows, isAppSender); PCB-7 view-source note (file-mode path, no new scheme); PCB-1 WebToolbar note (homeTarget in lib/webTab.ts); PTF-4 and PCV-2 sizes L; rules 12 and 13 name the real commands (pnpm typecheck, pnpm test:scoped, pnpm ui:ref, node scripts/i18n.mjs extract, check, release-check); PRS-19 UI note (stop rule for BrowserStrip.tsx:375 and NewTabPage.tsx:149, which were not read).
   - Left to the spec agents: the builder names for PCB-11's B2 test (none found by name search), and whether the two PRS-19 callers show the policy error.
7. Design D (reviews review-{gp-co,tf-rs,bs-at,cb-cv,plan}-3.md, 2026-12-20 23:30) found 5 blocking contract flaws (plus the plan reviewer's three round-2 items that point at them). Nothing else blocked; tf-rs and cb-cv passed.
8. Revision 3 (PLAN.md "Revision 3") fixed all of them, refused none (each claim held at bf76608f6). The contract text is in precursors.md "REVISION 3":
   - State channel: `useState` (composer) and `useEffects` (web tab) RETURN the part's state; the host collects it by id per render and gives every member a ctx with `self` and `parts`. New members: `fieldProps`, `onPaste`, `onDrop`, `onDragOver` (first true wins); `Draft = {text, extras: CodeSendExtras}`; setters and refs are in `PartCtx`. PCO-1's `composerInput.ts` is a pure helper, not a part.
   - Leaf files: `types.ts`, `compose.ts` and (renderer) `host.ts` import no part; contract tests import only those, live in `packages/desktop/src/test/`; the "real index" check is a source-reading test (CSS and electron cannot load under tsx). Protocol and server `settingsKeys` real indexes are still imported under tsx.
   - `WebPartCtx` has `popup`, `profile`, `priv`; `scope` ('all' or 'guest') honoured in two phases around the popup return (web.ts:133); `installOnce` for app-level handlers; `pinnedGuests`, `webShare`, `webPick`, `webCapture`, `webAppearance`, `lock` stay in web.ts (a package needing them lists web.ts, rule 8). `WebTabCtx` is written by PRC-2's first step and pinned by its test; the WebTab.tsx:441-459 capture listener stays one host effect reading ctx through a ref.
   - PRC-4 fixture has an `intended` map (key, was, default, getWas, getNow, by, reason), empty at PRC-4; PBS-11 (autoFloatPreview) and PCO-2 (richComposer) each add one entry and list `settingsKeys.baseline.json`. The standing suite pins every other key.
   - Cheap non-blocking items taken: PGR-17 waits for PGR-15; PAT-1 lists routines/index.ts (`catchUp` field, unset = ON), drops AutomationsSection.tsx; PRS-20 row id is plain `settings-misc-43`; PCO-15, PCO-22, PCO-16 stale text; rule 12 runs the staleness test by name.
   - Counts unchanged: 161 packages (123 fix, 34 test, 4 precursor), 14 waves, 147 gated, 492 of 492 and 110 of 110 covered.
9. Next: the main session judges revision 3 and schedules; if it wants one more check, a narrow round on precursors.md "REVISION 3" and the five plan.json PRC/PBS-11/PCO-2 lines is enough.

## Where facts live (all under /Users/natejly/Desktop/personal-agent/audit-1219/parity/fix-design)

- plan.json: the source of truth. Per package: id, title, kind, size, rows, drift, files (the list the wave tool uses), waitsFor, notes. Also softFiles and the lists above. Edit this first; the md files follow.
- PLAN.md: rules F 1 to 15, changes by the merger, soft files, precursors, "Revision 1", "Main-session calls on revision 1", "Revision 2", "Main-session calls on revision 2" (latest tool outputs). Older sections are superseded where they disagree.
- Group files, one section per package (### PRS-24 and so on): git-providers.md (PGR), composer.md (PCO), terminal-files.md (PTF), remote-settings.md (PRS), browser-shell.md (PBS), automation-threads.md (PAT), chrome-behavior.md (PCB), chrome-visual.md (PCV); precursors.md (PRC).
- Reviews: review-gp-co-1.md, review-tf-rs-1.md, review-bs-at-1.md, review-cb-cv-1.md, review-plan-1.md, and the same five with -2 (design C).
- waves.json (generated by the tool), coverage-a.json and design-a-result.json (design A, history only), waves-dry-a.json (old).
- Inputs: ../verify-1220/merged-rows-3.json (row evidence), t3-drift-final.json, inflight-files.json (dated 2026-12-20; re-make it before launching waves). Main-session calls: ../../DECISIONS.md.

## The two tool commands (read-only; run from /Users/natejly/Desktop/personal-agent/audit-1219)

- node tools/waves.mjs parity/fix-design/plan.json parity/verify-1220/inflight-files.json parity/fix-design/waves.json --cap 14
- node tools/plancov.mjs parity/fix-design/plan.json parity/verify-1220/merged-rows-3.json parity/verify-1220/t3-drift-final.json

Run both after every plan.json edit. Required: plancov "not covered 0" twice; waves prints no "waitsFor ids not found anywhere".

## Pitfalls

- plan.json is one package per line; edit with Edit on exact text, keep the commas. A removed package leaves a blank line, which is fine for JSON.
- A package's `files` is its lock: rule F8. Add a file to the list and re-run waves, or two packages will share a wave on one hard file. Soft files: settings-registry.ts, protocol index.ts (only one-line exports and defaults, no shared type edits), the e2e registry snapshot, locales.
- Real paths: the HTTP sign-in handler is `main/pageDialogs.ts` (login event, line 121), not only `shared/pageDialogs.ts`. The Bot check is `isBotSession` (main/web.ts:46) plus `isGuestHanded` (main/handedGuests.ts). `botLoginCopy.ts` and `chromeOwner.ts` must stay unedited and must never include the new store.
- PRS-24 changes `scopeAllows` (auth.ts:99) and http.ts:175: core-adjacent, so the method hook is its own commit and a no-level token must behave as today. Do not widen scopes.
- Settings.tsx has two owners now: PAT-10 (Direct quit) then PRS-20 (Diagnostics move). The 13 `diagnostics.*` registry rows change page in PRS-20.
- ownerOptions has the guest family (threads-projects-02, -12, -16, -62; remote-devices-32; settings-misc-54 guest switch) and remote-devices-16 drag-to-link. The PRS-5 design text stays in remote-settings.md as history only.
- The 15 "only a non-package list" keys are intended; do not add packages for them.
- Read refs/t3code only through git objects; never run anything from it. Never touch /Users/natejly/Desktop/personal-agent/app (read via git -C ... show bf76608f6:<path>).
- Revision 3 pitfalls: a part module never imports `index.ts`, `host.ts`'s caller or web.ts; a test never imports a real renderer or main `index.ts` unless css and electron are mocked; a package that flips an existing default adds an `intended` entry, it never edits another baseline value; PAT-1 does not build the Edit button; `chromeOwner.ts` wording: nobody edits `ownerSavedLogins`, `botLoginCopy.ts` stays untouched and PCB-11 does not edit chromeOwner.ts (PCB-3 and PCB-9 edit chromeOwner.ts and chromeOwnerLogic.ts on purpose). Spec agents re-derive file lists; unlisted new hard file means rule 8 and a waves.mjs re-run.
- Revision 2 pitfalls: do not reintroduce `import.meta.glob` in server, protocol or the precursors. The barrels (extras.ts, settingsKeys/index.ts) are soft files: one line per module, alphabetical. A section's Files line that still names `tab/Composer.tsx`, `WebTab.tsx` or `main/web.ts` is struck ("revision 2" marker); plan.json is the lock. PCB-10 must not widen `osHtmlFile`. PCV-2 must keep `.bs-bot-list` and `wheelX`. PGR-13's Codex compaction is a spike: it may end as "not built". Scheduling: PBS-11, PCO-2, PAT-10 wait for PRC-4; PGR-13 for PGR-11; PCB-10 for PCV-5 and PBS-12.
- The seven non-blocking items revision 2 left are now done (see history item 6). PAT-1 must not be "fixed" back to default off.
- Everything in the plan assumes bf76608f6; if the build moves, re-check the file:line facts named in the sections before launching a package.
