# Brief: rebuild the program state from git and the audit files (read-only)

Read RULES.md first.

## Context

This program's workflow records were deleted on 2026-12-20, so the real state must be rebuilt from git and the audit files before work resumes. The GitHub CLI is logged out: use git, not gh.

- **Repository:** /Users/natejly/Desktop/personal-agent/app. The remote origin is natejly/tabs. PRs merge into the "build" branch with merge commits.
- **Worktrees:** /Users/natejly/Desktop/personal-agent/wt.noindex/*. There are also locked session worktrees under app/.claude/worktrees; they are read-only, never touch them.
- **Program memory:** read /Users/natejly/.claude/projects/-Users-natejly-Desktop-personal-agent/memory/t3-parity-1219.md.

## Steps

1. **Fetch.** Run git -C /Users/natejly/Desktop/personal-agent/app fetch origin --prune
   This is the only write, and it touches only remote-tracking refs. If it fails, report why and continue with the local refs.
2. **List merged work.**
   - List the merge commits on origin/build since 2026-12-18: git log origin/build --merges --since=2026-12-18 --format='%h %ci %s'
   - Parse the PR numbers and branch names.
   - Map each one to its package id (P*, C*, NM-*, QF-*, i18n), using the branch names and the audit files.
3. **Report each item below.** For each, give:
   - its branch name(s) on origin, with the head commit and date;
   - whether it is merged into origin/build (git merge-base --is-ancestor);
   - its local worktree: path, clean or dirty, and any commits not on origin;
   - the PR number if known, from the audit files or merge commits;
   - the latest review verdict and the remaining blocking issues, from /Users/natejly/Desktop/personal-agent/audit-1219/qa/reviews/ and audit-1219/qa/fix-*.md;
   - the spec file that defines it.

   The items:
   - **QA fixes:** QF-A (#1767), QF-E1 (#1769), QF-C1 (#1770), QF-H (#1775), QF-F2 (#1780), QF-C2 (#1782), QF-D2 (#1778), QF-D1, QF-F1, QF-G, QF-E2, QF-B, QF-J, QF-I, QF-K, QF-L. Find the file that defines the QF packages; search audit-1219/qa/.
   - **Native Mac:** every package in audit-1219/native-mac/NATIVE-MAC.md: NM-0, A1, A2, C, D1, S1, S2, B2, E, F1, F3, F2, D2, G1, G2, I2, I1, H1, H3, H2, J1, J2, K.
   - **Languages:** feat/i18n-languages. The expected head is 35e4b47b4, the worktree is /Users/natejly/Desktop/personal-agent/wt.noindex/i18n-langs, and the PR body is in audit-1219/i18n or in /private/tmp/claude-501/s/466517303421/scratchpad/pr.md.
   - **QA baseline:** audit-1219/qa/baseline-1220. Report what finished and what did not.
   - **Anything else** in audit-1219 that looks unfinished.
4. **Write the report** with the Write tool to /Users/natejly/Desktop/personal-agent/audit-1219/recovery/STATE-1220.md: one table per track, then the next actions per item. Return the same data as the structured result.

Do not change any branch, worktree, repo file or remote. Apart from git fetch and the report, work read-only.
