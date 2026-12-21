# t3-git-providers check (build 68a506a21), independent checker

Paths: S/ = packages/server/src/plugins/claude-code, s/ = packages/server/src/plugins, r/ = packages/desktop/src/renderer/src/plugins, d/test = packages/desktop/src/test.
Summary: 52 rows checked. Agree on 36. Disagree on 16: git-review-09, 27, 34, 47, 53, 62; providers-18, 30, 32, 35, 36, 38, 45, 50, 51, 62.

## git-review
- git-review-02: agree DONE. S/checkpoint.ts diffTurns (turn ranges, -w, brought marker); S/checkpoint.test.ts:403.
- git-review-09: DISAGREE, DONE_UNTESTED. r/claude-code/tab/CodeDiff.tsx has dragTree resize, expand/collapse, hideTests pref; d/test/diffModel.test.ts:25,:34 test only buildTree and isTestFile.
- git-review-14: agree DONE. proactivePanels setting (store.ts:68), SessionAutoOpen.tsx, ProactiveAgents.tsx; SessionAutoOpen.test.ts pickProactive (subagent path untested).
- git-review-27: DISAGREE, DONE_UNTESTED. Staged progress, polled route, cancel route and NewTabCoding ncs-setup-cancel exist; wtlifecycle.test.ts:65,:75 check viewOf on a fake run, not the real cancel/rollback path.
- git-review-34: DISAGREE, DONE_UNTESTED. S/multirepo.ts, taskfolder.ts, routes.multirepo.ts; multirepo.test.ts covers discovery/selection/task folder only. Add-repo-to-running-session, default cap 8 and per-repo git actions untested.
- git-review-35: agree DONE. S/wtlayout.ts hash-approved layout commands; wtlayout.test.ts covers approval, change re-ask, create, rollback, remove.
- git-review-37: agree DONE. d/test/pulls.test.ts and s/pulls tests.
- git-review-38: agree DONE. Saved views in localStorage; loadViews and DEFAULT_FILTERS tested.
- git-review-39: agree DONE. PullsTab row actions; actionCalls and gh allowlist tested (Shift-drag UI glue untested).
- git-review-40: agree DONE. PrDetail pickers, comment filters; detailOf and kindOf tested.
- git-review-41: agree DONE. Timeline order, stale and dismissed marks; detailOf order tested.
- git-review-43: agree DONE. Drafts, headMoved, quickApprove; reviewMutation tests.
- git-review-46: agree DONE. s/pulls credits.ts removeAgentCredits default off; credits.test.ts.
- git-review-47: DISAGREE, DONE_UNTESTED. S/prcheckout.ts preparePr handles URL, #n, gh command, fork remote; prcheckout.test.ts covers same-repo and name fallback only. Fork path untested.
- git-review-53: DISAGREE, PARTIAL. ci_logs/ci_rerun and forge.ci exist, but ci() has no check-name parameter (cannot read one named check); S/prwatch.test.ts:28,:47 test only tailOf and the gh allowlist.
- git-review-54: agree DONE. stack.ts; stack.test.ts covers stackOf, mergeScope, cascadeRebase, allowlist.
- git-review-56: agree DONE. artifactsOf tested; sandboxed iframe Source/Preview.
- git-review-61: agree DONE. All 8 trackers wired; tests cover github, gitlab, forgejo, jira, linear (azure, gitcafe, tanstack lists untested).
- git-review-62: DISAGREE, DONE_UNTESTED. Detail, edit, transitions, reactions, JSM audience exist (jira.ts:109); no test posts a comment, assigns, or covers JSM audience.

