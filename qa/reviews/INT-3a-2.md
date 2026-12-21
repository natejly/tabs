# INT-3a review 2 (feat/int-3a-catalog, 89e9a77c9)
Verdict: pass.

## Closed items
- Review 1 blocking (trailing-dot host): fixed. Probe in a scratch test file, 24 reject cases and 4 accept cases, all as expected. Rejected: `metadata.google.internal.`, `foo.localhost.`, `FOO.Local.`, `foo.localhost%2e`, `foo.internal..`, `localhost.`, `.lan.`, `.home.arpa.`, `foo.internal` with an ideographic full stop, `127.0.0.1.`, `0x7f.1.`, mapped IPv6, `fe80::1`, `[::]`, bare names, empty labels, credentials, port 444. Accepted: `mcp.notion.com`, `mcp.notion.com.`, `1.1.1.1`, an IDN host.
- Minor `__proto__` tool key: TOOL_NAME rejects it; `constructor` and `toString` keys still load and `tableOf` keeps them (not lost).
- Minor `appOwner`: route uses it; the tabs CLI token test passes.
- Failure proof: after `git checkout 8c4e2c799 -- schema.ts index.ts`, 3 tests fail (tabs CLI token, URL rules, risky classes), 25 pass. Restored with `git checkout HEAD`, git status clean.
- Base: `git fetch origin`; `git merge-tree --write-tree --name-only origin/build HEAD` is clean (tree 33aeae4f). The branch is stacked on INT-2 (44c47b35b, still the tip of origin/feat/int-2-tool-risk). It is not in build yet (origin/build is 2b054bbe1), so it can land only after INT-1 and INT-2.
- Scope: round 2 touched only schema.ts, index.ts and their two tests (20 lines added, 8 removed). No UI, so no screenshots needed.

## Blocking
None.

## Minor
- Slack `needs` beats `connected` (carried from review 1, accepted for 3a).
- Secret scan misses `password=...` text (heuristic, carried).
- The connect-time `assertPublicHost` is still 3b's job.

## Commands (Node 22.23.5, heavy.sh)
- Probe: `tsx --test probe-r2.test.ts` passed and its output was read. File deleted.
- Proof run: 25 pass, 3 fail (r2-proof.log in $TMPDIR).
- Targeted `schema.test.ts index.test.ts resolve.test.ts`: 37 pass, 0 fail (r2-t.log).
- `tsc --noEmit -p tsconfig.json` in packages/server: exit 0 (r2-tsc.log).
- `pnpm test:scoped --no-e2e` from the worktree root: 23 changed files, 102 tests, 102 pass, 0 fail (r2-scoped.log).
- No core or shared plumbing file changed beyond the one-line builtin.ts registration, so no full suite was run.
