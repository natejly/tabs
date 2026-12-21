# Fix design: git-providers (PR pages, forges, git, worktrees, checkpoints, engines, providers, MCP)

Designer: git-providers group. Read against build commit bf76608f6, from git objects only (nothing run, nothing checked out). Inputs: DECISIONS.md, merged-rows-3.json (rows `git-review-*` and `providers-*`), t3-drift-final.json (the 35 keys given), the t3 gaps and inventory files, the check reports in parity/verify-1220 (plus pass2 and pass3), inflight-files.json, PACKAGES-R1.md, the design files of the not-started packages.

Conventions used below.
- Paths: S = packages/server/src/plugins, R = packages/desktop/src/renderer/src, D = packages/desktop/src, P = packages/protocol/src, CC = S/claude-code, RCC = R/plugins/claude-code.
- A "(new)" file does not exist at bf76608f6. Every other path was checked with git ls-tree.
- "Fails on bf76608f6" means the test is written so that it fails against the code at that commit and passes after the package.
- Fix packages are PGR-1 to PGR-18, test packages PGR-T1 to PGR-T5. Where two packages touch the same file the section says which goes first (these orders are inside this group and are not in `waitsFor`, which lists only in-flight and not-started packages of PACKAGES-R1.md and the design files).
- Repo rules apply to every package: plugins first, no feature code in loop.ts, http.ts, db.ts, prompt.ts, snapshot.ts, shortcuts only in appChords.ts (or the coding tab's own keys.ts), selects for known option sets, the words "Dev mode", new strings through t(). Forge, vendor and account-gated work is built against fakes, off by default, labelled "unverified" (DECISIONS owner answer 3). Nothing here signs in for the owner, reads credential files, or runs a real CLI.
- Counts: 18 fix packages, 5 test packages. Rows covered: 30 PARTIAL or MISSING, 1 DONE_RED, 37 DONE_UNTESTED, 12 NEEDS_REAL_ACCOUNT (ownerQA). All 35 drift keys are placed.

Findings from the code look that change a row's status, for the main session:
- providers-65 is not "Claude only". The Codex half exists (S/code-mcp/agentsignin.ts:44-56, R/plugins/code-mcp/ToolsPage.tsx:152-181). Only the in-session notice is missing. See alreadyFixed and PGR-18.
- git-review-27 is "DONE_UNTESTED" and the code agrees: NewTabCoding.tsx polls a setup view and can cancel it (setupId, around :293-299). The test package covers it.
- providers-04 (DONE_RED) is owned by in-flight BG-SV1: its names file lists the three "13. status" cases (baseline/build-68a506a21/bg-sv1.names lines 2-4) and its files include claude-plan/status.test.ts.
- New files for new protocol fields (P/modelOptions.ts) are used on purpose, so no package edits P/index.ts (ten in-flight branches hold it).

---

### PGR-1: Worktree and checkout safety (realpath shared check, cleanup re-check, PR start ref, tag-safe base, setup after recreate, async repo discovery)

Drift keys: server-a:65285474f4 dbc079265d 7e7d9b63b8 ; server-b:6d59d14f04 ; server-a:e4e81c31c1 ; server-b:986a2d46db ; server-b:63468145ee ; server-b:57b87a87d8 ; server-a:3261011ea2.
Rows: none.

Confirmed at bf76608f6:
- CC/finish.ts:21-22 `sharedWorktree` compares `o.cwd === s.cwd` with no realpath. It is used by CC/pull.ts (assertCanMove), CC/routes.details.ts:70 and cleanupWorktree (finish.ts:34).
- finish.ts:25-47 checks `sharedWorktree` once, then awaits `gather` and the settle scripts, then removes the folder and prunes the checkpoints with no second check.
- CC/prcheckout.ts:41-42 uses the short name `origin/<head>` or `<owner>/<head>` as startRef, so a local branch or tag of that name can win.
- CC/git.ts:286-296 `resolveBase` runs `rev-parse --verify <name>` when there is no origin, so a tag of the same name as the branch wins.
- CC/wtsafe.ts:33-52 `recreateWorktree` (called from `ensureFolder`) never queues the project's setup (setup runs only at create, runner.ts:1776 and wtsetup.ts:74).
- CC/multirepo.ts:38-57 `discoverInside` reads folders with synchronous readdir and stat.

Build:
1. Shared-worktree test by realpath, and by containment: two sessions share a checkout when their real paths are equal, or one real path is inside the other's checkout root. Fall back to the plain string when a path cannot be resolved. (65285474f4 dbc079265d 7e7d9b63b8, 6d59d14f04.)
2. Branch switch and pull refuse when another live session works in a subfolder or a symlink of the checkout (6d59d14f04), with the same message as today.
3. cleanupWorktree re-checks shared and live state just before `removeWorktree` and before `prune`, and keeps the folder and checkpoints (`worktreeKept`, with the reason) when the re-check fails (e4e81c31c1). Removal stays never-forced.
4. PR checkout starts from the fetched remote ref (`refs/remotes/<remote>/<head>`) or the fetched sha, never the short name (986a2d46db).
5. `resolveBase` qualifies the name as `refs/heads/<name>` when that branch exists, and `addWorktree`'s `-b` start point follows (63468145ee).
6. After a successful recreate, `ensureFolder` queues the project's setup actions through the same path create uses (57b87a87d8).
7. `discoverInside` becomes async with `fs.promises` and a permit pool of 4, so a macOS protected folder cannot block the event loop (3261011ea2). The callers (routes.multirepo.ts, runner) await it.

Files: CC/finish.ts, CC/pull.ts, CC/prcheckout.ts, CC/git.ts, CC/wtsafe.ts, CC/wtsetup.ts, CC/multirepo.ts, CC/routes.multirepo.ts, and the tests CC/finishflow.test.ts, CC/prcheckout.test.ts, CC/pull.test.ts, CC/multirepo.test.ts, CC/wtlifecycle.test.ts, CC/git.test.ts.

Tests (each fails on bf76608f6):
- finishflow: two sessions whose cwd differ only by a symlink are "shared"; a session in `repo/sub` makes `repo` shared; cleanup keeps the folder when a second session appears between `gather` and removal (fake `gather` that adds the session).
- pull.test: a branch switch is refused with a session in a subfolder, and with a symlinked path.
- prcheckout.test: a local branch and a tag both named like the PR head, startRef resolves to the fetched commit.
- git.test: no origin, a tag and a branch of one name, the worktree starts from the branch tip.
- wtlifecycle.test: recreating a missing worktree queues setup once (fake setup runner).
- multirepo.test: discoverInside with an injected slow readdir does not block a timer tick (event-loop probe) and returns the same list as before.

Blocking in review: any forced remove; a realpath failure that throws; a change that makes one session's own folder look shared with itself; feature code in a core file.
waitsFor: QF-H (changes git.ts and git.test.ts).
Order inside the group: first of the git.ts packages (then PGR-2, then PGR-3).

---

### PGR-2: Branch picker (search, paging, recency), Git actions row (Open PR follow-up, Initialize Git), detached HEAD, safe fsmonitor

Rows: git-review-19, git-review-22.
Drift keys: server-b:6ef04dc1ec ; mobile:2408ae32fc ; server-b:9a08a3d00b.

Confirmed at bf76608f6:
- git-review-19: CommitSheet reports `onDone(text, ok, prUrl)` (CommitSheet.tsx:17,67) but Details.tsx:326 ignores `prUrl`. Phase, hook, elapsed time and Stop already exist (not rebuilt).
- git-review-22: `initProject(ctx, repoId)` (CC/addproject.ts:76) works on a repo id from the New-tab menu only. `routes.details.ts` returns early for a folder that is not a git folder ("no version control section"), so a session in a plain folder has no action.
- 6ef04dc1ec: GET /branches (routes.details.ts:56-61) returns alphabetical `for-each-ref` output cut at 200 locals and 200 remotes, no query, no paging; locals past 200 reappear in the remote list.
- 2408ae32fc: runner.ts:640 keeps `...s.result` (old branch) when `rev-parse` says HEAD; routes.details.ts:40 returns the literal `HEAD`; RowLines.tsx:19,43 print the recorded branch.
- 9a08a3d00b: git.ts:91,110 and routes.git.ts:63 force `core.fsmonitor=false` with no fast path.

Build:
1. Branch picker (T3 Branch Picker): `GET /branches?q=&offset=&limit=` sorts by last commit date, current first, locals before remotes, `q` filters, paging by offset; local and remote lists are tested against the uncut list. Details.tsx's menu becomes a searchable list with "Load more" and a "Copy branch name" action. Create-branch and check-out-PR-by-number already exist (routes.details.ts, checkout-pr).
2. Detached HEAD: `/details` returns `{ detached: true, sha }`; runner.ts clears the recorded branch (does not keep the old one) when HEAD is detached; rows, Details and the card show "Detached HEAD (abc1234)".
3. git-review-19: after a successful commit, push and open, the result note carries an "Open pull request" button (opens the URL through the existing external-open helper, in the app browser tab as other PR links do).
4. git-review-22: `POST /sessions/:id/git/init` (owner only). It runs `git init` in the session folder only when the folder is not inside a repository, records the repo (like `initProject`), refreshes the session's vcs state. Details.tsx shows "Initialize Git" where the version-control section is missing. Refuses a folder inside another repo with a plain reason (the nested-parent refusal itself is tested in PGR-T3).
5. fsmonitor (low): allow only the built-in boolean monitor (`core.fsmonitor=true`) on git 2.37 or newer, when the repo has no gitlinks, for read-only status calls; every other path keeps `false`. Never a hook-path value.

Files: CC/routes.details.ts, CC/routes.git.ts, CC/routes.addproject.ts, CC/addproject.ts, CC/runner.ts, CC/git.ts, RCC/tab/Details.tsx, RCC/tab/CommitSheet.tsx, RCC/sessions/RowLines.tsx, RCC/api.ts, tests CC/routes.git.test.ts, CC/addproject.test.ts, a new CC/branches.test.ts, and an R test for Details' note.

Tests (each fails on bf76608f6):
- branches.test: 500 local branches, `q=feat` and offset 200 return the right slice; a local past 200 is not in `remote`; current first; recency order.
- details route: detached HEAD returns `detached` and the session record's branch is cleared.
- init route: plain folder becomes a repo; a folder inside a repo is refused; a non-owner is refused.
- Details note: `onDone` with a PR URL renders the Open button (renderer logic test).
- git.test: fsmonitor argument is `true` only on git >= 2.37 and without gitlinks, otherwise `false`.

Blocking in review: `core.fsmonitor` set to anything but the two booleans; init allowed outside the owner; the branch list calling `git` without the existing allowlist shapes.
waitsFor: QF-H (git.ts, routes.git.ts, addproject.ts, runner.ts), QF-M (RCC/api.ts).
Order inside the group: after PGR-1.

---

### PGR-3: Diff view scope memory and per-file retry, submodule rows, Review guide view and PR-thread input

Rows: git-review-01, git-review-04, git-review-55.
Drift keys: server-b:b4e17566f9 ; server-b:a0138b02ba.

Confirmed at bf76608f6:
- git-review-01: `const [mode, setMode] = useState<Mode>('branch')` (CodeDiff.tsx:362). The scope picked is lost on reopening; Uncommitted exists.
- git-review-04: `f.error` only prints text (CodeDiff.tsx:102); the only retry is the whole view (:250).
- git-review-55: reviewApi exists and is unused (RCC/tab/viewApi.ts:93); routes.review.ts and reviewguide.ts exist; a Settings row (WorktreeSettings.tsx:137, registry `coding.review-guide`) points at a button that is gone. The owner's cut of the Review button (#1398) is overridden by "Match T3 fully" (DECISIONS owner answer 2: the coding tab reduced to Diff and Files).
- b4e17566f9: checkpoint.ts:235 has a NESTED note saying submodule changes are not covered; git.ts:60 diff args lack `--ignore-submodules=none`.
- a0138b02ba: reviewguide.ts:12-14 builds the narrative from git facts and a capped diff only.

Build:
1. Remember the last scope per session (localStorage key by session id, using the existing `useRemembered` helper at CodeDiff.tsx:35-39; the Settings default still seeds a session with no memory).
2. Per-file retry: a file whose read failed shows a "Retry" button that calls `codeApi.diff(id, { scope, file })` for that file only and replaces just that entry.
3. Review guide view (T3's Guide tab): `RCC/tab/ReviewGuide.tsx` (new) registered in tab/views.tsx and opened from a "Guide" button in the Diff header, shown only when the setting `coding.review-guide` is on (off by default, as in T3). It shows the guide's ordered tour with "Look closely" spots first and mechanical changes grouped last; "Write guide" is the only model call (reviewApi.write); the guide is marked stale when the head moved since it was written, with a "Rewrite" button; the view is restored on reopening. The Settings row's description names the button.
4. Submodules: review and commit diffs pass `--ignore-submodules=none`; CodeDiff renders a gitlink change as a text row "submodule <path>: <old sha7> to <new sha7>". The NESTED note in checkpoint.ts is updated to say which cases remain.
5. Guide input: when the session has a linked PR, resolved and outdated review threads (path or overview text) go to the narrative as an extra, capped, scrubbed block (reviewguide.ts and scrub.ts).

Files: RCC/CodeDiff.tsx, RCC/diffModel.ts, RCC/tab/views.tsx, RCC/tab/viewApi.ts, RCC/tab/ReviewGuide.tsx (new), CC/routes.review.ts, CC/reviewguide.ts, CC/git.ts, CC/checkpoint.ts, tests CC/reviewguide.test.ts, CC/checkpoint.test.ts, CC/git.test.ts, D/test/diffModel.test.ts, a new D/test/ReviewGuide.test.ts.

Tests (each fails on bf76608f6):
- diffModel: scope memory helper returns the stored scope for a session id and the default for another.
- a CodeDiff logic test (or component test): a failed file renders Retry and a retry replaces only that file.
- reviewguide.test: PR threads enter the prompt scrubbed and capped; no threads, no block.
- git/checkpoint test: a submodule pointer update appears in a single-commit diff as a gitlink row.
- views test: the Guide button is absent with the setting off, and present with it on.

Blocking in review: the guide writing without an owner press; a guide call that sends unscrubbed diff text; the Diff view changing its look with the setting off.
waitsFor: QF-H (checkpoint.ts, git.ts, their tests), NM-F1 and NM-J1 (not started; both plan to edit CodeDiff.tsx).
Order inside the group: after PGR-2 (git.ts). PGR-T1 runs after this package.

---

### PGR-4: PR page: merge, close, reopen, draft and auto-merge on GitLab, Azure DevOps and Forgejo; mergeability and allowed methods; fast-forward; Forgejo reviewers

Rows: git-review-45.
Drift keys: mobile:cec986fd79 ; providers-forge:a824de05e4.

Confirmed at bf76608f6:
- Actions are GitHub only (S/pulls/pulls.ts header; rows from GitLab, Azure DevOps and Forgejo carry `host` and are "listed, opened in the browser, not acted on").
- `Method = 'merge' | 'squash' | 'rebase'` (pulls.ts:13): no fast-forward.
- PrDetail.tsx:16 lists all three methods always; Merge and Auto-merge are disabled by `busy || d.draft` only (PrDetail.tsx:158-160), not by conflicts, failing checks or missing reviews, although `d.mergeState` and `mergeable` are already read.
- S/pulls/hosts.ts:43 gives Forgejo rows `reviewers: []` and :96 uses `tea` lists with no reviewers, so the Review group never fills for Forgejo.

Build (the row's sub-items):
1. Mergeability: the server returns `allowedMethods` and `autoMergeAllowed` (GitHub: repository merge settings through gh; other hosts per host) and `blockers[]` (conflicts, behind, failing or pending required checks, missing review, draft, merge queue). PrDetail hides methods the host does not allow, disables Merge and Auto-merge with the reason shown, and still lets the owner confirm a risky merge through the existing `mergeRisk` text. (cec986fd79)
2. GitLab actions through glab: merge (squash option, remove source branch), merge when pipeline succeeds (auto-merge), close, reopen, draft and ready, update branch (rebase). Fast-forward comes from the project setting.
3. Azure DevOps through az repos pr: complete with a strategy (squash, rebase, no fast-forward, rebase merge), set auto-complete, abandon, reactivate, draft and ready.
4. Forgejo through tea and the Forgejo REST client in S/pulls/hosts.ts: merge styles (merge, rebase, rebase-merge, squash, fast-forward-only), merge when checks succeed, close, reopen. Review requests read from REST `requested_reviewers`, tolerating null entries, to fill the Review group. (a824de05e4)
5. Method type gains `fast-forward`, offered only where the host reports it. Per-repo override and default setting keep working.
6. Every host action is an owner press with the same confirm text, never reachable from an agent tool.

Files: S/pulls/pulls.ts, S/pulls/hosts.ts, S/pulls/glab.ts, S/pulls/routes.ts, S/pulls/ghrun.ts, tests S/pulls/pulls.test.ts and a new S/pulls/hostactions.test.ts, R/plugins/pulls/PrDetail.tsx, R/plugins/pulls/api.ts, R/plugins/pulls/model.ts, an R test for the control state.

Tests (each fails on bf76608f6):
- pulls.test: the action-call table for each host with fake gh, glab, az and tea (argument lists asserted, `--match-head-commit` kept for GitHub merges); `approve-workflows` added to the loop at pulls.test.ts:26 that now omits it.
- detail control state: a conflicting PR disables Merge with a reason; a repository that forbids merge commits hides that method; auto-merge hidden where not allowed.
- hosts.test: a Forgejo pull list with `requested_reviewers: null` and a null entry fills the Review group without throwing.
- Forgejo fast-forward-only and GitLab merge-when-pipeline-succeeds produce the right calls.

Blocking in review: a host action without a press and confirm; any merge on a non-matching head; labels that hide "unverified" for GitLab, Azure DevOps and Forgejo (DECISIONS owner answer 3).
waitsFor: QF-H (PrDetail.tsx, ghrun.ts, pulls.ts, pulls.test.ts, routes.ts), BG-DD (PrDetail.tsx).
Order inside the group: before PGR-5 (PrDetail.tsx). If one round is too large, split after item 1: PGR-4a (items 1, 4, 5 for GitHub and Forgejo), PGR-4b (GitLab and Azure DevOps).

---

### PGR-5: PR page: reaction rollback and author:@handle search

PLAN.md split (item B): this package keeps sub-items 1 and 2 below (reactions, author search; files PrDetail.tsx, model.ts, PullsTab.tsx; waits PGR-4). Sub-item 3 (ci_logs by check name on every forge) and sub-item 4 (the PR Guide tab) moved to PGR-19. Ignore the forge files and review.ts in the file list below; they belong to PGR-19.

Rows: git-review-53 ; git-review-55 (the PR page Guide tab).
Drift keys: mobile:dea9d7332e ; shared:ce7aee4b82.

Confirmed at bf76608f6:
- PrDetail.tsx `Reactions` adds `extra` counts on top of the server count and never clears them (double count after a reload); a failed react only toasts, with no rollback.
- R/plugins/pulls/model.ts:30 `author` compares `r.author.toLowerCase() === v`, so `author:@octocat` and `author:me` match nothing.
- git-review-53: `ci()` in CC/prtools.ts:288 has no check-name parameter; every forge's `ci.logs` reads failing logs only (the `ci_logs` and `ci_rerun` actions and tail limits exist and are not rebuilt).

Build:
1. Reactions: keep the optimistic count only until the list for that item changes (drop the overlay when the server list changes); on failure roll back the chip and the count and toast the reason. (dea9d7332e)
2. PR search: `author:@name` strips the `@`; `author:me` resolves to the viewer login (`PrLists.me`); same for `review-requested:` and `involves:` if present in the query grammar. (ce7aee4b82)
3. `ci_logs` accepts `check` (one named check or job); the forge ci interface in forge/types.ts gets an optional `check` argument and the seven forges' `ci.logs` use it (gh by check name, glab by job name, az by build task, tea/Forgejo by job, Bitbucket by step, TanStack and Origin by job). `ci_rerun` is unchanged.
4. PR page Guide tab (T3 PullRequestGuideTab): a "Guide" view in PrDetail (shown only when `coding.review-guide` is on) that sends the PR's `gh pr diff` text (scrubbed, capped) to the review-guide writer and renders the same tour component PGR-3 builds. "Write guide" is the only model call; it is an owner press.

Files: R/plugins/pulls/PrDetail.tsx, R/plugins/pulls/model.ts, R/plugins/pulls/PullsTab.tsx, CC/prtools.ts, CC/prwatch.ts, CC/forge/types.ts, CC/forge/azureapi.ts, CC/forge/bitbucket.ts, CC/forge/forgejoapi.ts, CC/forge/gitcafe.ts, CC/forge/gitlab.ts, CC/forge/origin.ts, CC/forge/tanstack.ts, CC/forge/github.ts if gh's ci lives there, S/pulls/review.ts (guide input), tests CC/prwatch.test.ts, a new R pulls model test, a new D/test/PrReactions.test.ts.

Tests (each fails on bf76608f6):
- model test: `author:@octocat` and `author:me` match the right rows.
- Reactions logic: a stale overlay is dropped on a new server list; a failed react rolls back.
- prwatch.test: `ci_logs` with `check` returns that check's tail only, per forge with fake CLIs; an unknown name gives a plain error listing the check names.
- Guide tab: hidden with the setting off; one model call per press.

Blocking in review: the guide sending an unscrubbed diff; a forge ci change that widens the command allowlist; a model call without a press.
waitsFor: QF-H (PrDetail.tsx, PullsTab.tsx, prtools.ts), BG-DD (PrDetail.tsx, PullsTab.tsx), GP-1 and GP-5 (PullsTab.tsx), GP-3 (its design edits prtools.ts).
Order inside the group: after PGR-4 (PrDetail.tsx) and after PGR-3 (guide tour component).

---

### PGR-6: Issues plugin: GitLab newest comments, Jira structured descriptions, Linear reactions, account add/remove race

Drift keys: providers-forge:82f3d8f9c2 ; providers-forge:7fdaf2604f ; providers-forge:66899b9720 ; server-a:776ba4e3bf.
Rows: none (git-review-62, 64, 65 are in PGR-T4).

Confirmed at bf76608f6:
- S/issues/gitlab.ts:64 reads `notes?per_page=100&sort=asc` once (allowlist at :13), so an issue with over 100 notes misses the newest comments.
- S/issues/jira.ts:12-28 flattens ADF to text and :95 writes `textAdf` paragraphs back, so any description edit destroys tables and structure.
- S/issues/linear.ts:6 has no reactions in `caps` (Forgejo has, forgejo.ts:46).
- S/issues/service.ts:58-68 `addAccount` awaits a secret deref and a viewer probe, then writes `{...c, accounts: [...]}` from a stale `c`, undoing a `removeAccount` (:72) made during the probe, and the removed account returns.

Build:
1. GitLab: read newest first (`sort=desc`, only comments), reverse for display, page back on demand (`page=` argument); widen the allowlist regexes for `page` and `sort=(asc|desc)` only.
2. Jira: record whether the loaded description had non-text ADF nodes (table, panel, media, mention, layout). Send a description PUT only when the body text changed, and refuse (409, plain reason) to overwrite a structured description; comments and other fields are unaffected.
3. Linear: reactions read, add and remove (GraphQL reactionCreate and reactionDelete); a failed removal is reported, not swallowed; `caps.reactions` true.
4. `addAccount`: serialise config writes per plugin (one in-flight write queue) and re-read the config after the probe before writing, so a removal during the probe wins and the sealed token is dropped.

Files: S/issues/gitlab.ts, S/issues/jira.ts, S/issues/linear.ts, S/issues/service.ts, S/issues/types.ts, S/issues/issues.test.ts.

Tests (each fails on bf76608f6):
- fake glab with 150 notes: the newest 100 are shown, older ones come on request, system notes still become events.
- Jira: an issue whose description has a table: a title edit does not send the description; a description edit is refused; a plain description edit works.
- Linear: reaction add, remove, failed remove reports.
- service: `addAccount` with a slow probe and a `removeAccount` between: the account stays removed.

Blocking in review: Jira writing a flattened description; an allowlist regex wider than the two additions; the token left in the store after a removal.
waitsFor: none (no in-flight branch holds these files; GP-4 and GP-5 change only the issues tab and index, not these files).

---

### PGR-7: Forge URLs, Azure clone fallback, PR template search, Origin token cache

Drift keys: providers-forge:b758532882, 1affce7817 ; shared:19ef31b777 270ed1df96 ; providers-forge:e8238f9fd6 ; providers-forge:3169fb78fd.
Rows: none.

Confirmed at bf76608f6:
- CC/addproject.ts:19-24 `cloneUrl` passes any https URL as given, so a TanStack Source or Cursor Origin tree, pull or commit page URL fails `git clone`; forge/tanstack.ts:11 only drops `@` for remotes.
- CC/clonejobs.ts:47-51 `fallbackUrl` maps any ssh URL to `https://<host>/<owner>/<repo>.git`, so `git@ssh.dev.azure.com:v3/org/proj/repo` becomes the invalid `https://ssh.dev.azure.com/v3/org/proj/repo.git`; it only runs after an auth failure.
- CC/prtext.ts:10-16 returns the first template file that exists even when it is empty after trim, hiding later real templates.
- S/sourcecontrol/tokens.ts:87,101-103 caches the Origin CLI token for 5 minutes; `forgetOrigin` (tokens.ts:107) has no caller; gateway.ts:59 throws on 401 and keeps the cache.

Build:
1. `cloneUrl` maps a TanStack Source or Cursor Origin web page URL (tree, pull, commit, blob) to the repository's clone URL, with a per-forge page-path table in forge/tanstack.ts and forge/origin.ts. Other hosts are untouched.
2. Azure DevOps both-way mapping in `fallbackUrl`: `ssh.dev.azure.com:v3/<org>/<proj>/<repo>` and `vs-ssh.visualstudio.com:v3/...` to `https://dev.azure.com/<org>/<proj>/_git/<repo>`, `<org>.visualstudio.com` too, and back; a remote with no project (project equals repo) and a trailing slash are tolerated.
3. `prTemplate` continues to the next candidate when the trimmed file is empty.
4. Origin token: gateway calls `forgetOrigin()` on a 401 and when the Origin login changes; cache writes carry a generation number so a stale read finishing after a reset is ignored.

Files: CC/addproject.ts, CC/clonejobs.ts, CC/prtext.ts, CC/forge/tanstack.ts, CC/forge/origin.ts, S/sourcecontrol/tokens.ts, S/sourcecontrol/gateway.ts, tests CC/addproject.test.ts, CC/prtext.test.ts, a new CC/clonejobs.test.ts and S/sourcecontrol/tokens.test.ts.

Tests (each fails on bf76608f6): the URL tables above; empty first template then a real second; a 401 clears the token cache and the next call re-reads; a late stale write after reset is dropped.

Blocking in review: a mapping that rewrites a URL for a host it does not own; credentials in a URL or a log line.
waitsFor: QF-H (addproject.ts, clonejobs.ts).

---

### PGR-8: ACP agent runtime: models and options, slash commands, fx Stop, OpenCode spend

Rows: providers-12.
Drift keys: providers-forge:9ec833e707 ; providers-forge:d8969ece1f, cefa122571 ; providers-forge:aa0541eeec, 5bea5a61bf, e9706b797d.

Confirmed at bf76608f6:
- S/acp-engine/query.ts:322-343 `applyProfile` sets a mode or option only; there is no read of the agent's model list or config options for the picker (index.ts:30 lists sub-models only for Kiro agents and fx backends).
- A search for `available_commands` and `availableCommands` over the whole tree has no hit: agent slash commands never appear.
- query.ts:347-354 interrupt sends `session/cancel` and kills only if the prompt does not settle; for fx, cancel stops waiting and the subagents keep running (agents.ts:22 runs fx as a generic ACP agent).
- query.ts:103 reports `total_cost_usd: 0`; Tabs has no OpenCode usage reader.

Build:
1. Models and options (providers-12): read `models` and `configOptions` from `session/new`, list the agent's models in the picker, show a thought-level option as "Reasoning" and the agent's own session mode as a mode option (descriptor roles), and keep unlisted ids under "Custom models" per agent (stored in the agent entry, validated like the rest of the entry). Options use the descriptor type from PGR-14 (P/modelOptions.ts).
2. Slash commands: parse `available_commands_update` in query.ts, expose the list through CC/commands.ts to the composer's "/" menu under "Provider", clear the list when the agent or runtime changes, and ignore updates that arrive for an older revision. (d8969ece1f, cefa122571)
3. fx Stop: after cancel settles, close the session or end the agent process, with a kill fallback after a short wait. (9ec833e707)
4. OpenCode spend: read OpenCode's own usage read-only through its CLI (`opencode stats`), never credential files, and fill `total_cost_usd` and tokens; when nothing can be read the result says "cost unknown", not zero. Built against the fake ACP agent and labelled unverified. (aa0541eeec, 5bea5a61bf, e9706b797d)

Not applicable (also in the list at the end): bridging T3's own MCP tools over ACP; OpenCode interrupt guard; OpenCode compaction middleware.

Files: new P/modelOptions.ts, S/acp-engine/query.ts, S/acp-engine/index.ts, S/acp-engine/profiles.ts, S/acp-engine/agents.ts, CC/commands.ts, RCC/tab/ModelChip.tsx, RCC/tab/modelPickerModel.ts, tests S/acp-engine/acp.test.ts, S/acp-engine/profiles.test.ts (plus the fake agent S/acp-engine/fakeacp.mjs for the new messages).

Tests (each fails on bf76608f6): fake agent sends models, configOptions and `available_commands_update`; the picker list, the Reasoning option and the slash list match; a stale revision update is ignored; fx Stop ends the process; spend: fake `opencode stats` output becomes cost, an unreadable one gives "unknown".

Blocking in review: an ACP option set that changes a Tabs approval mode; reading any credential or config file of OpenCode; a feature that depends on a model or provider name.
waitsFor: GP-2 (acp-engine/index.ts), NM-S1 and BG-DD (ModelChip.tsx).
Order inside the group: before PGR-9 and PGR-10 (same files). Revision 1 (review gp-co item 3): this package CREATES `packages/protocol/src/modelOptions.ts` (the descriptor type: id, label, kind select or toggle, choices, role) and lists it in files; PGR-14 waits for PGR-8 and extends it.

---

### PGR-9: ACP registry install with SHA-256 (off by default), background update, ACP v2 negotiation, OpenCode version and Server URL

Rows: providers-10, providers-23.
Drift keys: none.

Confirmed at bf76608f6: S/acp-engine/registry.ts is browse only (registry.test.ts:12,:63,:103) and agents.ts says "Nothing here installs or downloads anything"; no version detection for OpenCode (the preset is `opencode acp`, agents.ts:14).

The row is built, with the security design inside the package (the models-orchestration design called in-app install a separate security design; this is it):
1. Setting "Install agents from the ACP registry" (select Off, Ask each time), default Off. With it Off the Install button does not exist.
2. Install is an owner press with an approval card naming the agent, version, URL and size. Binary distributions download over https to `<data>/tools/<agent>/<version>/`, and refuse to install without a SHA-256 from the registry entry; the hash is verified before the file is made executable. npx and uvx distributions run only through a fixed argv with the pinned version, on the owner's press, never from an agent call.
3. Installed agents update in the background: a poll of the registry with the retry wait of PGR-12; an update is an owner press unless the owner turned auto-update on (the existing CLI auto-update switch is reused).
4. An "executable override" field per agent (absolute path, same checks as a custom command).
5. ACP v2: `initialize` offers version 2 and falls back to 1 automatically (rpc.ts); the negotiated version is shown on the agent row.
6. OpenCode (providers-23): version detection (`opencode --version`), labels "Limited support" below 2.0.18 and unsupported below 1.14.19, an external "Server URL" with a sealed password field (attach mode), and the agent and variant exposed as options through PGR-8's option descriptors. Labelled unverified.

Not applicable: OpenCode 2 moving blocking work to the background when steered (listed below); a Tabs-managed OpenCode server (revision 1, review gp-co item 6, in the list below: Tabs runs `opencode acp` per session over stdio, agents.ts:14, so there is no server for Tabs to manage; the external Server URL attach mode is built in item 6).

Files: S/acp-engine/registry.ts, S/acp-engine/rpc.ts, S/acp-engine/agents.ts, S/acp-engine/index.ts, S/acp-engine/query.ts, R/plugins/acp-engine/AcpSettings.tsx, a new S/acp-engine/install.ts, tests S/acp-engine/registry.test.ts, S/acp-engine/acp.test.ts, a new S/acp-engine/install.test.ts.

Tests (each fails on bf76608f6): install refuses without a hash; a wrong hash leaves no executable; Off setting rejects the route; v2 fake agent negotiates 2 and a v1-only agent falls back; version parsing gates the labels; install paths cannot escape `<data>/tools`.

Blocking in review: any download without a hash; execution of a downloaded file before verification; an install reachable without the owner press and the setting; paths that escape the tools folder.
waitsFor: GP-2 (acp-engine/index.ts).
Order inside the group: after PGR-8.

---

### PGR-10: ACP native session import and model-provider routing

Rows: providers-13, providers-14.
Drift keys: none.

Confirmed at bf76608f6: a search of acp-engine and AcpSettings.tsx for session/list, listSessions and importSession finds only `session/load` (query.ts:318); a search for baseUrl, headers and setProvider finds only MCP http headers.

Build:
1. providers-13: for agents that advertise session listing, an expandable "Sessions" block in AcpSettings: choose a project, "List sessions" (paged, "Load more"), "Import" turns an agent session into a Tabs session through `session/load` (history replayed), and "Delete" removes the agent's native session after a confirm.
2. providers-14: for agents that expose configurable model providers, "List providers" shows each one with protocol, base URL, write-only headers per project (sealed, never returned), and a disable switch.
Both are built against the fake ACP agent and labelled unverified.

Files: S/acp-engine/query.ts, S/acp-engine/index.ts, S/acp-engine/rpc.ts, R/plugins/acp-engine/AcpSettings.tsx, a new S/acp-engine/sessions.ts and S/acp-engine/providers.ts, tests S/acp-engine/acp.test.ts and new sessions and providers tests.

Tests (each fails on bf76608f6): listing pages through a fake agent; import creates a session with the replayed history; delete asks first; header values are never in a GET response; provider disable is stored per project.

Blocking in review: headers or base URLs echoed back; delete without a confirm.
waitsFor: GP-2.
Order inside the group: after PGR-9.

---

### PGR-11: Cursor and Grok accounts as named environment sets

PLAN.md split (item B): this package keeps the accounts, badges and status work (files P/engineProfiles.ts, profiles.ts, routes.profiles.ts, cursor-cli and grok-cli status, cli and index, ProfilesCard.tsx, AccountBadge.tsx). The in-app sign-in (login.ts files), the onboarding sign-in progress message, grapheme initials and the Cursor model lookup moved to PGR-20. Ships labelled unverified.

Rows: providers-02, providers-06.
Drift keys: shared:4799360dd0 ; web-b:aa893fc2cc ; providers-forge:2c3ffc10da.

Confirmed at bf76608f6:
- providers-02: accounts exist for Claude Code and Codex only (CC/profiles.ts, `ProfileEngine`); the colour and badge exist (engineProfiles.ts:14-19); Cursor and Grok have a per-engine Default only (P72-full.md).
- providers-06: cursor-cli/cli.ts:20 only has a Terminal hint (`SIGN_IN_HINT`); Cursor SDK engine has login.ts; Grok has none.
- engineProfiles.ts:20 `profileInitials` takes `[...w][0]` of the first two words: one code point, so a flag is cut in half and a keycap word gives a bare mark.
- ProfileLogin (engineProfiles.ts:26) has no progress message; onboarding/CodingAgents.tsx:48-52 shows a button, then URL and code.
- cursor-engine/worker.mjs:110 resolves a model with one `find` predicate (`id || alias`), so an earlier alias wins over an exact id.

Build:
1. Cursor and Grok accounts as named launch-environment sets (API key through a vault reference, endpoint), each with colour and initials badge, chosen per session and shown by AccountBadge. Session records keep the account name as for Claude and Codex.
2. In-app sign-in for the Cursor CLI (`cursor-agent login`) and the Grok CLI (`grok login`, unverified): start, show the CLI's own URL (vendor host check as for Codex), poll status, sign out. Pattern: codex-cli/login.ts. Always an owner press.
3. ProfileLogin gets an optional `message` (the CLI's progress line), shown in onboarding and in the account card.
4. `profileInitials` uses `Intl.Segmenter` graphemes and skips words with no visible glyph; the badge cap counts graphemes.
5. Cursor SDK model lookup: exact id first, then alias.

Not applicable: a separate sign-in folder per account by overriding HOME for Cursor and Grok (see list).

Files: P/engineProfiles.ts, CC/profiles.ts, CC/routes.profiles.ts, CC/enginelaunch.ts, S/cursor-cli/status.ts, S/cursor-cli/cli.ts, S/cursor-cli/index.ts, S/grok-cli/status.ts, S/grok-cli/cli.ts, S/grok-cli/index.ts, S/cursor-cli/login.ts (new), S/grok-cli/login.ts (new), S/cursor-engine/worker.mjs, RCC/ProfilesCard.tsx, RCC/AccountBadge.tsx, R/components/onboarding/CodingAgents.tsx, R/components/onboarding/codingAgentsLogic.ts, tests CC/profiles.test.ts, P/engineProfiles.test.ts (new), cursor and grok login tests.

Tests (each fails on bf76608f6): initials for a flag, a keycap, a name with a blank word; a fake cursor-agent login flow reaches `done` and reports progress text; Cursor and Grok profiles are accepted by the routes and sealed values are never returned; the SDK model lookup with an alias listed before an exact id.

Blocking in review: any read of the CLIs' credential or config files; HOME, PATH or loader variables allowed in an account's environment (the engine-launch blocklist stays); a sign-in started without a press.
waitsFor: GP-2 (grok-cli/index.ts, cursor-cli/index.ts).
BG-SV1 owns hermetic tests of the Claude and Codex sign-in; this package never edits claude-plan.

---

### PGR-12: Provider update lookups, Antigravity install lock, CLI launcher detection, per-model minimum CLI versions with an update-required notice

PLAN.md addition (main session judgement 5): providers-28 update-required model notices are built here. REVISION 2 (review gp-co N3): the manifest and route half ALREADY EXISTS at bf76608f6 and is not built or tested here: `providerupdates/manifest.ts` has `models: [{driver, match, minCli}]` (three entries), compat.ts:32 `updateRequired(m, driver, installed)`, service.ts:61 puts `updateRequired: [{match, minCli}]` in every provider row, protocol index.ts:1408 types it, and SettingsCliUpdates.tsx:66 prints "Needs X or newer". The only missing part (row evidence: "missing update-required notices" in the picker) is the PICKER NOTICE: a pure `modelUpdateNotice(modelId, row)` in RCC/tab/modelPickerModel.ts (true when one of the row's `updateRequired` entries matches the model id by the same rule as compat.ts; data only, no model-name check) and a notice row in RCC/tab/ModelPicker.tsx that offers the existing update action. It reads the existing hook `useProviderUpdates` (R/lib/updates.ts:44, over `api.providerUpdates` at R/api.ts:329) and changes neither it nor the route. manifest.ts, compat.ts, index.ts and RCC/tab/api.ts are NOT in this package's files. If the hook must change (for example to poll less), the package stops and R/lib/updates.ts is added by the main session. ModelChip.tsx is not edited (the notice lives in the picker list, not the chip), so NM-S1 and BG-DD gate only through the files the tool sees. Test: a model whose id matches an `updateRequired` entry shows the notice with the update action; a model with no matching entry does not (both new, fail on the parent because `modelUpdateNotice` does not exist). The picker entries and the New badge are not built here (handed to MOS-10).

Drift keys: providers-forge:0a94ef3cb3 ; server-a:82ce7cbb3e 7bc4535534 ; server-b:48d6635b1d, 1c7f143cb8, 3d45936ba5.
Rows: none.

Confirmed at bf76608f6:
- S/providerupdates/service.ts:44 refetches whenever `latest` is missing; registry.ts:9 returns undefined on failure and never caches it, so a failed lookup repeats the 15 s request on every GET /api/provider-updates.
- providerupdates/antigravity.ts `installManaged` has no cross-process lock; `rmSync(dest)`, the `active.json` rename and the delete-other-versions loop can race across two Tabs processes.
- P/clishim.ts:30-35 `shimStatus` compares PATH entries with `resolve()` not `realpath`, so through a symlinked directory it reports "not on PATH" and `shadowedBy` names its own launcher.

Build:
1. A failed latest-version lookup is remembered with a retry wait (10 minutes, doubling to one hour) per package; the last good value stays; GET /api/provider-updates never repeats the request inside the wait.
2. Antigravity managed install takes a lock file (exclusive create with pid and a stale timeout) under the data root; a second process waits or reports "being installed".
3. `shimStatus` compares `realpathSync` of every PATH entry and of the launcher, including chained links; the shadowed-launcher warning uses real paths.

Files: S/providerupdates/service.ts, S/providerupdates/registry.ts, S/providerupdates/antigravity.ts, P/clishim.ts, RCC/tab/modelPickerModel.ts, RCC/tab/ModelPicker.tsx, tests S/providerupdates/providerupdates.test.ts, S/providerupdates/antigravity.test.ts, P/clishim.test.ts, RCC/tab/modelPickerModel.test.ts.

Tests (each fails on bf76608f6): two GETs after a failed lookup make one request; two parallel installs run one remove-and-rename; a launcher reached through a symlinked PATH directory is "on PATH" and not shadowed by itself; the picker notice (`modelUpdateNotice`: a model matching an `updateRequired` entry shows it, one without does not). Passes on the parent and not listed as a test of this package: that the route carries `updateRequired`.

Blocking in review: a lock that can block forever (stale timeout required); touching Codex auth files (the Codex half is not applicable).
waitsFor: none.

---

### PGR-13: Claude Code engine controls: native Auto mode, background steering (spike), Claude browser access (default Off), compaction modes (Claude and Codex)

PLAN.md addition, revision 1 (review tf-rs item 6): this package builds the Codex and Claude background-compaction BEHAVIOUR behind a setting key `codeBackgroundCompaction` (off by default; new P/settingsKeys/pgr-13.ts and S/settingsKeys/pgr-13.ts). The Labs page SWITCH for it (settings-misc-54, a hand-written SettingRow in SettingsLabs.tsx plus its registry row) moved back to PRS-15, which waits for this package for the key name. SettingsLabs.tsx is not edited here.

Rows: providers-16, providers-17, providers-18.
Drift keys: none.

Confirmed at bf76608f6:
- providers-16: native Auto is refused by a code choice (P/codeClaude.ts:20-21, `CODE_CC_MODES = default, acceptEdits, plan, dontAsk`) with no DECISIONS line behind it; background steering exists only as Ctrl+B in the terminal lane (CC/sessionctl.ts:167).
- providers-17: a search of CC/runner.ts, ccopts.ts, codeClaude.ts and the settings registry for chrome or CFC finds nothing; the audit marked it cut and no DECISIONS line cuts it (docs/internal-browser-only.md is a product note about Bots, not about Claude Code's own extension).
- providers-18 (corrected in revision 1, review gp-co item 5): models.coding-autocompact and models.coding-compaction exist (settings-registry.ts:270-271). The three idle modes ALREADY EXIST: CC/idlecompact.ts:7-18 has `Mode = 'never' | 'on-return' | 'before-expiry'` with `compactOnReturn` and `compactBeforeExpiry`; protocol index.ts:389 and :792 hold `codeIdleCompaction`; tab/model.ts:79-80 already shows "Compacting the context before its cache expires". The real gaps are three (revision 2, review gp-co N1: the old gap (a), "no 100,000 to 1,000,000 range check on `codeAutoCompact`", is FALSE: packages/server/src/settings.ts:186 is `z.number().int().refine((n) => n === 0 || (n >= 100_000 && n <= 1_000_000), ...)` and CodingEngine.tsx:55 is a select, so it is not built and has no test here): (b) no per-account (profile) override; (c) idle compaction is Claude only (idlecompact.ts checks `engine === 'claude-code'`), so Codex has none; (d) no background compaction (summaries prepared beside the turn). Compaction is the text `/compact` sent through `steer(ctx, id, '/compact', 'next')` (runner.ts:962, sessionctl.ts:131; on-return caller routes.attach.ts:62); codex-cli has only a `thread/compacted` completion notice (codex-cli/notices.ts:15) and no compaction request.

Build:
1. Native Auto: a `auto` permission step mapped to Claude's own Auto permission mode, offered only when the installed CLI reports it (capability probe, as other flags), labelled "Claude reviews routine actions itself". Falls back to Ask first otherwise.
2. Steering that backgrounds a blocking shell command or subagent after three seconds. Spike first (own PORT, throwaway repo): does the Agent SDK expose a request to background a running tool? If yes, build it; if not, the PR records reason 2 for this sub-item with the API missing and the workaround tried (Ctrl+B in the terminal lane stays).
3. "Claude browser access" setting (select: Off, Auto, On), default Off. It passes `--chrome` or `--no-chrome` and sets `CLAUDE_CODE_ENABLE_CFC=0` when Off. Auto looks for the Claude browser extension by listing folder names under the Chromium profiles' Extensions directories, never reading contents, cookies or local storage. The default is Off, not T3's Auto, because it exposes the owner's signed-in sites to an agent (DECISIONS: features that open things to agents ship off by default). The main session may flip the default.
4. Compaction, three gaps only (the Never, On-return and Before-expiry modes and the 100,000 to 1,000,000 range check at settings.ts:186 exist and are not rebuilt): (b) a per-account (profile) override of the auto-compact value and the idle mode. Revision 2: the override is stored on the profile, so this package edits the four profile files, which are PGR-11's too (PGR-13 now waits for PGR-11): `StoredProfile` (S/plugins/claude-code/profiles.ts:15) and `EngineProfile` (P/engineProfiles.ts) gain optional `autoCompact?: number` (0 or 100,000 to 1,000,000, the same rule as the global key) and `idleCompaction?: 'never' | 'on-return' | 'before-expiry'`; routes.profiles.ts accepts and returns them (an absent field means "use the global value", so no migration); ProfilesCard.tsx shows two rows per Claude Code and Codex account; a pure `effectiveCompaction(settings, profile)` in idlecompact.ts picks the value and runner.ts:1695 and :959 and routes.attach.ts:62 call it. (c) idle compaction runs for Codex too. How Codex is told to compact is NOT assumed: step 1 is a spike against `codex-cli/fakecodex.mjs` and, if the owner's installed Codex is present, a throwaway repo on its own PORT: (i) does a `/compact` text turn sent through the same `steer` path compact a Codex thread (the `thread/compacted` notice is the proof); (ii) if not, does the Codex app-server accept a compaction request (`thread/compact/start`), in which case the package adds one `compact(threadId)` call in `codex-cli/rpc.ts` and wires it in `codex-cli/cli.ts`, with the fake updated to answer it. If neither works, (c) is recorded as "not built, reason 2" with the evidence and the Codex idle test is dropped. When a trigger exists, the engine check in idlecompact.ts becomes a check on an engine capability list (`canCompact`: claude-code, plus codex-cli if the spike passed) and the same three modes apply. (d) background compaction behind `codeBackgroundCompaction` (off by default) prepares summaries beside the turn for Claude, and for Codex only if (c) was built; its Labs switch is PRS-15's.

Not applicable: background compaction for Pi and OpenCode (listed below).

Files: CC/runner.ts, CC/ccopts.ts, CC/idlecompact.ts, CC/sessionctl.ts, P/codeClaude.ts, P/settings-registry.ts (soft), RCC/CodingEngine.tsx, R/components/CcStartOptions.tsx, RCC/tab/claude.ts, new P/settingsKeys/pgr-13.ts and S/settingsKeys/pgr-13.ts (rule 10), tests CC/idlecompact.test.ts, new CC/claudebrowser.test.ts. Revision 2 additions: CC/routes.attach.ts (on-return caller), CC/profiles.ts, CC/routes.profiles.ts, P/engineProfiles.ts, RCC/ProfilesCard.tsx (profile override; shared with PGR-11, so PGR-13 waits for PGR-11), codex-cli/rpc.ts and codex-cli/cli.ts (only if the Codex spike finds a compaction request; tests codex-cli/codex.test.ts with fakecodex.mjs). (The registry count test is derived after PRC-4; no literal count edit.) The step name for native Auto: the spike confirms an engine-side approver is accepted and that ccopts.ts keeps refusing a settings file with `defaultMode: auto`; the step label avoids clashing with Tabs's own Auto step (codeClaude.ts:21 says `auto` is never passed today; this package changes that on purpose and says so in the PR).

Tests (each fails on bf76608f6): option building yields `--chrome` or `--no-chrome` and the env var per setting; Auto detection lists names only (a fixture folder with a file named like a cookie store is never opened); a per-account override wins over the global value and an absent override follows it (`effectiveCompaction`, new, fails on the parent); a Codex session gets the idle compaction decision and the compaction request reaches the fake Codex (only if the spike built (c); Claude behaviour unchanged); the background compaction key is off by default and gates the summary preparation; Auto is offered only when the capability probe says so.

Blocking in review: Claude browser access on by default; any read of a browser profile beyond directory names; a spike result presented as built.
waitsFor: PGR-11 (profile files, revision 2), PRC-4, QF-H (runner.ts), NM-D1, NM-S1 and BG-DL (settings-registry.ts), and the not-started TAB-6, INT-5a and NM-S2 (each adds rows to settings-registry.ts: take them in sequence, additive rows only).
Order inside the group: independent of the others.

---

### PGR-14: Model options: Codex Persistent, Ultrafast and Cyber Access, Claude Ultracode, per-model options and renamed built-in models

Rows: providers-19, providers-30, providers-31.
Drift keys: none.

Confirmed at bf76608f6:
- Codex has Fast through `serviceTier` (codex-cli/query.ts:255-268, modelswitch.ts:13); no Persistent reasoning level, Ultrafast tier or Cyber Access option.
- ModelChip.tsx:85-88 has Speed and Ultrathink; no Ultracode.
- providers-30: no per-model composer options on a custom model; a built-in model cannot be renamed (`arrangeModels` skips an existing id, RCC/tab/claude.ts and D/test/modelPrefs.test.ts).

Build:
1. Option descriptors: extend P/modelOptions.ts (created by PGR-8: id, label, kind select or toggle, choices, role); the chip and the new-session box render descriptors, so engines declare their own options.
2. Codex: Persistent effort, Fast and Ultrafast tiers (T3 names, sent as `serviceTier`), Cyber Access Standard or Daybreak (labelled unverified; account-gated).
3. Claude: Ultracode as an option that sends `settings.ultracode = true` with the chosen effort (T3's mapping: effort xhigh when chosen as the old effort value).
4. Custom model ids can carry their own options (copied from a built-in model or custom choices); a built-in model gets a display name override (the id is unchanged, the picker shows the new name everywhere).

Files: S/codex-cli/query.ts, S/codex-cli/models.ts, S/codex-cli/switch.ts, S/codex-cli/index.ts, CC/modelswitch.ts, P/modelOptions.ts (new), RCC/tab/ModelChip.tsx, RCC/tab/claude.ts, RCC/tab/api.ts, tests D/test/modelPrefs.test.ts, CC/modelswitch.test.ts, new S/codex-cli option test.

Tests (each fails on bf76608f6): Codex turn start carries the tier and effort chosen; Ultracode sets the setting; a renamed built-in shows its new name and keeps its id; a custom model's options persist and render.

Blocking in review: an option shown for an engine that cannot apply it; a rename that changes the stored id.
waitsFor: QF-I and TAB-2 (both change a query.ts that matches), GP-2, NM-S1, BG-DD (ModelChip.tsx).
Order inside the group: Revision 1 (review gp-co item 3): PGR-8 creates P/modelOptions.ts (descriptor type); this package waits for PGR-8 and extends the file (Codex and Claude descriptors, custom-model options). Build item 1 reads "extend" not "create".

---

### PGR-15: Default model for new threads (all engines, per project), model-switch note and next-turn switch, per-project text-generation model

PLAN.md change: sub-item 1 (providers-28 picker entries, New badge, Provider settings, Add provider) is not built here; it is handed to MOS-10. The update-required notice part of providers-28 is built in PGR-12. The speech post-processing model override (the speech half of providers-62) is built in PCO-15. Only the per-project text-generation override (sub-item 4) stays here. Remove ModelPicker entries work from the file list if it was only for the badge.

Rows: providers-28, providers-32, providers-35, providers-62.
Drift keys: none.

Confirmed at bf76608f6:
- providers-28: the picker has rail, search, favourites, Legacy, Mod+1..9 and Mod+Shift+Up/Down (RCC/tab/ModelPicker.tsx), but no "Add provider" or "Provider settings" entry, no "new" badge.
- providers-32: NewTabCoding.tsx:296-312 uses the last model per engine, and a project default for Claude only (`projModel`, :305); there is no global default model for new threads.
- providers-35: modelswitch.ts handles Claude and Codex only (others 409); no divider in the timeline; the Codex path is untested.
- providers-62: WorktreeSettings.tsx:134-137 holds a global writer and review model; projectDefaults has no per-project override.

Build:
1. (providers-28 picker entries, New badge, Provider settings, Add provider, Set up button: handed to MOS-10, not built here; revision 1 removed the stale text.)
2. providers-32: a setting "Default model for new coding threads" per engine (model, effort, service tier; unset uses the provider's default), and a per-project override for every engine, replacing the Claude-only `projModel`.
3. providers-35: Cursor and Grok apply a model change on the next turn through their start arguments instead of a 409; a running turn keeps its model. The "Switched to <model>" timeline note is NOT built here: PCO-3 builds it once for every engine (revision 1, review gp-co item 4), and this package waits for PCO-3 because both edit CC/modelswitch.ts.
4. providers-62: per-project override of the text-generation model (titles, branch names, commit and PR text, review guides) in projectDefaults, resolved in providers/background.ts.

Not applicable: Mod+Shift+M as the open key; update-required model notices; the speech post-processing model (all in the list below).

Files (revision 1): R/components/ComposerModel.tsx, R/components/NewTabCoding.tsx, CC/modelswitch.ts, RCC/WorktreeSettings.tsx, P/projectDefaults.ts, CC/projectdefaults.ts, S/providers/background.ts, tests CC/modelswitch.test.ts, and a new CC/projectdefaults-model.test.ts (revision 2: CC/projectdefaults.test.ts already exists and is PGR-17's to extend). (ModelPicker.tsx, modelPickerModel.ts, keys.ts and timeline.ts were dropped: nothing here edits them.)

Tests (each fails on bf76608f6): a project default model for Codex beats the last-used model; Cursor switch applies on the next turn; the project text-generation override wins over the global one.

Blocking in review: a default that silently switches a paid route (DECISIONS: auto-connect never switches the paid route).
waitsFor: PCO-3 (CC/modelswitch.ts), MA-3 (ComposerModel.tsx), TAB-1 (NewTabCoding.tsx), the not-started NM-F1, NM-J1 (NewTabCoding.tsx), NM-H3 (ComposerModel.tsx) and MA-5 (providers/background.ts); design-only MOS-10 and MOS-4 (not in PACKAGES-R1).
Order inside the group: independent.

---

### PGR-16: Engine-independent Auto-accept-edits step, question option descriptions and attachments, handoff history tool, thread CLI options, delegation capabilities

Rows: providers-36, providers-38, providers-39, providers-45.
Drift keys: none.

Confirmed at bf76608f6:
- providers-39: the scale is Ask first, Auto, Act, Skip (`CODE_MODES = ask, review, act, skip`, P/codeMode.ts:5); `acceptEdits` exists only in Claude's `CODE_CC_MODES`; no engine-independent "accept edits" step.
- providers-45: P/codeSession.ts:27 question options have id and label only (no descriptions); attachments per answer are untested and not offered.
- providers-36: CC/handoff.ts builds a budgeted digest but offers no tool to read the omitted history.
- providers-38: the CLI shim is a launcher only (P/clishim.ts); D/daemon `tabs thread` has no `--provider`, `--model`, `--option`; `list_engines` omits runtime modes.

Build:
1. Auto-accept edits: a new step between Ask first and Auto, enforced by Tabs's own gate for every engine that enforces asks (CC/engines.ts `enforcesAsk`): file edits inside the workspace approve, commands still ask. Claude maps it to `acceptEdits`. The names Ask first, Auto, Act and Skip stay.
2. Question options carry descriptions, rendered in QuestionCard; per-answer attachments (files and images through the existing attach path); a question can still be dismissed.
3. After a handoff, the new session gets a `thread_read` tool that reads the source session's transcript in pages (omitted history), capped by the same token budget.
4. `tabs thread start` and `configure` take `--provider`, `--model` and `--option id=value`; `list_engines` and delegate's capabilities list engines, models, options and runtime modes.

Not applicable: T3's four mode names (listed below).

Files: P/codeMode.ts, P/codeSession.ts, RCC/tab/QuestionCard.tsx, CC/elicit.ts, CC/handoff.ts, CC/delegate.ts, CC/engines.ts, packages/daemon/src/tabs/thread.ts, tests P/codeMode.test.ts, CC/handoff.test.ts, CC/delegate.test.ts.

Tests (each fails on bf76608f6): edits approve inside the workspace and commands ask, for Codex and Claude, with the mode listed in `list_engines`; question descriptions and attachments round-trip; `thread_read` returns older turns in pages and never beyond the source session; the thread CLI passes `--option`.

Blocking in review: the new step weakening Ask first or letting an edit outside the workspace through; `thread_read` reaching another owner's session.
waitsFor: QF-M (delegate.ts), BG-SV1 (handoff.test.ts).
Order inside the group: independent.

---

### PGR-17: Per-project provider on/off in both directions, usage pace marker

PLAN.md change: the managed policy caps (providers-46: maxRuntimeMode, allowedDrivers, locked instance fields, `tabs policy check` and `show`) moved to PRS-19, so managed policy is built once. Drop managed.ts, runner.ts and the daemon tabs/main.ts files from this package; keep providers-09 and providers-55. The size is now S.

Rows: providers-09, providers-55. (providers-46 moved to PRS-19.)
Drift keys: none.

Revision 1 (review gp-co item 1): the package now names its global switch and lists the files the change needs.

Confirmed at bf76608f6:
- providers-09: P/projectDefaults.ts:54 `projectEngineOn` reads only `engines[id] !== false` (on unless the project says false); there is no global per-provider off for a project to override. Enforcement is `engineProblem` in CC/projectdefaults.ts:60, called from runner.ts:1702. The picker filter is NewTabCoding.tsx:258 (`ready && projectEngineOn`). The project toggle is RCC/ProjectDefaults.tsx:117 (`setEngine`) and the view is built in CC/routes.projectdefaults.ts:24. T3 allows on or off in either direction; running turns finish.
- providers-55: usage/limits.ts:15 pools windows; PlanBars shows them with no pace marker. `paceText` already exists (R/lib/planBars.ts:23-29).

Build:
1. Global switch: a new setting `codeEnginesOff` (list of engine ids, default empty) in a new `packages/protocol/src/settingsKeys/pgr-17.ts` (and the server schema file, per rule 10), shown as a "Coding providers" switch list in Settings > Models (registry row `models.provider-switches` placed next to `models.coding-engine`; card in RCC/CodingEngine.tsx). A provider in the list is off for every project unless the project turns it on.
2. Per-project tri-state `engines[id]`: On, Off or unset (inherit the global switch). `projectEngineOn(defaults, id, globalOff)` returns the project value when set, else the inverse of the global list. `engineProblem` (CC/projectdefaults.ts) reads the global list and refuses a start on a provider that resolves to off; running turns finish. NewTabCoding.tsx filters the picker with the same function. RCC/ProjectDefaults.tsx shows Inherit, On, Off. CC/routes.projectdefaults.ts returns the resolved value and where it came from (revision 2, review gp-co N2: the response type `ProjectDefaultsView` is in RCC/api.ts:11 and the view is built at routes.projectdefaults.ts:24, so the renderer file `packages/desktop/src/renderer/src/plugins/claude-code/api.ts` is now in this package's files; `engines: {id,label,on}[]` gains `source: 'project' | 'global'`). The `projectEngineOn` signature change also changes the existing tests P/projectDefaults.test.ts and CC/projectdefaults.test.ts (exists at bf76608f6); both are updated, not replaced.
3. Pace marker on the limits bars: build only the tick at the fraction of the window already elapsed (reuse `paceText` from R/lib/planBars.ts for the wording), so usage ahead of the tick reads as "ahead of even spending".

Not applicable: `t3 policy settings` and `templates` subcommands (listed below). Managed policy (providers-46) is PRS-19, not here.

Files: P/projectDefaults.ts, CC/projectdefaults.ts, CC/routes.projectdefaults.ts, S/plugins/usage/limits.ts, R/components/PlanBars.tsx, R/lib/planBars.ts, RCC/ProjectDefaults.tsx, R/components/NewTabCoding.tsx, RCC/CodingEngine.tsx, P/settings-registry.ts (soft), new P/settingsKeys/pgr-17.ts and S/settingsKeys/pgr-17.ts, RCC/api.ts (revision 2: `packages/desktop/src/renderer/src/plugins/claude-code/api.ts`, also held by PGR-2, so the tool orders them), tests P/projectDefaults.test.ts, S/plugins/usage/limits.test.ts, and the existing CC/projectdefaults.test.ts extended (not a new file; revision 2).

Tests (each fails on bf76608f6): a provider that is off globally and on in one project is admitted for that project and refused in another; a provider on globally and off in one project is refused there; an unset project follows the global list; the picker hides a provider that resolves to off; the pace marker position for a window half elapsed.

Blocking in review: a project value that can bypass a managed policy (PRS-19 caps always win); the global switch changing a running turn.
waitsFor: PGR-13 (RCC/CodingEngine.tsx), PRC-4 (settings key hook). runner.ts is no longer edited here, so QF-H is not a gate. Gates by file: TAB-1, NM-F1, NM-J1 (NewTabCoding.tsx).
Overlap note for the main session: settings-misc-06 (managed policy) may be designed by the remote-settings group on S/managed.ts. The merger should give S/managed.ts to one package.
Order inside the group: independent.

---

### PGR-18: MCP failing-server notice with Sign in and Turn off, OAuth refresh versus sign-out race, MCP discovery details

PLAN.md change: the Pi history import (providers-66; import.ts, nativesessions.ts, importscan.ts) moved to PAT-17 with the other import-scan code, so it is built once. Keep the MCP notice, the OAuth race and the discovery details here.

Rows: providers-65, providers-66.
Drift keys: server-a:4d8b4dbf1a ; server-b:fa5043560b, 0237b8470a.

Confirmed at bf76608f6:
- S/mcp/oauth.ts:304-306 writes refreshed tokens unconditionally; `signOut` (:347-352) clears them first, so tokens come back after a sign-out that raced a refresh.
- S/code-mcp/found.ts:192,194 only trims CLAUDE_CONFIG_DIR and CODEX_HOME (no `~` expansion); `pairs()` (lines 38-44) keeps blank names and does not dedupe JSON headers case-insensitively; the env_http_headers path (:180) keeps blank names.
- providers-65: Codex sign-in already works in Settings > Tools (alreadyFixed). Missing: the in-session warning that offers "Sign in" and "Turn off" for a failing server.
- providers-66: import.ts and nativesessions.ts cover Claude Code and Codex; no Pi history scan.

Build:
1. Refresh versus sign-out: refresh writes its result only when the stored refresh token is still the one it used and `needs` is not `signin`; refresh and signOut share one per-server lock.
2. found.ts: expand a leading `~` in CLAUDE_CONFIG_DIR and CODEX_HOME, skip blank env and header names, dedupe headers case-insensitively.
3. A session notice when an MCP server needs sign-in or fails to start, with "Sign in" (the existing agentLogin for Claude and Codex) and "Turn off for this server" buttons (RCC/ClaudeSetupCard.tsx is Claude only today; the notice goes through CC/notice.ts).
4. Pi history: scan Pi's session folder for conversations, pre-select Git projects active in the last 30 days, import the first prompt plus up to 200 recent messages, 100 conversations per pass per project. Fixtures only; unverified.

Files: S/mcp/oauth.ts, S/code-mcp/found.ts, CC/import.ts, CC/nativesessions.ts, CC/importscan.ts, CC/notice.ts, RCC/ClaudeSetupCard.tsx, tests S/mcp/oauth.test.ts, CC/import.test.ts, a new found test.

Tests (each fails on bf76608f6): refresh in flight, signOut, refresh returns: tokens stay cleared; `~/x` expands; blank and duplicate-case headers; a failing-server notice carries both buttons; a Pi fixture folder imports.

Blocking in review: reading any credential file while scanning Pi; the new lock able to dead-lock a sign-out.
waitsFor: INT-4 (not started; it plans to change oauth.ts and oauth.test.ts).
Order inside the group: independent.

---

# Test packages

Each test package writes the test the row describes. Where the test shows the behaviour is missing, the package builds it. Those cases are named in the section.

### PGR-19: PR page: ci_logs by check name on every forge, PR Guide tab

Split from PGR-5 (PLAN.md item B). Kind fix, size M.
Rows: git-review-53 (the ci_logs half), git-review-55 (the PR page Guide tab).
Build: sub-items 3 and 4 of the old PGR-5 section above (that section's text is the specification): `ci_logs` finds a check by name on GitHub, GitLab, Azure DevOps, Bitbucket, Forgejo, Gitcafe, TanStack Source and Origin through the forge adapters; a Guide view in PrDetail, shown only when `coding.review-guide` is on, that sends the PR's diff text (scrubbed, capped) to the review guide with one model call per owner press, reusing the component PGR-3 builds.
Files: CC/prtools.ts, CC/prwatch.ts, CC/forge/*.ts (types, github, azureapi, bitbucket, forgejoapi, gitcafe, gitlab, origin, tanstack), S/plugins/pulls/review.ts, R/plugins/pulls/PrDetail.tsx; new test file for the package.
Tests (fail on the build): ci_logs by check name for each adapter with a fake; Guide tab hidden with the setting off; one model call per press; no call without a press.
Blocking in review: the guide sending an unscrubbed diff; a forge ci change that widens the command allowlist; a model call without a press.
waitsFor: PGR-3 (guide component), PGR-4 (PrDetail.tsx).

### PGR-20: Cursor and Grok in-app sign-in, sign-in progress, grapheme initials, Cursor model lookup

Split from PGR-11 (PLAN.md item B). Kind fix, size S. Ships labelled unverified (needs real accounts).
Rows: providers-06 (in-app sign-in; the accounts half stays in PGR-11).
Drift keys: shared:4799360dd0, web-b:aa893fc2cc, providers-forge:2c3ffc10da.
Build: sub-items of the old PGR-11 section above that cover login.ts for Cursor and Grok (new files), the optional progress message on ProfileLogin and its display in onboarding CodingAgents.tsx, grapheme-safe initials in `profileInitials` (engineProfiles.ts) so a flag or keycap is not cut, and Cursor discovered models resolved by exact id before alias (cursor-engine/worker.mjs).
Files: P/engineProfiles.ts, CC/enginelaunch.ts, S/plugins/cursor-cli/login.ts, S/plugins/grok-cli/login.ts, S/plugins/cursor-engine/worker.mjs, R/components/onboarding/CodingAgents.tsx, R/components/onboarding/codingAgentsLogic.ts, new test file for the package.
Tests: initials of a flag emoji and of a keycap name; exact id before alias; the progress message renders.
Blocking in review: any sign-in that touches HOME or reads credential files; a login that stores a token outside the keychain.
waitsFor: PGR-11.

### PGR-T1: Diff, checkpoints and rewind tests (8 rows)

Rows: git-review-03, 05, 07, 08, 09, 10, 11, 44.
Tests added (new files, using fake git repos and component logic tests):
- 03: rewind "Edit from here" and the conversation-only path (server rewind.ts dry run, then the cut with resumeSessionAt; refuses a shared or live worktree) and RewindDialog choices.
- 05: the base-ref picker (`q.base`) lists refs and the diff compares against the picked one; a ref that is not a branch is refused.
- 07: the Changes card's "Open diff" and the per-file open button actually open the Diff view at that file (the e2e only checked the card text).
- 08: Context lines select (-U), wrap, hide whitespace, colour-blind palette and the Settings defaults reach the server query. If unchanged-context expansion is missing, this package builds "Expand N lines" rows (T3 expands context).
- 09: tree resize, collapse, hide tests, folder expand-all. If folder expand-all is missing, it is built.
- 10: find in diff: Cmd+F opens the bar, matches step with Enter, count shown, Esc closes.
- 11: copy path, open file, changed-image preview, the "partial" marker for a cut patch with "load the whole file".
- 44: the viewed tick per file keyed by the patch hash, persisted across reopening, cleared when the patch changes.
Files: R/plugins/claude-code/CodeDiff.tsx, diffModel.ts, tab/RewindDialog.tsx, tab/WorkRows.tsx, tab/Transcript.tsx, S/claude-code/rewind.ts, routes.sessions.ts, routes.checkpoints.ts, git.ts, checkpoint.ts and the new test files only otherwise.
waitsFor: QF-M (routes.sessions.ts), QF-H (checkpoint.ts, git.ts), NM-F1, NM-J1 (CodeDiff.tsx).
Order inside the group: after PGR-3.

### PGR-T2: Commit, pull, branch and publish tests (6 rows)

Rows: git-review-15, 17, 18, 20, 21, 23.
Tests added:
- 15: the background fetch tick in pull.ts and the `code:git` event that refreshes Details.
- 17: commit with a file subset and with a new branch (`switch -c`), including the refusal on the base or a protected branch.
- 18: `suggestPr` and `/pr-text` end to end with a fake model, and the PR title and body editable in CommitSheet. Build: the sheet shows the title and body only as text today; this package makes them editable fields that `gitPr` sends.
- 20: `pullFf` and `syncRemotes` auto-pull: fast-forward only, a diverged branch is refused with the reason.
- 21: the shared-checkout refusal on branch switch and pull through the routes, using PGR-1's realpath rule.
- 23: publish repository (`publishProject`) with a fake gh: visibility, remote added, push.
Files: RCC/tab/CommitSheet.tsx, tab/Details.tsx, S/claude-code/routes.git.ts, routes.details.ts, pull.ts, addproject.ts, routes.addproject.ts, prtext.ts, gitprogress.ts and new test files.
waitsFor: QF-H (addproject.ts, routes.git.ts).
Order inside the group: after PGR-2.

### PGR-T3: Worktree lifecycle and multi-repo tests (8 rows)

Rows: git-review-26, 27, 29, 30, 32, 33, 34, 36.
Tests added:
- 26: start on a picked base branch and on an existing worktree.
- 27: real cancel and rollback of the setup stages (not the fake run), the setup view stream and the cancel route.
- 29: scripts on worktree create and on settle, through the trigger path (`runAutomatic`).
- 30: submodule init and sparse cone paths, and the refusal of a project folder nested in an uncommitted parent repo.
- 32: `runCleanup` keep levels and the "Clean up now" report.
- 33: deleting a session offers to remove its worktree and branch, and removes them when nothing is lost (renderer deleteSession.ts and routes.sessions.ts).
- 34: add-repo, the cap of 8, per-repo git calls.
- 36: worktree_list, worktree_status and worktree handoff tools (by calling them, not by the tool-name list).
Files: S/claude-code/runner.ts, wtcleanup.ts, wtsetup.ts, projectactions.ts, git.ts, multirepo.ts, routes.multirepo.ts, wttools.ts, R/plugins/claude-code/sessions/deleteSession.ts, R/components/NewTabCoding.tsx and new test files.
waitsFor: QF-M (projectactions.ts), QF-H (git.ts, runner.ts), TAB-1 (NewTabCoding.tsx), NM-F1, NM-J1.
Order inside the group: after PGR-1.

### PGR-T4: Pull request, watch, issue and iOS tests (10 rows)

Rows: git-review-47, 49, 50, 51, 52, 57, 58, 62, 64, 65.
Tests added:
- 47: PR checkout of a fork PR (remote add, fetch, branch name).
- 49: the `#` list in the composer (routes.attach.ts) and the PR link hover card (PrLink.tsx).
- 50: link and unlink a PR on a session (prwatch.ts, routes.prs.ts, PullRequests.tsx).
- 51: `pollWatches` loop, the wake on 10 new comments, the stop after 8 failed reads, and "watching stops when the session is stopped". Build: there is no stop on session Stop today; this package adds it.
- 52: every `code_pr` action by running `run()` with a fake gh, including the head-moved refusal.
- 57: routing PR reads through a paired computer (`remoteExec`, ghrun.ts:95) with a fake machine.
- 58: the iOS PullRequests decode tests and the view, built and run in the iOS Simulator (heavy.sh, own derived-data folder). Build if the simulator run finds a decode or layout gap.
- 62: Jira JSM audience, comment, assignees on issues (fakes).
- 64: linking issues to sessions (LinkedIssues.tsx, issuelinks.ts) including the "closes the loop" update.
- 65: `list_issues` and `read_issue` tools called with a fake issue service.
Files: S/claude-code/prcheckout.ts, routes.attach.ts, prwatch.ts, prtools.ts, issuelinks.ts, S/pulls/ghrun.ts, S/issues/jira.ts, S/issues/tools.ts, R/plugins/pulls/PrLink.tsx, R/plugins/claude-code/tab/LinkedIssues.tsx, ios/BoathouseKit/Sources/BoathouseKit/PullRequests.swift, ios/Boathouse/Views/Work/PullRequestsView.swift, ios/BoathouseKit/Tests/BoathouseKitTests/PullRequestsTests.swift and new test files.
waitsFor: QF-H (prtools.ts, ghrun.ts), BG-DD (PrLink.tsx).
Order inside the group: after PGR-4, PGR-5 and PGR-6.

### PGR-T5: Fan-out, subagent tab and CLI usage tests (5 rows)

Rows: providers-34, 50, 51, 58, 61.
Tests added:
- providers-34: the one-prompt fan-out start (several models, grouping, one worktree each), not only the helpers.
- providers-50: SubagentTab rendering from a fake subagent stream.
- providers-51: clicking a subagent row in WorkRows and the Settings link routes to the side tab.
- providers-58: limit recovery settings defaults and the snooze or resume or stop choice (CodingEngine.tsx, runner.ts).
- providers-61: `tabs usage limits|tokens|cost` in the daemon CLI against a fake usage route.
Files: R/components/NewTabCoding.tsx, R/lib/sendVariants.ts, R/components/SubagentTab.tsx, R/plugins/claude-code/tab/SubagentTab.tsx, tab/WorkRows.tsx, packages/daemon/src/tabs/main.ts, usage.ts and new test files.
waitsFor: TAB-1 (NewTabCoding.tsx), NM-F1, NM-J1.
Order inside the group: after PGR-15 and PGR-16.

---

# Not applicable

Key format: `<row id or drift key>: <sub-item>`.

- providers-28: open key Mod+Shift+M. Reason: Mod+Shift+M is Tabs's composer mode cycle (comment at R/components/ComposerModel.tsx:87) and a Chrome chord that DECISIONS makes context-sensitive; the picker already opens with Mod+Shift+K in a coding tab and Mod+Shift+L in chat. All other picker keys exist.
- providers-28: update-required model notices. Reason: Tabs has minimum versions for CLIs only (S/providerupdates/manifest.ts), no per-model minimum, so there is nothing to show.
- providers-39: T3's four mode names (Supervised, Auto-accept edits, Auto, Full access). Reason: Tabs's scale Ask first, Auto, Act, Skip is the owner's own vocabulary across the app, settings, iOS and tests; the behaviour gap (an engine-independent accept-edits step) is built in PGR-16.
- providers-02: a separate sign-in folder for Cursor and Grok accounts by overriding HOME. Reason: no documented config-directory variable exists for either CLI (P72-full.md, reason 2) and the engine-launch rules block HOME on purpose; accounts there are named environment sets instead (PGR-11).
- providers-12: bridging T3's own MCP tools to the agent over ACP. Reason: it exposes T3's tool kit; Tabs's equivalent is the MCP gateway, which is off by default and owned by INT-7.
- providers-18: background compaction for Pi and OpenCode. Reason: both run as ACP agents that manage their own context; Tabs has no protocol call to compact them. Claude and Codex are built in PGR-13.
- providers-23: OpenCode 2 moving blocking work to the background when steered. Reason: Tabs has no steering channel into ACP agents.
- providers-forge:aa0541eeec, 5bea5a61bf, e9706b797d: OpenCode interrupt guard. Reason: OpenCode exists in Tabs only as an ACP preset (acp-engine/agents.ts:14); the OpenCode engine plugin was removed (engines.ts:59), and the ACP cancel path is PGR-8's fx item.
- providers-forge:aa0541eeec, 5bea5a61bf, e9706b797d: OpenCode compaction middleware. Reason: same: there is no OpenCode adapter in Tabs to hold middleware.
- server-a:82ce7cbb3e, 7bc4535534: the Codex half (lock around a Codex auth file). Reason: Tabs never reads or writes Codex auth files (secrets rule); only the Antigravity installer half is built (PGR-12).
- server-a:3261011ea2: the cited `existsSync` probes. Reason: they are stat calls that fail fast; T3's stall was in readdir. The real analogue, `discoverInside`, is built in PGR-1.
- git-review-55: agents starting guides for up to 20 PRs. Reason: a model-spending action reachable from an agent tool would break the PR page's owner-presses-only rule (S/pulls/pulls.ts header); the owner starts a guide from the session or PR page.
- providers-46: `tabs policy settings` and `templates` subcommands. Reason: Tabs's policy source is the MDM property list (S/managed.ts), which has no JSON policy file to template; `check` and `show` are built.
- providers-62: speech post-processing model override. Reason: another package owns the row's dictation side (the composer-terminal group's dictation package); confirm it covers the cleanup-model override. Titles, branch names, commit and PR text and review guides are built in PGR-15.
- providers-31: effort bars versus label. Reason: already built (setting `codeEffortDisplay`, settings-registry.ts:275).

# Already fixed

- providers-04 (DONE_RED): the code exists and the red tests are owned by in-flight BG-SV1 (fix/bg-server-engines-cli). Evidence: baseline/build-68a506a21/bg-sv1.names lines 2-4 ("13. status: ..." three cases) and BG-SV1's files include S/plugins/claude-plan/status.test.ts. Not merged yet, so the main session should keep it on the BG-SV1 wait list.
- providers-65: Codex MCP sign-in. Evidence: S/plugins/code-mcp/agentsignin.ts:37-56 (list, login, finish routes), R/plugins/code-mcp/ToolsPage.tsx:152-181, R/plugins/code-mcp/api.ts:31-33. The checker's "Claude only" was wrong. The in-session notice is built in PGR-18.
- git-review-27 (setup progress and cancel in the UI): R/components/NewTabCoding.tsx polls `setupView` and can cancel (setupId, near :293-299). The row stays in PGR-T3 for its missing tests.

# ownerQA (rows with final status NEEDS_REAL_ACCOUNT)

- git-review-59: Forge integrations (GitHub, GitLab, Azure DevOps, Forgejo, Bitbucket, TanStack, Origin). Fake CLIs and REST only; sign in to each real forge and check detection, state, checks and create.
- git-review-60: multiple GitHub accounts (`GH_TOKEN` per repo owner). Needs two real GitHub logins.
- git-review-63: Linear and Jira connections. Needs a real Linear and a real Jira workspace.
- providers-01: vendor presets and the Cursor SDK engine (Antigravity, Kiro, Pi, Muse, fx, OpenCode, Grok). Fake ACP only.
- providers-21: Cursor and Grok Build through the Cursor SDK. Needs a real Cursor account.
- providers-22: Antigravity. Needs a real account.
- providers-24: Pi. Needs the real CLI.
- providers-25: Kiro. Needs a real account.
- providers-26: Muse Code. Needs a real account.
- providers-27: fx. Needs the real CLI and backends.
- providers-56: external quota credits sources. Needs real credit accounts.
- providers-59: usage hubs and HTTP quota sources. Needs a real hub.
Also by hand after the build (unverified labels): GitLab, Azure DevOps and Forgejo PR actions (PGR-4), Cursor and Grok in-app sign-in (PGR-11), the ACP registry install (PGR-9), Claude browser access (PGR-13), Codex Cyber Access (PGR-14), Pi history import (PGR-18).
