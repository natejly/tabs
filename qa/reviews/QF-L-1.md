# QF-L review 1 (fix/qa-qf-l, 847e1f919ffdcc75e5f0886ce55d1ce87a739fc3)
Verdict: changes.

## Closed items
- Base: 0 commits behind origin/build; merge-tree clean.
- cli-01: BUNDLED and docs/cli-manifest.json identical (existing repo-copy test passes); new bounds test fails on parent source.
- cli-02: thread/read + thread/revert with fallback on -32601 and a visible text row on failure; P09 and the two QF-L cli-02 tests pass and fail on parent source.
- cli-09: `--disable computer_use` added; test fails on parent.
- cli-11, cli-03 comment: fine.
- Typecheck (server, tsc --noEmit): pass. Suites codex-cli + providerupdates + grok-cli: 152 tests, 149 pass, 0 fail (3 skipped).
- Proof: with query.ts, cli.ts, manifest.ts checked out from origin/build, 8 tests fail (the QF-L ones plus the updated old assertions); tree restored, status clean.

## Blocking
1. cli-07 fires on known notices, so every real run writes a false line.
   The new `default:` in `onNote` (codex-cli/query.ts) catches every method the switch does not handle. Codex 0.172's ServerNotification schema (`codex app-server generate-json-schema`) has 87 known methods, and most are not handled here (item/agentMessage/delta, thread/status/changed, item/reasoning/*, turn/diff/updated, mcpServer/startupStatus/updated, warning, and others). fakecodex itself emits item/agentMessage/delta in a normal run.
   Repro: probe test (since removed) in codex.test.ts style: `x.start({prompt:'say hello'})`, wait idle, `assert.doesNotMatch(x.get(id).stderrTail, /unknown notice/)`. It failed. The line "Codex: ignored an unknown notice: <method>" lands in stderrTail and in the session terminal (termAppend) on every session, naming a known method. That defeats the purpose of showing protocol drift.
   Fix direction: keep a set of known-but-ignored methods (the schema's list, or at least those the adapter has seen) and report only methods outside it. Add a test that a normal fakecodex run leaves no such line.

## Minor
- `thread/read` with `includeTurns: true` is described as deprecated for paginated threads, and `thread/revert` only works on paginated threads. On the real 0.172 the revert path may never get turns. `thread/turns/list` is the schema's own route. It was not verified live (no authenticated Codex), and the visible notice softens the failure.
- claude testedThrough 2.1.327 and the grok/cursor bounds are code-only; claude, grok and cursor-agent are not installed here, so I could not verify them.
- The ISOLATE doc comment is garbled ("computer_use is separate from plugins: checked live) (`--disable`)").
- Both the PR body and fakecodex's "norollback || !norevert" mode logic are fine, but PR body at audit-1219/prs/QF-L.md was not checked.

## Commands
- git fetch; git merge-tree --write-tree origin/build HEAD: clean.
- pnpm exec tsc --noEmit (heavy.sh): exit 0.
- tsx --test codex-cli, providerupdates, grok-cli: 149/152 pass, 0 fail.
- Probe in a copy of codex.test.ts: 97 of 98 pass; the unknown-notice probe failed. Probe file deleted.
- Proof run against parent sources: 8 fail, 104 pass.
