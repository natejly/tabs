# T3 parity verification against build 68a506a21: git-review and providers

Read-only audit of the git objects of 68a506a21. Paths: S = packages/server/src/plugins/claude-code, R = packages/desktop/src/renderer/src/plugins/claude-code, s = packages/server/src, r = packages/desktop/src/renderer/src, d/test = packages/desktop/src/test. A test counts as covering a row only if I found a test title that exercises the behaviour; none of the cited tests is in the known-failing lists unless the status says DONE_RED. No test was run. Visual rows (git-review-01, 08, 09, 11) were judged by code, not by looking.

## Counts by status (132 rows: 65 git-review, 67 providers)

| Status | git-review | providers | total |
|---|---|---|---|
| DONE | 41 | 36 | 77 |
| DONE_RED | 0 | 1 | 1 |
| DONE_UNTESTED | 15 | 2 | 17 |
| PARTIAL | 3 | 11 | 14 |
| MISSING | 0 | 3 | 3 |
| DECLINED | 0 | 5 | 5 |
| NO_PACKAGE_BY_DESIGN | 1 | 1 | 2 |
| NEEDS_REAL_ACCOUNT | 5 | 8 | 13 |

Providers rows given as ranges in the gap file (10..15, 24..27, 59/60) are listed one by one.

Things the owner should look at first: git-review-55 (review guide view never came back, no package carries it), providers-13 and 14 (ACP session import and provider routing not built), providers-17 (Claude in Chrome auto-enable, no package, no owner line cuts it), providers-12, 31, 55, 65, 66 (slices missing), providers-04 (Claude status tests are red on this build).

## git-review

