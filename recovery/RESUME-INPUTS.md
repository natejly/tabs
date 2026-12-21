# Resume inputs (read-only gather, 2026-12-20)

Sources: audit-1219/recovery/STATE-1220.md, audit-1219/qa/*, audit-1219/native-mac/NATIVE-MAC.md, audit-1219/i18n, git (read-only) in /Users/natejly/Desktop/personal-agent/app and wt.noindex/*. Nothing was run, built or tested. origin/build head is f1961cda9 (merge of #1782). "Inference" marks a statement I could not read from a file.

Abbreviations: spec = audit-1219/qa/fix-QF-<x>.md. Reviews are in audit-1219/qa/reviews/.

---

## 1. Open PRs and branches

### QF-A, PR #1767 (fix/qa-qf-a, head c74c43b50, behind origin/build 0, merge-tree clean)
- Spec: /Users/natejly/Desktop/personal-agent/audit-1219/qa/fix-QF-A.md (rounds 1 to 5 appended in the same file).
- Scope: server-only command safety. One `WRAPPERS` table plus `peel` in packages/server/src/destructive.ts behind the destructive, force-push, merge and repo-delete floors, the Bot computer policy (botcomputer/policy.ts), the Claude Code rules and Always-allow keys. Unreadable wrapper shapes fail closed (floor hit).
- Findings: agent-internals-01, 02, 05, 06, 07 (= sec-7-01..05), sec-7-06, sec-6-01, 03, 04, 05, 06, 07 (noSandbox argv-only clone, host exec switch, container cap-drop, bind mounts, approval card shows whole command). sec-6-02 refuted, not in package.
- Latest review: /Users/natejly/Desktop/personal-agent/audit-1219/qa/reviews/QF-A-5.md, verdict CHANGES. Round 5 of the spec was written after review 4's incident, and review 5 is the first complete one. Blocking, all with working bypasses and no tests:
  1. Bot policy: `git -c k=v push` and `git -C dir push` classify `run` ("takes the VALUE of -c/-C as the subcommand"); also `--git-dir x`, `--work-tree x`, `--namespace x`; `-c alias.*`/`core.*Command|fsmonitor|pager|editor|hooksPath` should queue as untrusted_code.
  2. Floors: `git()` in destructive.ts skips only -C/-c values while `gitForceOrReset` also skips --git-dir/--work-tree/--namespace, so `git --git-dir x clean -f` is not a floor hit; `--config-env a=b` missed. Fix: one shared `gitSub(args)` in floors and policy (add --config-env, --attr-source, --exec-path, --super-prefix).
  3. xargs placeholder as program: `echo rm | xargs -I{} {} -rf ~` not a floor hit. Treat -I/-J/--replace with the placeholder as program, or a shell program, as unsure.
  4. Brace-expanded program word `{rm,-rf,~}`: the unreadable-program regex in `unwrap` lacks `{` and `}`.
  5. Interpreter inline code: attached form (`python3 -c'...'`, `perl -e'...'`), code fed on stdin or here-string or heredoc, a substitution beside the code, `deno eval`, `\x73` escapes; also treat ash, rbash, busybox ash, pwsh, nu, elvish, xonsh as shells.
  6. g-prefixed GNU programs (`grm`, `gfind`, `gdd`, `gshred`, `gsudo`) not folded in `unwrap` and `policy.head`.
  7. Bot path check misses `dd if=/of=`, attached short options (`git -C<path>`, `tar -C<path>`, `curl -o<path>`), brace lists, `$HOME/../other-bot`.
  8. Report mode: `sed --in-place`, `sed 'w f'`, `awk system (...)`, `find -fls`, `find -okdir`, `sort -o`, `rg --pre sh`, `git log --output=f`, mutating READONLY_GIT subcommands still `run`.
  Minor list (unwrapped runners fakeroot, numactl, uv/npx exec etc.; `git rm -rf .`, `docker rmi`) is in the same file. The brief note in STATE says "five bypass classes"; the review has eight blocking items (STATE's five are items 1 to 5).
- Process notes: review 5 ran its corpus only in-process via the file tool (the corpus must never be run in a shell).

### QF-C1, PR #1770 (fix/qa-qf-c1, origin head 442346321 at 07:02, behind origin/build 9, CONFLICT)
- Spec: /Users/natejly/Desktop/personal-agent/audit-1219/qa/fix-QF-C1.md (88 lines). Live probe: audit-1219/qa/qf-c1-probe/.
- Scope: Library and HTML content trust. Every `tabspage:` document gets `pageCsp(false)` (shared/htmlPage.ts, `default-src 'none'`, connect/img/etc only self/data/blob); request filter cancels anything but tabspage:, data:, blob: unless the owner allows the page; links out of a file page need a real gesture plus a prompt (`confirmFileLink`); per-page "Allow internet" switch remembered by SHA-256 of the bytes (`html-net-allow.json`); viewer cache keys, MdEmbed inline script, officeSandbox, thumbs miss set.
- Findings: content-01 (= sec-1-01), sec-1-02, sec-1-04, content-02, 03, 04, 05, 07, 10, sec-3-08, browser-preview-53.
- Latest review: /Users/natejly/Desktop/personal-agent/audit-1219/qa/reviews/QF-C1-4.md, verdict changes. Blocking:
  1. "pageDialogs cancelled map not pruned": the destroyed hook was added in `confirmExternal` but `cancelled.set` is in `confirmFileLink`, so a guest that only used confirmFileLink never gets the hook. Fix: hook `wc.once('destroyed')` in confirmFileLink or a shared helper; make the wiring test check it.
  2. "will-navigate shut() regression for net-on pages": web.ts `nav()` prevents every file-page navigation, but htmlPages.ts line 203 does `wc.on('will-navigate', shut); wc.on('will-redirect', shut)`, so a prevented navigation never commits and guestNet stays false. A net-on page loses internet and UDP after a link click, `location=` or a cancelled prompt. Fix: shut only on did-start-navigation (htmlPages.ts:202 already does), or restore on defaultPrevented / did-stop-loading / did-fail-load; add a test (net-on page, click a link, still has network).
  Minor: e2e spec feat-html-files-as-pages flaky (-3 ERR_ABORTED console error, 7 s upload timeout); net-on to net-off swap has only a state-machine unit test.
- Conflicts with origin/build (`git merge-tree --write-tree --name-only origin/build origin/fix/qa-qf-c1`, tree fd67aae58): packages/desktop/src/main/pageDialogs.ts, packages/desktop/src/main/popups.ts, packages/desktop/src/main/web.ts (all content conflicts). The cause is #1782 (QF-C2, f1961cda9) and the private-session/handed-guest work; auto-merges clean in packages/protocol/src/index.ts and packages/server/src/plugins/canvas/pdf.ts.
- The 68 "uncommitted" files in /Users/natejly/Desktop/personal-agent/wt.noindex/qf-qf-c1 are NOT new fix work. The worktree is in the middle of `git merge origin/build`: MERGE_HEAD = f1961cda9 (merge base 3155534f6). `git diff --cached`-style status shows 65 files staged from the merged-in build side and 3 files unmerged (status UU): pageDialogs.ts, popups.ts, web.ts. By area:
  - desktop main (certProceed/certTrust, privateSession, loopback, previewGuard, sitePerms, botDownloads, downloads, external, webMenu*, botRelayShim): about 22 files, from build (QF-C2 and parity work).
  - desktop renderer (api.ts, AppDetail.tsx, ConnectMcpDialog.tsx) and shared (botDownloads, downloads, netGuard): 6 files.
  - desktop tests (loopback, previewGuard, privateAllow, privatePopupAllow, privateProfile, links, sitePerms, ...): about 14 files.
  - server (mcp, mcp-qfd2.test, localHost, boathouse-browser phonepeek/tool/tabs, claude-code browsermcp/outside, mcp sandbox/servers/stdio, packages store/hooks/validate/claudeplugin, files/pdf, canvas/pdf, devices/ports, sshenv/tunnel, plugins/types): about 25 files.
  - protocol/index.ts, docs/PLUGINS.md, packages/desktop/package.json: 3 files.
  Working-tree content of the 3 unmerged files has no conflict markers (the conflicts were hand-resolved but never `git add`ed, so status still shows UU). The hand resolution also contains a new helper `noteCancelled(wc)` in pageDialogs.ts (lines 75 to 80): the single writer of the `cancelled` map, which hooks `wc.once('destroyed')`. confirmFileLink calls it. That addresses review-4 blocker 1 in code. Blocker 2 is untouched: packages/desktop/src/main/htmlPages.ts is not modified and still has `will-navigate`/`will-redirect` -> shut at line 203. No new test covers either blocker (no test file outside the build-side set was changed; links.test.ts is one of build's changed files). Status: merge unfinished, one blocker partly fixed, one open, no tests.

### QF-F2, PR #1780 (fix/qa-qf-f2, head df38666a2 at 06:54, behind origin/build 29, merge-tree clean)
- Spec: /Users/natejly/Desktop/personal-agent/audit-1219/qa/fix-QF-F2.md (round 1 fixes appended).
- Scope: iOS pairing confirmation (`LinkGate` in BoathouseKit, pair/join links held until confirmed), lock-screen approval (`.authenticationRequired`, `detailCut`/`command`/`folded` decoded, cut cards deny-only), widget-press and shares wait for unlock, URL query-items fix, `boathouse://connect|code` links, Live Activity push flag, ATS (`NSAllowsLocalNetworking` plus a ts.net exception; `PairingInput.isAllowed`), Keychain classify (missing, unreadable, corrupt), MJPEG length guard, notification placeholder while locked. Tests: ios/BoathouseKit/Tests/BoathouseKitTests/QFF2Tests.swift (20) plus one in server devices/mesh.test.ts.
- Findings: ios-01 to ios-07, ios-09 to ios-13 (ios-08 left out; ios-12 audio mode restored).
- Latest review: /Users/natejly/Desktop/personal-agent/audit-1219/qa/reviews/QF-F2-1.md, verdict CHANGES. Blocking (all four were addressed by the "review round 1" pushed in df38666a2 and not re-reviewed):
  1. ios-03 gate bypassable ("ApprovalCardView ... and PeerApprovalCard still offers Approve and Always allow for a detailCut card").
  2. ios-12 evidence wrong (Talk keeps running in background when Face ID lock is off; keep `UIBackgroundModes: audio`).
  3. ios-09: server's own address `http://<100.x>` fails under the new ATS ("pairing validates and then fails opaquely"). Round 1: server lists https `serve` name first, warning for raw http tailnet IP. Spec lists an OWNER CALL OPEN: keep ATS tight or restore NSAllowsArbitraryLoads.
  4. ios-01 first-run flow: link alert cannot present over the pairing sheet. Round 1 moved the decision into Kit (`LinkGate`).
  Not covered after round 1: Home pending list and notification Approve use `PendingApproval`, on which the server does not send `detailCut` (server change). Pre-existing: WorkflowsView.swift:19 compile error, EventStreamTests crash (not this package). Minors listed in the review (ios-13 done/brief categories, ios-10 backup failure path, ios-06 `%2F`, ios-07 entitlements dev env, join node name bidi).

### QF-G (fix/qa-qf-g, head 5b5f0f81c at 07:00, behind 0, merge-tree clean, no PR)
- Spec: /Users/natejly/Desktop/personal-agent/audit-1219/qa/fix-QF-G.md (34 lines). Review: none (no QF-G file in qa/reviews).
- Scope: capture, secrets and voice. `resolveShare` refuses anything under `<temp>/secrets` (symlink, case, hard-link aware); `createWakeGuard` stops the "Hey Tabby" helper while locked, asleep or halted; secret card text states where the value goes; `sweepSecretFiles` at start and hourly plus `dropTemp` before early return; `boathouse://talk` asks "Start a call?"; `snapShot:capture` honors `enabled`; AX walk skips secure fields; plus sec-8-08, 09 (voice route and secret paste, see spec).
- Findings: sec-8-01 to sec-8-09 (all nine). 20 files, +214/-23. Tests added: secrettool.test.ts, ptt.test.ts, secretPaste.test.ts, vault.test.ts, voice.test.ts, routeclass.test.ts. No test for sec-8-05 (iOS, build only) or sec-8-06. The spec says the pre-fix failure was reasoned, not run. Spec says the web side panel's voice use (if any) now gets 403: an owner call.
- Needs: PR (gh logged out) and adversarial review.

### NM-A2 (feat/native-mac-nm-a2, head 021c4255f at 06:57, behind 12, merge-tree clean, no PR number known)
- Spec: /Users/natejly/Desktop/personal-agent/audit-1219/native-mac/NATIVE-MAC.md section "#### NM-A2" (line 1019); PR body: /Users/natejly/Desktop/personal-agent/audit-1219/native-mac/shots/NM-A2/PR-BODY.md; screenshots in shots/NM-A2/before and after. Reviews: none (native-mac/reviews has only NM-0-1, NM-A1-1, NM-C-1, NM-C-2, NM-D1-1).
- Scope: NM-005 key and inactive window state (grey selection and accent when the window is not key; `html.blurred`, force-key hook in App.tsx), NM-059 times and dates follow the system 12/24-hour and region setting (systemPrefs, msgTime/format/appearance `hour12`; about 26 renderer files with raw locale time calls changed), NM-060 Reduce Transparency and Increase Contrast cover every blur layer (glass.css, styles.css).
- Branch has 2 commits on top of 020a448aa (#1781): 9703176a6 and 021c4255f. 54 files, +347/-144. Tests: selectedRows.test.ts and timeFormat.test.ts new; railTime, design-tokens, native-mac-guards test and baseline.json updated.
- Also: worktree wt.noindex/nm-a2-base is detached with 1 local commit (not part of this item).
- Needs: PR, review, rebase on build (12 behind, clean).

---

## 2. Uncommitted worktrees (all under /Users/natejly/Desktop/personal-agent/wt.noindex)

### qf-qf-f1 (branch fix/qa-qf-f1)
- Base: HEAD f4ebc13ca (merge of #1778 QF-D2). origin/build is 5 commits ahead; only file overlap with the 44 changed files is packages/server/src/plugins/sshenv/tunnel.ts (that file is both staged and modified in the worktree, status MM).
- Diff: 44 files, +619/-107. By area:
  - server auth and routes (auth.ts +20, bridge.ts, http.ts, uploads/multipart.ts): relayed-phone principal, body cap, auth_failure limiter.
  - server plugins: devices (index.ts +30, pairing.ts, qff1.test.ts +196 new, plus existing devices/grants/pairflow/mesh tests updated to mint `phone: true` codes), claude-code (ownerphone, peers.ts, viewroutes.ts, peers.relayphone.test.ts, phonefiles.test.ts new), boathouse-browser (view.ts, phonegate/view tests), health (background.ts lease cap 500, index.ts `denyNonApp` on pressure and lease), liveactivity (apns, index, test), sshenv (index.ts, tunnel.ts, sshenv.test.ts).
  - desktop main: connection.ts (+21), connection.test.ts (+55), pairing.ts, join.ts, backends.ts, server.ts, updater.ts, qff1.test.ts new; electron-builder.config.mjs; renderer api.ts.
  - daemon: join.ts, join.test.ts. protocol/index.ts. scripts/pair.ts. ios/SETUP.md.
- What it does: implements the QF-F1 spec (relay marks non-owner callers with `x-tabs-relayed-phone` and the receiver maps to a device principal; Join checkbox never pre-ticked; route racing rule plus `GET /device-proof` HMAC verify; SSH env pairing via a per-process relay mark and `BH_JOIN_CODE` from stdin; relay strips forwarded headers; `file/range` and `file/raw` use `ownerOrReviewPhone`; autoUpdateProviders and providerUpdateChecks device-restricted; phone codes need `phone: true`; 64 MB body cap; denyNonApp on pressure and leases with 500-scope cap; auth_failure limiter by source address; Live Activity "Hide Bot names" setting; updater feed names natejly/tabs; phone watch socket re-check with close code 4403).
- Spec: /Users/natejly/Desktop/personal-agent/audit-1219/qa/fix-QF-F1.md (81 lines, written).
- Ids: sec-5-01, 02, 03, 04, 05, 06 (= sec-9-04), 08, 09, 10, 11, 12, 14, 15, sec-2-07 (14 findings in the spec). sec-5-07 is QF-E1, sec-5-13 is QF-H.
- Complete? Looks complete: every spec item has matching code (grep of the diff found x-tabs-relayed-phone, device-proof, BH_JOIN_CODE, ownerOrReviewPhone, autoUpdateProviders, watchPrincipal, 4403, natejly/tabs, "Hide Bot names", relayLive, denyNonApp, `phone: true`, MAX_LEASES, auth_failure, upload ceiling). No TODO or FIXME in added lines.
- Tests: yes, 4 new test files plus about 10 edited (qff1.test.ts x2, peers.relayphone, phonefiles, liveactivity, view, phonegate, sshenv, connection, join, upload.stream, devices/grants/pairflow/mesh/sessions-auth).
- Risk: touches pairing and device auth, relay headers and the updater feed; behaviour change that the spec lists: existing `pnpm pair` codes without `--phone` can no longer create an iPhone; linked servers not updated still treat relayed phones as the owner; base is behind build, so rebase needed before PR. Nothing unrelated found. Everything is unstaged except tunnel.ts partly staged.

### qf-qf-e2 (branch fix/qa-qf-e2, HEAD f1961cda9 = build head)
- Diff: 30 modified files (+216/-108) plus 8 untracked files (38 total): protocol/src/ownerKeys.ts, plugins/scrubhooks.ts, and tests pluginRegistryFallback.test.ts, loop.scrubfail.test.ts, plugins/alwayson.test.ts, devicepanel/installs.test.ts, mcp/off.test.ts, plugins/scopeowner.test.ts. No spec file.
- What it does (this is the audit "plugins-core" round-2 set, audit-1219/qa/r2-plugins-core.reverified.md items 01 to 12 plus V1; mapping is inference but matches file by file):
  - 01/V1: scope guard (plugins/scope.ts) derives SETTINGS_SAFETY and AGENT_SAFETY from shared lists in protocol/ownerKeys.ts also used by http.ts (`OWNER_SETTINGS_KEYS`, `OWNER_AGENT_FIELDS`, `OWNER_LOOP_KEYS`, `OWNER_ASSISTANT_KEYS`); guards `setHalted`, nested loop.* and assistant.* keys, `lockedOn`/`onChange` assignment; patch is snapshotted so a getter cannot show a clean value; core/guide.ts and skillroutes.ts use `rawCtx(ctx).agents.update`.
  - 02: jobs skip when the plugin is off; mcp sweep closes sessions of apps turned off (`sweepSessions` in mcp/index.ts), including `r.source` off.
  - 03/04: `scrubByPlugins` (scrubhooks.ts) fails closed (a throwing scrubToolResult withholds the result); used in loop.ts and claude-code/browsermcp.ts.
  - 05 to 08, 12: slots.ts, registry.ts (`addFactory` and factories removed; `defaultOn` = what `defaultIds()` gives; `alwaysOn` counted in `lockedOn`/`offTest`), packages/index.ts, desktop pluginHost.ts and renderer plugins/registry.ts fallback.
  - 09, 10: docs/PLUGINS.md, ARCHITECTURE.md updated.
  - Extra, not in plugins-core list as read (unlabelled): devicepanel phone input is audited and rate limited at 120 per minute per device (`PHONE_INPUTS_PER_MINUTE`), SSH sources install helpers only from owner routes (`backendFor(ctx, id, mayInstall)`), `collections: ['device_sources']` added to the manifest.
- Complete? Looks complete against the 12 items; nothing in the tree references `addFactory` any more (git grep empty). Unchecked: whether `alwaysOn` change in `offTest` changes Apps UI counts; typecheck and tests were not run by me.
- Tests: yes, 6 new test files and 6 edited (pluginHost, pluginModules, contract, corefold, jobs, slots, v3).
- Risk: widest blast radius of the five (plugin registry, scope guard, owner-key lists shared by HTTP and plugin layers, mcp sessions). The devicepanel items look like a separate finding (not in plugins-core); worth asking the author which id. Needs a spec file written and a review.

### qf-qf-b (branch fix/qa-qf-b, HEAD f1961cda9 = build head)
- Diff: 13 files (11 modified, +74/-15; see git status). No spec.
- What it does (audit "agent-internals" round-2, audit-1219/qa/r2-agent-internals.reverified.md; mapping is inference but file-by-file):
  - 03 optmem: `compressBacklog` removes itself from `running` only after `running.set` (a run that ended before its first await was left in the map for good) (optmem/optmem.ts).
  - 04 insight: `cutInput` scrubs then cuts a tool input at 4000 chars instead of `JSON.parse` of a sliced string (insight/turn.ts), test added in insight.test.ts.
  - 09 local: the saved key is sent only to the saved "Other server" address (`keyForBase`), never to Ollama, llama.cpp, etc.; a changed or cleared address drops the key (plugins/local/index.ts, providers/router.ts, providers/fireworks.ts, main.ts). No test added.
  - 10 codex-cli subagents: oldest held thread is evicted at the cap, and the spawn call's named receiver beats an earlier guess (subagents.ts); test in codex-cli/parity.test.ts.
  - 11 heartbeat: `untrusted: true` on the heartbeat turn (heartbeat.ts); test in proactive.test.ts.
  - Not present: 12 (chatprefs onAgentDelete only). 01, 02, 05, 06, 07 are in QF-A, 08 was fixed earlier.
- Complete? 5 of 6 remaining items done. Missing a test for 03 (optmem) and 09 (local key); item 12 not done; note 11 says HEARTBEAT_TOOLS still includes web_fetch/web_search (not changed).
- Risk: low to medium. Item 09 changes the router signature (`key(p, model)`), which touches every provider call; check any other `createRouter` or `createFireworks` caller.

### health-3 (branch fix/build-health-3, HEAD 3155534f6, behind origin/build: older than the others)
- Diff: 17 files, +35/-24. No spec found anywhere in audit-1219 (search for "health-3"/"build-health" found nothing).
- What it does: small drift fixes, no feature:
  - i18n: en.json drops "Default (Inter)", adds "Ink"; es.json gets "Ink", "Issued by", "SHA-256 fingerprint", "Valid from", "Valid until", an updated Folders key and the import-conversations key (these overlap with the Spanish keys that feat/i18n-languages also adds: expect a merge conflict in es.json).
  - webGuard.test.ts accepts `Ctrl+Mod` as control+meta; protocol/shortcuts.ts adds a "Ctrl Mod S" sidebar shortcut row.
  - UI: GroupBubble.tsx uses `useDismiss`; ScopeMenu/PrDetail/PrLink class renames (`ss-scope-menu`->`ss-scope-panel`, `pr-pop`->`pr-hover`; no remaining references to the old names in the tree); stage.css `.web-cert` token fix; SpokenToolHost/WorkflowTab/WorkflowsPage pass `enabled: useStreamActive()` to `useEvents` (the hidden kept-alive chat stops streaming).
  - server: delegatemachine.ts and movecode.ts use `SETTINGS_PATHS.codingAgents` in error text.
  - composerUi.test.ts expects `t('Attach')`.
- Ids: none named (inference: it fixes failures from the old base-green set: design-token, i18n and registry pins).
- Complete? Unknown; no spec. Tests: 3 test files edited, none added.
- Risk: low. The `useStreamActive` change affects event streams for the voice host and workflows page; es.json and en.json will conflict with the i18n branch.

### nm-s1 (branch feat/native-mac-nm-s1, HEAD f1961cda9 = build head)
- Diff: 43 CSS files only, +640/-640. Biggest: styles.css 686 lines, stage.css 104, genui.css 40, firstrun.css 36, chromeimport.css 34, openbot.css 32, approval-fidelity.css 30, widgets.css 58. No tests, no TS, no new files.
- What it does: NM-002 only. styles.css replaces the `--fs-0..5` tokens with `--t-10, 11, 12, 13, 15, 17, 22, 26` and `--lh-10..26`, the 13 px body at line height 16, `.mono` 12 px, and every `font-size: <n>px|em|rem` and `font: <w> <n>px` shorthand in the renderer CSS becomes `var(--t-N)`. In the worktree: 0 px font-size literals left in renderer CSS, `--fs-` appears 7 times, all in tests and comments (e2e/pr/feat-coding-minimal.spec.ts:128 comment, appearance.test.ts, design-tokens.test.ts line 100 to 102).
- Ids: NM-002 (G-05 guard). NOT done from the package's rows: NM-007 (literal colours to tokens, new `tokens-art.css`, protocol/themes.ts), NM-062 (0.5 pt hairlines, opacity dims, local outlines), the update of D/test/design-tokens.test.ts ("type tokens are whole px", Settings type tests), the native-mac-guards baseline, and the before/after screenshots.
- Complete? About one third of NM-S1 (1 of 3 rows). Spec file packages: Files owned lists 22+ CSS files, `design-tokens.test.ts` and `native-mac-guards.test.ts`; none of those test files are touched, so design-tokens tests that pin the old scale will fail (inference; not run).
- Risk: pure visual sweep; the diff swaps some sizes by design (e.g. `--fs-3` 15 px becomes `--t-13` in lib-chip, lib-card-name, btn.icon), which is a visible change; a mechanical value remap can change layouts where `--fs-2`/`--fs-1` were both 13 and `--fs-3` was 15. Needs the screenshots before and after. Should be rebased on the merged NM-A2 first (the package depends on NM-A2 and NM-D1; both touch styles.css).

---

## 3. Package definitions

### QF-B, QF-E2, QF-I, QF-J, QF-K, QF-L: no definition file exists
Searches of audit-1219 (md, txt, json) for these ids found hits only in recovery/briefs/state.md and resume-inputs.md (the brief text), none in qa/. There is no QF index or triage file; the only QF documents are fix-QF-{A,C1,C2,D1,D2,E1,F1,F2,G,H}.md. The packages were defined in the deleted workflow scripts. What can be read:
- The QF packages that have specs group the audit findings by report: A = agent-internals-01/02/05/06/07 + sec-6 + sec-7; C1 = content + sec-1-01/02/04; C2 = sec-1-03..11 + sec-2-01..06,08; D1 = sec-3; D2 = mcp-packages + mcp-probe; E1 = sec-4 + sec-5-07; F1 = sec-5 + sec-9-04 + sec-2-07; F2 = ios; G = sec-8; H = sec-9. So B, E2, I, J, K, L most plausibly are the remaining round-2 audit reports (inference).
- QF-E2 = r2-plugins-core (12 items + V1): the qf-qf-e2 worktree diff matches item by item. Source: /Users/natejly/Desktop/personal-agent/audit-1219/qa/r2-plugins-core.reverified.md.
- QF-B = r2-agent-internals items 03, 04, 09, 10, 11 (and probably 12): the qf-qf-b diff matches. Source: audit-1219/qa/r2-agent-internals.reverified.md.
- QF-I, J, K, L: no worktree, no diff. Most likely candidates are the other unfixed groups below (inference; I cannot tell which got which letter).

Open findings covered by no merged or open QF package and no worktree (confirmed or plausible per the verified files; QF-E2 and QF-B worktrees counted as covering theirs):
- r2-memory-usage (/Users/natejly/Desktop/personal-agent/audit-1219/qa/r2-memory-usage.reverified.md): 01 (Codex API-key spend priced as Opus, medium), 02, 03 (usage range included, medium), 04, 05, 06, 07, 08, 09, 10, 11, 12 (13 fixed). 12 items.
- r2-integrations (qa/r2-integrations.reverified.md): 02, 03 (meeting_speakers not deleted, medium), 04 (gmail trigger substring match, medium), 05 to 11, 13 (01 fixed, 12 refuted). 10 items.
- r2-ship (qa/r2-ship.reverified.md): ship-02, 03, 04, 05 (install-local restore), 06 (smoke uses source server, medium), 07 (release.yml `|| true` plus clobber, medium), 08, 09, 10 (guest crashes unlogged), 11, 12, 13 (plausible), 14, V2. ship-01 and V1 fixed.
- audit-cli (qa/audit-cli.verified.md): cli-01 (manifest compat can never reach "limited", medium) to cli-11 (cli-01 and cli-11 confirmed, the rest plausible).
- r2-agent-internals 12 (chatprefs `onAgentDelete` only) if QF-B is not extended.
- r2-content: content-08 was fixed, 06/09 refuted; the other content ids are in QF-C1.
- sec-4-02 (confirmed) and sec-7-07, 08, 09 (plausible): not named in any QF spec (sec-4-06/07 not checked).
- audit-ios: all in QF-F2 except ios-08 (left out, pre-existing WorkflowsView.swift:19 compile error).
- css-scan.md: no findings.
Ids are from `grep` over the spec and verified files, so a finding that a spec fixed without naming its id would show here as open.

### Native Mac, one line per remaining package (source: NATIVE-MAC.md section 4.1 package table lines 957 to 989 and package sections from line 995; finding ids are the NM rows; merge order S1 > S2 > B2 > E > F1 > F3 > F2 > D2 > G1 > G2 > I2 > I1 > H1 > H3 > H2 > J1 > J2 > K)
- NM-S1 (NM-002, 007, 062; 8 points): CSS value sweep: type scale, literal colours to tokens, 0.5 pt hairlines, opacity dims, local focus outlines.
- NM-S2 (NM-010, 012, 013; 5): CSS behaviour sweep: arrow cursor on controls, native overlay scrollbars, no hover fill or press movement.
- NM-B2 (NM-011, 014, 015; 6): chrome not selectable or draggable, quiet motion, one spinner and one progress bar.
- NM-E (NM-025, 026, 027, 028; 8): NSMenu context menus, alerts and sheets attached to the window, one tooltip style, popovers stay in the window.
- NM-F1 (NM-029, 030, 031, 035; 8): push buttons, bezeled fields and capsule search, pop-up buttons, one icon weight and raw buttons to Button.
- NM-F3 (NM-032, 033, 034, 055; 6): switch, checkbox, radio, slider, segmented control, disabled state, badges, disclosure, key-cap chips become plain shortcut text.
- NM-F2 (NM-036; 2): tab order follows the macOS keyboard-navigation setting.
- NM-D2 (NM-022, 023, 024; 5): quick entry as a non-activating panel, real app icon, Dock menu and About panel, notifications with actions grouped per Bot.
- NM-G1 (NM-037, 053; 5): sidebar as a source list (rows, sections, resize, collapse) and footer rows with a badge for the approvals bell.
- NM-G2 (NM-038, 039; 5): native-sized toolbar with a real title and grouped actions, content frame, dividers and the inspector seam as hairlines.
- NM-I2 (NM-048, 049, 057; 8): stage panels with one tab strip, centred onboarding sheet, Library items behave like Finder items (Quick Look, Reveal, Open With, drag out).
- NM-I1 (NM-047; 4): Settings keeps T3 structure and the modal route, drawn like System Settings (contradicts DECISIONS S1 item 4 metrics on purpose).
- NM-H1 (NM-040, 054; 6): chat transcript as Messages bubbles and calm scroll edge; markdown code blocks, inline code, blockquotes.
- NM-H3 (NM-041, 042; 4): one composer container with a single focus ring; approval card and status rows read as a system alert.
- NM-H2 (NM-043, 044, 045, 046; 8): Spotlight-style palette, narrow popovers, errors-only toasts, native empty states and banners.
- NM-J1 (NM-050; 4): coding surfaces: one toolbar, Xcode-style diff, navigator, sessions list.
- NM-J2 (NM-051, 056; 5): Browser area keeps Chrome metrics with macOS materials, type, rings and cursors; two-finger swipe Back and Forward.
- NM-K (NM-063, 064, 065; 8): mass migrations: `title=` to Tip, raw select to ui/Select, raw button to Button (last, one branch).
Note: NM-A2 (6) is a branch with no PR yet; NM-S1 is partly built (section 2). NM-066 and NM-061 belong to NM-0 (merged). Each package's PR needs before and after screenshots from audit-1219/native-mac/shots/before with `native-mac/tools/capture.mjs`. Test pins to update on purpose are in NATIVE-MAC.md lines 930 to 950.

### QA-PLAN phases still to run after the baseline (audit-1219/qa/QA-PLAN.md section 4, line 936; section 3 line 903)
- Phase 1 (signal): baseline (typecheck, four unit suites, smoke) on the QA commit plus the read-only security pass, in parallel, plus finishing the audit-round2 tail (ios, cli-drift verification). The baseline is not finished (STATE-1220).
- Phase 2, area waves, 2 Electron jobs at a time, each area unit then e2e then screenshots, with a batched independent review per area written to audit-1219/qa/<area>.md:
  1. Composer and chat, Settings, Loop.
  2. Coding sessions, Diffs/files/git, Terminal (live CLI batch in one serial block at the end).
  3. Browser, Plugins/MCP (Browser last: focus-sensitive).
  4. Liquid Glass and themes (screenshot matrix, after Settings and Composer are green), Scheduler, Bots, Remote, Other.
  5. iOS Simulator (serial, after the phone-route server area is green).
- Phase 3 (close): re-run smoke and the areas' reds after fixes, then the install go/no-go. No `pnpm package` or install-local in QA.
- Constraints: HEAVY_SLOTS=3, ports 46100 + 20 x n, live spend cap about $10 with a ledger in audit-1219/qa/SPEND.md, security-review order in section 5, temp roots under $TMPDIR/qa-live/<area>/.
- Already done from section 3: the e2e-roots fix merged as #1768 (ecfb03ec1, the baseline commit). Carry-over: #1513's fix-unfocused-render.spec.ts only existed untracked; the six "baseline reds that matter" (import cycles, stale settings/registry pins) are the base-green pass.

### i18n (audit-1219/i18n, worktree wt.noindex/i18n-langs, branch feat/i18n-languages 35e4b47b4)
- "Translation top-up" = filling every key that is missing from a shipped locale (`packages/desktop/src/shared/locales/<id>.json`) after `packages/desktop/i18n/en.json` changed. Between releases a missing key shows English, so PRs need not translate. Command to find keys: `pnpm i18n extract` first (rewrites en.json from `t`, `tn`, `msg`), then add the new keys to all 11 locales (es, de, fr, ja, ko, pl, pt-BR, ru, sv, zh-Hans, plus check any other). Per-chunk output validation: `node /Users/natejly/Desktop/personal-agent/audit-1219/i18n/tools/check.mjs <chunk.json> <out.json> <lang>` (placeholders, tags, plural forms via Intl.PluralRules); chunks in audit-1219/i18n/chunks, glossary in i18n/terms.json and glossary-<lang>.json.
- "Release-check" = `node scripts/i18n.mjs release-check` (run from the repo root; also `pnpm i18n:check` for the ratchet and stale en.json). It fails if any shipped locale lacks any key of en.json or any plural form its language needs, and prints per-locale coverage (for example `de: 4951/4951`). It is step 0 of the release flow in docs/shipping.md (line 66 on that branch) and documented in docs/i18n.md. The branch's PR body (/private/tmp/claude-501/s/466517303421/scratchpad/pr.md) says it passed at 4951/4951 keys for all ten languages.
- Gap on origin/build to watch: health-3 changes en.json and es.json ("Default (Inter)" dropped, "Ink" added) and the i18n branch does the same; whichever merges second must re-run `pnpm i18n extract` then release-check.
- Follow-ups open per STATE: Spanish wording consistency, wrap remaining English strings, German "Einstellungen durchsuchen" clips; only ja and de were booted on screen.
