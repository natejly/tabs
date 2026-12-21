# Program state, rebuilt 2026-12-20 from git (after fetch) and audit files

origin/build head: f1961cda9 (merge of #1782, 09:40 -0500). The local app checkout is on build at 3cdf169f2 (behind origin). gh is logged out, so PR numbers come from merge commits, review files and fix-*.md.
"Behind" = commits on origin/build not in the branch. "Conflict" = git merge-tree against origin/build.

## QA fixes
Spec: audit-1219/qa/fix-QF-<x>.md (QF-B, E2, I, J, K, L have no spec file anywhere in audit-1219/qa).

| Item | PR | Branch head (origin) | Merged | Worktree (wt.noindex) | Latest review | Remaining blocking |
|---|---|---|---|---|---|---|
| QF-A | #1767 | fix/qa-qf-a c74c43b50 (07:13) | no, behind 0 | qf-qf-a, clean, in sync | QF-A-5 CHANGES | Bot policy skips git -c/-C values; floors miss --git-dir/--namespace/--config-env; xargs placeholder as program; brace-expanded program word; inline interpreter code (attached -c'..', stdin, substitution) |
| QF-E1 | #1769 | fix/qa-qf-e1 750802b5e (06:48) | no, behind 0 | qf-qf-e1, clean | QF-E1-5 PASS | none; ready to merge |
| QF-C1 | #1770 | fix/qa-qf-c1 442346321 (07:02) | no, behind 9, CONFLICT | qf-qf-c1, 68 dirty files (uncommitted work after the push) | QF-C1-4 CHANGES | pageDialogs cancelled map not pruned in confirmFileLink; will-navigate shut() removes internet from net-on pages after a prevented navigation; e2e spec flaky |
| QF-H | #1775 | fix/qa-qf-h 5181a048f (07:00) | no, behind 0 | qf-qf-h, clean | QF-H-5 PASS | none; ready to merge |
| QF-F2 | #1780 | fix/qa-qf-f2 df38666a2 (06:54) | no, behind 29 | qf-qf-f2, clean | QF-F2-1 CHANGES (round 1 fixes pushed, not re-reviewed) | review 1 items: cut-card gate on all approve paths, Talk on background, 100.x http ATS path, first-run link confirmation; re-review needed |
| QF-C2 | #1782 | fix/qa-qf-c2 df4f6f13b | YES | none | pass (C2-3) | none |
| QF-D2 | #1778 | fix/qa-qf-d2 9c2c0e452 | YES | none | pass (D2-2) | none |
| QF-D1 | #1784 | fix/qa-qf-d1 bf6caabfa (07:09) | no, behind 0 | qf-qf-d1, clean | QF-D1-3 PASS | none; ready to merge |
| QF-G | none seen | fix/qa-qf-g 5b5f0f81c (07:00) | no, behind 0 | qf-qf-g, clean | none | needs PR and review |
| QF-F1 | none | no remote branch | no | qf-qf-f1 on f4ebc13ca, 44 files dirty, spec fix-QF-F1.md written | none | uncommitted; commit, push, PR, review |
| QF-E2 | none | no remote branch | no | qf-qf-e2 at build head, 38 files dirty, no spec | none | uncommitted |
| QF-B | none | no remote branch | no | qf-qf-b at build head, 13 files dirty (server heartbeat, plugins), no spec | none | uncommitted |
| QF-I, J, K, L | none | none | no | none | none | never started |

## Native Mac
Spec: audit-1219/native-mac/NATIVE-MAC.md (NM-001..NM-048 findings; 23 packages). Reviews in native-mac/reviews.

| Package | PR | Branch | Merged | Worktree | Review | Notes |
|---|---|---|---|---|---|---|
| NM-0 | #1771 | feat/native-mac-nm-0 9252ea7a1 | YES | none | pass | |
| A1 | #1781 | feat/native-mac-nm-a1 09ea4e873 | YES | none | pass | |
| C | #1777 | feat/native-mac-nm-c b12a3a5cd | YES | none | NM-C-2 pass | |
| A2 | unknown | feat/native-mac-nm-a2 021c4255f (06:57) | no, behind 12, merge clean | nm-a2 clean; nm-a2-base detached with 1 local commit | none | needs PR and review |
| D1 | #1785 | feat/native-mac-nm-d1 11908e52b (07:12) | no, behind 0 | nm-d1 clean | NM-D1-1 PASS | ready to merge |
| S1 | none | no remote branch | no | nm-s1 at build head, 43 files dirty (about 640 lines changed in renderer css) | none | uncommitted |
| S2, B2, E, F1, F3, F2, D2, G1, G2, I2, I1, H1, H3, H2, J1, J2, K | none | none | no | none (nm-shots is a screenshot worktree, 1 dirty, 1 local commit) | none | not started |

## Languages
- Branch feat/i18n-languages, head 35e4b47b4 (07:16) as expected. One commit on top of build head 3155534f6 (behind 0, merge clean).
- Worktree wt.noindex/i18n-langs is clean and in sync with origin.
- No PR (gh logged out). PR body: /private/tmp/claude-501/s/466517303421/scratchpad/pr.md. Spec: audit-1219/i18n/LAYOUT.md. Translations: audit-1219/i18n/out.
- Open follow-ups: Spanish wording consistency; wrap the remaining English strings; translation top-up and release-check before packaging.

## QA baseline (audit-1219/qa/baseline-1220, commit ecfb03ec1, worktree qa-base: 4 dirty png artifacts and 1 local commit)
- Finished:
  - build and install;
  - smoke, 3 of 3 pass;
  - unit logs for protocol, daemon, desktop and server;
  - all four large-dark e2e shards (they ran, but heavily loaded: "Machine overloaded" banners, about 3 to 4.9 hours).
- Did not finish:
  - typecheck is red at this SHA (desktop actions.ts TS2300 duplicate t; fixed on build by 34d87491d);
  - e2e results are not usable as a baseline: failures per shard are 160, 171, 157 and 151 against 141 to 163 passes;
  - triage covers shard 2 only, and no re-runs were done;
  - README promised failures.md, typecheck.log, unit-*.log and smoke.log, none of which exist under those names;
  - the unit logs hold no pass/fail summary lines (parsing them was not finished).
- Shard 2 triage: s2-01 (40, coding tab hook order, already fixed by NM-0), s2-02 (8, stale toast waits), s2-03 (15, stale geometry), s2-04 (23, Settings rebuilt), and more. Most failures are stale tests or already fixed, so the baseline needs a rerun on current build with a quiet machine.

## Other
- Worktree health-3 (branch fix/build-health-3 at 3155534f6, 17 dirty files, unpushed 0) is unfinished health work; no spec found.
- qa-read and qa-tmp: qa-read has 1 local commit; qa-tmp is not a git repo.
- audit-1219/MERGED-DURING-SKIP.md and INCIDENT-1220.md exist; not reviewed here.

## Next actions
1. Open PRs (needs owner gh login, or push/PR by the owner) for i18n-languages, QF-G, NM-A2; confirm PR numbers.
2. Merge the passing ones (owner only): QF-E1 #1769, QF-H #1775, QF-D1 #1784, NM-D1 #1785. Check each for a clean merge first (all are behind 0).
3. QF-A: round 6 for the five bypass classes (shared git subcommand parser, xargs placeholder, brace word, inline interpreter code), then review.
4. QF-C1: merge origin/build (conflict), fix the two blockers, decide what the 68 dirty files are, then review.
5. QF-F2: merge build (29 behind), re-review round 1 fixes.
6. Commit or discard the dirty worktrees: QF-F1 (spec exists), QF-E2, QF-B, NM-S1, health-3; then review and PR each.
7. Continue the native-Mac queue in order: S1, S2, B2, E, F1, F3, F2, D2, G1, G2, I2, I1, H1, H3, H2, J1, J2, K. Rebase NM-A2 on build.
8. Define and run QF-I, J, K, L, or drop them. They have no spec.
9. After merges: rebuild the QA baseline on a quiet machine, with typecheck, unit summaries and e2e re-runs, then the full QA round, the translation top-up, package and install, and the final report.
