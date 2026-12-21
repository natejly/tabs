# BC-5 handoff (round 2, feat/bc-5-tree-mode, head see `git log -1` on the branch; round-2 commit e10f2ec35 plus any later push)

## State
- Worktree /Users/natejly/Desktop/personal-agent/wt.noindex/bc-5. Base: ff96bf454 (feat/bc-4-a11y fc44ca902 + feat/ma-3-caps 343c5440d). Neither is in origin/build; if either moves, `git merge origin/<branch>`, never rebase.
- Spec: audit-1219/qa/fix-BC-5.md (Rounds 1 and 2). PR body: audit-1219/prs/BC-5.md. P = packages/server/src/plugins/computer.
- Round 1 built tree mode (see spec). Round 2 fixed the one blocking item of review 1: `nothingMatched()` in P/tool.ts, used in the `look` action (`s.map || nothingMatched(treeLook(i)) || NOTHING_READABLE`). Test in P/treemode.test.ts.

## Decisions
- No `off` mode. Tree whenever not (vision and imageResults). Page map gets the whole look budget; native tree gets max(budget/4, budget minus page map).
- Full-mode schema is pinned by a sha256 in screenmode.test.ts; do not edit the full description or properties.
- Empty look with a filter says the filter matched nothing; only an unfiltered empty look says the screen is unreadable.

## Commands (heavy.sh, HEAVY_SLOTS=3, node v22.23.5 on PATH)
- `./node_modules/.bin/tsx --test --test-timeout=120000 src/plugins/computer/treemode.test.ts` from packages/server: 10 pass 0 fail (/private/tmp/claude-501/bc5r2-t.log).
- Failure proof: committed e10f2ec35, `git checkout 2a5a9f63a -- <tool.ts>`: 9 pass 1 fail (/private/tmp/claude-501/bc5r2-fail.log); restored with `git checkout HEAD --`, tree clean.
- Typecheck and `pnpm test:scoped --no-e2e`: logs /private/tmp/claude-501/bc5r2-tc.log and bc5r2-scoped.log (results in the spec/return).

## Left
- Minor review items untouched: duplicate link text in readable mode, 1.25x budget, stray formatting (`const AUTO =/password` etc.).
- Manual QA with a real model (non-vision local form fill; cursor/grok round trip) not run. Handoff tool text still says "screenshot".

## Pitfalls
- heavy.sh queues 10-20 minutes under memory pressure; background the command and wait.
- No heredocs; use the Write tool. Use `git -C <worktree>`.
- BC-6 also edits P/index.ts: BC-5 merges first.
