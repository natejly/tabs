# Brief: push all code, part 2 (2026-12-20)

Read RULES.md first.

- **P** = /Users/natejly/Desktop/personal-agent.
- **The repository** is P/app.

Set GIT_TERMINAL_PROMPT=0 on every git command that talks to origin. Write files only with the Write tool. Write commit messages to a file and pass it with git commit -F. Every message ends with:

    Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>

Part 1 of the push (PUSHED-1220.md in P/audit-1219/recovery) put every worktree, branch and stash on GitHub. This part fixes two branches that push damaged, then backs up the internal refs it skipped.

## Part 1: repair two branches

**What went wrong.** The backup snapshot committed changes nobody intended to two branches:
- 54 deleted files on one branch;
- a deleted shared Xcode scheme and a rewritten project.pbxproj on the other.

Both pre-snapshot tips are already merged into origin/build.

**Goal.** Each branch's tip tree equals its pre-snapshot tree again. Do not rewrite history.

| Worktree | Branch | Snapshot commit (current tip, also on GitHub) | Pre-snapshot tip |
|---|---|---|---|
| P/wt-linux-cc | fix/linux-claude-code-spawn | 1d30b39420836b88cdafc42c39aa42a1ba63f512 | f9b2e3e8da5626c077291edad0119f5cba576965 |
| P/wt-ios-chat-first | feat/ios-chat-first | 67da1317782bd81602bea27a2e2d1457bde98d2a | cfcb2d84f093644a621f22896fe2a2004929a2b0 |

**For each row:**
1. **Check the starting state.** If any of these fails, stop work on that branch and report it:
   - git status --porcelain in the worktree is empty;
   - the branch is checked out there;
   - HEAD equals the snapshot commit;
   - git ls-remote origin refs/heads/<branch> also equals the snapshot commit.
2. **Restore the tree:** git -C <worktree> restore --source=<pre-snapshot sha> --staged --worktree -- .
3. **Check the index:** git -C <worktree> diff --cached --quiet <pre-snapshot sha> must exit 0. git status --porcelain must show only staged entries, with no untracked files.
4. **Commit.**
   - Subject: "Restore files removed by the 12-20 backup snapshot".
   - Body: one line naming the snapshot commit and what it changed, then "The tree is back to <pre-snapshot short sha>; the snapshot stays in history."
   - The last line is the Co-Authored-By line above.
5. **Check the tree:** git -C <worktree> diff --quiet <pre-snapshot sha> HEAD must exit 0.
6. **Push:** git -C <worktree> push origin <branch>. This is a fast-forward; never force. Then check that ls-remote equals the new HEAD.

Leave P/wt-install-src and its backup branch alone.

## Part 2: back up the internal refs that were never pushed

