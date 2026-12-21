# TAB-2b review 1 (feat/tab-2b-local-fim, 277f44f3dedc42c792439d65347fc3326b061e5f)
Verdict: changes.

## Closed items
- Base: origin/build is an ancestor of HEAD; `git merge-tree --write-tree` is clean.
- Wires (Ollama /api/generate, llama /infill, /completions): bodies match the spec table; the 15 package tests pass (27 of 27 in my run less my 2 probes).
- Scope: only complete.ts and complete.test.ts changed in 5c04138e2; no runtime.ts, config or token text.
- Typecheck: `pnpm -C packages/server exec tsc --noEmit` exit 0 (log $TMPDIR/t2b-tc.log).
- I did not re-run the fixer's failure proof (9 of 15 against fd783be2f).

## Blocking
1. Probe caches a wrong strategy when the server is unreachable. `probeStrategy` never returns undefined: when both GET probes fail (connection refused, 1 s timeout, 5xx), it sets `strategies[origin]='completions'`. The doc comment, the spec ("a network error means chat, cleared on error") and the round-1 note ("a network error leaves no entry") all say otherwise. Repro (probe test, fake fetch): first complete() with the server down, then the server up as Ollama (`/api/version` 200 `{version}`), second complete(). Expected: `/api/generate` is used. Actual: the origin stays `completions` for the process. `/completions` 404 then marks it chat-only, so native FIM never returns until restart. A slow Ollama (model loading, over 1 s) hits the same path. The existing test "probe network error then a live server" only checks that chat answers. Fix: return undefined (cache nothing) when the probes fail by network error or timeout; cache `completions` only when a probe got an HTTP answer such as 404. Add a test where the server comes up after the first call.
2. A transient failure marks the model no-native forever. `if (!out) { noNative.add(memo) }` fires for any non-2xx, including 429, 500, 503 and 401, and for a network error. Repro: Ollama `/api/generate` answers 503 once, then 200. Call 1 goes to chat (fine); call 2 should use native but gets chat, forever, because the set never expires. Fix: remember only 400, 404, 405, 422 and 501 (the "unsupported" answers) and malformed 200s; do not mark 401, 408, 429 or 5xx other than 501, and add a TTL or session cap. Add tests.
3. `pnpm test:scoped --no-e2e` exits 1 (log $TMPDIR/t2b-sc.log): 3 failures in src/slots.test.ts (485, 486, 493). Provider lists contain an extra 'workflows'. slots.ts differs from build only by the added `tree?` on MemoryStore (inherited from the stack), so the cause is probably a merge or build-state issue, not TAB-2b code. I did not check whether it also fails on origin/build or on the TAB-2 branch alone. The required check is not green in a run I saw finish; either fix it or show it fails on origin/build.

## Minor
- `/props` may need auth on some llama builds and 401 is treated as "not llama"; with a key set this falls to `completions`.
- With a path-prefixed server the origin probe misses (documented in the spec).
- Probe fetches ignore `req.signal`, so a cancelled request waits up to 2 s in the probes.

## Commands
- Probe file zz-probe.test.ts (removed, tree clean): PROBE1 (down then Ollama up) FAILED and PROBE2 (one 503 then 200 expected native) FAILED. Run: `HEAVY_SLOTS=3 heavy.sh npx tsx --test --test-timeout=120000 src/plugins/local/zz-probe.test.ts src/plugins/local/complete.test.ts src/providers/complete.test.ts` gave 27 tests, 25 pass, 2 fail (the probes).
- tsc: exit 0. test:scoped: exit 1 (slots, see item 3).
