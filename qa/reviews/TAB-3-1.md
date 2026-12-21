# TAB-3 review 1 (feat/tab-3-complete-server, 8ba42f3d0)
Verdict: changes.

Base: origin/build is bf76608f6, 0 behind, 12 ahead; `git merge-tree` is clean. The 12 commits include the stacked TAB-2 (e39d0daf6) and QF-I (a4b5bd536..ee6274d5c) work, which is not in build. The PR will carry both, so TAB-2 and QF-I must merge first, or the PR must be reviewed as a stack. No earlier review and no handoff note (audit-1219/handoff/TAB-3.md) exists.

## Blocking
1. `routeclass.test.ts` fails because of this package. `every mutating route is classified` lists `POST /api/complete` and `POST /api/complete/test` as missing from `CLASS`. Fix: add both to `CLASS` as `'owner'` with a comment (both are `denyNonOwner` and `denyCli`). The fixer did not run this file: its stated unit set and `test:scoped` list omit it, even though `src/routeclass.test.ts` is a test file that a changed route set touches.
2. `slots.test.ts` tests 25 and 26 fail with the new always-on plugin: the expected provider list `['core','bookmarks',...]` now has an extra `'inline-complete'` (`workflows` is also extra, which looks like a base failure). Update the expected lists in `slots.test.ts` (lines ~60-69, 182) to include `inline-complete`. Test 33 also failed; check whether it is a base failure (it names agent-slot providers) and whether the new plugin adds to it.
3. Not verified: `pnpm test:scoped --no-e2e` and `pnpm i18n:check`. The heavy.sh queue sat at "pressure not normal" for over 40 minutes and never admitted them. Blocking item per the review rules. The scoped run would also have surfaced items 1 and 2.
4. Not verified: the proof of failure (parent `usage.ts` and `builtin.ts` over the branch). I did not re-run it. The fixer's account is 25 tests, 9 failing.

## Closed
- Typecheck: `tsc --noEmit -p packages/server/tsconfig.json`, clean (run through heavy.sh, saw it finish).
- Plugin tests plus usage, claude.complete, contract, registry, installed-default, corefold, coreimports, halt: 129 tests, 125 pass. The 4 failures are `contract` d and e and `coreimports` 28 and 29. None mention `inline-complete` (0 hits in the log), and the messages name mac, routines, agents, hooks and so on, so they are base failures.
- Owner and CLI guard: `denyNonOwner` and `denyCli` run first in all three handlers (code read, and the plugin's tests pin 403).
- Pipeline order matches the spec (off, model, slow, cap, budget, filters, next-prompt rule, dedupe, call, post-process).
- Probes that held:
  - A secret-shaped key straddling the 120-character tail edge at 12 padding lengths never reached the fake provider.
  - A secret in the suffix is replaced.
  - The vault scrub of the tail drops the request; an older vault hit is scrubbed.
  - The count failsafe (1,500 rows) gives `429 cap` with `until` within 26 hours, even with `dailyUsd` 0.
  - A second request on the same `streamId` aborts the first (204) and leaves both registries empty.
  - Two streams with the same key make one provider call.
  - `/models` marks Auto as the local model and gives no `suggest` when the hosted model is slow.
  - `/test` on an unknown model returns `ok:false`; on a good model it writes one ledger row.
  - Owner globs match case-insensitively on the base name.
- Scope: no desktop, protocol, or core-file edit. `builtin.ts` is one import plus one entry, `usage.ts` has one new method, and `local/complete.ts` is TAB-2's.

## Minor
- `isSecretPath` misses exotic spellings: a trailing space, tab, NUL or zero-width character after `.env`, a trailing backslash, and a directory-style `.env/`. The coding plugin's own predicate probably does the same, since the parity test passes. Consider normalising by trimming whitespace and control characters first.
- The dedupe key leaves out the surface, so an editor request (64 tokens) and a composer request (48) with the same text share one call. The first caller's `maxTokens` wins.
- `rows()` memoises an empty list for 5 s when `allProviders` throws, so a transient failure turns completions `off` for 5 s.
- A `slow` pause is never released by traffic, only by "Test this model" or a restart. This matches the spec text but means the pause is sticky until TAB-6 ships the button.
- The PR body `audit-1219/prs/TAB-3.md` was not checked; the spec's commit list names it.

## Commands
- `pnpm -C packages/server exec tsc --noEmit -p tsconfig.json`, via heavy.sh: clean.
- `tsx --test --test-timeout=120000 src/plugins/inline-complete/*.test.ts src/usage.test.ts src/plugins/{contract,registry,installed-default,corefold,coreimports,halt}.test.ts src/claude.complete.test.ts`: 129 tests, 125 pass, 4 base failures (above).
- `tsx --test src/routeclass.test.ts src/slots.test.ts`: 39 tests, 35 pass, 4 fail (items 1 and 2, plus slots test 33).
- A probe file with 11 tests: 8 pass, 3 fail. The failures are the minor secret-path spellings and one over-strict expectation of mine (a lone quote character). The probe file was deleted; `git status` is clean.
- Logs: /private/tmp/claude-501/s/466517303421/scratchpad/t3dir names the folder (tsc.log, unit.log, rc.log, probe.log).
