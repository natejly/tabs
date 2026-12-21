# P107 Worktree layout commands and fast checkout (full pass)

## Built (all 3 rows)
- git-review-35 / threads-projects-58: `worktreeLayout.create` / `remove` in `.tabs/project.json`. Server: `wtlayout.ts`, `projectfile.ts` (parseLayout), hooks in `git.ts` removeWorktree. Env: TABS_PROJECT_ROOT, TABS_WORKTREE_ROOT, TABS_WORKTREE_PROJECT_PATH, TABS_WORKTREE_BRANCH, TABS_WORKTREE_BASE, TABS_WORKTREE_REPOSITORIES. 10 minute timeout, serialised per project, cancel aborts it. The result is checked to be a git worktree of the project on the branch; a failed create rolls back (runs approved remove, prunes, removes the empty root).
  Approval: exact command strings, SHA-256 stored in `CodeRepo.layoutApproved`, set only by an owner request (POST /api/claude-code/repos/:id/layout/approve, which rejects a string that differs from the file now); a changed string asks again. Unapproved = New task refused (409) with the reason. Sessions that read untrusted content, agent worktree moves and forks refuse in a layout project. Settings > Projects shows both commands whole with Approve / Withdraw.
- git-review-31: Labs switch `fastWorktree` (default off), macOS only. `fastcheckout.ts`: ordinary checkout seeds a clone cache (`cp -c -R`) per commit under `<dataRoot>/wt-cache`; later worktrees of that commit are made `--no-checkout`, filled by clones, adopted with `git reset -q`, verified clean, else full `reset --hard`. Falls back to the normal checkout for other drives, sparse paths, submodules, any `filter=` in .gitattributes (LFS), remote machines, no cache for the commit.

## Left out
None.

## Settings added
- Labs "Fast worktree checkout" (`fastWorktree`, default off), registry id `coding.fast-worktree`, on Settings > Worktrees (coding page).

## QA later
- Real project with worktreeLayout: approve, start a task, check the workspace, delete the session (remove runs), edit the command (approval drops).
- Fast checkout on a big repo: time vs normal, `git status` clean, executable bits, a repo on another drive.
- Allowlist additions in git.ts: `worktree add --no-checkout`, `reset -q`, `reset -q --hard`.
- Not run: Electron UI of the new Settings rows (typecheck only).
- Pre-existing, not mine: PrDetail.tsx syntax error on origin/build (TS1005), ModelSelect/cli-chat typecheck errors, worktreesettings.test.ts load-order failure (routineTools).
