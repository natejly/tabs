QF-I: memory and usage fixes (memory-usage-01 to 13)

## Summary
- memory-usage-01: an API-key Codex turn is recorded as `openai:<model>` and priced from the OpenAI table. Codex turns on Codex's own default model are recorded as `openai:codex` (unpriced), never bare `codex`, which priced as Opus. Reasoning tokens are no longer added on top of output.
- memory-usage-02, 09, 10: memory decide never lets an untrusted twin absorb a clean write. Memory import validates every row first, names the file line on errors, skips lines already present, indexes each write and returns `{imported, skipped}`. ctxindex summaries are recorded under the Memory feature.
- memory-usage-03, 07, 08, 12: Usage shows "Included" only while every row is plan billing, the unpriced-model sentence is rewritten in en.json and all 10 shipped locales, "This month" Details covers the days since the 1st (the day is read from digits, so ja, ko and zh-Hans work), and a `grok` payer prints "Grok".
- memory-usage-04, 11: `isPaused` re-checks the daily cap, so raising it or turning Stop at the limit off un-pauses heartbeats, watches and routines at once. The context bar records the model that answered.
- memory-usage-05, 06: the OpenAI and Fireworks embedding engines are no longer offered (a saved choice reads as local; dead clients, tests and docs removed). New owner-only `GET /api/memories/tree` feeds the Summaries panel. memory-usage-13 was already fixed and gets a regression test.

## Round 5 changes
- **A daily pause never drops a plain pause.** The per-key pause flag is now plain, daily or both. A daily pause and a plain pause for today never replace each other, in either order, for a Bot or the global key. Lifting the daily cap clears only the daily part.
- **Import keeps a clean line beside an untrusted twin.** The import dedupe key now includes clean or untrusted, so a clean line is imported even when an untrusted line with the same text exists (either order, same or later import), as `decideMemory` would store it.
- **Label renames:** the Usage Details payer "Local" is now "Local models", and "OpenAI API key" is now "OpenAI key".
- **`perProvider.openai` caps** now also count Codex API-key spend, because of the `openai:` prefix.
- **DST:** the month window around a DST change is the old behaviour and is unchanged.
- **`openai:codex` and caps:** an unpriced `openai:codex` turn counts against caps at the fallback price, `FALLBACK_PRICE` in `packages/server/src/providers/models.ts:114` ($5 in, $25 out, $0.5 cache read, $5 cache write per million tokens), applied in `usage.ts:20` and `:125`. Unchanged this round.

## Tests
- New: `packages/server/src/plugins/memory/qfi.test.ts`, `packages/desktop/src/test/usageQfi.test.ts`. Extended: `usage.test.ts`, `ctxindex.test.ts`, `loop.test.ts`, `plugins/codex-cli/{codex,parity}.test.ts`, `plugins/memory/decide.test.ts`, `plugins/usage/range.test.ts`, `plugins/retrieval/index.test.ts`, `memory.test.ts`.
- Round 5 tests: `usage.test.ts` (plain and daily pauses in both orders, Bot and global key, next day, daily alone) and `qfi.test.ts` (clean and untrusted twins, both orders, across imports). With `usage.ts` and `memory/index.ts` restored to the parent, the two new tests fail (13 pass, 2 fail).
- Review 5: `tsx --test` on `usage.test.ts`, `qfi.test.ts`, `memory.test.ts` and `decide.test.ts`: 51 pass, 0 fail. `pnpm -C packages/server typecheck`: exit 0.
- Review 5: `pnpm test:scoped --no-e2e`: server 410 tests, 404 pass, 5 fail, desktop 6 pass. Three failures are `slots.test.ts` (an extra `workflows` provider that comes from build). Two are `claude.stream-failure.test.ts` B12 retry-timing tests that flake under load (the file passed 17 of 17 alone in review 4).
- Review 4 (the `daysFor` fix): `usageQfi.test.ts`, `i18n.test.ts` and `native-mac-guards.test.ts`: 40 pass, 0 fail; with the old line put back `usageQfi` fails 1 of 6. Desktop typecheck: exit 0.

## Review
- `audit-1219/qa/reviews/QF-I-1.md` (changes), `QF-I-2.md` (pass), `QF-I-int1222.md` (changes, from the pre-merge integration test: an i18n key and guard G-23), `QF-I-3.md` (changes: `daysFor` gave 31 for ja, ko and zh-Hans), `QF-I-4.md` (pass), `QF-I-main5.md` (changes: the daily-pause and import-twin items and this PR text) and `QF-I-5.md` (pass).
- Passing verdict: review 5, head e912bd2f8. The branch head is e912bd2f8, so it equals the reviewed head.
- At review 5 the branch was 0 commits behind build and `git merge-tree` was clean.
- **Integration (INT-1225):** this head was merged on build bbd7b0f67 together with TAB-2, MA-2, TAB-2b, BG-TS and QF-F1. The merges had no conflicts, both trees typecheck with 0 errors, and no test fails only on the merged tree. An independent check of the raw logs agrees (`audit-1219/recovery/INT-1225.md`). It lands as a merge commit pinned to this head.

## Notes
- Behaviour the owner will notice: Codex API-key spend shows under `openai:<model>` from now on (older rows keep the bare name). Codex token totals drop by the reasoning count if Codex was double counting. ctxindex summaries move from "Approval checks" to "Memory and summaries". A raised daily cap un-pauses Bots at once. Memory import is stricter and idempotent. The OpenAI and Fireworks entries leave the search-model picker. Payer labels change as listed above.
- Left open by design: the DST month window, and `openai:codex` counted at the fallback price against caps.
- QF-I is the base of TAB-2, MA-2 does not depend on it, and TAB-2b carries its commits: merge this PR first.
- No screenshots: copy and data changes only.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
