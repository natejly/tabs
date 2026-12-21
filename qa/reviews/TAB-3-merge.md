# TAB-3 merge-round note (feat/tab-3-complete-server, 84c5560f5)
Verdict: changes.

The main session wrote this note on 2026-12-21 at about 07:05. TAB-3 passed review 3 at 84c5560f5 (qa/reviews/TAB-3-3.md). Since then, build has moved to 64e5c75a4, and TAB-3 no longer merges with build or with the next integration batch. TAB-4 (feat/tab-4-engine-editors, 63299d885) stacks on TAB-3 and waits for this round.

## Blocking

1. **Merge origin/build 64e5c75a4, then origin/feat/int-3b-connect 50671b35c.** Run `git fetch origin` first. Make merge commits; never rebase.
   - Batchfit on 64e5c75a4 found two conflicts:
     - slots.test.ts against build: BG-SV3's 9ed828b47 and bbcdf9398 changed the `ids` filter line;
     - plugins/builtin.ts against INT-3a and INT-3b: each side adds about three lines to the plugin list.
   - INT-3b contains INT-3a (89e9a77c9). Both have passed review, both merge cleanly with build, and both go first in the next integration batch.
   - **Decision: TAB-3 is now stacked on INT-3b**, so the builtin.ts conflict is resolved once here, instead of in a second merge round for TAB-3 and then TAB-4 after INT-3a and INT-3b land. TAB-3 lands after INT-3a and INT-3b. Say so in P/audit-1219/prs/TAB-3.md.
   - **slots.test.ts:** keep every exclusion build has, plus `'inline-complete'` (and `'workflows'`, if build's line does not already cover it).
   - **builtin.ts:** keep every plugin registration from both sides, in the list's existing order.
   - Change no INT-3a or INT-3b code. If TAB-3 cannot work without such a change, stop and report it.
2. **Explain or fix the strategy.test.ts failure.** TAB-4's round-4 fixer saw one failure in plugins/inline-complete/strategy.test.ts. That file is TAB-3's (31212edf7), and no note explains the failure.
   - On the merged head, run it three times alone.
   - It must pass every time. If it fails, find the cause and fix it; if it is timing, use the injected Clock, not a sleep.
   - Write the runs in the handoff note.
3. **isSecretPath gaps, from review 3's first minor; now blocking.**
   - The completion plugin must never send a secret file's text to a model. isSecretPath misses:
     - a file inside a `.env/` folder;
     - a name with a trailing space, a NUL, or a zero-width character.
   - Normalise the name before you match it (trim, strip NUL and the zero-width characters, Unicode NFC), and treat any path segment `.env` as secret.
   - Add a test for each case. Each test must fail on 84c5560f5's filters.ts (prove it with the parent's file, as pkg-common.md says).
4. **On the merged head, run:**
   - the server typecheck;
   - slots.test.ts, slots.defaults.test.ts, and every test under plugins/inline-complete/;
   - contract.test.ts (the route table);
   - coreimports.test.ts. It stays red on build until CORE-1 lands, so list its entries and confirm none is TAB-3's;
   - `pnpm test:scoped --no-e2e`.

   For each red test, compare it with build's failure list (/private/tmp/claude-501/i25-m-server.names and P/audit-1219/recovery/INT-1226.md), or show it failing alone on build.

## Also

- Push the branch.
- Update the handoff note P/audit-1219/handoff/TAB-3.md and the PR body.
- Write files only with the Write and Edit tools.
- Review 3's other minors stay as they were: the dedupe key without the surface, `rows()` memoising an empty list, the slow pause released by TAB-6's button, and en.json's stacked keys.

## For review 4

- Check both conflict resolutions against both parents, hunk by hunk.
- Check the isSecretPath tests and their failure proofs.
- Check the strategy.test.ts runs.
- TAB-4's round 5 then merges TAB-3's new head.