- git-review-01 | PARTIAL | P08 | R/CodeDiff.tsx:404 Segmented Branch/Uncommitted/Turn/Commits, :408 Refresh button, :364 rev bump; :362 `useState<Mode>('branch')` | S/git.test.ts:81 (uncommitted scope in diffFiles) | the picked scope is not remembered (always reopens on Branch); only layout, tree, wrap are kept. Static check cannot settle the look.
- git-review-02 | DONE | P09 | S/checkpoint.ts diffTurns with ignoreWs; R/CodeDiff.tsx:73 "partial patch" marker (f.cut); :317 pulled/merged files hidden by default | S/checkpoint.test.ts:403 "P09: turn ranges, ignore-whitespace, and files a merge brought in are marked"; :92 RT3 any git folder; :417 plain folder via shadow repo | none
- git-review-03 | DONE_UNTESTED | P09 | R/tab/RewindDialog.tsx:13-25 "Edit from here" with keep-files choice; S/rewind.ts:31-35 conversationProblem (Claude, Codex rollback, Cursor), :81 conversation-only | S/rewind.test.ts:31,:78,:84 cover file rewind and the Codex/Claude conversation cut; no test found for Edit from here or the conversation-only path | UI of the dialog untested.
- git-review-04 | DONE | P08 | S/routes.sessions.ts:308 scope=worktree; R/CodeDiff.tsx:404 Uncommitted mode | S/git.test.ts:81 (Uncommitted scope assertion at :112); S/git.test.ts:62 per-file failure marks the file | per-file retry is one Banner retry for the whole view.
- git-review-05 | DONE_UNTESTED | P08 | R/CodeDiff.tsx:406 "Compare against" picker over refs; S/routes.sessions.ts:316 `q.base`, :156 /repos/:id/refs | none found | no test for the base query or the picker.
- git-review-06 | DONE | P08 | R/CodeDiff.tsx:345-346 commit by abbreviated sha, :378 takeDiffNav; R/tab/diffNav.ts shaOfUrl | d/test/diffModel.test.ts:44 "a commit sha is read from a bare id or a forge commit URL"; S/checkpoint.test.ts:172 commits list and single commit diff | none
- git-review-07 | DONE | P08 | R/tab/WorkRows.tsx:275-298 Changes card, per-file open in Diff, Open diff button | E/coding-tab-borrow-smooth-e2dd.spec.ts:76 "settled turn: Changes card with counts, Open diff, per-file diff" | e2e only.
- git-review-08 | PARTIAL | P08 | R/CodeDiff.tsx:383-415 Wrap lines, Hide whitespace, Colour-blind colours, defaults from Settings (dflt.diffWrap etc.), :402 classes | S/checkpoint.test.ts:403 (server whitespace option) | no control for expanding unchanged context found (searched Expand/-U in CodeDiff.tsx and diff.css). CSS and colours not visually checked.
- git-review-09 | DONE | P08 | R/CodeDiff.tsx:150,:205-208 resizable tree (boathouse.diff.treeW), :153 hide test files filter, buildTree | d/test/diffModel.test.ts:25 buildTree, :34 isTestFile | folder expand/collapse-all not separately confirmed (:126 toggleDir).
- git-review-10 | DONE | P08 | R/CodeDiff.tsx:14,:183,:223 FindBar over parsed lines with step | d/test/diffModel.test.ts:34 matchLines | none
- git-review-11 | DONE_UNTESTED | P08 | R/CodeDiff.tsx:96 Copy path, :97 Open file, :103 image preview, :73 partial-patch line | none found | UI-only.
- git-review-12 | DONE | P02 | R/CodeDiff.tsx:225 and R/tab/Files.tsx:99 ReviewSelection; R/tab/reviewComments, ReviewChips in composer | d/test/reviewComments.test.ts:7 "comments become file:line context ahead of the words", :14, :28 | none
- git-review-13 | DONE | P106 | R/CodeDiff.tsx:369 repo picker, groupRepos; S/multirepo.ts | d/test/diffModel.test.ts:56 turn diffs group by repository; S/multirepo.test.ts:24 | none
- git-review-14 | DONE | P103 | R/WorktreeSettings.tsx:281 setting coding.proactive-panels (off by default); R/sessions/SessionAutoOpen.tsx:26-30 pickProactive; sessions/proactive.ts | d/test/SessionAutoOpen.test.ts (pickProactive case) | that the Diff view itself opens at turn end was read from the setting text and SessionAutoOpen, not traced end to end.
- git-review-15 | DONE_UNTESTED | P10 | S/pull.ts:60-70 background fetch on the plugin tick (fetchSeconds, default 30, pauses on low power); R/tab/Details.tsx:67,:85 `code:git` event, poll slowed to 60 s; r/context.tsx:586 | none found for the tick or event | pull.test.ts covers the git shapes only.
- git-review-16 | DONE | none (already had) | R/tab/Details.tsx:227 split Commit, push and PR button | S/routes.git.test.ts:213 createArgv per forge, :134 allowlist | none
- git-review-17 | DONE_UNTESTED | P11 | R/tab/CommitSheet.tsx:86 per-file checkboxes, :89 commit on a new branch; S/routes.git.ts:48 `switch -c`, :191 protected-branch rule | S/routes.git.test.ts:140 covers refusal on base or protected branch only | no test for file subset or new-branch commit.
- git-review-18 | DONE | P11 | S/routes.git.ts:273 suggestPr; S/prtext.ts:6 PR template read; S/projectdefaults.ts:21 commitStyle; S/branchname.ts semantic kind | S/prtext.test.ts:8,:19; S/branchname.test.ts:7,:12,:15 | none
- git-review-19 | DONE | P11 | R/tab/CommitSheet.tsx:28,:76-80 phase, hook name, elapsed, Cancel; S/gitprogress.ts | S/branchname.test.ts (imports startProg, cancelProg, lastLine from gitprogress) | progress tests live in branchname.test.ts.
- git-review-20 | DONE | P10 | S/pull.ts fast-forward + autoPull (:85); R/tab/Details.tsx:130 Pull item | S/pull.test.ts:7 "fast-forward pull, create branch and remote branch list go through the git allowlist" | none
- git-review-21 | DONE | P10 | R/tab/Details.tsx:215 Combobox, :133 Copy branch name; S/pull.ts create branch and remote list | S/pull.test.ts:7 | refusal when another session shares the checkout not verified.
- git-review-22 | DONE | P25 | r/components/NewTabCoding.tsx:459 "Initialize Git" menu item; S/addproject.ts initProject | S/addproject.test.ts:19 "init turns a plain folder into git" | none
- git-review-23 | DONE_UNTESTED | P25 | S/routes.addproject.ts:49 POST /repos/:id/publish; S/addproject.ts publishProject | none found | no fake-forge test for publish.
- git-review-24 | DONE | P25 | S/clonejobs.ts staged progress, cancel, retry, protocol fallback; S/routes.addproject.ts:25 | S/addproject.test.ts:11,:19,:38 | none
- git-review-25 | NO_PACKAGE_BY_DESIGN | none | PARITY-BACKLOG-2.md section 0 (line 12): hooks are off, nothing to approve; DECISIONS.md "Build every row" exceptions | n/a | n/a
- git-review-26 | DONE_UNTESTED | P37 | r/components/NewTabCoding.tsx:195 existing worktree pick, :202,:383 same prompt to several models; /repos/:id/refs for base | d/test/SendVariants.test.ts covers the multi-model part only | base-branch pick and existing-worktree start not covered.
- git-review-27 | DONE | P37 | S/wtsetup.ts:12-35 staged setup with cancel | S/wtlifecycle.test.ts:65,:75 beginSetup | none
- git-review-28 | DONE | P11 | S/branchname.ts:5-9 semantic kind from low model, static fallback | S/branchname.test.ts:7,:12,:15 | none
- git-review-29 | DONE_UNTESTED | P12 | S/projectactions.ts:38 runAutomatic('worktree-create' | 'settle'); S/wtsetup.ts queueSetupActions | S/projectactions.test.ts:15 covers running a command only | trigger path untested.
- git-review-30 | DONE_UNTESTED | P37 | S/git.ts:39 submodule update shape, :85-88 sparse-checkout cone shape; wtsetup submodules stage | none found | no test for submodule or sparse.
- git-review-31 | DONE | P107 | S/fastcheckout.ts:12,:32 `cp -c` clonefile cache | S/wtlayout.test.ts:58 "fast checkout copies the cached files, adopts them, and ends clean" | needs APFS; not run here.
- git-review-32 | DONE | P37 | R/WorktreeSettings.tsx:27,:104,:195 cleanup rules editor, per-repo override | S/wtlifecycle.test.ts:17,:29,:38 | "Clean up now" report not confirmed.
- git-review-33 | DONE_UNTESTED | P37 | R/sessions/deleteSession.ts:5-8 worktree flag; S/routes.sessions.ts:339-347 removes worktree on DELETE when nothing is lost | none found | no test for the delete-with-worktree path.
- git-review-34 | DONE | P105 | S/taskfolder.ts createTaskFolder/removeTaskRepos, multirepo.ts | S/multirepo.test.ts:24 | none
- git-review-35 | DONE | P107 | S/wtlayout.ts layout commands run only once approved | S/wtlayout.test.ts:21,:27,:39 | none
- git-review-36 | DONE_UNTESTED | P37 | S/wttools.ts worktree_list, worktree_status, worktree_handoff on the loopback host (browsermcp.ts:25,:56) | only the tool-name lists in S/browsermcp.test.ts:113 and delegate.test.ts:92 | no behavioural test for the tools.
- git-review-37 | DONE | P29 | s/plugins/pulls/index.ts, pulls.ts rowOf/glabRow; r/plugins/pulls/PullsTab.tsx | s/plugins/pulls/pulls.test.ts:7,:35,:58 | GitHub through gh; GitLab, Azure, Forgejo read-only; fake only.
- git-review-38 | DONE | P29 | r/plugins/pulls/model.ts saved views | d/test/pulls.test.ts:24 "stored views of the wrong shape are dropped" | none
- git-review-39 | DONE | P29 | r/plugins/pulls/PullsTab.tsx:30-59 row actions, Shift-drag close; s/plugins/pulls/pulls.ts:12 actions | s/plugins/pulls/pulls.test.ts:24 "every action builds a call the allowlist accepts" | none
- git-review-40 | DONE | P29 | r/plugins/pulls/PrDetail.tsx; pulls.ts detailOf | s/plugins/pulls/pulls.test.ts:12 | none
- git-review-41 | DONE | P29 | pulls.ts detailOf timeline | s/plugins/pulls/pulls.test.ts:12 "detailOf orders the timeline, flags bots, stale and dismissed reviews" | none
- git-review-42 | DONE | P30 | r/plugins/pulls/PrDetail.tsx uses R/CodeDiff.tsx:241 PrDiffFiles; s/plugins/pulls/review.ts splitDiff and threads | s/plugins/pulls/review.test.ts:7,:20 | none
- git-review-43 | DONE | P30 | r/plugins/pulls/PrReview.tsx; review.ts mutation | s/plugins/pulls/review.test.ts:12 "a review mutation is the owner-press shape and escapes the text" | none
- git-review-44 | DONE | P08 | R/CodeDiff.tsx:162 viewKey, patchHash reopens as changed | d/test/diffModel.test.ts:34 patchHash | the tick UI itself untested.
- git-review-45 | DONE | P29 | pulls.ts:12 merge, auto-merge, ready, close, update-branch, revert, delete-branch; owner press only | s/plugins/pulls/pulls.test.ts:50 "merge with cleaned message pins the head and the call is allowed" | none
- git-review-46 | DONE | P108 | s/plugins/pulls/credits.ts | s/plugins/pulls/credits.test.ts:5 | none
- git-review-47 | DONE | P30 | S/prcheckout.ts, S/pull.ts:37-51 forge pull ref fetch | S/prcheckout.test.ts:13; S/pull.test.ts:32 | fork PRs rely on the pull/N/head ref; only same-repo case tested.
- git-review-48 | DONE | P30 | r/plugins/pulls/PrDetail.tsx:201-202 Fix failing checks, Resolve conflicts; PrCheckout.tsx:73 Add to chat, Fix in a thread; handoff.ts | d/test/pulls.review.test.ts:11 "hand-off text names the pull request and fences the comment" | none
- git-review-49 | DONE_UNTESTED | P29 | r/plugins/pulls/PrLink.tsx hover card and link menu; S/routes.attach.ts:142 `#` open-PR list | none found | untested.
- git-review-50 | DONE_UNTESTED | P04 | S/prwatch.ts linkPr/unlinkPr/prsOf; S/routes.prs.ts:8,:22; R/tab/PullRequests.tsx | S/prwatch.test.ts covers watching, not link or unlink | no link/unlink test.
- git-review-51 | DONE | P04 | S/prwatch.ts:2-30 diffs checks, reviews, conflicts, queue drop; wakes Bots; stops on merged or closed | S/prwatch.test.ts:12,:20,:38 | wake-count stop rule not confirmed.
- git-review-52 | DONE | P04 | S/prtools.ts:12 code_pr actions list/read/diff/threads/comment/reply/resolve/review/create/update/merge/link/watch | S/prwatch.test.ts:47 "gh allowlist: the pull request tool shapes pass"; S/oneguide.test.ts:17 tool list | approve and merge stay owner cards.
- git-review-53 | DONE | P04 | S/prtools.ts:75,:210 ci_logs (tail, capped) and ci_rerun | S/prwatch.test.ts:28 tailOf; :47 allowlist | none
- git-review-54 | DONE | P109 | s/plugins/pulls/stack.ts; r/plugins/pulls/PrStack.tsx | s/plugins/pulls/stack.test.ts:9,:15,:19 | none
- git-review-55 | PARTIAL | none (no package lists this row) | S/reviewguide.ts and routes.review.ts remain, R/viewApi.ts:93 reviewApi unused, R/WorktreeSettings.tsx:137 "Review guide model and instructions" setting row; no ReviewGuide.tsx, no view | S/reviewguide.test.ts (facts, scrub) | the view and its button were never restored; the Settings row points at a button that does not exist. Not in any backlog package; e2e feat-coding-minimal asserts no "Review guide" button.
- git-review-56 | DONE | P108 | s/plugins/pulls/pulls.ts artifacts; r/plugins/pulls/PrArtifacts.tsx | s/plugins/pulls/pulls.test.ts:42 "artifacts: markdown notes inline, html pages by flag" | none
- git-review-57 | NEEDS_REAL_ACCOUNT | P29 | s/plugins/pulls/ghrun.ts:96-97 runs gh on a paired computer through remoteExec; routes.ts Cfg machineId | no test found for the remote path | needs a paired computer signed in to GitHub; no fake covers it.
- git-review-58 | NEEDS_REAL_ACCOUNT | P05c | ios/Boathouse/Views/Work/PullRequestsView.swift | ios/BoathouseKit/Tests/BoathouseKitTests/PullRequestsTests.swift (testListDecodesAndLabels, testStartBodyCarriesPr) | needs the iOS Simulator or a phone; decode tests only, not run here.
- git-review-59 | NEEDS_REAL_ACCOUNT | P04 | S/forge/ gitcafe.ts, tanstack.ts, tokenforge.ts, forgejoapi.ts, gitlabapi.ts; R/ForgeStatus.tsx:15-23 Source control block with Rescan; R/SourceTokens.tsx | S/forge/forge.test.ts, S/forge/api.test.ts, s/plugins/sourcecontrol/sourcecontrol.test.ts:9-12 | fake CLIs and fake REST only; no real GitLab, Azure, Forgejo run.
- git-review-60 | NEEDS_REAL_ACCOUNT | P04 | S/ghacct.ts:1-11 login per repo (ghUser), R/ReposSettings.tsx:168 GitHub account select | S/prwatch.test.ts:47 "a chosen login rides GH_TOKEN for that call only" (fake gh) | a second real GitHub login would prove it.
- git-review-61 | DONE | P79 | s/plugins/issues/ (index, routes, tools); r/pages and issues UI; d/test/issues.test.ts | s/plugins/issues/issues.test.ts:21; d/test/issues.test.ts:6,:11,:15 | fake REST only.
- git-review-62 | DONE | P79 | issues routes edit/comment/state | s/plugins/issues/issues.test.ts:21,:40,:109 reactions and edits | none
- git-review-63 | NEEDS_REAL_ACCOUNT | P79 | s/plugins/issues Jira and Linear adapters | s/plugins/issues/issues.test.ts:74 jira ADF/JQL/transition, :91 linear | built against fakes; a real Jira or Linear account proves it.
- git-review-64 | DONE_UNTESTED | P79 | R/tab/LinkedIssues.tsx; S/issuelinks.ts | none found | untested.
- git-review-65 | DONE_UNTESTED | P79 | s/plugins/issues/index.ts:5 GUIDE, tools.ts list_issues, read_issue and more | no behavioural test of issueTools found | untested.

