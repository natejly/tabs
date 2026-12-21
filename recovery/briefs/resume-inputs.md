# Brief: gather the inputs needed to resume the open packages (read-only)

Read RULES.md first. This task is read-only. The only file you write is the report, with the Write tool.

## Context

The program's workflow scripts and journals were deleted on 2026-12-20, so some package definitions may have lived only in those scripts. The verified state is in /Users/natejly/Desktop/personal-agent/audit-1219/recovery/STATE-1220.md. Read it first.

The main session will write new briefs from your report. It needs facts, with file paths, not opinions.

- **Repository:** /Users/natejly/Desktop/personal-agent/app, with worktrees in /Users/natejly/Desktop/personal-agent/wt.noindex/.
- **Audit files:** /Users/natejly/Desktop/personal-agent/audit-1219/, including qa/, native-mac/, i18n/ and recovery/.
- **Git:** use only read-only commands: status, diff, log, show, merge-tree, rev-list, ls-files.

## For each item, report

### Open PRs and branches
These are QF-A #1767, QF-C1 #1770, QF-F2 #1780, QF-G (fix/qa-qf-g) and NM-A2 (feat/native-mac-nm-a2). For each, report:
- the spec file path, and its scope in 3 to 5 lines;
- the latest review file path, with each blocking item in one or two lines. Quote short key phrases;
- for QF-C1: what conflicts with origin/build (git merge-tree --write-tree origin/build origin/fix/qa-qf-c1 lists the conflicted files);
- for QF-C1: what its 68 uncommitted files are:
  - group them by area;
  - say whether they look like the fix for the review-4 blockers, or something else;
  - say whether tests are included.

### Uncommitted worktrees
These are qf-qf-f1, qf-qf-e2, qf-qf-b, health-3 and nm-s1, all under wt.noindex. For each, report:
- the base commit;
- git diff --stat, summarised by area;
- what the changes do, in 3 to 8 lines;
- which spec or finding ids they implement;
- whether they look complete;
- whether tests were added or changed;
- whether anything looks risky or unrelated.

### Package definitions
- Find where QF-B, QF-E2, QF-I, QF-J, QF-K and QF-L are defined: their scope and the finding ids they cover. Search audit-1219 for each id, using the Grep tool.
  - Likely places are the QA triage or findings files and any plan that lists the QF packages.
  - If one is not defined anywhere, say so, and list the open QA findings that no merged or open QF package covers.
- For native Mac, give one line per remaining package (S1, S2, B2, E, F1, F3, F2, D2, G1, G2, I2, I1, H1, H3, H2, J1, J2, K): what it changes and its NM finding ids, from audit-1219/native-mac/NATIVE-MAC.md.
- From audit-1219/qa/QA-PLAN.md: the phases still to run after the baseline, in 5 to 10 lines.
- From audit-1219/i18n: what the "translation top-up" and "release-check" steps are, and which command runs each.

## Output

Write /Users/natejly/Desktop/personal-agent/audit-1219/recovery/RESUME-INPUTS.md with one section per item above. Keep it factual, with paths. It may be long, but use no filler.

Finish with a short plain-text summary, under 300 words, of anything surprising: risky diffs, missing definitions, or conflicts.
