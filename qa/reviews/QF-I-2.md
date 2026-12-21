# QF-I review 2 (fix/qa-qf-i, ee6274d5c36ce8758710bf03280bb6f3d091741a)
Verdict: pass.

Base: 11 commits behind origin/build after `git fetch`, but `git merge-tree --write-tree --name-only origin/build HEAD` is clean (no conflict lines), so the base merges cleanly.

## Closed items
- Review 1 blocking 1 (placeholder priced as Opus): query.ts:248 now records `openai:${curModel || 'codex'}`. `priceOf('openai:codex')` is undefined and the ledger usd column is 0. The new codex.test.ts test passes with the fix. With the old line put back by hand (the guard blocks `git checkout <sha> -- file`), it fails (pass 0, fail 1). Fix restored; `git status` is clean.
- Review 1 blocking 2 (typechecks): `pnpm -C packages/server exec tsc --noEmit -p tsconfig.json` exit 0, and `pnpm -C packages/desktop typecheck` (node and web tsconfigs) exit 0, both through heavy.sh, run by me on HEAD.
- Review 1 blocking 3 (test:scoped failures):
  - slots.test.ts (3 tests): the failure is an extra `'workflows'` provider in the plugin list. The workflows plugin exists on origin/build and this branch does not touch it or slots.test.ts (slots.ts only gains an optional `tree`), so these failures come from the base. I could not run them against origin/build because the guard blocks checking files out over the tree.
  - "a plain Enter steer folds in ..." (codex.test.ts) timed out once in the full run. Alone it passes. It is a load flake with no usage code in it.
  - B12 did not fail this time.
- 01-12 were read in the full diff and accepted in review 1; nothing in round 2 changed them (round 2 is one line in query.ts plus one test).
- Item 01 probe: `openai:gpt-5.4` is priced from the OpenAI table, not at the Opus rate.
- Item 04 probe: a global `daily` flag lifts for every Bot once the cap is raised. I wrote this probe without the settings table, so it hit "no such table: settings". It is a probe mistake, not a package bug; the package test creates the table and passes.

## Blocking
None.

## Minor
- An unpriced placeholder (`openai:codex`) shows usd 0, but cap accounting still counts it at FALLBACK_PRICE ($5 per 1M input). Probe: 1M input tokens give `spentToday().total` of 5. This is the designed "frontier-class estimate for unknown models" and matches the new Usage copy (07). It is not Opus pricing, and it is worth a line in the PR body.
- The minor items from review 1 are still open and were declared out of scope in round 2:
  - import skips a clean line that has an untrusted twin;
  - a `daily` pause overwrites a Bot computer's plain pause;
  - `daysFor('month')` around DST;
  - the payer label renames and the `perProvider.openai` cap now covering Codex API-key spend (PR body).

## Commands and results
- `git fetch origin`; merge-tree: clean (11 behind).
- heavy.sh server tsc: exit 0. heavy.sh desktop typecheck: exit 0.
- `pnpm test:scoped --no-e2e` (heavy.sh): 402 tests, 397 pass, 4 fail (3 slots.test.ts from the base, 1 codex steer flake that passes alone); the desktop usageQfi file passes 5 of 5.
- Probe file `probe-qfi2.test.ts`: placeholder pricing, gpt-5.4 pricing and the global daily pause. Deleted afterwards.
- Codex test with the fix: pass. With the old line: fail. Fix restored; `git status` is clean.