## providers

- providers-01 | DONE | P99 | packages/protocol/src/index.ts:105 CODE_ENGINES claude-code, codex, cursor-cli, grok, acp, cursor; S/../acp-engine/agents.ts:14-21 opencode, kiro, antigravity, pi, muse; profiles.ts:11 fx | s/plugins/acp-engine/acp.test.ts:276 "presets are command templates for Gemini CLI, native OpenCode, Grok, Kiro and the vendor profiles"; s/plugins/cutengines.test.ts:38 | vendor drivers fake-tested only.
- providers-02 | PARTIAL | P72 | S/profiles.ts:16,:105 color and badge; R/AccountBadge.tsx; protocol engineProfiles.ts:6 PROFILE_ENGINES = claude-code, codex | S/profiles.test.ts:42,:59,:87 | Cursor and Grok get no account folders (parity/P72-full.md: no config-dir variable); they get the per-engine environment instead.
- providers-03 | DONE | P72 | S/enginelaunch.ts; protocol engineProfiles.ts:30-42 EngineLaunch env, args, binary path; sealed sensitive values, vault refs | S/enginelaunch.test.ts:12,:20,:30,:38 | none
- providers-04 | DONE_RED | none (already had) | s/plugins/claude-plan/status.ts, codex-cli/status.ts, cursor-cli/status.ts, grok-cli/status.ts | s/plugins/claude-plan/status.test.ts: "13. status: signed in reads only plan, method and version", "signed out (the CLI exits 1...)" and "an unreadable auth check keeps the last answer" are in the known-failing server list; codex.test.ts, cursor.test.ts, grok.test.ts status cases are not | Claude status is covered only by red tests.
- providers-05 | DONE | P75 | s/plugins/providerupdates/index.ts:80 install job (single at a time), antigravity.ts managed runtime download | s/plugins/providerupdates/providerupdates.test.ts:51,:101,:108; antigravity.test.ts:46,:62 | Welcome-page "Set up all" not confirmed.
- providers-06 | PARTIAL | none named | Claude OAuth with pasted code (s/plugins/claude-plan/signin.ts), Codex device code (codex-cli/login.ts), Cursor SDK in-app sign-in (cursor-engine/login.ts); Cursor CLI and Grok CLI only say "run cursor-agent login / grok login in Terminal" (cursor-cli/cli.ts:20) | claude-plan/signin.test.ts sign-in cases are in the known-failing list | Cursor CLI and Grok CLI have no in-app sign-in; the Claude sign-in tests are red.
- providers-07 | DONE | P75 | r/pages/SettingsCliUpdates.tsx:27 Update all; providerupdates/index.ts owner-based update, auto update | providerupdates.test.ts:51,:79,:93,:135 | none
- providers-08 | DONE | P75 | providerupdates advisory manifest with limited, unsupported, incompatible and model minimum | providerupdates.test.ts:19,:29,:37 | none
- providers-09 | DONE | P40 | S/projectdefaults.ts:60 engineProblem; protocol projectDefaults.ts projectEngineOn | packages/protocol/src/projectDefaults.test.ts:15-16 | none
- providers-10 | PARTIAL | P99 | s/plugins/acp-engine/registry.ts:9-10 browse only: "Nothing here installs"; entry becomes a form fill plus an install command | s/plugins/acp-engine/registry.test.ts:12,:63,:103 | no in-app install under a tools folder, no SHA-256 verification, no background update, no ACP v2 negotiation found.
- providers-11 | DONE | P99 | acp-engine/agents.ts custom command split without a shell | acp.test.ts:284,:371 | none
- providers-12 | PARTIAL | P99 | acp-engine/query.ts:322-343 applyProfile sets the session mode or option by name | acp.test.ts (modes via profiles.test.ts:44) | no model or Reasoning option listing, no custom model ids, no bridging of the agent's slash commands found (searched availableCommands, currentModelId, configOptions: only set_config_option).
- providers-13 | MISSING | P99 | searched session/list, listSessions, importSession in acp-engine and AcpSettings.tsx: only query.ts:318 session/load for resume | none | no native session listing or import for ACP agents.
- providers-14 | MISSING | P99 | searched baseUrl, headers, setProvider in acp-engine (index.ts, query.ts, AcpSettings.tsx): only MCP http headers | none | no model-provider routing for ACP agents.
- providers-15 | DONE | P99 | acp-engine/perm.ts, query.ts gate calls; Tabs gate instead of T3 modes | acp.test.ts:82 gateCalls, :386 mutating allow-list, :431 needsHuman, :482 | approval ladder is Tabs's own (Ask first / Auto / Act / Skip), not T3's four modes.
- providers-16 | DONE | none (already had) | S/runner.ts SDK, profiles.ts, climgmt.ts; protocol codeClaude.ts:21 auto never passed on purpose | S/runner.test.ts, S/profiles.test.ts:42 | Claude native Auto refused by design.
- providers-17 | MISSING | none | searched chrome and CFC in S/runner.ts, S/ccopts.ts, protocol codeClaude.ts and the settings registry: nothing | none | audit marks it cut (extension retired, docs/internal-browser-only.md); no DECISIONS line cuts it and no package lists it.
- providers-18 | PARTIAL | P23 | S/idlecompact.ts:10 compact on return after idle cache expiry; R/tab/compactChip.ts compact chip; /compact Claude only (protocol codeSession.ts:182) | S/idlecompact.test.ts:5 | no "auto-compact after N tokens" threshold range, no Labs background compaction, no Never or before-expiry modes found.
- providers-19 | PARTIAL | none (already had) | s/plugins/codex-cli/rpc.ts app-server, login.ts, models.ts, perm.ts, subagents.ts, query.ts:255 service tier | s/plugins/codex-cli/codex.test.ts (90 cases, e.g. :65) | no Persistent reasoning level, Ultrafast tier or Cyber Access found (searched codex-cli and renderer).
- providers-20 | DECLINED | none | gap file says not applicable: Tabs uses the real Codex CLI sign-in (CodexStatus.auth chatgpt) | n/a | no owner decision line; a T3-specific managed runtime.
- providers-21 | NEEDS_REAL_ACCOUNT | P101 | s/plugins/cursor-engine/ (index.ts, query.ts, worker.mjs, fakesdk.mjs); protocol index.ts:105 comment "unverified against the real SDK" | s/plugins/cursor-engine/cursor.test.ts:958 image, :970 steer, :1006 rewind, :1025 read-only task subagents | fake SDK only; needs a real Cursor login.
- providers-22 | NEEDS_REAL_ACCOUNT | P100 | acp-engine/agents.ts:19,:63 antigravity, sign-in methods; providerupdates/antigravity.ts managed runtime | profiles.test.ts:18; providerupdates/antigravity.test.ts:46,:62 | fake agent only.
- providers-23 | PARTIAL | P99 | acp-engine/agents.ts:14 preset `opencode acp` | acp.test.ts:276 | OpenCode is only an ACP preset: no managed local server, no external Server URL with password, no version detection or variant options.
- providers-24 | NEEDS_REAL_ACCOUNT | P100 | acp-engine/agents.ts:20,:62 Pi with checked launch args | profiles.test.ts:9 | fake agent only.
- providers-25 | NEEDS_REAL_ACCOUNT | P100 | agents.ts:17 Kiro, Supervised or Full access only, agents list | profiles.test.ts:44,:65 | fake agent only.
- providers-26 | NEEDS_REAL_ACCOUNT | P100 | agents.ts:21 Muse Code, Auto mode | profiles.test.ts:44 | fake agent only.
- providers-27 | NEEDS_REAL_ACCOUNT | P100 | profiles.ts:11 fx with backend groups | profiles.test.ts:54 | fake agent only.
- providers-28 | DONE | P23 | R/tab/modelPickerModel.ts:7,:21 legacy fold, favorites, search; r/components/ComposerModel.tsx:87 picker shortcut (Mod+Shift+L because Mod+Shift+M is the mode cycle) | R/tab/modelPickerModel.test.ts:6,:15,:19,:24 | shortcut differs from T3.
- providers-29 | DONE | P23 | modelPrefs favorites, hidden, order | d/test/modelPrefs.test.ts:7,:11 | none
- providers-30 | DONE | P23 | modelPrefs custom ids with display name | d/test/modelPrefs.test.ts:7,:11 | per-model composer options not checked.
- providers-31 | PARTIAL | P23 | R/tab/ModelChip.tsx:85 Speed, :87 Ultrathink; s/plugins/codex-cli/query.ts:255 serviceTier | S/modelswitch.test.ts:30 (effort) | no Ultracode, Persistent or Ultrafast tier found.
- providers-32 | DONE | none (already had) | S/engines.ts, S/startengines.ts, default engine | S/startengines.test.ts:27-120; s/plugins/cutengines.test.ts:51 | note: "parity C10: GET /start-engines..." in the known-failing list is a different test.
- providers-33 | DONE | P23 | S/limitpolicy.ts:14 startModel fallback; R/tab/ModelChip.tsx:101 "Out of usage until..." chip; S/runner.ts pauseUntilReset | S/limitpolicy.test.ts:8 | none
- providers-34 | DONE | P38 | r/components/NewTabCoding.tsx:202,:383 Shift-click models, one session and worktree per model | d/test/SendVariants.test.ts (toggleExtra) | none
- providers-35 | DONE | none (already had) | S/modelswitch.ts | S/modelswitch.test.ts:30,:42 | none
- providers-36 | DONE | none (already had) | S/handoff.ts, R/tab/Handoff.tsx | S/handoff.test.ts:151,:189,:269 | none
- providers-37 | DONE_UNTESTED | P74 | R/tab/mentions.ts:16 model rows in the @ list | none found | untested.
- providers-38 | DONE | none (already had) | S/delegate.ts list_engines, delegate_task; S/outside.ts | S/delegate.test.ts:319; S/handoff.test.ts:269 | none
- providers-39 | DONE | none (already had) | protocol index.ts:293 Ask first / Auto / Act / Skip scale | packages/protocol/src/codeMode.test.ts | not T3's four named modes.
- providers-40 | DONE | none (already had) | S/engines.ts enforcesAsk | s/plugins/acp-engine/acp.test.ts:482; S/delegate.test.ts:237 | none
- providers-41 | DONE | none (already had) | S/prompts.ts, S/perms.ts | S/prompts.test.ts, S/perms.test.ts | none
- providers-42 | DONE | P72 | S/plan.ts subagent labels; codex-cli/subagents.ts; P72-full.md "Codex subagent approvals carry the spawn call" | S/plan.test.ts:190,:202,:210 | none
- providers-43 | DECLINED | none | gap file: not applicable, T3-tool specific | n/a | no owner decision line.
- providers-44 | NO_PACKAGE_BY_DESIGN | none | PARITY-BACKLOG-2.md section 0 (line 12) and DECISIONS.md: hooks are off | n/a | n/a
- providers-45 | DONE | none (already had) | R/tab/QuestionCard.tsx, S/elicit.ts | S/plan.test.ts:127,:140,:157 | none
- providers-46 | DECLINED | none | gap file: not applicable, enterprise MDM | n/a | no owner decision line.
- providers-47 | DONE | none (already had) | S/delegate.ts owner card, outside.ts scopes | S/delegate.test.ts:237,:201 | none
- providers-48 | DONE | none (already had) | S/plan.ts, R/tab/PlanCard.tsx | S/plan.test.ts:49,:60,:69 | none
- providers-49 | DONE | none (already had) | S/delegate.ts delegate_task, task_status, task_send, task_cancel | S/delegate.test.ts:105-299 | none
- providers-50 | DONE | P104 | R/tab/SubagentTab.tsx, subagentRef.ts, subagentModel.ts; codex-cli/subagents.ts | d/test/subagentTab.test.ts:8,:13; d/test/subagentModel.test.ts:8,:16 | none
- providers-51 | DONE | P104 | R/tab/SubagentTab.tsx, AgentsRunning.tsx | d/test/subagentTab.test.ts:8,:13 | none
- providers-52 | DONE | P24 | r/pages/Usage.tsx:208 cache hit rate; s/plugins/usage/range.ts folds | s/plugins/usage/range.test.ts:25,:58,:65 | covers Tabs's own ledger, not other CLIs' transcripts (providers-53 is not applicable).
- providers-53 | DECLINED | none | gap file: not applicable, Tabs reads no other agent's history | n/a | no owner decision line.
- providers-54 | DONE | P24 | usage price overrides, aliases, filter | s/plugins/usage/range.test.ts:65,:85 | none
- providers-55 | PARTIAL | P24 | s/plugins/usage/limits.ts:15 pool, cliLimits.ts, PlanBars for Claude and Codex | s/plugins/usage/limits.test.ts:6,:15 | no pace marker found (searched pace in pages, plugins/usage, protocol).
- providers-56 | NEEDS_REAL_ACCOUNT | P116 | s/plugins/usage/credits.ts:72 consumeClaudeCredit; codex-cli/credits.ts:32 | s/plugins/usage/quota.test.ts:87,:109,:123; s/plugins/codex-cli/credits.test.ts:11 (fake app-server) | real banked credits needed.
- providers-57 | DONE | P24 | r/plugins/usage/slash.ts:8 /usage-limits; R/tab/CcDetails.tsx CcUsage, ContextDial | d/test/usageLimitsText.test.ts:6 | none
- providers-58 | DONE | P23 | S/runner.ts:163 snooze, pauseUntilReset; S/limitpolicy.ts retry backoff; R/tab/model.ts:81 | S/limitpolicy.test.ts:5 "refused resumes back off 2, 5, 15 minutes" | settings defaults for resume or snooze not confirmed.
- providers-59 | NEEDS_REAL_ACCOUNT | P116 | s/plugins/usage/sources.ts:25-28 kind cliproxy, read at most every 5 minutes | s/plugins/usage/quota.test.ts:72 fake hub | a real CLIProxyAPI hub proves it.
- providers-60 | DONE | P116 | sources.ts kind http, bearer sealed at rest | s/plugins/usage/quota.test.ts:14,:20,:41 | user-hosted endpoint, fully fakeable.
- providers-61 | DONE_UNTESTED | P64 | packages/daemon/src/tabs/main.ts:20 `tabs usage limits|tokens|cost`; GET /api/usage | none found | untested.
- providers-62 | DONE | none (already had) | s/providers/background.ts, S/autotitle.ts | s/providers/background.test.ts:11,:17; S/autotitle.test.ts | none
- providers-63 | DECLINED | none | DECISIONS.md:190 "The 2026-11-28 cut of pasted API-key providers (PR #1263) stands." | n/a | n/a
- providers-64 | DONE | P43 | protocol skillPicker.ts `$` search; commands.ts | packages/protocol/src/skillPicker.test.ts:7,:14,:19; S/commands.test.ts | none
- providers-65 | PARTIAL | P27 | R/ClaudeSetupCard.tsx:403 mcpLogin; S/climgmt.ts | S/parity.test.ts:410 "A28 POST /cli/mcp/:name/login returns the sign-in link" | Claude only; nothing for Codex MCP servers found.
- providers-66 | PARTIAL | none (already had) | S/import.ts, S/nativesessions.ts for Claude Code and Codex | S/import.test.ts:41,:95,:385 | no Pi history scan (searched .pi and pi in importscan.ts and nativesessions.ts).
- providers-67 | DONE | none (already had) | S/phase.ts, runner.ts s.step | S/phase.test.ts:9,:18,:24 | none
