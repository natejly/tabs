# TAB-2b handoff (round 2, feat/tab-2b-local-fim, ad9597c9d)

Applies to ad9597c9d (parent 277f44f3d = round 1 plus merge of origin/build bf76608f6).

## Files
- packages/server/src/plugins/local/complete.ts: probe, strategies Map, noNative Map with TTL, nativeCall.
- packages/server/src/plugins/local/complete.test.ts: 19 tests.
- Spec with Round 1 and 2: audit-1219/qa/fix-TAB-2b.md. PR body: audit-1219/prs/TAB-2b.md. Review: qa/reviews/TAB-2b-1.md.

## Round 2 decisions
- probe(): network error, timeout or 5xx = no answer. probeStrategy returns undefined (no cache) if neither probe answered; caches `completions` only after an HTTP answer under 500.
- nativeCall returns Native | 'unsupported' | undefined. 'unsupported' = 400/404/405/422/501 or malformed/wrong-shape 200 -> marked for 10 min (NO_NATIVE_TTL_MS, checked with Date.now). Everything else (401, 408, 429, 5xx, network) = chat this call, no mark.
- A 404/405/501 on /completions still marks the origin chat-only via onStatus (process-lifetime; fine, no route at all).

## Commands (cwd packages/server, node 22.23.5 on PATH, HEAVY_SLOTS=3 heavy.sh)
- npx tsx --test --test-timeout=120000 src/plugins/local/complete.test.ts src/providers/complete.test.ts -> 29 pass 0 fail ($TMPDIR/t2b-r2.log)
- Failure proof: complete.ts at 277f44f3d + current tests -> new tests 14 to 17 fail ($TMPDIR/t2b-proof.log); restored with git checkout HEAD --.
- pnpm -C packages/server exec tsc --noEmit -> exit 0
- pnpm test:scoped --no-e2e (worktree root) -> exit 1, only slots.test.ts 3 failures ($TMPDIR/t2b-sc2.log).

## slots.test.ts failures are pre-existing
Same 3 fail on a detached worktree of origin/build bf76608f6 ($TMPDIR/t2b-build-slots.log): ids gain `workflows` (always-on Workflows plugin). Needs a fix on build (add 'workflows' to the expected lists in slots.test.ts tests at ~56, ~68, daemon-agent one); out of TAB-2b scope. test:scoped will stay red for any branch until build is fixed.

## Left
Manual QA on llama-server b12359 (no-FIM model status, /v1/completions suffix). Minor: /props 401 with a key; probes ignore req.signal.

## Pitfalls
heavy.sh queued 30+ minutes under load (pressure level 2). Date mocking in the TTL test uses t.mock.timers apis ['Date'].
