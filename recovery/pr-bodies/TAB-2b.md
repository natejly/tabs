TAB-2b: native fill-in-the-middle for local runtimes

## Summary
- Completion requests that have a suffix now use a native fill-in-the-middle wire on local runtimes (`createLocalComplete`, server `plugins/local/complete.ts`).
- The base's origin is probed once: `/api/version` selects Ollama `/api/generate` with `suffix`, `/props` selects llama.cpp `/infill`, and anything else uses `/v1/completions` with `suffix`.
- Any refusal, network error or unusable reply falls back to the TAB-2 chat-completions route in the same call. Only "unsupported" answers mark an (origin, model) pair chat-only, for 10 minutes.
- Round 2 fixes: an unreachable server or a 5xx probe caches nothing (native FIM returns once the server is up), and a 401, 408, 429 or other 5xx never marks a model. Only 400, 404, 405, 422, 501 and malformed 200s do.
- No new config field, no hard-coded FIM tokens, `runtime.ts` untouched.

## Tests
- `packages/server/src/plugins/local/complete.test.ts`, 19 tests (a fake HTTP server on an ephemeral port, plus a fake fetch for the probe and retry cases). The wire bodies for Ollama, llama.cpp and `/completions` match the spec table.
- Failure proof (review 2): with `complete.ts` at the round 1 commit 277f44f3d, tests 14 to 17 (the round 2 cases) fail: 15 pass, 4 fail.
- Review 2: `complete.test.ts`, `providers/complete.test.ts` and three reviewer probes: 32 tests, 32 pass. `pnpm -C packages/server exec tsc --noEmit`: exit 0.
- Review 2: `pnpm test:scoped --no-e2e`: server 511 pass, 3 fail, other package 8 pass, 0 fail. The 3 failures are in `slots.test.ts` and also fail on `origin/build` (the always-on Workflows plugin adds a `workflows` provider the test does not expect). `slots.test.ts` is byte-identical to build.

## Review
- `audit-1219/qa/reviews/TAB-2b-1.md`: round 1, changes (a probe cached the wrong strategy when the server was down; a transient failure marked a model chat-only forever; the scoped slots failures were unexplained).
- `TAB-2b-2.md`: round 2, verdict pass, no blocking items, covering ad9597c9d3db39e548fdfdac014cccb6bb720a8c. The branch head is ad9597c9d, so it equals the reviewed head. At that review `origin/build` was an ancestor of the head and the merge was clean.

- **Integration (INT-1225):** this head was merged on build bbd7b0f67 together with QF-I, TAB-2, MA-2, BG-TS and QF-F1. The merges had no conflicts, both trees typecheck with 0 errors, and no test fails only on the merged tree. An independent check of the raw logs agrees (`audit-1219/recovery/INT-1225.md`). It lands as a merge commit pinned to this head, after QF-I, TAB-2 and MA-2.

## Notes
- **Lands after QF-I (#1793), MA-2 and TAB-2.** The branch carries their commits (QF-I rounds 1 and 2, MA-2 `6919b1906` and `95ad3438f`, and TAB-2 `e39d0daf6`) under its own two commits `5c04138e2` and `ad9597c9d`. Merge those PRs first, then merge `build` into this branch; `build` has moved since review 2. Until then this PR's diff shows the carried commits.
- Not verified: llama.cpp's error status for a model without FIM tokens, and `suffix` on its `/v1/completions`. The fallback covers both. A manual check on llama-server b12359 remains.
- Minor, left open: a 401 from `/props` or `/api/version` (auth on) reads as "not that server"; probes ignore the request's abort signal (up to 2 s wait); path-prefixed servers are not recognised; a 404, 405 or 501 on `/completions` marks the origin chat-only for the whole process.
- Behaviour the owner will notice: inline completion on Ollama or llama.cpp with a FIM-capable model uses the model's own template. Other servers behave as before.
- No UI work, so no screenshots.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
