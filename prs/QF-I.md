# QF-I: Memory and usage fixes (memory-usage-01 to 12)

Branch fix/qa-qf-i, from build f1961cda9. Spec and round notes: audit-1219/qa/fix-QF-I.md.

## What changed and why
- **01** An API-key Codex turn is recorded as `openai:<model>`, so it is priced from the OpenAI table, never as Opus. Reasoning tokens are no longer added on top of output (they are a subset of `outputTokens`).
- **02** Memory decide: an untrusted twin never absorbs a clean write (exact match and the model's NOOP).
- **03** Usage routes: a route shows "Included" only while every row is plan billing.
- **04** `isPaused` re-checks the daily cap, so raising it or turning Stop at the limit off un-pauses heartbeats, watches and routines at once.
- **05** The OpenAI and Fireworks embedding engines are no longer offered (API keys are gone); a saved choice still reads as local. Dead clients and tests deleted; docs/llm-calls.md updated.
- **06** New `GET /api/memories/tree` (owner-only); the Summaries panel reads it for own and shared memory.
- **07** Usage page unpriced-model sentence rewritten (es.json too).
- **08** "This month" Details asks for the days since the 1st (`daysFor`), so the table matches the headline.
- **09** Memory import validates every row first (nothing is written when one is bad, errors name the file line), skips lines already present, indexes each write, returns `{imported, skipped}`. Restore indexes too.
- **10** ctxindex summaries are recorded under the Memory feature (source `ctxindex`).
- **11** The context bar records the model that answered (the fallback when it took over).
- **12** A `grok` payer prints "Grok"; the Details table reuses `routeName`.
- **13** Already fixed; a regression test was added.

Findings: memory-usage-01 to memory-usage-13 (qa/r2-memory-usage.reverified.md).

## Tests and proof
New tests: server `plugins/memory/qfi.test.ts`, additions to `usage.test.ts`, `ctxindex.test.ts`, `loop.test.ts`, `plugins/codex-cli/{codex,parity}.test.ts`, `plugins/memory/decide.test.ts`, `plugins/usage/range.test.ts`, `plugins/retrieval/index.test.ts`; desktop `src/test/usageQfi.test.ts`. Existing tests updated: parity TokenMeter expectations (reasoning), memory.test.ts split import (real Bot id, `skipped`).
Each new test fails with the changed source files checked out from the parent commit and passes on the branch (16 server tests and the desktop file failed on the parent source). Typechecks clean. Full server suite: failures only in files this package does not touch, also failing on the parent (load-sensitive). Details in the spec.

## Behaviour changes the owner will notice
- Codex API-key spend shows under `openai:<model>` from now on; older rows keep the bare name.
- Codex token totals drop by the reasoning count if Codex had been double counting (one line in codex-cli/usage.ts to revert if real totals disagree).
- ctxindex summaries move from "Approval checks" to "Memory and summaries" on the Usage page.
- A raised daily cap un-pauses Bots immediately.
- Memory import is stricter (refuses unknown Bot ids, bad lines) and idempotent.
- The OpenAI and Fireworks entries are gone from the search-model picker.
- Codex turns on Codex's own default model are recorded as `openai:codex` (unpriced), not bare `codex` (which priced as Opus).
- Usage Details payer labels change: "Local" is now "Local models" and "OpenAI API key" is now "OpenAI key".
- Because of the `openai:` prefix, per-provider `openai` caps now apply to Codex API-key spend.

## Round 3 (review int1222)
- i18n: the new "Some models have no known price..." string has its key in packages/desktop/i18n/en.json (via `node scripts/i18n.mjs extract`, old key gone) and is translated in all 10 shipped locales (de, es, fr, ja, ko, pl, pt-BR, ru, sv, zh-Hans), each using that catalog's own "Stop at the limit" wording; old-string entries removed.
- G-23: `daysFor` formats the day through `dayText` (lib/timeFormat.ts) with `numberingSystem: 'latn'` instead of a raw `Intl.DateTimeFormat`.
- Merged origin/build (bf76608f6). Proof: i18n.test.ts, native-mac-guards.test.ts and usageQfi.test.ts: 39 pass, 0 fail. Typechecks (desktop, server): exit 0. Full suites: desktop 25 fail, 24 are on the base list, the 25th (codeTimeline.test.ts "an orchestrating session...") is in files identical to origin/build and fails alone too; server 102 names, 24 not on the base list, all in files this package does not own; the 16 files containing them were re-run alone: 642 pass, 1 fail (the base-listed "F the policy resolves ~ and $HOME").

## Round 5
- A daily pause never replaces a plain pause for today (and the reverse): the flag per key is plain, daily or both; lifting the daily cap clears only the daily part. Works per Bot and for the global key.
- Memory import keys each line by clean or untrusted, so a clean line with an untrusted twin (either order, same or later import) is imported, as `decideMemory` would store it.
- Payer label renames: "Local" is now "Local models", "OpenAI API key" is now "OpenAI key".
- `perProvider.openai` caps now also count Codex API-key spend (the `openai:` prefix).
- An `openai:codex` turn (Codex on its own default model, unpriced in the ledger) counts against caps at the fallback price: FALLBACK_PRICE = $5 in / $25 out / $0.5 cache read / $5 cache write per million tokens (packages/server/src/providers/models.ts:114), applied in usage.ts:20 and :125. Unchanged this round.
- The month window around a DST change is the old behaviour and is unchanged.

## Screenshots
None: no layout changes (copy and data only).

🤖 Generated with [Claude Code](https://claude.com/claude-code)
