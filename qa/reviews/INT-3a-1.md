# INT-3a review 1 (feat/int-3a-catalog, 8c4e2c7993e6dac1be429e2a499cd13ca4450b9d)
Verdict: changes.

## Closed items
- Schema strictness: probe rejected variant on another host or port, `needs` without blocker, a secret in a risky-tool key, a scope or `client.public`, `none` with `client`, an unknown `clientSecret` key, http and javascript homepages, bad icon and id. The 18 schema tests pass.
- Textual host rule: probe rejected `::ffff:127.0.0.1`, `2130706433`, `127.1`, `0x7f.0.0.1`, `169.254.169.254`, `fd00::1`, `100.64.0.1`, `0.0.0.0`, credentials, query and fragment. One gap, see blocking item 1.
- Credential scan: catches sk_, ghp_, xox, Bearer and long mixed-case runs. The shipped catalog loads with no drops.
- `GET /api/integrations`: read the code. The owner gets server (host and path), auth (client kind, never a public id), tool counts and docs. Any other principal gets the summary only. No query, token or stored server id is returned. 8 index tests pass.
- Registration: `ctx.plugins` is complete when `routes()` runs (http.ts:495-497), so the built-in id check works in production.
- Recommended removal: the four rows are gone (Notion, Linear, Sentry, Atlassian). GitHub, Context7, DeepWiki and the app rows stay. `hasMcp` matches by integration id with or without a URL, and old records still match by URL and package.
- Failure proof: I checked out 44c47b35b for recommended/catalog.ts and resolve.ts. resolve.test.ts then fails test 7 (`hasMcp` integration id) and test 8 (Recommended no longer lists the replaced rows); 7 pass. Restored with `git checkout HEAD`, tree clean. schema.test.ts and index.test.ts are new files with no parent.
- Scope: core files changed are one import and one array entry in builtin.ts, plus a comment in mcp/index.ts. The protocol types are additive. All `trustReadOnlyHints` are false and every status is unverified. No stored server or token is touched.
- Packaging: `scripts/package.mjs` bundles the server with esbuild, which inlines the JSON import. `resolveJsonModule` is on in tsconfig.base.json.
- No dangling references: the only remaining `mcp-notion|linear|sentry|atlassian` hit is the negative assertion in resolve.test.ts.

## Blocking
1. A catalog URL can skip the public-host text rule with a trailing dot. `publicHttpsReason` (schema.ts:23-24) tests `/\.(localhost|local|internal)$/` on the hostname. The WHATWG parser keeps the dot, so the hostname is `metadata.google.internal.`.
   - Repro: `loadCatalog([{...valid entry, server: {url: 'https://metadata.google.internal./mcp'}}])`.
   - Expected: dropped as a local host name. Actual: `publicHttpsReason('https://metadata.google.internal./mcp')` and `https://foo.localhost./x` return undefined, so the entry loads.
   - The spec lists "a catalog URL that skips the public-host text rule" as blocking.
   - The connect-time `assertPublicHost` (3b) would resolve it, but the stated rule is textual.
   - Fix: strip one trailing dot from `host` before the checks, and reject an empty label. Add the two probe URLs to schema.test.ts. Consider also rejecting `.lan` and `.home.arpa`, which are accepted now.

## Minor
- `tools.risky` accepts the key `__proto__`. `tableOf` then assigns `risky['__proto__']`, which is silently lost: the entry loads and a risky declaration vanishes. Reject `__proto__` in `TOOL_NAME`, or build the table with `Object.create(null)`.
- The route uses `principal.kind === 'owner'`. The repo helper `appOwner` (auth.ts:12) also excludes the `tabs` CLI token, which a Bot's shell can use. That token currently receives the owner-only endpoint and scope details. Use `appOwner`.
- `state` is `needs` for Slack even if the owner has a stored server at `mcp.slack.com/mcp`, because `needs` wins over `connected`. Probably fine for 3a.
- The branch is stacked on INT-2 (44c47b35b, unmoved), which is not in origin/build (now 2b054bbe1). `git merge-tree` against origin/build reports no conflicts, but INT-3a can land only after INT-1 and INT-2.
- The secret scan misses assignments such as `password=hunter2`. That is expected for a heuristic, since the strict key set already blocks fields.
- No UI and no screenshots; N/A for this package.

## Commands (Node 22.23.5, heavy.sh; logs in /private/tmp/claude-501/s/466517303421/scratchpad)
- `git fetch origin` then `git merge-tree --write-tree --name-only origin/build HEAD`: clean tree 1141e899, no conflicts.
- Targeted `pnpm exec tsx --test --test-timeout=120000 schema.test.ts index.test.ts resolve.test.ts`: 36 pass, 0 fail (r1-targeted.log).
- Probe file `integrations/probe-r1.test.ts` (hosts, secrets, proto keys, 14 reject cases): 4 pass, output read for the findings above (r1-probe.log). Deleted afterwards.
- `tsc --noEmit` for packages/server: exit 0. For packages/protocol: exit 0 (r1-tsc.log).
- Failure proof: resolve.test.ts at parent catalog.ts and resolve.ts, 2 fail, 7 pass (r1-proof.log). Restored, git status clean.
- `pnpm test:scoped --no-e2e` from the worktree root (r1-scoped.log): 23 changed files, 101 tests, 101 pass, 0 fail.
- No core or shared plumbing file changed (builtin.ts is a one-line registration), so I ran no full suite.
