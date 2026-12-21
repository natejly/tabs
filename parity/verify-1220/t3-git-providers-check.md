# Independent check: git-review and providers parity rows (build 68a506a21)

Read-only check from git objects. 100 rows checked. Format: id | agree | my status | evidence.
Paths: S = packages/server/src/plugins/claude-code, R = packages/desktop/src/renderer/src/plugins/claude-code.

## Disagreements (10)

- git-review-08 | NO | DONE_UNTESTED | R/CodeDiff.tsx:385,:416 has a "Context lines" select (3/10/25/100, sent as -U via S/git.ts:253), :383 wrap, :386 colour-blind, :384 hide whitespace, :376-388 Settings defaults (dflt.diffWrap, diffIgnoreWs, diffContext, diffColorblind, diffLayout). The "no unchanged-context expansion" note is wrong; it is a select, not click-to-expand per hunk. Only whitespace has a test (S/checkpoint.test.ts:413).
- git-review-20 | NO | DONE_UNTESTED | Code exists (S/pull.ts pullFf :28, syncRemotes :68 autoPull). But S/pull.test.ts:7 only runs raw git shapes (fetch, merge --ff-only) through the allowlist. pullFf, assertCanMove and autoPull are never called by a test.
- git-review-57 | NO | DONE_UNTESTED | pulls/ghrun.ts:95-97 routes gh through remoteExec on the paired computer. It needs a paired computer, not a forge account, and S/remotefiles and machines have fake-machine test seams. No test calls it.
- git-review-58 | NO | DONE_UNTESTED | ios/Boathouse/Views/Work/PullRequestsView.swift and BoathouseKit PullRequests.swift exist, with PullRequestsTests.swift (decode only, not run). A simulator is available on this Mac, so it is verifiable; no real account is needed. Low confidence on the label.
- providers-18 | NO | DONE | S/idlecompact.ts has modes never, on-return, before-expiry (:3-17). protocol index.ts:388 codeIdleCompaction; CodingEngine.tsx:52 "Compact long idle sessions" select with Never / When I return / Before the cache expires; runner.ts:956 before-expiry timer; routes.attach.ts:62 on-return; settings-registry.ts:270 "Auto-compact after" (codeAutoCompact, CodingEngine.tsx:55). Decision logic tested (idlecompact.test.ts:5-13). The PARTIAL note "no Never/before-expiry modes" is false.
- providers-37 | NO | DONE | R/tab/mentions.ts:16 model rows and #pr rows are tested: packages/desktop/src/test/mentions.test.ts:59-60 "coding @ list: models group; # trigger; kept mentions" (keptModels, prAt, keptPrs). "none found" is wrong.
- providers-46 | NO | PARTIAL | Not DECLINED: the build has MDM managed preferences. packages/server/src/managed.ts (readManaged, /Library/Managed Preferences/<bundle>.plist, ManagedByOrganization), server/http.ts:469, renderer lib/managed.ts and api.ts:603 show locked settings read-only with the organization name (commit 0d6887402, C4). Missing versus T3: maxRuntimeMode, allowedDrivers, per-driver instance field locks, a `policy check` CLI.
- providers-58 | NO | DONE_UNTESTED | Feature present: CodingEngine.tsx:47 "When a coding session hits its usage limit" (resume / snooze / off, codeLimitRecovery), runner.ts:163,:756,:1127 pauseUntilReset(snooze). Tests only cover backoff and fallback (limitpolicy.test.ts:5,:8); resume and snooze paths have no test.
- providers-20 | YES (weak) | DECLINED | Gap file says not_applicable; no DECISIONS.md line. Codex uses its own CLI sign-in, so the claim holds, but it is a classification, not an owner decision.
- git-review-37 | YES (thin) | DONE | Only rowOf, glabRow and the action allowlist are tested (pulls.test.ts:7,:35,:58); S/plugins/pulls/routes.ts and PullsTab.tsx have no test. Kept DONE, flagged thin.

## Agreed rows

