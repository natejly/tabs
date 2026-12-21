# BG-SV2: server safety tests green, plus a botcomputer digest fix

Branch fix/bg-server-safety, into build. Spec: audit-1219/qa/fix-BG-SV2.md (Round 1).

## What changed and why

17 server safety tests failed on build. Each was treated as a possible security regression until the cause was shown. 15 failed because the test was stale or over-broad (a later merged decision moved the product on purpose), 2 only under the integration runner's environment. **No security regression was found. One real product bug was found.**

### Product fix (one file)

- `plugins/botcomputer/digest.ts`: `buildDigest` read `ctx.approvals.pending()` through the plugin's scoped ctx. `ctx.approvals` is kernel-only, so it throws `PluginScopeError`. The botcomputer tick job and the digest route both run scoped, so the "While you were away" digest never posted. It now reads `rawCtx(ctx).approvals.pending()` (read-only).

### Test changes

- Approval-table golden regenerated and reviewed per tool: 40 new tools, 6 existing rows with a renamed or corrected fact, **no gate outcome of an existing tool changed**.
- Contract (e) scan made precise instead of looser (files judged by their owning plugin, `.gate` only as ctx.gate), with a named, shrink-only allow-list (reason per entry) and probes for the kernel-only read sites. Contract (d) probes `runOn`.
- Stale expectations followed: Mac "never" message, embedded Google OAuth client (stubbed off in the google tests), imessage prepare list (files.library_export, watches.watch_create), device settings body (maxSessions removed), `continue_on_machine` in the MCP tool list, host_shell card title, unattended approvals have no expiry by default (pinned both ways), librarybackup name match, mcp writers list (code-mcp, recommended, checked), long data root in the cursor policy test, facts catch-up hermetic against BOATHOUSE_FAKE_PROVIDER.
- Routine payload taint: without Skip the next owner turn gets a card for `curl | sh` and it does not run (taint holds). A Skip variant pins the 2026-11-26 decision that Skip waives it.
- Watches: a Bot-made outside-reaching watch is paused for approval and never polled, tainted or not.

## Finding ids

BG-SV2 findings 1 to 17 and the watch pin (see the spec table).

## Tests and proof

- Baseline: 15 failures on the 14 files at build 68a506a21 (the other 2 fail only under the integration environment).
- After: the 14 owned files plus watches.test.ts, 317 pass, 0 fail under each of three setups: short TMPDIR, long TMPDIR under qa-tmp, and BOATHOUSE_FAKE_PROVIDER=1.
- Product fix proof: with `digest.ts` reverted to its parent, contract.test.ts fails 2 (the (e) scan and the probe test); restored afterward.
- `pnpm -C packages/server typecheck` clean; `pnpm test:scoped --no-e2e` 316 pass, 0 fail.

## Round 2 (merge with build bbd7b0f67)

Merged origin/build; the one conflict (contract.test.ts, test (d), safety-key probes) took build's superset of keys, which includes BG-SV2's runOn probe. contract.test.ts passes, including part (e). The server typecheck is clean. `test:scoped --no-e2e` fails only in v3.test.ts, slots.test.ts (stale on build) and two desktop mock.module files (BG-TS). See handoff/BG-SV2.md.

## Behaviour the owner will notice

The "While you were away" digest from a Bot's computer now posts (it silently could not before). Nothing else changes in the product.

## Owner-visible notes (not regressions)

- Under Skip permissions a tainted `curl | sh` runs without a card: the 2026-11-26 decision (e0f529fc2), now pinned by a test.
- `ws_pr_open` has no approval card; it relies on the Bot computer's own autonomy levels and approval queue.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
