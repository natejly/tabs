# QF-I review 1 (fix/qa-qf-i, e1d5499b51fe51941f6fc3af407fb9084213fafe)
Verdict: changes.

Base: 0 commits behind origin/build; `git merge-tree --write-tree origin/build HEAD` is clean.

## Closed items (read in the diff, plus the package's own tests, which passed in my test:scoped run)
- 02 decide: exact NOOP ignores an untrusted twin for a clean write; model-path NOOP becomes ADD. Probe: clean write beside untrusted twin gives ADD.
- 03 range.ts: `included` ANDs every row. Package test passes.
- 04 usage.ts: `|daily` flag re-checks `check()`. Package test passes; `check()` only reads the ledger. Plain flags (Bot computer) stay until tomorrow.
- 05 retrieval provisions removed, choice maps to local; docs updated.
- 06 `/api/memories/tree` returns `{tree}`, owner-only (401 without token). A bare call returns `{tree:[]}`.
- 07, 08, 12: desktop tests pass.
- 09 import: validates first, file line numbers, dedupe, publish. Probe: CRLF input with a blank line imports 2.
- 10, 11: read; tests pass.
- 13: regression test added and passes.

## Blocking
1. memory-usage-01 is only half fixed: the placeholder model still prices as Opus.
   - query.ts:111 starts `curModel = rec.model ?? 'codex'`, and it stays `'codex'` when `matchListedModel` returns no model. That is the common case where the Bot's chat model is not a Codex model ("Codex does not offer X; using its own default").
   - The ledger then records the bare `codex`. `splitModel('codex')` maps it to claude-cli and claude-opus-5-5.
   - Repro (probe, since deleted): `usage.record({source:'codex', model:'codex', billing:'api_key', tokens:{input:1e6,...}})`. `priceOf('codex')` returned `{in:4,out:20,...}` and `spentToday().total` was 4 (expected 0, unpriced). An API-key Codex turn on the default model is still billed as Opus and counts against caps.
   - Fix direction: for the placeholder, record a model that `splitModel` does not map to Claude, for example `openai:codex`, which is unpriced because it is not in the table. Add a test with no listed model match and apiKey billing, expecting usd 0.
2. Not verified: server typecheck and desktop typecheck. Both were queued behind heavy.sh (memory pressure level 2) for more than 20 minutes and never finished. The desktop run had only just started tsc. The package's claim "both clean" is unproven by me.
3. Not verified: test:scoped is not clean in my run, and I could not prove the failures were already there.
   - My run: 398 pass, 5 fail. One failure was my own probe file, which I then removed. The other four were B12 (a retry timing test) and three slots.test.ts tests ("a provider plugin joins only while a consumer of its slot is enabled", "two consumers of one slot bring the provider in once", "an agent-slot provider is available while a daemon...").
   - Alone, slots.test.ts fails the same 3 on HEAD. The actual list has an extra `'workflows'`, which looks unrelated to this diff (slots.ts only gains an optional `tree`).
   - I could not run it against the parent: the tool guard blocked `git checkout origin/build -- <files>` inside the worktree.
   - Fix direction: the main session confirms these 3 and B12 fail on origin/build, or fixes them.

## Minor
- Import skips a clean line when an untrusted twin with the same text exists (probe: `{"imported":0,"skipped":1}`), while `decideMemory` stores it (ADD). That contradicts the 02 rule and loses the clean copy. Make the dedupe key include whether the line is clean.
- A `daily` pause overwrites a Bot computer's plain pause on the same key. Once the cap is lifted it loses the Bot computer pause. Rare.
- `daysFor('month')` uses the 24h-multiple window in `report()`, so within one hour after midnight, around a spring-forward DST change, it can include one extra day. Pre-existing mechanism.
- The Details payer labels change: "Local" becomes "Local models", and "OpenAI API key" becomes "OpenAI key". This is not in the PR body.
- The `openai:` ledger prefix now makes `perProvider.openai` caps apply to Codex API-key spend. This is probably right, but it is a behaviour change to name in the PR body.

## Commands and results
- `git fetch origin`; `merge-tree`: clean; 0 behind.
- `pnpm test:scoped --no-e2e` (heavy.sh): 398 pass, 5 fail. The failures are my probe, B12, and 3 in slots.test.ts (above).
- Probe tests (server, since deleted; `git status` clean): placeholder pricing fails (4 !== 0); pause flags (total, plain, daily) pass; the import and decide probes printed the results quoted above.
- `slots.test.ts` alone on HEAD: 3 fail (same names).
- Server and desktop typecheck: queued, not finished (see blocking item 2).
- I did not re-run the "fails without fix" proof for the added tests. They passed on HEAD, and I did not check them against the parent (the guard blocked the checkout).
