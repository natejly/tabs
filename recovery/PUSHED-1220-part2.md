# Push all, part 2 (2026-12-20)

## Part 1: repaired branches

| Branch | New commit | ls-remote matches | `git diff --quiet <pre> HEAD` |
|---|---|---|---|
| fix/linux-claude-code-spawn | 96554e72e8a704e6a2e70769560f52fc54c7fb76 | yes | exit 0 (tree equals f9b2e3e8da56) |
| feat/ios-chat-first | 9e790e0875ddba4e12012ddca10742fd250069b9 | yes | exit 0 (tree equals cfcb2d84f093) |

Start-state checks all passed (clean worktree, branch checked out, HEAD and origin equal to the snapshot commit). The index matched the pre-snapshot sha before each commit. Both pushes were fast-forwards. wt-install-src was not touched.

## Part 2: internal refs

Local refs outside refs/heads, refs/remotes and refs/stash: 676. I ran `git fetch origin` first, so "not on GitHub" was measured against current remote refs (this also updated remote-tracking refs).

Candidates (count of unpushed commits above 0): 605.

| Namespace | Candidates |
|---|---|
| refs/boathouse/checkpoints | 126 |
| refs/t3/orchestration-v2 | 479 |
| refs/pr/* | 0 |
| refs/tags/archive/* | 0 |

The other 64 boathouse checkpoints, refs/pr/* (including 1262 and 1263) and the archive tag already had every commit on GitHub (the Part 1 pushes carried them). No ref was skipped for that reason except those.

### Size
- Objects reachable from candidates and not from remotes: 4509 (3015 blobs).
- Total blob size: 43.82 MiB.
- Largest blob: packages/server/src/approvaltable.golden.json, 398720 bytes.
- Blobs over 50 MiB: 0. Nothing over 95 MiB.

### Secret scan (paths and rule names only)
80 blob matches, 52 distinct paths, all content rules (no path-name matches). Rules hit: sk-ant-, sk-proj-, ghp_, xoxb-, AKIA, AIza, private-key-header. Per brief, none were judged harmless; every candidate reaching one is excluded.

Paths whose same content also matches on origin/build (so already public, likely test fixtures):
clients/browser-extension/display.js (AIza); docs/audits/memory-audit-2026-12-01.md (sk-ant-); packages/daemon/src/hardening.test.ts (sk-ant-, ghp_); packages/desktop/e2e/fixtures.ts (sk-ant-); packages/desktop/e2e/pr/{feat-chat-notices-to-toasts, feat-code-import-search, feat-goal-in-details, fix-autoreconnect-e2e, fix-goal-resend, friction-2026-11-07-status-clock, ux-states}.spec.ts (sk-ant-); packages/protocol/src/display.test.ts (ghp_, AKIA); packages/protocol/src/display.ts (AIza); packages/protocol/src/redact.test.ts (sk-ant-, sk-proj-); packages/server/src/{inbox, loop, routeclass, context, hardening, triggers}.test.ts (sk-ant- or ghp_); packages/server/src/secrets-canary.test.ts (sk-ant-, sk-proj-, ghp_, xoxb-); packages/server/src/plugins/activity/narrator.test.ts; botcomputer/botcomputer.test.ts; boathouse-browser/parity.test.ts; claude-code/{handoff, import, ownerstart, parity, prompts, reviewguide, robust, sendmedia, shipself, routes.git, store}.test.ts; claude-plan/{client, status}.test.ts; code/code.test.ts; health/summary.test.ts; insight/insight.test.ts; memory/audit.test.ts (sk-ant-, ghp_, AKIA, private-key-header as listed by the scan); scripts/perf-bench.mjs (sk-ant-).

Paths matching only in the unpushed refs (not on origin/build), all sk-ant-, all in the 3 refs that carry them:
packages/desktop/src/test/visibility.test.ts; packages/server/src/plugins/claude-code/{attachroutes, control, controlloop, fakesdk, phrases, runner, tools}.test.ts (fakesdk.ts is not a test file name); packages/server/src/plugins/claude-plan/providers.test.ts; packages/server/src/providers/background.test.ts.

### Excluded refs: 126
- 125 of refs/boathouse/checkpoints/*, including the notch-helper checkpoint refs/boathouse/checkpoints/4608d3eb-83ea-4d4e-bb73-39cd335acd88/4-pre (also 1-end, 2-end, 2-pre, 3-end, 3-pre of the same session). Only 1-pre of that session was pushed.
- 1 of refs/t3/orchestration-v2: refs/t3/orchestration-v2/checkpoints/MTk1Y2NmYjg0ZjMxOGY0NGFhODM2OWUyMzhiMTAwNGQ/ordinal/1.

The full list is in /private/tmp/claude-501/s/466517303421/scratchpad/excluded.txt. The notch-helper Swift sources are therefore still unbacked-up. Decision needed from the owner: confirm the matches are test fixtures (most are on build already) and push those refs, or strip the offending files.

### Pushed
479 refs (1 boathouse checkpoint, 478 t3 orchestration-v2), as refs/backup/20261220/<rest>, in 5 batches of up to 100. GitHub accepted the namespace (the dry run only lists refs, so the first real batch was the true test; it succeeded).

### Verification
- `git ls-remote origin 'refs/backup/20261220/*'`: 479 refs, all shas equal local (0 differences).
- Fetch into refs/remotes/origin-backup/20261220/* succeeded.
- `git rev-list --count --all --not --remotes`: 127. All 127 commits are reachable only from the 126 excluded refs (0 outside them).
- origin build f1961cda9, main cee73f907 unchanged.
