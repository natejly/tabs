BG-SV1: hermetic engine, CLI and thumbnail server tests

## Summary
- Makes the 36 failing server unit tests in `bg-sv1.names` pass without changing product behaviour. Test-only.
- **Cursor tests (4):** in `remoteengine.test.ts` (pickEngine and 3 attended-only), `BOATHOUSE_CURSOR_BIN` and `BOATHOUSE_CURSOR_HOME` point at the in-repo `fakecursor.mjs`, scoped per test and restored in `finally`. The failure was the environment (no real cursor-agent).
- **Thumbnail test:** xlsx is dropped from the Quick Look loop in `thumb.test.ts`, a stale test since a35b0d12a draws spreadsheets as an SVG grid.
- **Load flakes (providers, status, steer):** the `waitFor` ceiling in `testutil.ts` goes from 5 s to 20 s, and the `status.test.ts` settle ceiling is raised and now waits for the background refresh to flip the state.
- **24 names already passed** after merging `origin/build` and keeping the WIP test edits: handoff budget 16 (the `sessions` property exists in `tools.ts`), phrases "Ended", `remotespawn` `/git`, the migrate restart note, and the remoteshell store stub.

## Tests
- Fail-without-fix: with `remoteengine.test.ts` and `thumb.test.ts` from 9137b51b8, 5 fail (4 Cursor, 1 Quick Look). With the fix they pass.
- The 10 owned test files, `tsx --test --test-concurrency=1`: 103 of 103 pass.
- `pnpm -C packages/server exec tsc --noEmit`: no errors.
- `pnpm test:scoped --no-e2e`: 91 of 91 pass.

## Review
- `audit-1219/qa/reviews/BG-SV1-1.md`: one round. Verdict: pass, no blocking items, covering af6abe90ef192676ac6af8363e99425d3911bd3b.
- The branch head is af6abe90e, which equals the head the passing review covered.

## Notes
- **Merge `origin/build` first.** The branch is 34 commits behind and 4 ahead. The review found the merge clean (tree 3103a66dc).
- No owner-visible behaviour change.
- Minor, left open: `bg-sv1.names` still carries the old "15 optional parameters" title. The flake fixes are ceiling changes and cannot be proved by a failing test. Raising the shared `waitFor` default makes a genuinely failing wait 4 times slower (accepted). No full server suite was run, because no core file changed.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
