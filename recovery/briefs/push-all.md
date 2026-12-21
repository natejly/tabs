# Brief: push all local code to GitHub (2026-12-20)

Read RULES.md first.

## Goal

The owner asked: "push all code". Every piece of code that exists only on this Mac must end up on GitHub (natejly/tabs), on a branch, so that nothing can be lost again:
- uncommitted changes;
- unpushed commits;
- unpushed local branches;
- stashes.

Nothing is merged. build, main and master are never pushed. Git authenticates through the macOS keychain, and a dry-run push works. Set GIT_TERMINAL_PROMPT=0 on every git command that talks to origin.

- **P** = /Users/natejly/Desktop/personal-agent.
- **The repository** is P/app.

## Scope

- **Worktrees:** every worktree of the repository, listed by git -C P/app worktree list --porcelain. There are about 95.
- **Skip, and report read-only** (dirty count and unpushed count):
  - worktrees under P/app/.claude/worktrees, which are locked sessions of the owner's Tabs app;
  - entries marked prunable, whose folder is missing. Never prune them.
- **P/app itself** is the owner's working copy. Never change its index, branch, HEAD or working tree: no add, commit, checkout, merge or reset there. Snapshot its untracked code without touching it (case 5).
- **Local branches** that no worktree has checked out (git -C P/app for-each-ref refs/heads) also count.
- **Stashes** count too. To list them without typing the stash command, use git -C <dir> log -g --format='%H %gd %gs' refs/stash. Never pop, drop or apply a stash.
- Ignore everything outside this repository. P/refs is untrusted: never touch it.

## Inventory first

For each worktree, record:
- the branch, or that the HEAD is detached;
- the HEAD sha;
- whether a merge or rebase is in progress (MERGE_HEAD, rebase-merge, rebase-apply);
- the number of dirty files (git status --porcelain);
- the number of unpushed commits: git rev-list --count HEAD --not --remotes;
- whether the branch has an upstream on origin.

## Never commit

- **Build and tool output:** node_modules, dist, out, build, release, coverage, test-results, playwright-report, .turbo, .vite, .cache, *.log and .DS_Store.
- **Scratch:** .superpowers/ folders and temp folders.
- **Large binaries:** screenshots, videos and other binaries over 1 MB. List them in the report instead.
- **Secrets:**
  - .env and .env.* files (except .env.example, .env.sample and .env.template);
  - *.pem, *.key, *.p12 and *.pfx files;
  - id_rsa* and id_ed25519* files;
  - files named like credentials or tokens.

How to stage safely:
1. Run git add -A.
2. Unstage the excluded paths with git restore --staged -- <paths>.
3. Check the result with git diff --cached --stat.
4. Scan the staged diff for secret patterns: sk-, ghp_, gho_, github_pat_, xox, AKIA, PRIVATE KEY, and long bearer tokens. Print only the file names, never the matched text. Unstage any file that matches, and report it.

## Commit messages

- Write each message to a file under $TMPDIR with the Write tool, then use git commit -F, or git commit-tree -F for the snapshots.
- **Subject:** "WIP snapshot: <package or worktree> (backup 2026-12-20)". Use the package name where it is known; RESUME-INPUTS.md in P/audit-1219/recovery describes qf-qf-f1, qf-qf-e2, qf-qf-b, health-3, nm-s1 and qf-qf-c1.
- **Body:** one or two lines on what the changes are, and the file count.
- **Last line:**

      Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>

## How to push, case by case

1. **A worktree on a branch, with uncommitted changes and no merge in progress:**
   1. Commit on the branch.
   2. Run git push -u origin <branch>.
   3. If the remote branch exists and has commits the local branch lacks, do not force and do not merge. Push to refs/heads/backup/<branch>-20261220 instead.
2. **A worktree on a branch, clean, with unpushed commits:** push the same way, with the same divergence rule.
3. **A detached HEAD with unpushed commits or changes:**
   1. Commit any changes on the detached HEAD.
   2. Run git push origin HEAD:refs/heads/backup/<worktree folder name>-20261220.
4. **A merge in progress** (expected in P/wt.noindex/qf-qf-c1, which is mid-merge of origin/build). Do not conclude the merge, do not abort it, and do not touch its index. Snapshot it with a temporary index instead, in ONE Bash command. Set GIT_INDEX_FILE=<a file under $TMPDIR> as a prefix on each of these git commands:
   1. git read-tree HEAD
   2. git add -A
   3. unstage the excluded paths
   4. git write-tree

   Then run git commit-tree <tree> -p HEAD -p MERGE_HEAD -F <msg file>, and push the result to refs/heads/backup/qf-c1-merge-wip-20261220. Afterwards, confirm that the worktree's real git status is unchanged: still mid-merge, with the same counts as before.
5. **P/app, the owner's checkout.** Its untracked items are .gitattributes, .superpowers/ and packages/desktop/native/notch/.
   - Snapshot it the same way as case 4, but with one parent (-p HEAD only).
   - Include .gitattributes and packages/desktop/native/notch/. Leave out .superpowers/.
   - Push to refs/heads/backup/app-checkout-untracked-20261220.
   - Afterwards, confirm that P/app's git status is unchanged.
6. **Local branches** that no worktree has checked out, with unpushed commits: run git push origin <branch>:refs/heads/<branch>, with the same divergence rule. A local build, main or master branch with unpushed commits goes to refs/heads/backup/<name>-local-20261220 instead.
7. **Stashes:** push each entry with git push origin "<sha>:refs/heads/backup/stash-<worktree or app>-<n>-20261220".

## Never

- Push build, main or master.
- Force-push, or push with --all, --mirror or --tags.
- Delete or prune a branch or a worktree, reset --hard, or check out over changes.
- Run builds or tests. They are not needed.
- Open PRs: gh is logged out.

## Verify

- After every push, check that git ls-remote origin refs/heads/<name> equals the sha you pushed.
- At the end, rerun the inventory. Every worktree you did not skip must show:
  - nothing unpushed, against its branch or its backup;
  - dirty files only on excluded paths.

## Report

Write P/audit-1219/recovery/PUSHED-1220.md with the Write tool. Include:
- one table row per worktree, branch or stash that had local work: what it was, what you did (commit sha, number of files committed, ref pushed), and the files excluded with the reason;
- the skipped locked and prunable worktrees, with their read-only counts;
- anything that failed.

Finish with a short plain-text summary, under 300 words.
