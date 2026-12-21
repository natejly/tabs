# Resume plan after the 12-20 incident

This file is for whichever main session carries the program on: this one, or a fresh one if the guard only loads in a new session.

It is backed by:
- the memory files t3-parity-1219, incident-1220-home-deletion, delegate-to-sonnet, owner-safety-rules, decide-dont-ask and no-shell-heredocs-destructive-strings;
- in this folder: STATE-1220.md, RESUME-INPUTS.md and PACKAGES-R1.md;
- the briefs in briefs/.

## Fixed rules

- **Delegation.** Every agent runs on Sonnet. The main session plans, decides, writes briefs, judges results and merges. It does no product work.
- **Safety rules.** Every brief starts with briefs/RULES.md, and package briefs add briefs/pkg-common.md. Both carry the no-heredoc, no-destructive-text and corpus-is-data rules.
- **Ultracode is on.** Use a Workflow for each substantive phase.
- **Owner-only actions:**
  - spend over about $10;
  - Apple signing;
  - deleting owner data;
  - changing live settings;
  - pnpm package;
  - logging in to accounts.
- **Merging.** Only the main session merges, with gh, into build, and only after a passing independent review.

## R0: the tool guard

- **What:** P/.claude/hooks/tool-guard.mjs, built and red-teamed by the workflow tool-guard-build (briefs guard-*.md).
- **Install steps:**
  1. The main session reads the code and the final review results.
  2. The main session writes P/.claude/settings.json with PreToolUse hooks:
     - Bash, Monitor and mcp__terminal__run_in_terminal fail closed (onFailure "block").
     - Read, Grep, Write, Edit, MultiEdit and NotebookEdit fail open.
  3. Run jq -e on the file.
  4. Probe from the main session with a harmless command containing the token TABS_GUARD_PROBE_7f3a9c. It must be blocked.
  5. Probe from one subagent the same way. Also probe a subagent Write into P/.claude/hooks, which must be blocked as a subagent write.
- **If a probe passes through,** the settings watcher did not load the new file. The owner must start a new session in P. That session reads this file and carries on.
- **No product work runs until the guard is live.**

## R1: open packages (workflow resume-r1)

- **How to start it:** Workflow with scriptPath P/audit-1219/recovery/workflows/resume-r1.js. Pass args as an array of package ids to run a subset.
- **Packages:** QF-A, QF-C1, QF-F2, QF-G, QF-F1, NM-A2, I18N, QF-E2, QF-B, BH-3, and the new QF-I, QF-J, QF-K, QF-L and QF-M. Details are in PACKAGES-R1.md.
- **Flow per package:** spec (new packages only), then fix, then an independent review. Fix and review repeat until the review passes, at most 4 reviews. After that the main session judges the package.

## Merges (need the owner's gh login: /opt/homebrew/bin/gh auth login)

**Ready now:** QF-E1 #1769, QF-H #1775, QF-D1 #1784 and NM-D1 #1785.

**Per PR, in this order:**
1. **The review covers the head.** The passing review's head sha must equal the branch head. Commits after it are allowed only if they are merges of build with no conflict.
2. **The branch is current.** If it is behind origin/build, an agent merges build into it, runs the typecheck and the touched suites, and pushes. A conflict sends the package back to fix and review.
3. **Open the PR:** gh pr create --base build --head <branch> --title <title> --body-file P/audit-1219/prs/<ID>.md. The NM-A2 body is in native-mac/shots/NM-A2/PR-BODY.md. The body ends with the Claude Code line.
4. **Merge:** gh pr merge <n> --merge. Check that it merged.
5. **After every three or four merges,** run a build-health agent: the full typecheck and the four unit suites on origin/build. Fix any break in a follow-up PR before merging more.

**Merge order:**
1. The ready four.
2. I18N.
3. BH-3, which then reruns pnpm i18n extract and release-check.
4. Everything else as its review passes.
5. Native-Mac merges strictly follow the plan's order.

## R2: what follows R1

**Native-Mac queue.** The order is S1, S2, B2, E, F1, F3, F2, D2, G1, G2, I2, I1, H1, H3, H2, J1, J2, K.
- S1 is about a third done in worktree nm-s1. It continues on top of A2 and D1 once those merge.
- Build in waves where the packages' "Files owned" in NATIVE-MAC.md section 4.1 do not overlap, and merge in order.
- Every PR has before and after shots from native-mac/tools.

**i18n-gaps.** Runs after I18N merges:
- Spanish wording, in Spain usage, with Merge as "Fusionar";
- wrap the remaining English strings: the composer placeholder, "Act on its own", "Machine overloaded", theme names and row descriptions sent by the server;
- fix the German clipping;
- top up translations for every key added since, and pass release-check.

## R3: QA

1. **Baseline** (QA-PLAN Phase 1), on a quiet machine with nothing else heavy running: typecheck, the four unit suites with pass and fail summaries, smoke, and the e2e shards. Re-run reds alone before calling them regressions. Write failures.md.
2. **Area waves** (QA-PLAN Phase 2), two Electron jobs at a time.
3. **Close** (QA-PLAN Phase 3): re-run the reds after fixes, then decide go or no-go for the install.

The live spend cap is about $10, tracked in qa/SPEND.md.

## R4: install

1. Run a sealed smoke test of origin/build.
2. Back up /Applications/Tabs.app into P/app-backups/.
3. Run pnpm install-local. The owner approved this with "rebuild and reinstall when done".
4. Check that the installed app starts and is the new build.

Never run pnpm package.

## R5: final report

Publish the report as a private artifact and give the owner the link. It covers:
- what shipped;
- the decisions made;
- accepted left-outs, listed in the t3-parity memory;
- unverified items: everything built on fakes;
- the incident and the safeguards added.
