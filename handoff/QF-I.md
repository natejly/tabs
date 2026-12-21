# QF-I handoff (round 5, fix/qa-qf-i, HEAD see git log, code commit e912bd2f8)

Applies to commit e912bd2f8 (parent 67e4b05d6).

## Round 5
- usage.ts pause()/isPaused(): per-key flag is plain, `|daily` or `|both`; daily and plain pauses never replace each other; lifting the daily cap clears only the daily part.
- memory/index.ts import: dedupe key includes clean vs untrusted (untrustedLabel(source)).
- Tests: usage.test.ts "isPaused: a daily pause and a plain pause..."; memory/qfi.test.ts "09: a clean line and an untrusted line...".
- PR body prs/QF-I.md has a Round 5 section (labels, openai caps, openai:codex fallback price FALLBACK_PRICE models.ts:114, DST unchanged).

## Verified (logs in scratchpad /private/tmp/claude-501/s/466517303421/scratchpad)
- With fix: server `pnpm exec tsx --test --test-timeout=120000 src/usage.test.ts src/plugins/memory/qfi.test.ts` via heavy.sh: 15 pass, 0 fail (qfi5a.log).
- On parent: git checkout HEAD~1 -- usage.ts memory/index.ts: 13 pass, 2 fail, the two new tests (qfi5b.log). Restored, tree clean.
- `pnpm -C packages/server typecheck`: exit 0 (qfi5tc.log).
- `pnpm test:scoped --no-e2e`: server 410 tests, 406 pass, 3 fail (slots.test.ts 386, 387, 394: base failures, same as before), desktop 6 pass (qfi5sc.log).

## Open minors (not fixed, by design)
- month window around DST (old behaviour); `openai:codex` counts at fallback price against caps (documented in PR body).

## Pitfalls
- heavy.sh can wait many minutes under memory pressure.
- No heredocs in Bash (tool-guard blocks them).
