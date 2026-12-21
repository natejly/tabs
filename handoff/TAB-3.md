# TAB-3 handoff (round 4, feat/tab-3-complete-server, c89dbb664)

Spec: audit-1219/qa/fix-TAB-3.md (Round 4 section). Reviews: qa/reviews/TAB-3-3.md, TAB-3-merge.md. PR body: audit-1219/prs/TAB-3.md.

## State
- Plugin: packages/server/src/plugins/inline-complete/ (index, route, filters, prompt, spend, models, stats, flight, tests, test/fakeComplete.ts).
- Stacked on INT-3b (contains INT-3a) via TAB-2 / TAB-2b. Lands after INT-3a and INT-3b.
- Round 4 commits: a17d71182 merge origin/build (64e5c75a4), c18f5e6c5 merge origin/feat/int-3b-connect (50671b35c), caf9485bd isSecretPath, c89dbb664 strategy.test.ts.

## Round 4
- slots.test.ts: identical to build's (generic alwaysOn filter covers inline-complete and workflows).
- builtin.ts: INT-3b's list plus `inlineComplete` appended last, import added after sourcecontrol.
- filters.ts isSecretPath: normalise (NFC, strip NUL/zero-width, trim segments), any `.env` segment is secret. 3 tests in filters.test.ts. Proof: parent 84c5560f5 filters.ts gave 6 pass, 3 fail (scratchpad/f4fail.log); fixed 9 pass (f4.log).
- strategy.test.ts: failed 3 of 3 before the fix, deterministic: TAB-2b's local client sends body-less GET probes plus a native call first; the test server JSON.parsed them. Server now 404s all but POST /chat/completions. After: 3 of 3 pass (scratchpad/strat1-3.log).

## Verified (heavy.sh, logs under /private/tmp/claude-501/s/466517303421/scratchpad)
- tsc server: clean (v-tsc.log).
- slots, slots.defaults, inline-complete/*, contract, coreimports: 107 tests, 106 pass, 1 fail (v-unit.log). coreimports lists `inbox.ts compares to 'botcomputer' x2` and `providers/router.ts compares to 'local' x3`: both on build's list (i25-m-server.names); none is TAB-3's.
- `pnpm test:scoped --no-e2e`: 186 pass, 0 fail (v-scoped.log).

## Pitfalls
- Run tests from packages/server with the tsx --test command plus --test-timeout=120000. heavy.sh can wait 10+ minutes at pressure level 2.
- git checkout needs a literal `git -C <worktree>` (tool-guard blocks bare cd-style checkout).
- If INT-3a/3b land first, merge build again: builtin.ts list may conflict, keep every entry.
- Minor items left: dedupe key without surface, rows() 5 s memo on error, sticky slow pause (TAB-6), en.json stacked keys.
