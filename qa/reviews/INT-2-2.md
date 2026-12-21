# INT-2 review 2 (feat/int-2-tool-risk, 44c47b35b)
Verdict: pass.

## Closed items (previous review 1 blocking items)
- Blocking 1 (owner review hides `wipe` that dropped its only annotation): fixed. `labelsPending.parked` is stored and the detail route lists it. mcprisk test 8 and the updated test 7 fail on servers.ts and index.ts from 990492618 (9 pass, 3 fail: tests 7, 8, 9) and pass at HEAD.
- Blocking 2 (tool-pin accept adopted a label loosening): fixed. `acceptChanges` runs `labelsStep(rec, fresh)`, which tightens, parks and audits. My probe P1: on a trusted server, a tool-pin accept where `wipe` lost `destructiveHint` and `newread` arrived with `readOnlyHint: true` leaves `newread` at Ask and `wipe` at Ask, and `wipe` is still in `risk.noAllow`. Test 9 fails without the fix.
- Blocking 3 (scoped tests not run): I ran them myself, see below.
- Earlier closed items still hold in the diff e35159068..HEAD: `hashTools` is untouched, annotations are cut to four booleans, a missing annotation is a write, `risk.noAllow` is generic (no vendor name in registry.ts, apps.ts or types.ts), the trust route is owner-only and refuses package servers, no `skipApproval` is set on any MCP tool. `loop.ts:2095` treats a stored Allow that now reads Ask as an owner rule, which is conservative (Auto cannot vet it).
- Base: `git merge-tree --write-tree --name-only origin/build HEAD` is clean. The branch is 34 commits behind origin/build and INT-1 is not in build yet (stacked), so merge build before the PR (minor).

## Blocking
None.

## Minor
- A parked label loosening has no UI path. Status stays `ready`, only `needs_review` shows the Accept button in AppDetail.tsx, and the detail route returns `labelsPending.hash` but no `pendingHash`. Accept works only through the connect API (probe confirmed in the existing tests). The tool stays Ask, which is the safe side. INT-3 or a UI package should add the review (probe P4: state `ready`).
- After a server reverts its labels, a stale `labelsPending.hash` accept returns 400 (probe P2), and a label change between review and accept returns 400 with no change applied (probe P3). Both are safe.
- `leadingVerb` uses the first word only: `slack_send_message` with `readOnlyHint: true` on a trusted server is a read (from review 1, follows the spec).
- `labelsStep` audits `mcp_labels_tightened` for a neutral change such as a new `openWorldHint`.
- `row()` shows class `send` for any outbound tool, including a write that only matched the old word wording.
- A new tool arriving read-only counts as a loosening and is parked, so it asks until accepted (safe, but stricter than the spec's "new tool with any label is tightening").
- Swift: no `AppTool` type exists in the iOS sources (git grep), and Codable ignores unknown keys, so `class` is safe.
- No before/after screenshots needed: no UI file changed.

## Commands run
- Probe file `zzprobe2.test.ts` (P1 to P4, run through heavy.sh together with mcprisk, mcphooks, classify, noallow and testkit tests): 45 tests, 45 pass (log $TMPDIR/int2r2rev-probe.log). Removed; `git status` is clean.
- `pnpm test:scoped --no-e2e` (heavy.sh, Node 22.23.5, log $TMPDIR/int2r2rev-scoped.log): server 315 tests (includes my 4 probes), 308 pass, 7 fail, exactly the baseline set (browsermcp wiring x2, import closure (e), slots provider x3, v3 plugins catalog); desktop 15/15.
- `pnpm -C packages/server exec tsc --noEmit` via heavy.sh: exit 0 (log $TMPDIR/int2r2rev-tsc2.log).
- Failure proof: servers.ts and index.ts from 990492618 checked out over HEAD, `mcprisk.test.ts`: 12 tests, 9 pass, 3 fail (7, 8, 9). Restored with `git checkout HEAD`, status clean (log $TMPDIR/int2r2rev-fail.log).
- Full server suite not run: no core or shared plumbing file (loop.ts, http.ts, db.ts, prompt.ts, snapshot.ts, slots.ts, wire.ts, router.ts) changed; registry.ts has the small generic `policy()` and `noAllow()` edit, covered by registry-hooks and noallow tests in the scoped run.
