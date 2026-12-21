# Still to do, 2026-12-21

Build is 49c6c2cfd (#1832). Items marked "today, no QA" were merged into build today without the final integration check.

## Fix on build now

- **INT-3a**: MCP stdio "creation paths" test fails on build. Broken by #1817 (today, no QA); stdio.test.ts fails because integrations/index.ts imports mcp/servers.js. WIP on refs/backup/20261221/wip/intg-3a. Next: apply the fix plan in qa/reviews/INT-3a-int1227.md from the WIP ref, re-run stdio.test.ts and the server typecheck.
- **QF-H**: coreimports test fails on build. Broken by #1775 (today, no QA); jobs.ts and uploads/extract.worker.ts import plugin files. WIP on refs/backup/20261221/wip/qf-qf-h. Next: apply qa/reviews/QF-H-int1227.md with no allowlist entry (core must not name plugins), re-run coreimports.test.ts.
- **QF-M (contract test)**: disputed since #1831 (today, no QA). The main-session note qa/reviews/QF-M-main7.md says QF-M turns contract.test.ts (e) red: ctx.gate.ask in claude-code/schedtools.ts (about line 39) sits in 13 other plugins' import closures. Round 7's author (not reviewed) says (e) stays green, because (e) judges each file by its owning plugin. Next: run contract.test.ts on build; if (e) is red, do blocking item 1 of QF-M-main7.md without growing RAW_CTX_SITES.
- **GP-5**: landed (#1825, today, no QA) with round 8 unfinished; docs/ui/REFERENCE.md may be stale, sweep check and e2e not run, PR text may still blame NM-S1 for the six design failures. Next: run pnpm ui:ref and commit any diff; node scripts/nm-s1-sweep.mjs --check (must report 0 files); uiReference.test.ts three times; GP-5 e2e in all four projects after a fresh build.
- **LG-RAIL**: landed unreviewed (#1826, today, no QA) at d131161b1; nm-s1-layout.test.ts change unfinished (WIP refs/backup/20261221/wip/lg-rail), e2e not run. Next: finish that test change from the WIP ref, run the sweep check, ui:ref, uiReference.test.ts three times, the LG-RAIL e2e, and a shot check at 760x480.
- **TAB-3 / CORE-1**: completer router remembers a missing completer as null (#1822, #1821, today, no QA). Harmless today because builtin.ts registers local at load. Next: stop caching a miss, add a test that registers a completer after the first lookup, keep CORE-1's registration in builtin.ts working.
- **INT-1228**: nothing has tested the merged build. INT-1227 stopped before its e2e and independent check; the 18 PRs merged today (#1775 and #1816 to #1832) are untested together. Next: full pass on build (typecheck server, desktop node+web, protocol; all unit suites; e2e; uiReference; both sweep checks), triage failures against today's build commit only.
- **NM-S2 merge**: the conflict merge (4eca3c653) took build's side in 11 CSS files, then re-ran scripts/nm-s2-sweep.mjs. Hand edits of NM-S2's in those files that the sweep does not make were not checked line by line. Next: in the INT-1228 run, diff those 11 files between 440fdc509 and build.
- **BASE-RED**: failures already on build before today: six design tests (design-qa "mode labels", "focus rule"; design-tokens "4px grid", "literal durations", "composer", "chat status pulses"), flaky delegate, readopt, probe, bridge.reconcile, remote.integration timeouts, promptbudget twice (the 16965 ceiling has no owner). Next: check whether GP-5 and BG-DD already fix the six design tests, then give the flaky tests, timeouts and the promptbudget ceiling to one small base-green package.

## Finish (stopped mid-round)

- **TAB-4**: tab completion in editors. Review 4 said changes (63299d885); round 5 fix pushed, not reviewed. Next: review 5 per TAB-4-main5.md: merge TAB-3's head, typecheck, test:scoped, e2e (3x small-dark, 1x small-light), failure proof; check "One line" keeps a next-line ghost and a past pause ends without reload; clear ghost on code-made doc changes; measure clipGhost (p95 4 ms); fix e2e flakes. TAB-5 to TAB-10 wait on it.
- **NM-B2**: motion, spinners and selection. Review 1 said changes (6a7485f18); branch and WIP on GitHub. NM-S2 is in build, so chat text, code and diffs show the arrow cursor until NM-B2's user-select rules land. Next: un-gate the working-state shimmer from the idle-motion setting; finish NM-014 and NM-015 (restore 5 skeleton users and the hand-built bars); capture before/after shots and the --selection-probe and --idle-probe runs; merge build, review 2.
- **NM-D2**: quick-entry, dock menu, notifications. Review 1 said changes (6106b1eff); stacked on NM-S1 and NM-S2, both now in build. Next: banner Approve must open the app unless the server's inline is true (security); fix quick-entry light-mode contrast (about 1.3:1 placeholder); add solid-light, solid-dark, file-drop and smallest-window shots; prove the six design failures predate it; minors (file named "pdf", Linux tray); merge build.
- **INT-5a**: Settings > Integrations page. Review 1 said changes (111a660d9); stacked on INT-4. Next: take all missing shots (every card state, error banner, 760x480, Increase Contrast, Reduce Transparency) and link them in the PR body; fix the Slack bring-your-own dialog layout (numbered steps, fields visible at 760x480); "Try again" must not send an empty secret (keep in a ref or disable Retry, add a test).
- **BC-5**: tree mode for non-vision Bots. Review 1 said changes (2a5a9f63a); stacked on BC-4 and MA-3, both now in build. Next: merge build; a "look" with a query or window that matches nothing must say the filter matched nothing (not "screen unreadable"), add the test; tidy stray formatting and the double-printed link text.
- **GP-6a**: quiet coding entry points. Review 4 said changes (6d4b3a32f); code and shots are fine. Next: base only: it is 48 commits behind build with GP-2 as an old merge base; git merge origin/build, then typecheck, test:scoped, e2e (small-dark, large-light), re-shoot only if they differ. GP-6b, GP-7, GP-8 follow.
- **MA-4**: tool capability gates. Built, never reviewed, pushed (feat/ma-4-tool-caps, from MA-3's head 343c5440d); the handoff records only the spec step. Next: merge build (MA-3 is in), typecheck and test:scoped, review 1; order: generic notice hook, requires and tools:false filter, plugin declarations, MCP images, web hint.
- **MA-5**: background and review model choice. Built, never reviewed, pushed (feat/ma-5-background); CLI-backed review timing and which hosts reject response_format are unverified. Next: merge build (MA-3 is in), typecheck and test:scoped, review 1; keep the reviewJson re-exports.

## Landed today, after these lists were drafted

- **MA-3** (#1828), **BG-DD** (#1829), **QF-K-WF** (#1830), **QF-M** (#1831) and **NM-S2** (#1832) are in build. Each branch merged build first, with conflicts resolved and only a typecheck run. QF-M and MA-3 carry merge commits nobody reviewed, and QF-M also carries round 7, which nobody reviewed either.
- MA-3 also removed a duplicate `PUT /api/apps/mcp/servers/:id/trust` key that INT-4 (#1827) had put in routeclass.test.ts. That duplicate broke the server typecheck on build between #1827 and #1828.
- BG-DD's merge kept build's `--fill-2` for the selected Library row (BG-DD had accent-soft). Next: in the INT-1228 run, check whether BG-DD turned the six BASE-RED design tests green.
- QF-K-WF's .github files are on build, but they cannot run while GitHub Actions is blocked by billing.

## Not started

- **TAB-5**: tab completion in composers (Bot, coding, new-session box). Waits for TAB-4. Next: start when TAB-4 passes.
- **TAB-6**: tab completion in settings. Follows TAB-3 and TAB-4; expect Settings.tsx and settings-registry.ts conflicts. Next: start after TAB-4, keep every side's rows.
- **TAB-7**: suggested next prompt (T3 style). Follows TAB-5 and TAB-6. Next: start after both pass.
- **TAB-8**: terminal history completion (right arrow accepts). Follows TAB-1 and TAB-6. Next: start after TAB-6 passes.
- **TAB-10**: tab completion docs and help page (incl. running a small local model). Last of the TAB chain. Next: start after TAB-2b, TAB-5, TAB-6, TAB-7 and TAB-8 pass.
- **NM-E**: native menus, alerts, sheets, tooltips; fixes clipping that predates NM-S1. Next: start by the NATIVE-MAC.md 4.1 table once NM-B2 and NM-D2 pass.
- **NM-F1**: native Mac buttons, fields, pop-ups, icons. Next: start by the NM chain order.
- **NM-F3**: native Mac switch, checkbox, segmented, badges. Next: start after NM-F1.
- **NM-F2**: keyboard navigation setting. Next: start by the NM chain order.
- **NM-G1**: sidebar source list and footer; fixes pre-NM-S1 clipping; overlaps landed LG-RAIL so it will conflict. Next: spec it on top of LG-RAIL's foot (+, Library, Settings only).
- **NM-G2**: toolbar, title, content frame, splitter; fixes pre-NM-S1 clipping. Next: start after NM-G1.
- **NM-I2**: Stage panels, onboarding, Library Finder behaviour. Next: start by the NM chain order.
- **NM-I1**: Settings (native Mac). Next: start by the NM chain order, merge TAB-6's Settings changes.
- **NM-H1**: chat transcript and markdown content. Next: start by the NM chain order.
- **NM-H3**: composer and approval card; fixes pre-NM-S1 clipping; touches the TAB composers. Next: start by the NM chain order, merge TAB-5 first.
- **NM-H2**: overlays and empty states (palette, popovers, toasts). Next: start by the NM chain order.
- **NM-J1**: coding surfaces (native Mac); fixes pre-NM-S1 clipping; touches GP-5's coding header. Next: start by the NM chain order.
- **NM-J2**: browser area and swipe navigation. Next: start by the NM chain order.
- **NM-K**: mass migrations (title= to Tip, raw selects and buttons). NM-S1b waits for it. Next: start last of the NM chain.
- **NM-S1b**: status colours: system colours with -text variants (split from NM-S1). Next: start when NM-K passes.
- **GP-4**: PR surfaces leave non-coding places; footer links are now LG-RAIL's (landed). Next: re-check what is left after LG-RAIL and GP-5, then spec.
- **GP-6b**: quiet onboarding for coding. Follows GP-6a and QF-J. Next: start when GP-6a passes; INT-6 takes its onboarding changes.
- **GP-7**: iOS shows coding only where coding is (hides rows only, keeps the Work tab). Follows GP-6a. Next: start when GP-6a passes.
- **GP-8**: general-purpose copy and docs; last of the GP chain, waits for GP-2 to GP-7. Next: start after GP-7.
- **INT-5b**: Settings > Integrations, second part. Follows INT-5a. Next: start when INT-5a passes.
- **INT-6**: integration availability, defaults, in-chat prompt; needs an explicit "Turn on for" choice, new Bots start Off. Next: start when INT-5a and GP-6b pass.
- **INT-7**: coding tabs through the integration gateway (off by default, reads only). Next: start after INT-5b and INT-6.
- **INT-8**: iOS integration status (status only plus "Sign in on your Mac" request). Next: start after INT-5b and INT-6.
- **MA-6**: small windows and long loops for Bots; page-map budget is BC-5's. Next: start after BC-5 passes (MA-3 is in).
- **BC-6**: owner-opened drive grant and higher action cap (minutes 5/15/30/60, caps 60/150/300/600, ceiling 1000). Next: start when BC-5 passes.
- **UI-1**: small build UI bugs (7 items: invisible fallback link on light via --accent-text alias, stash toast cut at 760x480, selected sidebar row cut with the PR panel, chat drawer over the New Tab page, Settings > Projects name run-on, side-chat tile touching send, timestamp over "Config dir"). BG-DD is in build now. Next: reproduce each on build by measurement, re-check item 3 against the landed LG-RAIL rail, remove the Cmd+O step from feat-lg-tabs-surfaces.spec.ts when item 4 is fixed.

## Follow-ups and backlog

- **MOS**: models and orchestration settings (auto-connect models). Design accepted at revision 9, no code. Decided: name "Orchestration", "Ready to turn on" with no auto-on, spending limits on that page. Next: add MOS-0 and the rest to PKGS after the checkpoint install.
- **PARITY-2**: parity fix plan, 161 packages in 14 waves, accepted after revision 3, none started; four precursors first (PRC-1 to PRC-4), branches parity2/<id>. Next: add wave 1 to PKGS when RAM allows; re-run waves.mjs against the in-flight list first.
- **CHECKPOINT**: the installed app is still the Dec 8 build. Your 12-20 "yes, checkpoint" was for after the whole PKGS queue landed and a full run on build was green; neither has happened. Next: say whether to install today's build now so you can test it.
- **BACKLOGS**: open rows in the audit and parity backlogs; mostly covered by PKGS and the 161-package plan; of 845 parity rows 617 were open and 113 of 233 "done" rows were overturned. Next: after the queue lands, re-run the row-by-row check on build, turn MISSING, PARTIAL, DONE_RED rows and T3 drift into packages, sort DONE_UNTESTED rows into test packages.
- **LANG**: Spanish wording (Spain usage, Merge as "Fusionar"), wrap remaining English strings, translation top-up, release-check. Next: run after UI work settles so keys stop moving.
- **QA-ROUND**: full QA round, final report and baseline not done; baseline-1220 (ecfb03ec1) is unusable (machine overloaded). Next: re-run the baseline on a quiet machine after the merges, run QA-PLAN.md, write the final report with the accepted left-outs.
- **BH-PROMPT**: prompt-budget ceiling (16965) has no owner; promptbudget fails twice on build (same as BASE-RED). Next: settle it in a small base-green package after GP-3's effect is measured.
- **GUARD**: tool guard live since 12-20, red-teaming stopped, hook-matcher question settled (matcher stays). Next: change it only for real incidents or false positives.

## Only you can do

- **OWN-PACKAGE**: pnpm package (signing and release) is yours alone. pnpm install-local runs only after your yes, by the main session or by you. Next: say when.
- **OWN-TOOLS**: reinstall the superpowers, vercel, ponytail and understand-anything plugins and graphify's references/ folder (lost in the 12-20 incident). The original ~/.claude/CLAUDE.md was only partly restored (delegation rule). Next: reinstall and re-add anything else you want.
- **OWN-SANDBOX**: old shell history may be in ~/.zsh_sessions (unread, may hold secrets); no ~/.zshrc exists (only .zprofile restored). Next: decide whether to turn on the Bash sandbox and restore a ~/.zshrc.
- **OWN-NOTCH**: notch helper sources are gone from packages/desktop/native/notch; they exist in the checkpoint refs/boathouse/checkpoints/.../4-pre, backed up under refs/backup/20261220/. Next: say whether to restore them into the checkout.
- **OWN-BACKUP**: today's "push everything" put a text-only copy of audit-1219 on GitHub as refs/backup/20261221/audit-1219: 1451 files, with no images, no logs and not your screenshot. A scan found no keys or email addresses; the only key-shaped string is AWS's published example key. natejly/tabs is public, so anyone can fetch that ref. It includes INCIDENT-1220.md (which home folders exist, no Time Machine) and the tool guard's rules and test strings. Answered 12-21 10:25: you chose to keep it and push the newer notes as is; the ref is now 973a873c8 or later. Making the repo private is still an option, and only you can do it.
- **OWN-RESTORE**: from the 12-20 incident, check other backups for what was deleted (the contents of ~/Music and ~/Pictures, most of ~/.cursor, ~/.grok and ~/.local, part of ~/go): iCloud Photos, the Apple Music cloud library, Backblaze, CCC, a dotfiles repo, Cursor Settings Sync. Time Machine has no destination set. Next: check those, and set up Time Machine.
- **OWN-BILLING**: GitHub Actions is blocked by billing on your account, so no CI runs, including the QF-K-WF workflows. Next: clear it in GitHub billing settings if you want CI.
- **OWN-APIKEYS**: should several hosted API-key endpoints come back? #1263 cut pasted API keys on purpose, so MA-2 fixes only the single "Other server" route. Next: decide.
- **OWN-CIMD**: host a client metadata document (decision D2). Until hosted, CIMD runs on fakes only and real services use DCR; Slack needs a bring-your-own app. Next: host it or say to skip.
- **OWN-QA**: manual QA with real accounts and models: Notion, Linear, Sentry, Airtable integrations are labelled Unverified; 41 parity rows need a real account; the cursor/grok round trip and a real non-vision-model form fill (BC-5) need a real model; real spend capped at about $10. Next: run these after the checkpoint install.