### git-review
- git-review-01 | agree | PARTIAL | R/CodeDiff.tsx:362 `useState<Mode>('branch')` so scope is not remembered; no tool-call scope. Uncommitted :404 and Refresh :408 exist.
- git-review-02 | agree | DONE | S/checkpoint.ts diffTurns(from,to,{ignoreWs}) :214; S/checkpoint.test.ts:403 (range, ignoreWs, brought-in files marked), :417 plain-folder shadow repo, undo/redo/rewind.
- git-review-03 | agree | DONE_UNTESTED | RewindDialog.tsx:13-31 has Edit from here and a keep-files checkbox; code-edit-queued puts the text back in the composer. rewind.test.ts covers file rewind and resume options only; tab/rewind.ts pointBefore has no test.
- git-review-05 | agree | DONE_UNTESTED | CodeDiff.tsx:406 Compare against; routes.sessions.ts:309-316 q.base checked by REF_OK. No test of the base parameter.
- git-review-09 | agree | DONE | CodeDiff.tsx:150 treeW, :229 expand/collapse all folders, :414 hide tests; diffModel.test.ts:25,:34 (buildTree, isTestFile).
- git-review-11 | agree | DONE_UNTESTED | CodeDiff.tsx:96 copy path, :97 open file, :73 partial marker. Only firstChangedLine tested (diffModel.test.ts:51).
- git-review-14 | agree | DONE | SessionAutoOpen.tsx:26-32 reads proactiveOn and pickProactive; SessionAutoOpen.test.ts exists.
- git-review-15 | agree | DONE_UNTESTED | S/pull.ts:68 syncRemotes (fetch every fetchSeconds, battery aware) and :98 watchGit publish codegit; index.ts:149-150 on the tick; context.tsx:586 emits code:git. No test.
- git-review-17 | agree | DONE_UNTESTED | CommitSheet.tsx:86 per-file Checkbox, :89 new branch; routes.git.ts:48,:431-437 switch -c. Correction: subset commit IS tested (routes.git.test.ts:323 'only dirty'); new branch is not.
- git-review-23 | agree | DONE_UNTESTED | addproject.ts:87 publishProject; routes.addproject.ts:52. No test.
- git-review-25 | agree | NO_PACKAGE_BY_DESIGN | DECISIONS.md:31 and PARITY-BACKLOG-2.md:12 both say hooks off, nothing to approve. Note: a repo can opt in (routes.git.ts:155 gitHooks), so "off" is the default only.
- git-review-26 | agree | DONE_UNTESTED | NewTabCoding.tsx:195 pickedWt, :291 pickedBase with repoRefs :295, :469 existing worktree menu. SendVariants.test.ts covers key chords only.
- git-review-27 | agree | DONE | wtsetup.ts stages and cancel; wtlifecycle.test.ts:59 (setup stages, sparse), :73 (cancel).
- git-review-29 | agree | DONE_UNTESTED | projectactions.ts:38 runAutomatic; runner.ts:1811 and finish.ts:40 call it. Tests cover command run only.
- git-review-30 | agree | DONE_UNTESTED | Evidence correction: sparse cone is tested (wtlifecycle.test.ts:55-56 allowlist, :59 sparsePaths narrows a worktree). Submodule init (wtsetup.ts:82-83, git.ts:39) has no test.
- git-review-33 | agree | DONE_UNTESTED | SessionsPanel.tsx:403 "Also remove its worktree" checkbox; deleteSession.ts:5-8; routes.sessions.ts:339-347. No test of the delete path.
- git-review-34 | agree | DONE | taskfolder.ts; multirepo.test.ts:24 (discovery, task folder across repos, removal).
- git-review-35 | agree | DONE | wtlayout.test.ts:21,:27,:39 (approval by exact hash, create, rollback, remove).
- git-review-36 | agree | DONE_UNTESTED | wttools.ts, browsermcp.ts:56; tool names in delegate.test.ts:99; handoffRefusal tested (wtlifecycle.test.ts:99). Tool bodies untested.
- git-review-38 | agree | DONE | model.ts saved views; d/test/pulls.test.ts:24.
- git-review-39 | agree | DONE | PullsTab.tsx:30-94 row actions and Shift-drag close; pulls.test.ts:24 allowlist.
- git-review-40 | agree | DONE | PrDetail.tsx labels, reviewers, options; pulls.test.ts:12 detailOf.
- git-review-41 | agree | DONE | pulls.test.ts:12 timeline order.
- git-review-43 | agree | DONE | PrReview.tsx pending drafts and submit; review.test.ts:12,:20.
- git-review-46 | agree | DONE | pulls/credits.ts; credits.test.ts:5; pulls.test.ts:50 merge with cleaned message.
- git-review-47 | agree | DONE | prcheckout.ts (same-repo and fork remote); prcheckout.test.ts:13 same-repo only; fork case untested.
- git-review-49 | agree | DONE_UNTESTED | PrLink.tsx hover card untested; the # list logic is tested (mentions.test.ts:60).
- git-review-50 | agree | DONE_UNTESTED | api.ts:196-197 linkPr/unlinkPr, tab/PullRequests.tsx. No link/unlink test.
- git-review-53 | agree | DONE | prtools.ts:75,:210,:288 ci_logs/ci_rerun; prwatch.test.ts:28 tailOf, :47 allowlist.
- git-review-54 | agree | DONE | stack.ts, PrStack.tsx; stack.test.ts:9,:15,:19.
- git-review-55 | agree | PARTIAL | No ReviewGuide view anywhere; reviewApi (viewApi.ts:93) unused; WorktreeSettings.tsx:137 row exists. No backlog row names git-review-55.
- git-review-56 | agree | DONE | pulls.test.ts:42 artifacts.
- git-review-59 | agree | NEEDS_REAL_ACCOUNT | forge/gitcafe.ts, tanstack.ts, tokenforge.ts, ForgeStatus.tsx (Source control, Rescan :9,:23); forge.test.ts and api.test.ts are fakes.
- git-review-60 | agree | NEEDS_REAL_ACCOUNT | ghacct.ts:11, ReposSettings.tsx:168 GitHub account select; prwatch.test.ts:47 fake gh.
- git-review-61 | agree | DONE | issues plugin, issues.test.ts:21; d/test/issues.test.ts:6-19.
- git-review-62 | agree | DONE | issues.test.ts:21,:40,:109.
- git-review-63 | agree | NEEDS_REAL_ACCOUNT | jira.ts, linear.ts; issues.test.ts:74,:91 fakes.
- git-review-64 | agree | DONE_UNTESTED | LinkedIssues.tsx, issuelinks.ts, routes.issues.ts; no test.
- git-review-65 | agree | DONE_UNTESTED | issues/tools.ts:58,:69 list_issues, read_issue; no tool test.

