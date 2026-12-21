# QF-E2: merge build before it can merge (main session, 2026-12-20)

Verdict: changes. This is not a numbered review. Review 1 (QF-E2-1.md) passed at f80729d6e.

## Blocking
1. **Merge build.** origin/build is now 2548415c6, with QF-E1 #1769 (owner token, pairing codes, webhooks, command-token allowlist) and QF-D1 #1784 (MCP apps and views) merged.
   - A trial merge of f80729d6e conflicts in packages/server/src/http.ts.
   - Run `git fetch origin` and `git merge origin/build` on fix/qa-qf-e2. Never rebase, and never force-push.
2. **Resolve http.ts so both sides hold.**
   - QF-E1: /events and plugin routes outside /api refuse the command token; the ticket route is off the CLI allowlist; the owner-token checks.
   - QF-E2: the plugin scope guard, off plugins, scrub and alwaysOn behaviour that review 1 passed.
   - Keep the repo rule: http.ts carries only generic plumbing, never feature code.
   - In your result, list exactly what you kept from each side.
3. **Tests.**
   - Run the typecheck and `pnpm test:scoped --no-e2e`.
   - Run every QF-E1 test file (git diff --name-only f1961cda9 82dcc2bcd lists them) and every QF-E2 test file, through heavy.sh with --test-timeout=120000.
   - http.ts is a core file, so run the full server suite too, as pkg-common.md asks, and compare its failures with base 2548415c6.

## Update (main session, 2026-12-20 18:50): build moved again
origin/build is now 68a506a21. QF-G #1786, QF-B #1787, QF-L #1788 and I18N #1789 were merged on top of 2548415c6, after the INT-1221 test (P/audit-1219/recovery/INT-1221.md). That test found that QF-E2 also conflicts with QF-G in packages/server/src/http.ts. The first round-2 fix agent was stopped so that this round takes in both merges at once.
1. **Start with `git status` in the worktree.**
   - The branch already has f3e729a49, the merge of 2548415c6.
   - If the stopped agent left uncommitted changes, read each one and deliberately keep it or drop it. Say which in your result. Never use git stash.
2. **Run `git fetch origin`, then `git merge origin/build` again** (68a506a21 or later). Resolve http.ts so that all three hold:
   - QF-E1's rules;
   - QF-G's changes (secret sharing, the wake guard, the voice route checks);
   - QF-E2's fixes.

   List exactly what you kept from each side.
3. **Run the tests in step 3 above.** Add the QF-G test files (`git diff --name-only 2548415c6 7518bbc8c` lists them), and compare the full server suite with base 68a506a21.

## Review 2
- It reads the merge commit as new code, line by line in http.ts, against both sides.
- It re-runs the QF-E1 and QF-E2 tests.
- It passes only if every QF-E1 rule and every QF-E2 fix still holds.
