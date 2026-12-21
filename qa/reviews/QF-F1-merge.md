# QF-F1 review merge (fix/qa-qf-f1, efc799676)
Verdict: changes.

Written by the main session on 2026-12-21 at about 00:37. Review 4 passed this head, but it cannot merge yet. `git merge-tree` against origin/build 2b054bbe1 reports one content conflict, in packages/server/src/http.ts: the settings PUT trust check (E22), near line 503 of the merged tree. No other file conflicts.

## What collides

- **Build's side.** QF-E2 (commit d20337f89, landed through INT-1, PR #1798) moved the inline list of owner-only settings keys out of http.ts into `OWNER_SETTINGS_KEYS` in packages/protocol/src/ownerKeys.ts:7.
  - http.ts now reads `const top = OWNER_SETTINGS_KEYS.some(...)`.
  - plugins/scope.ts builds `SETTINGS_SAFETY` from the same list.
  - plugins/scopeowner.test.ts checks every key against both.
- **QF-F1's side.** It added two keys to the old inline list: `'autoUpdateProviders'` and `'providerUpdateChecks'`.

## Blocking

1. **Merge origin/build into the branch, with a merge commit.** Run `git fetch origin`, then `git merge origin/build`. Never rebase.
   - In http.ts, keep build's `OWNER_SETTINGS_KEYS.some(...)` line.
   - Add `'autoUpdateProviders'` and `'providerUpdateChecks'` to `OWNER_SETTINGS_KEYS` in packages/protocol/src/ownerKeys.ts, so a device still cannot change them.
     - This also puts them in `SETTINGS_SAFETY`, so a plugin cannot change them either. That is intended: both are owner settings.
   - Keep every QF-F1 test expectation and every build test expectation.
2. **Prove it.** Use heavy.sh with --test-timeout=120000 and the usual isolation: own PORT, TMPDIR, BOATHOUSE_DATA_ROOT and user-data-dir under P/wt.noindex/qa-tmp. Never use port 4000 or ~/.boathouse. Run:
   - the protocol, server and desktop typechecks;
   - QF-F1's own tests, and plugins/scopeowner.test.ts;
   - the settings PUT trust tests (git grep the server tests for `autoUpdateProviders` and for the E22 check);
   - a test that a device PUT changing `autoUpdateProviders` or `providerUpdateChecks` is refused, and that the owner's PUT is accepted. If QF-F1 already has one, show that it passes after the merge; if not, add it;
   - `pnpm test:scoped --no-e2e`.

   All must pass. Then push the branch.
3. **Make no other changes in this round.**
   - Update the handoff note P/audit-1219/handoff/QF-F1.md as pkg-common.md says.
   - If the PR text draft P/audit-1219/prs/QF-F1.md names the http.ts list, change it to say the keys are in OWNER_SETTINGS_KEYS.

## For review 5

- The branch merged origin/build with a merge commit, and nothing was rebased.
- A test proves the two keys are owner-only through `OWNER_SETTINGS_KEYS`.
- No QF-F1 behaviour or test was dropped.
- QF-M also changes this http.ts region and merges after QF-F1 lands. Do not touch QF-M.
