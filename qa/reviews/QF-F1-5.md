# QF-F1 review 5 (fix/qa-qf-f1, 69fe66b41)
Verdict: pass.

Scope: the merge round from reviews/QF-F1-merge.md. Review 4 passed efc799676; this head is the merge of origin/build (2b054bbe1) into it.

## Closed items
- Merge commit, no rebase: `git log --merges` shows 69fe66b41 with parents efc799676 and 2b054bbe1.
- Base current: `git rev-list --left-right --count origin/build...HEAD` gives 0 8, so the branch is not behind build. `git merge-tree --write-tree --name-only origin/build HEAD` is clean.
- http.ts conflict: the diff against build in http.ts has no change to the settings PUT trust check, so build's `OWNER_SETTINGS_KEYS.some(...)` stands. The only http.ts changes are the QF-F1 ones (relayedAsPhone, streaming body cap, isStreamedUploadPath).
- Keys in the shared list: `git diff origin/build...HEAD` shows `autoUpdateProviders` and `providerUpdateChecks` added to `OWNER_SETTINGS_KEYS` in packages/protocol/src/ownerKeys.ts. That also puts them in `SETTINGS_SAFETY`, so a plugin is refused too (intended).
- Tests prove it. scopeowner.test.ts asserts both keys are in `OWNER_SETTINGS_KEYS` and `SETTINGS_SAFETY`. qff1.test.ts "sec-5-08" checks that a device PUT of either key gives 403 and the owner PUT gives 200. contract.test.ts (d) lists the two keys in its probe.
- The new tests fail without the fix: ownerKeys.ts restored to origin/build, then qff1.test.ts and scopeowner.test.ts gave 15 pass, 2 fail ("sec-5-08: a paired device cannot switch on provider auto-updates..." and "the guard lists are the HTTP owner lists"). Restored with `git checkout HEAD`; `git status` is clean.
- With the fix: qff1, scopeowner and scope tests: 17 pass, 0 fail.
- No QF-F1 behaviour or test dropped: the diff against build still carries the review-4 changes in auth.ts, qff1.test.ts and the rest. Nothing in the merge touches QF-M's region beyond what QF-F1 already changed.
- Typecheck: protocol and server `tsc --noEmit` exit 0 (through heavy.sh).
- `pnpm test:scoped --no-e2e`: server group 258 pass, 1 fail; other groups 9, 25 and 12 pass, 0 fail. The one failure is contract.test.ts "(e) import closure". It lists lines in mac/tools.ts, routines/triggers.ts and claude-code/runner.ts etc., none of which this branch changes (`git diff origin/build...HEAD --name-only` shows none). Other packages record the same failure as a build baseline (handoff/GP-2.md, handoff/INT-3a.md: "import closure (e)"). I did not run it on a clean build checkout myself; I judge it baseline from the file lists and those notes.

## Blocking
None.

## Minor
- The browsermcp, v3 plugin-list and desktop design-token failures the handoff mentions did not appear in my scoped run (server group had only the (e) failure). The handoff's list is longer than what I saw; nothing to act on.
- Earlier minors still stand for the PR body: `relayJson` callers send no relay mark; a relayed phone fails stored-row platform checks on the linked server (fails closed).
- The desktop typecheck and the full server suite were not run by me; this merge round changed no desktop file and no core plumbing file beyond what review 4 covered. The scoped run is the per-PR check.
- QF-M changes the same http.ts region and merges after this; not touched here.

## Commands run
- `git fetch origin`; rev-list and merge-tree as above; `git diff origin/build...HEAD` (protocol, http.ts) read.
- heavy.sh `pnpm -C packages/protocol exec tsc --noEmit`, `pnpm -C packages/server exec tsc --noEmit`: exit 0. Logs: wt.noindex/qa-tmp/f1r5rev/tc-*.log.
- heavy.sh `pnpm test:scoped --no-e2e`: log wt.noindex/qa-tmp/f1r5rev/scoped.log; only failure is (e).
- Fail-without-fix and with-fix runs: wt.noindex/qa-tmp/f1r5rev/nofix.log (15 pass, 2 fail) and fix.log (17 pass, 0 fail), using `tsx --test --test-timeout=120000`.
- No probe files were created; the working tree is clean.
