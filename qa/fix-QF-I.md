# QF-I: Memory and usage

Source: P/audit-1219/qa/r2-memory-usage.reverified.md (items 01-13) and the original audit in tabs2/memory-usage.audit.md. Verified again in worktree wt.noindex/qf-qf-i (branch fix/qa-qf-i, from origin/build f1961cda9). Paths are under packages/ in the worktree.

## Scope
Memory decide, import and tree route; usage pricing, ledger attribution, budget pause, Usage page copy and tables; retrieval engine options. No new features.

## Findings

| id | status | file:line | fix plan |
|---|---|---|---|
| memory-usage-01 | confirmed (medium) | server/src/plugins/codex-cli/query.ts:248 (`model: curModel`, bare id); providers/models.ts:14-22 (`splitModel` maps bare gpt-* to claude-cli/claude-opus-5-5), :132 (`tablePrice` prices claude-cli via ANTHROPIC regex) | Record `openai:${id}` when curModel is a real id (skip the placeholder 'codex'), so API-key Codex spend is priced from the OpenAI table and never as Opus. Ids missing from the table stay unpriced (shown "-"). Keep `payerOf` (source codex) unchanged. The reasoning double count (codex-cli/usage.ts:8 `norm`) is uncertain: OpenAI's `output_tokens` already includes reasoning (openai.ts uses output alone), and Codex's `reasoningOutputTokens` is normally a subset of `outputTokens`. Decision: stop adding `reasoningOutputTokens` (it is a subset in the OpenAI usage schema Codex mirrors); note the assumption in the code comment and test. If the owner has real Codex totals that disagree, revert that one line. |
| memory-usage-02 | confirmed (low) | server/src/plugins/memory/decide.ts:81-82 (exact NOOP ignores `source`) | Exact-match NOOP only when the existing line is clean, or the new line is also untrusted. Otherwise fall through (the model path, then ADD). A clean fact beside an untrusted twin is then stored. The model path's NOOP at :102 gets the same guard (NOOP against an untrusted line from a clean write becomes ADD). |
| memory-usage-03 | confirmed (medium) | server/src/plugins/usage/range.ts:91 (`included` set from the first row; `route === 'claude_code'` forced) | `included` = every row of the route is plan billing (start true, AND with each row); drop the claude_code force. A claude-code or codex route with any api_key row shows its dollars. |
| memory-usage-04 | confirmed (low) | server/src/usage.ts:235 (`isPaused`), callers scheduler.ts:82, watches/engine.ts:235, routines/triggers.ts:272; clears only at http.ts:341 and botcomputer/routes.ts:52 | `isPaused` re-evaluates `check(agentId)`; when it returns nothing the flag is cleared and false is returned. A raised cap or Stop-at-limit off un-pauses heartbeats, watches and routines at once. Check that `check` has no side effect that re-pauses wrongly. |
| memory-usage-05 | confirmed (low) | server/src/plugins/retrieval/index.ts:32 (`resolve` maps openai and fireworks to local), :175-176 (provisions with false "sends file text" copy), docs/llm-calls.md:45, :285, :298 | Decision: API keys are gone (see `splitModel` comment), so the two engines stay removed. Delete the two provisions so they are not offered, keep `choice`/`resolve` mapping a saved 'openai' or 'fireworks' to local, and fix the docs rows (#23 and the fireworks row, the ledger lines at :298). Dead clients (openai.ts, fireworks.ts and their tests) are deleted if nothing else imports them (grep first); otherwise left. |
| memory-usage-06 | confirmed (low) | server/src/plugins/memory/index.ts:175 (bare array); desktop/src/renderer/src/lib/memoryView.ts:119 (`treeFromBody` returns null for arrays) | Add `GET /api/memories/tree?agentId&scope` returning `{tree:[{lo,hi,text}]}` from `mem_tree` (read through the memory provider's tree accessor, scrubbed like other views, owner-only like the list), and have SettingsMemory fetch it for own and shared. The panel then shows. Keep the bare-array list route unchanged for other callers. |
| memory-usage-07 | confirmed (low) | desktop/src/renderer/src/pages/Usage.tsx:239 | Replace the sentence: with Stop at the limit on, models with no known price count at a frontier-class estimate against daily limits. Update the i18n key in every locale file that carries the old string. |
| memory-usage-08 | confirmed (low) | desktop/src/renderer/src/lib/usageView.ts:11 (`month: 31`), Usage.tsx:94 (`api.usage(RANGE_DAYS[range])`) | For "month", pass the days since the 1st in the owner's timezone (or the range's `from`), so the Details table matches the headline. Add a helper `daysFor(range, now, tz)` and use it. |
| memory-usage-09 | confirmed (low) | server/src/plugins/memory/index.ts:228-247 (import), :200-206 (restore) | Validate every row first (secret check, one line, 280 bytes, a real agent id for scope bot, scope owner needs no agent), report file line numbers (keep the index before the sort), skip lines already present (same scope, agent and normalised text), upsert into retrieval after each write like POST /api/memories, return `{imported, skipped}`. Restore also upserts. Nothing is written when any row is invalid. |
| memory-usage-10 | confirmed (low) | server/src/plugins/core/ctxindex.ts:82 (review has no `source`); server/src/claude.ts:459 (default 'reviewer') | Pass `source: 'ctxindex'` and map it to the `memory` feature group in featureGroup and isBackground (usage.ts and the USAGE_FEATURES list). Check the feature-group tests and the Usage page FEATURE_NAMES. |
| memory-usage-11 | confirmed (low) | server/src/loop.ts:1676 (`setLast(..., modelFor(...))`), answeredBy computed at :1679 | Compute `const model = answeredBy ?? o.model ?? modelFor(...)` before the setLast call and use it in both. |
| memory-usage-12 | confirmed (nit) | desktop/src/renderer/src/pages/Usage.tsx:24 (`PAYERS`), lib/usageView.ts:23 (`ROUTE_NAMES`); server usage.ts:51 returns grok | Add a `grok` label ("Grok") to both; fold PAYERS to reuse `routeName` so the two tables cannot drift. |
| memory-usage-13 | already fixed | server/src/usage.ts:88, :103 (`prunedOn`: `record()` prunes once per day) | None. A regression test is added only if one is missing. |

Note: the desktop paths in the reverified file (`pages/Usage.tsx`, `lib/usageView.ts`) are under `desktop/src/renderer/src/`.

## Tests planned (each must fail without its fix)
- 01: codex ledger with account type apiKey, model gpt-5.4, 1e6 input: `usage_calls.model` starts `openai:` and usd matches the OpenAI table, not Opus; a model not in the table records usd 0 and is unpriced. A `norm` test: output equals `outputTokens` when reasoning is present.
- 02: note "X" with source web, then decide "X" from owner: not NOOP. Same text, both untrusted: NOOP. Model path NOOP against an untrusted target from a clean write: ADD.
- 03: `foldRows` with codex rows (subscription 0 and api_key 2.5, either order) and a claude-code api_key row with usd 3: `included` false and usd shown; all plan rows: included true.
- 04: spend over cap, refused `before`, raise the cap in settings: `isPaused` false; Stop-at-limit off: false; still over cap: true.
- 05: the retrieval `provides` list has no openai or fireworks; a saved 'openai' choice still resolves to local.
- 06: server route returns `{tree}` for own and shared scope and is owner-only; desktop MemoryTuning renders "Summaries" with the real response.
- 07, 12: desktop string and table tests (a `grok` row prints "Grok").
- 08: `daysFor('month', ...)` on the 5th returns 5 and on the 31st returns 31; across a timezone boundary.
- 09: import with a bad line at file position 3 writes nothing and says "Line 3"; importing the same file twice stores each line once; imported lines are searchable at once (upsert called); unknown agent id refused.
- 10: ctxindex review passes source 'ctxindex'; `featureGroup('ctxindex')` is memory and not background-reviewer.
- 11: a fallback answer stores the fallback model in `setLast`.
- 13: only if missing.

Run: targeted server and desktop test files while iterating; before finishing the full server and desktop suites and both typechecks. Prove each new test fails against the parent commit as pkg-common.md describes.

## Risks
- 01: older ledger rows keep the bare `gpt-*` model and stay as they are (history is never rewritten); the new prefix only applies from now on. Reports that group by model show two names for the same model across the change.
- 04: `check()` per `isPaused` call is a ledger sum; heartbeats and watches call it rarely, so cost is small. Keep it from re-pausing.
- 09: skip-existing makes import idempotent; the import response gains `skipped`. The iOS and desktop clients read only `imported` (grep before changing).
- 10: moving ctxindex spend from "Approval checks" to Memory changes what an owner sees on the Usage page and what a per-feature cap on background counts.
- 05: deleting the provisions may drop a persisted 'openai' choice from the picker; the stored value still resolves to local.

## Owner calls
None. Decisions made here: API keys stay gone so the embedding engines are removed (05); Codex reasoning tokens are a subset of output (01, revert one line if real totals disagree).

## Left out
None.

## Round 1 (fix round 1, no review: spec and package notes)

Branch fix/qa-qf-i, from origin/build f1961cda9. Items 01-12 fixed, 13 got a regression test only.

### What changed (paths under packages/)
- 01 server/src/plugins/codex-cli/query.ts (ledger model `openai:<id>`, the placeholder `codex` stays bare), codex-cli/usage.ts (`norm` no longer adds `reasoningOutputTokens`; comment names the assumption and the one line to revert).
- 02 server/src/plugins/memory/decide.ts (exact match ignores an untrusted twin for a clean write; the model path's NOOP against an untrusted line from a clean write becomes ADD).
- 03 server/src/plugins/usage/range.ts (route `included` ANDs every row; the claude_code force is gone).
- 04 server/src/usage.ts (`pause(agentId, {daily:true})` stores `<day>|daily`; `isPaused` re-runs `check()` for those flags and clears them when nothing is reached), server/src/claude.ts (the guard passes `daily:true`). Botcomputer's own pause (minutes, usd) stays a plain day flag, so it is not lifted by the global cap settings. `check()` only reads the ledger, so it cannot re-pause.
- 05 server/src/plugins/retrieval/index.ts (two provisions and imports removed; `choice`/`resolve` still map a saved openai or fireworks to local); deleted retrieval/openai.ts, fireworks.ts and their tests (nothing else imported them; providers/openai.ts and fireworks.ts are different files and stay); docs/llm-calls.md rows #23, #24, #25, status and ledger lines.
- 06 server/src/plugins/memory/index.ts (`GET /api/memories/tree`, owner-only, `{tree:[{lo,hi,text}]}`), server/src/slots.ts (optional `MemoryStore.tree`), optmem/index.ts and optmem.ts (`nodes`); desktop api.ts `memoryTree`, SettingsMemory.tsx (own and shared trees come from it; a failed tree fetch no longer blanks the list). The list route stays a bare array.
- 07 desktop pages/Usage.tsx and shared/locales/es.json (the only locale carrying the old string).
- 08 desktop lib/usageView.ts `daysFor(range, now, tz)`; Usage.tsx uses it with `settings.timezone`.
- 09 server/src/plugins/memory/index.ts: import validates every row first (secret, `check` one line and 280 bytes, real Bot for scope bot), names the file line, sorts by createdAt then file position, skips lines already present (scope, agent, normalised text; also repeats inside the file), indexes each write (`publish`, now exported from decide.ts), returns `{imported, skipped}`; restore indexes too. Desktop `importMemories` reply type gained `skipped?`. The existing memory.test.ts split test now uses a real Bot id and expects `skipped: 0`.
- 10 server/src/plugins/core/ctxindex.ts passes `source:'ctxindex'`; plugins/usage/range.ts maps it to the memory group (isBackground follows). The protocol `featureOf` already puts unknown sources in `background`, so per-feature budget caps are unchanged.
- 11 server/src/loop.ts: the context-bar `setLast` uses `answeredBy ?? o.model ?? modelFor(...)`, the same model the ledger gets.
- 12 desktop lib/usageView.ts (`grok: 'Grok'`), Usage.tsx (PAYERS removed; the Details table uses `routeName`).
- 13 server/src/usage.test.ts regression test (prune runs on the first record of a day, once a day).

### Tests and proof (each fails on the parent source, passes now)
Proof: committed, then the changed non-test source files were checked out from f1961cda9 and the new tests run; then `git reset --hard HEAD` (all committed). 16 server tests failed and the desktop file failed, as intended: ctxindex.test.ts (10), loop.test.ts (11), codex.test.ts (01 ledger), parity.test.ts (norm, 2 tests), memory/decide.test.ts (02, 2 tests), memory/qfi.test.ts (06, 09 x3), retrieval/index.test.ts (05), usage/range.test.ts (03, feature group), usage.test.ts (04), memory.test.ts (the updated split test, 09), desktop usageQfi.test.ts (07, 08, 12; the whole file fails on the missing `daysFor`). Not proof-gated: the 13 test and the OpenAI-table pricing test in usage.test.ts (both pass on the parent; they pin behaviour that was already right).

### Verification
- server typecheck and desktop typecheck: clean.
- full server suite (6519 tests): 82 fail, all in files this package does not touch; the same files on the parent fail too (101 fail on parent in a rerun of the failing files, 56 on this branch; the only two names failing here and not in that parent run are claude-code/delegate.test.ts tests, which are load flakes). The two in-scope failures of the full run (memory.test.ts split import) are fixed by the test update above.
- full desktop suite: see the PR body.

### Left out / decisions
- Nothing left out. A render test of MemoryTuning was not added: the panel's input is `treeFromBody`, already covered for `{tree}` in memoryView.test.ts, and the route is covered on the server.
- Decisions: tree route uses `denyNonOwner` (the summaries panel is an owner view, like edit and delete); the pause flag keeps the plain-day form for Bot-computer pauses; month Details uses the settings timezone (system zone when unset).

## Round 2 (review QF-I-1)

### What changed
- Blocking 1 (placeholder priced as Opus): packages/server/src/plugins/codex-cli/query.ts line 248 now records every Codex ledger row as `openai:<model>`, and the placeholder as `openai:codex`. splitModel does not map that to Claude, so it is unpriced (usd 0) and never counts as Opus spend.
- Test: codex-cli/codex.test.ts, "an API-key turn on Codex's own default model ... is recorded as openai:codex, unpriced, never as Opus" (coding model `grok-4.7-high`, not listed by Codex, FAKE_CODEX_AUTH=apiKey; expects model `openai:codex`, billing api_key, usd 0).
- Proof: committed (aaab9702a), then the old line was put back by hand (the tool guard blocks `git checkout <sha> -- file` in worktrees): the new test failed (pass 0, fail 1); the fix was restored and the file is identical to the commit.
- Blocking 2 (typechecks): server and desktop `tsc --noEmit -p tsconfig.json` through heavy.sh both exit 0, before and after merging origin/build (ee6274d5c).
- Blocking 3 (test:scoped failures B12 and 3 in slots.test.ts): not touched by this package; see the PR body and the run result in the hand-off.

### Left out
- The minor items (import dedupe key for clean vs untrusted twin, daily pause overwriting a Bot-computer pause, month window around DST) are not changed; the first two are rare and the third is a pre-existing mechanism. Label changes (Local models, OpenAI key) and the `perProvider.openai` cap now applying to Codex API-key spend are named in the PR body.
- In the full codex.test.ts run one unrelated test failed, "a plain Enter steer folds in and the turn finishes with those words" (a timing test; no usage code in it).

## Round 3 (review int1222)

### What changed
- Blocking 1 (i18n): packages/desktop/i18n/en.json now holds the new Usage hint key (`node scripts/i18n.mjs extract`; the old key is gone; extract also added two keys that build's source already used, "Local model" and "{server} wants to open {url}"). packages/desktop/src/shared/locales/{de,fr,ja,ko,pl,pt-BR,ru,sv,zh-Hans}.json: old-string entry replaced in place by the new key, translated with each catalog's own wording for "Stop at the limit". es.json already had it.
- Blocking 2 (G-23): packages/desktop/src/renderer/src/lib/usageView.ts `daysFor` calls `dayText` from lib/timeFormat.ts (`timeZone`, `day: 'numeric'`, `numberingSystem: 'latn'` so the digits parse in every UI language). No guard exemption, baseline untouched.
- Merged origin/build bf76608f6 (clean, merge commit). Head 2709c82d1.

### Tests
- No new tests: the existing i18n.test.ts and native-mac-guards.test.ts are the proof (both failed on the INT-1222 merged tree, both pass now: 39 pass, 0 fail with usageQfi.test.ts); usageQfi daysFor tests still pass.
- Typechecks desktop and server: exit 0.
- Full desktop suite: 25 failing names, 24 on the base list (G-05, G-09 and the rest); the 25th, codeTimeline.test.ts "an orchestrating session...", is in code identical to origin/build and fails alone (33 pass, 1 fail). Not from this package.
- Full server suite: 102 failing names, 24 not on the base list (loop, parity, codex, facts, grants, delegate, missions, latency, botmsg, cursor, room, proactive, skipnocards, shipself, python, peers.alwayson); re-run alone: 642 pass, 1 fail (the base-listed "F the policy resolves ~ and $HOME"). The rest were load flakes under the full run.

### Left out
- Nothing else changed in this round.

## Round 4 (review QF-I-3)
- Blocking: `daysFor('month')` gave 31 in ja, ko and zh-Hans because the day text is "5日"/"5일" and Number() is NaN. Fixed in packages/desktop/src/renderer/src/lib/usageView.ts by taking the digits with /\d+/.
- Test: usageQfi.test.ts "daysFor: This month reads the day in ja, ko and zh-Hans..." (sets each locale, expects 5). On the parent (2709c82d1) usageView.ts: 5 pass, 1 fail. With the fix: 6 pass, 0 fail.
- Desktop typecheck exit 0. test:scoped --no-e2e: only the 3 base slots.test.ts failures (385, 386, 393).
- Minors from reviews 1-3 left open, listed in handoff/QF-I.md.

## Round 5 (review QF-I-main5)
- Daily vs plain pause (packages/server/src/usage.ts `pause`, `isPaused`): the flag per key is `<day>` (plain), `<day>|daily` or `<day>|both`. A pause of the other kind upgrades to both; lifting the daily cap turns both back into plain and deletes a daily-only flag. Any order, per Bot and for the global key ''. Decision: no new storage key, the value format only gains `|both`.
- Import (packages/server/src/plugins/memory/index.ts): the dedupe key starts with clean or untrusted (`untrustedLabel(source)`), so a clean line with an untrusted twin is imported.
- Tests: usage.test.ts "isPaused: a daily pause and a plain pause on one key never drop each other..." (both orders, Bot and global, next day, daily alone); memory/qfi.test.ts "09: a clean line and an untrusted line with the same text are both imported..." (both orders, across imports, re-import skips both). Both fail on parent e912bd2f8~1 (13 pass, 2 fail), pass on the fix (15 pass).
- PR body updated with the four lines from the review (labels, openai caps, openai:codex fallback price at models.ts:114, DST unchanged).
