# QF-M: security stragglers (sec-7-07, sec-7-08, sec-7-09; sec-4-02, sec-4-06, sec-4-07 now covered by build)

## Merge round 3
Merged origin/build 05f2bb194 (merge commit 408c85c33). Build's QF-E2 and QF-F1 work already fixed sec-4-02, sec-4-06 and sec-4-07, so QF-M gave way to build's code on those and keeps only its own three findings. Build's `protocol/src/ownerKeys.ts` (TRUST/CONFIG split) is the one owner-keys module; QF-M's `ownerFields.ts` and its rawCtx edits in built-in plugins are gone.

## What this PR now changes
- **sec-7-07.** Project-file automatic commands run by themselves only while their exact command is pinned (`projectScriptHashes`). Turning project scripts on pins them; a changed command is skipped with one session note and waits for "Approve changed commands" in Settings > Projects. Repos that already had scripts on need one approval.
- **sec-7-08.** A coding session's `schedule_task` create and update ask the owner on a card with the name, schedule, destination and full prompt. List, delete and run-now stay card-free.
- **sec-7-09.** The mission plan card lists each step's workspace and base ref. A step that makes a worktree must name an existing folder inside a project the owner added or the Bot's own home; otherwise it fails before any git command.

## Finding ids
sec-7-07, sec-7-08, sec-7-09 (sec-7.verified.md). sec-4-02, sec-4-06, sec-4-07 (sec-4.verified.md) are fixed on build: tests `plugins/scopeowner.test.ts` and `plugins/devicepanel/installs.test.ts`. Spec: audit-1219/qa/fix-QF-M.md.

## Tests
`plugins/claude-code/projectscripts.test.ts`, `plugins/claude-code/schedtools.test.ts`, `plugins/missions/workspace.test.ts`, `plugins/missions/missions.test.ts`, `routeclass.test.ts` (one line). Proof of failure without the fix is in the spec, Round 1 and Merge round 3.

## Behaviour the owner will notice
- A session asks for a card each time it schedules or changes a scheduled task.
- Settings > Projects shows an "Automatic commands" field when project scripts are on; a changed command waits for approval.
- A mission step with a worktree in a folder outside every added project fails with a message saying to add the project.

Round 4: added a test that PUT /api/claude-code/config drops forged project-script pins, pins the file's automatic commands when the switch turns on, and keeps old pins while on. It fails against build's routes.sessions.ts.

Round 5: after screenshots of Settings > Connections > Claude Code > Project "Automatic commands" (the field sits under Project file scripts, above Worktree layout commands), captured by e2e/pr/fix-qa-qf-m.spec.ts (Playwright, large 1600x1000 and small 900x600, dark), no clipping or overflow (the spec asserts it): approved, changed command waiting with the Approve button, approved after clicking. Paths: audit-1219/prs/screens/QF-M/{approved,unapproved,approved-after}-{small,large}-dark.png.

Round 6: merged origin/build (63 commits behind, clean merge); re-ran tsc (protocol, server, desktop), test:scoped and the e2e spec on the merged head. Added a smallest-window pass (760x480, the app minimum from window.ts) to the spec, which also drops its dead code. All three states at 760x480 show no clipping; the long command wraps and the Approve button stays visible. Paths: audit-1219/prs/screens/QF-M/{approved,unapproved,approved-after}-min-dark.png (plus the refreshed small and large ones).

Round 7: the New tab's worktree setup stage now names only the on-create commands that will run (pinned ones). Unpinned ones are listed as "waiting for your approval in Settings > Projects" (new `setupPlan` in claude-code/projectactions.ts; test in projectscripts.test.ts). contract.test.ts (e) is green on this head and on build: schedtools.ts lives in the claude-code plugin, which holds the gate capability, and (e) judges each file by its owning plugin, so the `ctx.gate.ask` in schedtools.ts needs no change and no RAW_CTX_SITES entry. The earlier "(e) is red on build" claim was wrong and is withdrawn. Repositories that already had project scripts on need one approval.

## Notes
- Review 6 passed at 33184ede5. This PR also carries round 7 (997c33577: the setup stage text names only the commands that will run), which was not reviewed.
- The branch was merged with build acd7a00bc on 2026-12-21. The only conflict was the git.js import line in plugins/claude-code/runner.ts; `NO_EXEC` was dropped because git.ts no longer exports it and nothing else uses it. Protocol and desktop typecheck pass. The server typecheck failed only on build's duplicate `PUT /api/apps/mcp/servers/:id/trust` key in routeclass.test.ts, which MA-3 (#1828) removed before this landed.
- Landed without further QA on the owner's instruction. Still open: contract.test.ts (e). The `ctx.gate.ask` in plugins/claude-code/schedtools.ts sits in other plugins' import closures and needs a structural fix (main-session note QF-M-main7, blocking item 1).

🤖 Generated with [Claude Code](https://claude.com/claude-code)
