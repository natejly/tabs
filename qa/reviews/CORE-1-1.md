# CORE-1 review 1 (fix/core-1-plugin-hooks, 69ec29dd968fd6e14d324d16420c3fa2eab6e890)
Verdict: pass.

## Closed items
- Base: origin/build is 64e5c75a4, an ancestor of HEAD. `git merge-tree --write-tree` reports no conflict.
- CORE-1-01 (inbox hook): diff read. `Inbox.summaryMax` gives only an approval card of a built-in plugin its declared `inbox.approvalSummaryMax`, clamped 300..5000, with NaN meaning 300. Everything else gets 300 on one line. The `botcomputer` literal is gone from inbox.ts.
- Spoof probe (my own, since removed): a manifest registered at runtime under the id `botcomputer` is not `isBuiltin`, because the check is by object identity. Its 5000-character approval stays at 300 characters on one line. An unknown id is not built-in. Passed.
- CORE-1-02 (completer registry): router.ts no longer imports plugins/local and holds no new `'local'` comparison. `completerOf` memoises per provider id. builtin.ts registers local at module load, and registry.ts imports builtin, so production is wired. `canComplete` is 'no' and `complete` throws ConfigError when nothing is registered.
- CORE-1-03: coreimports.test.ts passes. The stale `claude.ts` 'activity' allowlist line was removed (the allowlist only shrinks). No entry was added.
- Added tests: inbox.test.ts (limit and clamp), botcomputer.test.ts (multi-line card), complete.test.ts (no completer). They fail without the fix by construction: on the parent, a built-in approval with 10 gets 5000, `isBuiltin` does not exist, and the router has its own local completer. The fixer also proved the coreimports failure on the parent files.
- Scope: 11 files, all as in the spec. The PR body says "no behaviour change", and I found none: botcomputer still gets 5000 and local completion is unchanged.

## Blocking items
None.

## Minor
- The router memoises a missing completer as null for the life of that router. A completer registered after the router is built is never seen. This is harmless now, since registration happens at module load, but a later plugin-registered completer would need the memo dropped.
- The failure on build of `remote.integration.test.ts` ("linked computer" and "stays isolated there") is environmental. I saw it fail on HEAD, and the fixer's log /private/tmp/claude-501/core1-re-parent2.log shows the same two failures on the parent files. I did not run the parent myself.

## Commands (isolation: BOATHOUSE_DATA_ROOT under /private/tmp/claude-501, heavy.sh, node 22.23.5)
- `tsc --noEmit -p tsconfig.json` (server): 0 errors (/private/tmp/claude-501/rv1-tsc.log).
- Targeted tests: coreimports, complete, router, inbox, botcomputer and local/discover: 58 pass, 0 fail, 1 skipped (/private/tmp/claude-501/rv1-t.log).
- `pnpm test:scoped --no-e2e`: 59 pass, 0 fail, 1 skipped (/private/tmp/claude-501/rv1-scoped2.log). An earlier run failed only on my own probe file, which I had not yet deleted.
- Full server suite (router.ts and inbox.ts are shared plumbing): 6864 pass, 5 fail (/private/tmp/claude-501/rv1-full.log). The failures are:
  - promptbudget x2: on build's known list.
  - remote.integration "linked computer": environmental, see above.
  - readopt "daemon refuses the attach" and codex "plain Enter steer": load flakes. Both pass when re-run alone (/private/tmp/claude-501/rv1-re.log).
  - remote.integration "stays isolated there": same environmental failure, fails on re-run alone and on the parent.
- `git status` is clean after removing the probe.