These local refs have never been pushed:
- refs/boathouse/checkpoints/*, 190 coding checkpoints made by the Tabs app;
- refs/t3/orchestration-v2/*, 479 refs;
- refs/pr/1262 and refs/pr/1263;
- one tag under refs/tags/archive/.

About 631 commits reachable from local refs are not on GitHub. At least one checkpoint holds Swift sources that exist nowhere else: refs/boathouse/checkpoints/4608d3eb-83ea-4d4e-bb73-39cd335acd88/4-pre, the notch helper.

### 1. Find the candidates

List every local ref outside refs/heads/, refs/remotes/ and refs/stash, with its sha (git for-each-ref). For each one, count its commits that are not on GitHub with git rev-list --count <sha> --not --remotes. The candidates are the refs with a count above 0. Record how many candidates each namespace has.

### 2. Check the size

List the objects reachable from the candidates but not from --remotes, using git rev-list --objects piped to git cat-file --batch-check. Record:
- the total blob size in MiB;
- the largest blob and its path;
- the number of blobs over 50 MiB.

If any blob is over 95 MiB, exclude every candidate that reaches it, and report it.

### 3. Scan for secrets

Scan every blob from step 2. Print only the path and the rule name, never the matched text and never file contents.
- **Paths:**
  - .env and .env.* (but not .env.example, .env.sample or .env.template);
  - *.pem, *.key, *.p12, *.pfx and *.keychain;
  - id_rsa* and id_ed25519*;
  - credentials*;
  - .npmrc, .netrc and .git-credentials.
- **Contents:** sk-ant-, sk-proj-, ghp_, gho_, ghs_, github_pat_, xoxb-, xoxp-, AKIA followed by 16 upper-case letters or digits, AIza followed by 35 characters, and "-----BEGIN" followed by a PRIVATE KEY header.

**How:** write a small Node script with the Write tool under $TMPDIR. It streams blob ids into git cat-file --batch and tests each blob in memory. Node is /Users/natejly/.nvm/versions/node/v22.23.5/bin/node.

**When a blob matches:**
- Exclude every candidate that reaches it.
- For each match, report the ref, the path and the rule name.
- Also report whether the same path holds a match on origin/build too, which would make it a test fixture that is already public. Do not decide that a match is harmless. Exclude it and report it.

### 4. Push under a backup namespace

For each remaining candidate refs/<rest>, push <sha>:refs/backup/20261220/<rest> to origin.
- Push in batches of about 100 refspecs per git push.
- Before the first real batch, push one refspec with --dry-run to confirm that GitHub accepts the refs/backup/ namespace.
- If GitHub rejects the namespace, stop and report. Do not fall back to branches.

### 5. Verify

1. Every pushed ref in git ls-remote origin 'refs/backup/20261220/*' must equal its local sha.
2. Run git fetch origin '+refs/backup/20261220/*:refs/remotes/origin-backup/20261220/*'.
3. git rev-list --count --all --not --remotes must print 0, or only the commits that are reachable solely from excluded refs. Report the number either way.

### Never
- Push build, main or master.
- Force-push.
- Delete, rename or change any local or remote ref, apart from the commits and pushes above and the fetch in step 5.
- Change the original internal refs.
- Run gc, prune or repack.
- Run builds or tests.
- Touch P/app's index, branch or working tree.

## Report

Write P/audit-1219/recovery/PUSHED-1220-part2.md with the Write tool. Include:
- **Part 1, per branch:** the new commit sha, whether ls-remote matches, and the result of the tree-equality check.
- **Part 2:**
  - the number of candidates per namespace;
  - the size figures;
  - the secret-scan matches, as paths and rule names only;
  - the excluded refs;
  - the number of refs pushed;
  - the verification figures.

Finish with a plain-text summary of under 200 words.

## Independent verification (for the verifier agent only)

You did not do the work above. Check it from git, not from the report.

1. **Part 1, for both branches:**
   - The ls-remote sha equals the local branch sha, which equals the worktree HEAD.
   - git diff --quiet <pre-snapshot sha> <tip> exits 0.
   - git rev-list <pre-snapshot sha>..<tip> lists exactly two commits: the snapshot and the restore.
   - The worktree is clean.
   - Files the snapshot deleted exist on disk again. Get the list from git show --name-status <snapshot sha>.
2. **Part 2:**
   - The number of refs in git ls-remote origin 'refs/backup/20261220/*' equals the number the report says were pushed.
   - Spot-check five refs of your choice: local sha equals remote sha.
   - git rev-list --count --all --not --remotes equals the number the report gives.
3. **Secret scan, done again by you:**
   - Scope: the blobs reachable from refs/remotes/origin-backup/* but not from the other remote refs. Use git rev-list --objects --glob='refs/remotes/origin-backup/*' --not --exclude='refs/remotes/origin-backup/*' --remotes.
   - Rules: the same ones as step 3 of Part 2.
   - Print paths and rule names only.
4. **Protected refs on GitHub are unchanged:**
   - refs/heads/build is f1961cda9 (compare by prefix);
   - fix/qa-qf-e1 is 750802b5e;
   - fix/qa-qf-h is 5181a048f;
   - fix/qa-qf-d1 is bf6caabfa;
   - feat/native-mac-nm-d1 is 11908e52b.

   Also check that refs/heads/main exists, and record its sha.

Change nothing: no commits, no pushes, no ref changes. Return the verdict "pass" or "changes", with one item per problem.
