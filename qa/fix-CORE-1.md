# CORE-1: core stops naming plugins; the coreimports ratchet goes green

Spec written 2026-12-21 against origin/build 64e5c75a4. Worktree wt.noindex/core-1, branch fix/core-1-plugin-hooks. Source: INT-1226.md ("Failures", coreimports bullet) and PACKAGES-R1.md "CORE-1". Paths below are under packages/server/src/.

## Scope
Make plugins/coreimports.test.ts ("core imports no specific plugin and compares to no plugin id") pass, by two generic hooks and no allowlist growth. Fix commits, in this order:
1. Hook 1 (inbox approval summary limit), in its own commit. Then botcomputer uses it.
2. Hook 2 (completer registry for the router), in its own commit. builtin.ts wires local.
3. coreimports.test.ts: allowlist edits only if a line goes stale.

## Findings

| id | status | file:line | fix plan |
|---|---|---|---|
| CORE-1-01 | confirmed | inbox.ts:82. `p.pluginId === 'botcomputer' && p.kind === 'approval'` twice (limit 5000 and keepLines). The test's regexp counts 2 comparisons. | New optional manifest field `inbox.approvalSummaryMax?: number` (plugins/types.ts, inside the existing `inbox?: {...}` block next to `act`/`reconcile`). inbox.ts `publish` computes `const max = p.kind === 'approval' ? this.approvalMax(p.pluginId) : 300` and `keepLines = max > 300`. `approvalMax(id)` = `Math.min(5000, Math.max(300, Math.floor(m.inbox.approvalSummaryMax)))` only when the plugin is a built-in, else 300. Constants `SUMMARY_DEFAULT = 300`, `SUMMARY_CEILING = 5000` live in inbox.ts. plugins/botcomputer/index.ts adds `approvalSummaryMax: 5000` to its `inbox`. Text of the summary is still cleaned and redacted as today. |
| CORE-1-02 | confirmed | providers/router.ts:4 imports `../plugins/local/complete.js`; :37 and :42 compare to `'local'`; :29 is the one the allowlist holds (`'providers/router.ts': { 'local': 1 }`, coreimports.test.ts:60). Today the test sees `'local'` x3 vs allowlist x1, plus the import. | New registry in providers/cliclient.ts (the file that already holds `setProviderClient`): `type CompleterOpts = { key(model?: string): string \| undefined; fetch?: typeof fetch; base(model?: string): string }`, `type Completer = { complete(req): Promise<Completion>; canComplete(model): 'fast' \| 'no' }`, `setProviderCompleter(id, factory \| undefined)`, `providerCompleter(id)`. router.ts drops the complete.js import; it builds a completer lazily per provider id from the registry with `{ key: (m) => key(provider, m) \|\| 'local'... }`: the `\|\| 'local'` default already exists inside complete.ts (`o.key(req.model) \|\| 'local'`), so the router passes `key: (m) => key(p, m)` and `base: localBaseOf` unchanged. `canComplete` / `complete` become: openai as today; else `const c = completerOf(p)`; no registered completer gives 'no' / the existing ConfigError. No `'local'` literal is added; the two comparisons go. builtin.ts (exempt) wires it: `setProviderCompleter('local', createLocalComplete)` at module level (wiring, so it holds whether or not the local plugin is enabled, which keeps today's behaviour; a `start()` registration would not, since local is `defaultEnabled: false`). Exported API of plugins/local/complete.ts is untouched. |
| CORE-1-03 | confirmed (acceptance) | the test passes on the branch | See "Line 29" and "Acceptance" below. |

### Decisions
- **Third-party plugins.** May not raise the limit. Only a built-in (a manifest in builtin.ts BUILTIN, checked by id and by object identity through a new `Plugins.isBuiltin(id)` in plugins/registry.ts, which already imports BUILTIN) is honoured. MCP and runtime-registered manifests (`mcp:<id>`) and anything else get 300. Reason: the 5000 limit exists so the owner reads the whole command they approve, and a hostile plugin could use it to bury text.
- **Only approvals.** `kind !== 'approval'` always gets 300 and one line, whatever the manifest says.
- **Floor and ceiling.** Values below 300 or above 5000 are clamped; NaN or non-finite means 300.
- **Hook lives on `manifest.inbox`, not on the post.** A post-level field would let any plugin pass it per call; the manifest is declared once and reviewed.
- **Line 29 (`provider === 'local' ? local`).** Decision: leave it. Removing it needs the local chat client (createFireworks 'Local') moved behind a second registry, which touches the chat path for all local turns and is not needed for the green test. The allowlist keeps `'providers/router.ts': { 'local': 1 }`; it does not grow and the router import line goes (the IMPORTS entry `'providers/router.ts': ['../plugins/chatgpt/pay.js']` stays: that one is chatgpt, not ours). No allowlist line goes stale, so coreimports.test.ts needs no edit.
- **Ordering inside the registry.** `completerOf` caches one completer per provider id per router, so the origin probe cache and `noNative` memos in complete.ts (module level) behave as now.

## Tests planned (each fails without the fix)
- inbox.test.ts (or a new inboxLimit.test.ts): a probe plugin that is not built-in with `approvalSummaryMax: 5000` posting a 4000-char approval gets 300; a built-in-shaped manifest: see next line. A kind other than `approval` from a built-in with the field gets 300 and one line. A built-in approval with the field keeps newlines and up to 5000 chars, and 6000 chars is cut at 5000. A built-in with a value of 99999 is cut at 5000, with 10 is raised to 300.
  - How to get a built-in manifest in a test: use the real `botcomputer` manifest through `makeCtx`; for the "not built-in" case register a manifest with the same shape under another id through `ctx.plugins.register`.
- plugins/botcomputer/botcomputer.test.ts: `actionItem`'s approval, run through `ctx.inbox.publish` for a 1200-char multi-line command, keeps all of it with its line breaks (the test fails if the summary is cut at 300). A source-level guard: inbox.ts contains no `'botcomputer'` literal is covered by coreimports.
- providers/complete.test.ts: the router tests call `setProviderCompleter('local', createLocalComplete)` in setup (and undo it after); they keep passing unchanged otherwise. New test: with nothing registered, `canComplete('local:tiny')` is 'no' and `complete` throws ConfigError, so the router no longer carries a local completer of its own (fails on build, where the router builds one itself).
- plugins/coreimports.test.ts passes as is. Prove it fails on the parent: after commit, `git checkout 64e5c75a4 -- packages/server/src/inbox.ts packages/server/src/providers/router.ts` and run it (it fails with the 3 INT-1226 entries), then restore with `git checkout HEAD -- <same files>`.
- TAB-2's completion tests (providers/complete.test.ts, plugins/local/discover.test.ts) and providers/router.test.ts, providers.test.ts pass.

## Commands (isolation)
    export PATH="/Users/natejly/.nvm/versions/node/v22.23.5/bin:$PATH" && export BOATHOUSE_DATA_ROOT=$(mktemp -d "$TMPDIR/core1.XXXX") && HEAVY_SLOTS=3 sh /Users/natejly/Desktop/personal-agent/audit-1219/tools/heavy.sh pnpm -C /Users/natejly/Desktop/personal-agent/wt.noindex/core-1/packages/server exec tsx --test --test-timeout=120000 src/plugins/coreimports.test.ts src/providers/complete.test.ts src/providers/router.test.ts src/inbox.test.ts src/plugins/botcomputer/botcomputer.test.ts > $TMPDIR/core1-t.log 2>&1
Then `pnpm -C packages/server exec tsc --noEmit -p tsconfig.json`, `pnpm test:scoped --no-e2e` from the root, and (router.ts is shared plumbing) the full server suite once with `--test-timeout=120000`, compared with /private/tmp/claude-501/i25-m-server.names and INT-1226's merged results.

## Risks
- router.ts and inbox.ts are shared plumbing: a mistake breaks every provider call or every notice card. Full server suite once at the end.
- Overlaps: builtin.ts (INT-3a, INT-3b, INT-4, TAB-3, TAB-4 edit it): add one import and one line, nothing else. botcomputer/index.ts (QF-A2 edits policy.ts only; MA-3 edits local/index.ts, which this package does not touch). Merge origin/build before every review.
- Any other test that builds a router with a local base now needs the completer registered: search `createRouter(` in tests (plugins/claude-code/runner.test.ts, claude-plan/client.test.ts, claude-plan/providers.test.ts, local/discover.test.ts, providers.test.ts) and register where a local completion is expected. Production main.ts imports builtin.ts through the registry, so it is wired.
- Module-level registration in builtin.ts is a side effect on import; the registry is a plain Map, so a second import is harmless.

## Owner calls
None.

## Round 1 (fix, commits c9702da3a and 69ec29dd9)
- **CORE-1-01.** `inbox.approvalSummaryMax` (types.ts), `Plugins.isBuiltin` (registry.ts), `SUMMARY_DEFAULT/CEILING` and `summaryMax()` in inbox.ts, botcomputer declares 5000. Tests: inbox.test.ts (new test), botcomputer.test.ts (multi-line card past 300).
- **CORE-1-02.** `setProviderCompleter` / `providerCompleterFactory` in providers/cliclient.ts; router.ts `completerOf` memo; builtin.ts wires local (key defaults to 'local' there). Test: providers/complete.test.ts (no completer registered: 'no' and ConfigError); the existing router tests register it at module top.
- **CORE-1-03.** coreimports.test.ts passes. Decision: also deleted the stale allowlist line `'claude.ts': { 'activity': 1 }` (the test demanded it once the other entries were fixed; the allowlist only shrinks). Line 29 `'local'` comparison left, allowlist unchanged.
- **Proof it fails without the fix:** with inbox.ts and router.ts from 64e5c75a4, coreimports fails with exactly: inbox.ts 'botcomputer' x2, router.ts 'local' x3, router.ts imports complete.js. Restored; tree clean.
- Verified: tsc server clean (log /private/tmp/claude-501/core1-tsc.log); test:scoped --no-e2e 59 pass 0 fail; targeted files pass.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
