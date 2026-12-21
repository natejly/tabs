# INT-2 review 1 (feat/int-2-tool-risk, 990492618)
Verdict: changes.

## Closed items (read in the diff, e35159068..HEAD)
- INT-2-2: `hashTools` body is unchanged in the diff; labels have their own `labelsHash` and `McpServer.labels`.
- INT-2-3/4: `manifestFor` uses `classOf` over the pinned `rec.labels`. A trusted read gets `readOnly`, everything else `write`. Send and delete classes go into `outbound` and get `risk.floors` of `send`. Delete adds `destructive` and `irreversible`. No `skipApproval` is set.
- INT-2-6: `risk.noAllow` is generic (types.ts, registry.ts, apps.ts), with no vendor name. Both `policy()` and the PUT route enforce it. The other `toolPolicy` readers I grepped (loop.ts:1932 and :2095, hooks.ts:31) are safe: a stored Allow still ends up as an Ask.
- A missing annotation is a write. Without the trust flag nothing loosens. The trust route is owner-only (`denyNonOwner`), refuses package servers and audits.
- Base: origin/build is 34 commits ahead. INT-1 (e35159068) is not in build yet. `git merge-tree --write-tree origin/build HEAD` is clean (tree 90a7b5ec). The base is stale but merges cleanly (minor).
- Typecheck: `pnpm -C packages/server exec tsc --noEmit` exit 0 (my run, log $TMPDIR/int2r1-tsc.log).

## Blocking
1. The owner review hides a loosening that the label review is meant to show.
   - Repro: probe A. A server drops `destructiveHint` on `wipe`, which has no other hint. The GET `/api/apps/mcp/servers/:id` response gives `labelsPending.tools` built from `Object.keys(labelsPending.tools)`.
   - Expected `['wipe']`. Actual: `wipe` is missing, because a tool that now has no annotations is absent from `labelsOf(fresh)`.
   - Fix direction: list `step.parked` (store the parked names with `labelsPending`) instead of the keys of the fresh labels.
2. A tool-pin review silently adopts a label loosening.
   - Repro: probe B. The server is trusted. The server changes the description of `lookup` and flips `readOnlyHint` to true. `session()` throws before the label step runs, so `labelsPending` is not set and the review shows only the tool diff.
   - Expected after accept: the loosening still needs its own accept. Actual: `acceptChanges` calls `labelsOf(fresh)`, so `lookup` becomes Allow at once.
   - Fix direction: in `acceptChanges`, keep the old `labels` and run `labelsStep` to tighten and park. Alternatively, show the label loosenings in the pending review.
3. Not verified: `pnpm test:scoped --no-e2e` never got a heavy.sh slot in about 35 minutes (log $TMPDIR/int2r1-scoped.log, "pressure not normal"). I did not re-run the fixer's tests, and the failing-without-the-fix proofs are not independently confirmed.

## Minor
- `leadingVerb` uses the first word only, so a namespace-prefixed name stays a trusted read (probe E). These come out as `read` with `readOnlyHint: true` and the trust flag: `slack_send_message`, `github_delete_repo`, `unshare_doc`, `drop_table`, `cancel_order`, `destroy_vm`, `deletepage`, `ns.delete_page`. This follows the spec, but it is a hole if a trusted server lies. Consider scanning every word for the send and delete verbs.
- `labelsStep` audits an `mcp_labels_tightened` entry for a neutral change, such as a new `openWorldHint`.
- `row()` derives class `send` for any outbound tool. A write that only matched the old word-match is therefore shown as send.
- I did not check the Swift decoder: this worktree has no .swift files matched by my search. Swift Codable ignores unknown keys by default.

## Commands run
- Probe `zzprobe.test.ts` (3 tests, run through heavy.sh): A fail, B fail (both confirm the blocking items), E printed the classes above. The file is removed and `git status` is clean.
- tsc exit 0. The scoped tests did not run.
