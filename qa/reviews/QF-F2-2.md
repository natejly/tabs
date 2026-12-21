# QF-F2 review 2 (fix/qa-qf-f2, b2c3c16ff)
Verdict: changes.

## Base
git fetch origin: branch is 0 commits behind origin/build; merge-tree --write-tree is clean (tree 14a120ef6). Round 2 diff (2a0ee3cdd..HEAD) is 11 files, in scope (detailCut on pending list, WorkflowsView `self` fix, tests).

## Closed items
- Round 1 blocker ios-03 (cut-card gate on every path): still in place after the merge; every non-deny path reads `canApprove` (ApprovalRules.ui, AppState.resolve/makeRule, PeerApprovalCard, resolvePending, Home NeedsYouCard, Settings list + `answer`). Only direct `api.resolveApproval` callers are Settings `answer` (gated) and WorkView peer card (gated, round 1).
- Round 1 blocker ios-12 (audio mode kept), ios-01 (LinkGate, alert on PairingView): present, unchanged by the merge.
- Round 2 detailCut on pending list: server `Approvals.pending()` returns detail/command (capped 1000) and `detailCut` when the card was cut or the list shortened summary (>300) or text (>1000). Probe (deleted) with summary lengths 300 / 301 / 1000: cut flag undefined / true / true, summary capped to 300. Boundary is right. Notification Approve: category chosen from ApprovalBody, but `resolvePending` refuses any non-deny answer for a cut pending card, so a mismatch between the two cannot approve a cut card.
- standing.test.ts new test fails without the fix: reverted approvals.ts + protocol/index.ts to 2a0ee3cdd, "GET /api/approvals carries the card text..." fails (9 pass, 1 fail); restored, git status clean. With the fix: standing + approvals + probe = 49 pass, 0 fail.
- Swift testPendingListCutCardIsDenyOnlyAndSensitive passes (416 run). Not run against the old source: it fails to compile there by construction (`canApprove`, `detail`, `detailCut` do not exist on PendingApproval). I did not run that negative.
- WorkflowsView.swift:19 fixed (`s.\`self\``). `xcodebuild build -project ios/Boathouse.xcodeproj -scheme Boathouse -destination 'generic/platform=iOS Simulator' CODE_SIGNING_ALLOWED=NO`: BUILD SUCCEEDED (my run).
- Server typecheck (`tsc --noEmit -p tsconfig.json`): clean (the only error was in my own probe file, since deleted).

## Blocking
1. The round 1 ios-09 server test is broken. `packages/server/src/plugins/devices/mesh.test.ts` "self lists the https serve name before the plain-http tailnet addresses" fails at HEAD, alone and in the full suite: `TypeError: Cannot read properties of undefined (reading 'map')` at line 112. `GET /api/mesh/self` requires a link token (`asPeer`, mesh.ts:266) and the test calls it with the owner/default token, so the body is the 403 error, not a MeshServer. Repro: `pnpm exec tsx --test src/plugins/devices/mesh.test.ts` in packages/server (4 pass, 1 fail). Net effect: the claimed proof for "https name first" does not exist. Fix: read the self entry through an allowed route (`GET /api/mesh` servers[self]) or call `/api/mesh/self` with a peer link token, and confirm it fails when serve is not pushed first (revert the mesh.ts ordering).
2. Not verified: a clean full server suite. My full run (`pnpm test` in packages/server via heavy.sh, machine under pressure) gave 6553 tests, 59 failures. The author blamed load and the parent commit for the rest; I did not compare against origin/build, so I cannot call the other failures pre-existing. Failures in files this branch touches or near it: the mesh test above, "approval table golden" (approvaltable.test.ts, the author says it fails on the parent too, not checked by me), "every mutating route is classified owner/device/mixed/public", "core imports no specific plugin..." (4300/4301), "no raw WeakMap<Ctx>", "prompt budget", "snapshot golden". Fix direction: run the same full suite on a clean origin/build checkout (or the same files on build) and list the delta; the delta must be empty apart from item 1.

## Minor
- Swift suite: 416 run, 1 failure, ThemeSyncTests.testCatalogMatchesDesktopThemes (expects dark bg 0x171717, catalog has 0x1e1e1e from build's NM-A1 tokens). ThemeTokens.swift and the test are identical to origin/build, so this is build's problem, not this package. EventStreamTests were skipped as in the spec (not re-checked).
- Server `pending()` marks a card cut whenever the summary exceeds 300 characters, so such cards become Deny-only on the phone even if short in the chat. Safe direction; the owner may notice it. Worth a line in the PR body.
- prompts.ts:291 sets detail with slice(0,1000) but detailCut only when rawCommand exceeds 1000; a long detail with a short command is cut without the flag. Pre-existing and covered on the phone by the 600-scalar limit, so no bypass found.
- Process note in the spec: approvals.ts was edited with a shell one-liner heredoc, against RULES.md rule 1. The diff itself is fine.

## Commands run
- git fetch origin; git rev-list --count HEAD..origin/build (0); git merge-tree --write-tree --name-only origin/build HEAD (clean).
- swift test --skip EventStreamTests (BoathouseKit): 416 run, 1 failure (ThemeSync, pre-existing on build).
- tsc --noEmit server: clean apart from my deleted probe.
- tsx --test standing.test.ts approvals.test.ts + probe: 49 pass, 0 fail. Negative run (source reverted): standing new test fails; tree restored, clean.
- xcodebuild simulator build, unsigned: BUILD SUCCEEDED.
- pnpm test (server): 6553 tests, 6451 pass, 59 fail (see blocking 2).
- tsx --test mesh.test.ts: 4 pass, 1 fail (blocking 1).
Probe file removed; git status clean at b2c3c16ff.