### providers
- providers-02 | agree | PARTIAL | protocol/engineProfiles.ts:6 PROFILE_ENGINES = claude-code, codex only. Cursor and Grok are covered by per-engine env instead (parity/P72 note).
- providers-04 | agree | DONE_RED | Status files exist for all four; claude-plan "13. status" cases are in baseline/build-68a506a21/*.names.
- providers-06 | agree | PARTIAL | cursor-cli/cli.ts:20 hint only, Grok none; claude-plan signin tests are in the known-failing list. cursor-engine/login.ts has an SDK login.
- providers-07 | agree | DONE | SettingsCliUpdates.tsx:27; providerupdates.test.ts:51,:79,:93,:135.
- providers-08 | agree | DONE | providerupdates.test.ts:19,:29,:37.
- providers-10 | agree | PARTIAL | registry.ts:9-10 "Nothing here installs"; no SHA-256, background update or ACP v2.
- providers-11 | agree | DONE | agents.ts splitCommand, no shell; acp-engine/acp.test.ts.
- providers-12 | agree | PARTIAL | query.ts:340 session/set_config_option for approval mode only; fx sub-models (profiles.ts:127) only. No model list, Reasoning, custom models or slash bridge found (searched availableCommands, set_model, configOptions).
- providers-13 | agree | MISSING | no session/list, listSessions or importSession in acp-engine.
- providers-14 | agree | MISSING | no baseUrl, setProvider or headers routing in acp-engine.
- providers-15 | agree | DONE | acp-engine/perm.ts and acp.test.ts.
- providers-17 | agree | MISSING | no Chrome flag in runner.ts, ccopts.ts or codeClaude.ts. docs/internal-browser-only.md retires the Chrome extension for Bots, but DECISIONS.md has no line cutting this row.
- providers-19 | agree | PARTIAL | no Persistent, Ultrafast or Cyber Access anywhere (searched the whole tree).
- providers-21 | agree | NEEDS_REAL_ACCOUNT | cursor-engine fake SDK only.
- providers-22 | agree | NEEDS_REAL_ACCOUNT | agents.ts antigravity preset marked UNVERIFIED; providerupdates/antigravity.ts.
- providers-23 | agree | PARTIAL | agents.ts opencode preset only.
- providers-24 | agree | NEEDS_REAL_ACCOUNT | agents.ts pi preset with checkPiArgs.
- providers-25 | agree | NEEDS_REAL_ACCOUNT | agents.ts kiro preset.
- providers-26 | agree | NEEDS_REAL_ACCOUNT | agents.ts muse preset.
- providers-27 | agree | NEEDS_REAL_ACCOUNT | agents.ts fx preset, profiles.ts fx backend groups.
- providers-29 | agree | DONE | modelPrefs.test.ts:7,:11.
- providers-30 | agree | DONE | custom ids with display name, modelPrefs.test.ts:11; per-model options not present.
- providers-31 | agree | PARTIAL | ModelChip.tsx:85-87 Speed and Ultrathink only; no Ultracode.
- providers-32 | agree | DONE | startengines.test.ts, cutengines.test.ts exist.
- providers-35 | agree | DONE | modelswitch.test.ts.
- providers-36 | agree | DONE | handoff.test.ts.
- providers-38 | agree | DONE | delegate.test.ts.
- providers-40 | agree | DONE | acp.test.ts, delegate.test.ts.
- providers-41 | agree | DONE | prompts.test.ts, perms.test.ts.
- providers-42 | agree | DONE | plan.test.ts.
- providers-43 | agree (weak) | DECLINED | gap file says T3-tool specific; no owner decision line.
- providers-44 | agree | NO_PACKAGE_BY_DESIGN | DECISIONS.md:31 names it.
- providers-45 | agree | DONE | plan.test.ts.
- providers-47 | agree | DONE | delegate.test.ts.
- providers-48 | agree | DONE | plan.test.ts:49,:60,:69.
- providers-49 | agree | DONE | delegate.test.ts.
- providers-50 | agree | DONE | subagentTab.test.ts, subagentModel.test.ts exist.
- providers-51 | agree | DONE | same tests.
- providers-53 | agree (weak) | DECLINED | usage plugin reads no other agent's local history (searched usage/*); no owner decision line.
- providers-54 | agree | DONE | usage/range.ts aliases, filter, price; range.test.ts.
- providers-55 | agree | PARTIAL | limits.ts:15 pool and cliLimits.ts exist; components/PlanBars.tsx has no pace marker.
- providers-56 | agree | NEEDS_REAL_ACCOUNT | usage/credits.ts, codex-cli/credits.ts fakes.
- providers-59 | agree | NEEDS_REAL_ACCOUNT | usage/sources.ts cliproxy, fake hub.
- providers-60 | agree | DONE | quota.test.ts:14,:20,:41.
- providers-61 | agree | DONE_UNTESTED | daemon/src/tabs/main.ts:20,:69 usage; tabs.test.ts has no usage case.
- providers-62 | agree | DONE | providers/background.test.ts, autotitle.test.ts.
- providers-63 | agree | DECLINED | DECISIONS.md:190 says the cut of pasted API-key providers (PR #1263) stands.
- providers-64 | agree | DONE | skillPicker.test.ts, commands.test.ts.
- providers-65 | agree | PARTIAL | only climgmt.ts:90 claude mcp login; no Codex MCP sign-in.
- providers-66 | agree | PARTIAL | import.ts and nativesessions.ts handle Claude Code and Codex only; no Pi.
- providers-67 | agree | DONE | phase.test.ts.
