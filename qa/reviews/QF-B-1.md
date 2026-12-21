# QF-B review 1 (fix/qa-qf-b, 4ddb84c3b)
Verdict: pass.

## Base
- 0 commits behind origin/build (fetched); `git merge-tree --write-tree --name-only origin/build HEAD` gives a clean tree (no conflicts).

## Closed items
- 03 optmem: `running.delete` moved to a `p.then(clear, clear)` registered after `running.set`; the clear is guarded by `running.get(key) === p`. Read the code: an early-return run (no agent) can no longer leave its entry behind. compressrace.test fails on the build source.
- 04 insight: `cutInput` keeps the parsed input if it fits 4000, else the scrubbed JSON text cut at 4000; no JSON.parse of a cut string. insight.test fails on the build source.
- 09 local key: `saveEndpoint` keeps the key only for the same saved URL. `makeRuntime` sends it only for openai-compat. `keyForBase` compares the full base URL (the lookalike-host case is in the test). The router and `createFireworks` take `key(p, model)`. main.ts is the only caller that uses the model; no other caller breaks and the typecheck is clean. endpointkey.test fails on the build source.
- 10 codex-cli: the held cap evicts the oldest entry; a spawn call's receivers override an earlier guess. The parity test fails on the build source.
- 11 heartbeat: `untrusted: true` is passed. Keeping web_fetch/web_search in HEARTBEAT_TOOLS is a defensible decision, recorded in the spec. proactive.test fails on the build source.
- 12 chatprefs: `onChatCut` deletes only this Bot's row for the session; the hook signature matches plugins/types.ts:259 and the botthreads caller. chatprefs.test fails on the build source.
- Scope: only packages/server is touched, and only the files the spec names. The PR body (prs/QF-B.md) mentions the two owner-visible changes (key cleared on address change, Start fresh resets the pick).

## Blocking items
None.

## Minor
- Server suite is not green here, and that is not caused by this package. Three full-suite runs gave 67, 123 and (earlier, fixer) 69 failures, varying with machine load. Failing files: approvaltable, claude-plan, claude-code remote/browser, devices, imessage, latency, promptbudget and others. Baseline check: I restored the build versions of all nine changed source files and ran the 46 failing files; that gave 63 failures. The same files at HEAD, run alone, gave 58 failures. HEAD-only names in that run are environment/timing: `(c2)` steer timing, `cursor chat client` (Cursor not installed), `tampered binary`, and `loopback to the Tabs port` (the owner's app is on port 4000). None touches a QF-B file. I could not get a clean full run on this machine; the owner's CI or a quieter run should confirm.
- The keyForBase test `assert.deepEqual(seen[5]...)` relies on request order; fine, but fragile.

## Commands run
- `git fetch origin`; `git rev-list --count HEAD..origin/build` = 0; merge-tree: clean.
- Typecheck `pnpm -C packages/server exec tsc --noEmit -p tsconfig.json` through heavy.sh: exit 0.
- The six QF-B test files at HEAD: 75 tests, 75 pass.
- The same six files with build versions of heartbeat, chatprefs, subagents, turn, local/index and optmem: 6 failures, 68 pass (one per fix: chatprefs, subagents, insight, endpointkey, compressrace, proactive). Tree restored and git status clean after.
- Full `pnpm test` in packages/server: 6563 tests, 6454 pass, 67 fail (see Minor). Baseline comparison as described.
- No separate probe files were written; I read each diff against its test. Worktree left clean.
