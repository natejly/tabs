# TAB-2b review 2 (feat/tab-2b-local-fim, ad9597c9d3db39e548fdfdac014cccb6bb720a8c)
Verdict: pass.

## Closed items
- Base: origin/build is an ancestor of HEAD (0 commits behind); `git merge-tree --write-tree --name-only origin/build HEAD` is clean.
- Review 1 item 1 (probe caches a wrong strategy when the server is down): `probeStrategy` returns undefined when neither probe got an HTTP answer below 500 and caches nothing; `completions` is cached only after a real answer. Test 14 and 15 cover it; both fail at 277f44f3d.
- Review 1 item 2 (transient failure marks the model forever): only 400, 404, 405, 422, 501 and malformed or wrong-shape 200s mark, with a 10 minute TTL; 401, 408, 429, other 5xx and network errors do not. Tests 16 and 17 cover it; both fail at 277f44f3d.
- Review 1 item 3 (test:scoped slots failures): the 3 failures (slots.test.ts 492, 493, 500) are unchanged. `slots.test.ts` is byte-identical to origin/build and `slots.ts` differs from build only by a type-only optional `tree?` on MemoryStore, so runtime behaviour matches build and the failures come from build state (the always-on Workflows plugin adds a provider the test does not expect). They are not TAB-2b code. I did not run a scratch origin/build worktree myself; the conclusion rests on the identical-file diff and the fixer's recorded scratch run (16 pass, 3 fail).
- Scope: round 2 touched only complete.ts and complete.test.ts. No runtime.ts, config or FIM token text.
- My own probes (3 extra tests, removed): `/api/version` 500 then `/props` 200 reaches llama `/infill`; three concurrent calls all go native with a trailing-slash base; `cutAtStop` clears `truncated`. All pass.

## Blocking
None.

## Minor
- `/props` or `/api/version` answering 401 (auth on) reads as "not that server" and falls to `/completions`.
- Probes ignore `req.signal` (up to 2 s wait on a cancelled request).
- Path-prefixed servers stay unrecognised (documented).
- No in-flight dedupe of probes: concurrent first calls each probe once (harmless).
- `/completions` 404/405/501 sets the origin chat-only for the whole process, with no expiry.
- The real-model QA on llama-server (no-FIM error status, `/v1/completions` suffix) remains an open manual line.

## Commands
- Failure proof: `git checkout 277f44f3d -- packages/server/src/plugins/local/complete.ts`, then the file's tests: 15 pass, 4 fail (tests 14 to 17). Restored with `git checkout HEAD --`; `git status --short` is clean.
- Package and probe tests (heavy.sh, `npx tsx --test --test-timeout=120000 src/plugins/local/zz-probe.test.ts src/plugins/local/complete.test.ts src/providers/complete.test.ts`): 32 tests, 32 pass (log $TMPDIR/t2b2-p.log).
- `pnpm -C packages/server exec tsc --noEmit`: exit 0 (log $TMPDIR/t2b2-tc.log).
- `pnpm test:scoped --no-e2e`: exit 1, server 511 pass and 3 fail (the pre-existing slots tests above), other package 8 pass 0 fail (log $TMPDIR/t2b2-sc.log).
