# QF-F2 review 3 (fix/qa-qf-f2, af4987068)
Verdict: pass.

## Base
git fetch origin: branch is 14 commits behind origin/build; `git merge-tree --write-tree --name-only origin/build HEAD` is clean (tree 65e91fa9a). Merges cleanly, so not blocking. Non-iOS files in the diff against build: protocol/index.ts, approvals.ts, devices/mesh.ts, mesh.test.ts, standing.test.ts (all in scope).

## Round 2 blocking items
1. mesh test broken: closed. Round 3 diff (b2c3c16ff..HEAD) is only mesh.test.ts: reads the owner's entry from `GET /api/mesh` (`servers.find(s => s.self)`), asserts status 200 first. mesh + standing + approvals: 51 pass, 0 fail (my run). Negative: mesh.ts reverted to bcffd701e (https name pushed last): mesh.test.ts 4 pass, 1 fail; restored with git checkout HEAD, git status clean.
2. Clean-suite delta: closed on the evidence available. The author's two branch-only names (delegate.test.ts "audit 1128", outside.test.ts "revoke reaches in-flight calls") pass for me alone: 63 pass, 0 fail. The other named failures (approval table golden, mutating routes classified, core imports, WeakMap, prompt budget, snapshot golden) are in files this branch does not touch (the branch's server diff is approvals.ts, mesh.ts, protocol types and two tests), and the author showed them failing on a clean origin/build archive. I did not repeat the full-suite comparison myself (machine at heavy.sh pressure level 2); the changed server files are covered by their own test files, all green.

## Earlier closed items (unchanged since review 2)
Round 2 diff reviewed then; round 3 changed no source. ios-03 gate, ios-12 audio mode, ios-01 LinkGate, detailCut on the pending list: nothing in round 3 touches them.

## Minor
- Swift: ThemeSyncTests.testCatalogMatchesDesktopThemes fails (0x1e1e1e vs 0x171717); neither file is in this branch's diff, so it is build's own failure (same as review 2). EventStreamTests skipped as in the spec.
- Pending list marks a card cut when the summary exceeds 300 characters (Deny-only on the phone, safe direction); should be a line in the PR body.
- prompts.ts detail cut without a flag when only detail is long: pre-existing, covered by the phone's 600-scalar limit.
- Process note: the round 2 heredoc edit of approvals.ts, acknowledged by the author; round 3 used Edit/Write only.
- Base is 14 commits behind build; merge before the PR merges (clean).

## Commands run
- git fetch origin; merge-tree (clean); git rev-list HEAD..origin/build (14).
- tsx --test mesh.test.ts standing.test.ts approvals.test.ts (heavy.sh): 51 pass, 0 fail.
- Negative: mesh.ts at bcffd701e, mesh.test.ts: 4 pass, 1 fail; restored, tree clean.
- tsc --noEmit -p tsconfig.json in packages/server: exit 0.
- swift test --skip EventStreamTests (BoathouseKit): 416 run, 1 failure (ThemeSync, build's).
- pnpm test:scoped --no-e2e from the worktree root: exit 0, 11 of 11 pass in the last suite.
- tsx --test --test-timeout=120000 delegate.test.ts outside.test.ts: 63 pass, 0 fail.
No probe files were needed or created; git status clean at af4987068.