## providers
- providers-07: agree DONE. SettingsCliUpdates, providerupdates.test.ts (updatePlan, updateAll, autoUpdate).
- providers-08: agree DONE. Manifest refresh and advisory levels tested; note model picker is not gated by updateRequired.
- providers-11: agree DONE. acp.test.ts:284,:371 (argv split without shell, relative path refused).
- providers-15: agree DONE. gateCalls feeds canUseTool; isMutating tested; allow_always never picked.
- providers-18: DISAGREE, PARTIAL. Idle compaction modes, auto-compact threshold and Compact chip exist; missing: Labs "Background compaction" and per-instance override. idlecompact.test.ts is pure logic.
- providers-29: agree DONE. arrangeModels and moveId tested (modelPrefs.test.ts); picker only, no separate Settings page.
- providers-30: DISAGREE, PARTIAL. Missing per-model composer options and renaming a built-in model (arrangeModels skips an existing id); custom "id | name" exists.
- providers-32: DISAGREE, PARTIAL. Last-used model per engine, last engine, project default model (Claude Code only) exist (NewTabCoding.tsx:296-312); no global default model for new threads; cited startengines.test.ts does not test model selection.
- providers-35: DISAGREE, PARTIAL. modelswitch.ts handles Claude (now) and Codex (next turn) only; other engines get a 409; no model-switch note found in the timeline; Codex path untested.
- providers-36: DISAGREE, PARTIAL. Handoff digest deterministic and budgeted (handoff.ts, handoff.test.ts); no tool to read the omitted history.
- providers-37: agree DONE. d/test/mentions.test.ts:59-60 covers Models group (codeRows, keptModels); the earlier "no test" note was wrong.
- providers-38: DISAGREE, PARTIAL. delegate_task and list_engines take engine/model/effort, but no `tabs thread start/configure --provider/--model/--option` CLI (packages/protocol/src/clishim.ts is only a launcher); runtime modes not listed.
- providers-40: agree DONE. enforcesAsk/decides drive the UI wording; S/delegate.test.ts:237 (rule 4); ACP Supervised fallback tests.
- providers-41: agree DONE. S/prompts.test.ts and perms.test.ts cover cards, Always-for-session, deny, abort, halt.
- providers-42: agree DONE. S/plan.ts subagentLabel/trackSub; S/plan.test.ts subagent tests (card heading carries the subagent name; transcript note).
- providers-45: DISAGREE, PARTIAL. QuestionCard.tsx has header, multi-select, "Other" custom answer, per-answer file attach, dismiss; plan.test.ts covers the Bot never answering, free text, dismiss, stale id. Missing: option descriptions (CodeQuestionCard options carry id and label only, codeSession.ts:27); attachments untested.
- providers-47: agree DONE. S/delegate.test.ts:105 (child never broader than parent), :150; outside scopes in outside.ts/outside.test.ts.
- providers-48: agree DONE. ExitPlanMode accept/edit/reject tests, S/plan.test.ts:49-75 and :120.
- providers-49: agree DONE. S/delegate.test.ts: task tools, worktree from parent commit (:105), cap (:251), parent stop stops children (:459).
- providers-50: DISAGREE, DONE_UNTESTED. SubagentTab.tsx, subagentRef.ts read-only tab exist; d/test/subagentTab.test.ts covers only subRef/parseSubRef/findAgent, not the tab render.
- providers-51: DISAGREE, DONE_UNTESTED. AgentsRunning.tsx list, WorkRows.tsx:211-223 (Cmd-click and middle-click to main view), Settings.tsx:334 subagentClick setting exist; no test covers the click routing.
- providers-54: agree DONE. s/usage/range.test.ts:65,:85 (priceOverrides, aliases, filter, retention).
- providers-60: agree DONE. s/usage/quota.test.ts HTTP source on a fake server (bearer, sealed, off by default, stale reading).
- providers-62: DISAGREE, PARTIAL. Global writerModel and reviewModel (WorktreeSettings.tsx:134-137) and the Background model (titles) exist; no per-project writer/review model override (projectDefaults.ts has none); writer/review model use untested.
- providers-64: agree DONE. packages/protocol/src/skillPicker.test.ts (dollar search, ranking, $name to /name for Claude), S/commands.ts.
- providers-67: agree DONE. S/phase.ts phaseOf pure function of signals; S/phase.test.ts.
