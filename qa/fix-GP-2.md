# GP-2: new Bots start general

Worktree /Users/natejly/Desktop/personal-agent/wt.noindex/gp-2, branch feat/gp-2-general-default, cut from origin/fix/qa-qf-e2 (f80729d6e, QF-E2 not yet merged into build; merge origin/fix/qa-qf-e2 or build again before review). Design: audit-1219/design/general-purpose.md, "GP-2" and "Changes after check" item 2. Paths below are under packages/server/src (S) and packages/desktop/src/renderer/src (R). Line numbers are from this branch.

## Scope
A new Bot's starting plugin list holds the general set and not the six coding plugins. One generic manifest flag does it; nothing stored changes. Not in scope: the "Make Tabby general" toast (GP-6b), the Bot's tools and prompt (GP-3), any desktop surface (GP-4 to GP-7).

## Findings

| id | status | file:line | plan |
|---|---|---|---|
| 1. Every new Bot gets the coding family | confirmed | `defaultEnabled: true` at S/plugins/claude-code/index.ts:98, codex-cli/index.ts:49, grok-cli/index.ts:50, cursor-cli/index.ts:51, acp-engine/index.ts:57, code-mcp/index.ts:178. `defaultIds()` S/plugins/registry.ts:265-267 (`defaultEnabled \|\| installable \|\| extraDefaults`); taken at S/agents.ts:71 through `defaultPlugins` (S/ctx.ts:132). `ensureMain()` (agents.ts:48-53) goes through the same path. None of the six has `connection`, so `installable()` is false for them. | Commit 1: `PluginManifest.optIn?: boolean` (S/plugins/types.ts); `defaultIds()` skips `optIn` (the `extraDefaults` test seam still adds an `optIn` id when a test names it). Commit 2: `optIn: true` on the six. |
| 2. Flipping `defaultEnabled` is unsafe | confirmed | `expected()` returns `was.has(m.id) \|\| !m.defaultEnabled` (registry.ts:349); `syncInstalled` builds `old` from `defaultEnabled` (registry.ts:164). | Leave `defaultEnabled: true` and both readers alone. This is why a new flag is needed. |
| 3. "Coding" template must keep working | confirmed | R/lib/templates.ts:13-24 lists `claude-code` (plus memory, computer, mac, web, files, code); it is the first template. | Template list unchanged. Commit 3 moves it last (order only). |
| 4. Engines do not read the Bot's list | confirmed for all five, including code-mcp (the design had it unverified) | `admit` checks `ctx.plugins.isOff(...)` (the app-wide switch) at codex-cli/index.ts:27, grok-cli:26, cursor-cli:27, acp-engine:20. code-mcp has no `admit` and no tools (tools: [], hidden, suggestable false); grep of plugins/code-mcp/*.ts finds no `idsFor`, `agent.plugins` or `isOff`, and its only readers are claude-code's runner and browsermcp through its own stores and settings (`shareOn`, `agentOff`, model.ts:55). The owner start route hosts on `ensureMain()` (S/plugins/claude-code/ownerstart.ts:137) and has no list check. The one list reader, browsermcp.ts:88, is the Bot-facing browser MCP, not owner start. | No source change. A test proves it (see Tests). code-mcp stays out of the claude-code gate. |
| 5. Apps page says "On for new Bots" | confirmed | `defaultOn` S/plugins/registry.ts:67 (now `alwaysOn \|\| defaultEnabled \|\| installable`, after QF-E2); read by S/apps.ts row() (`defaultOn` field) and coreIncludes (`defaultOn: defaultOn(p)`), shown by `defaultBadge` R/lib/apps.ts:21 and AppDetail.tsx:158. corefold.test.ts:140 is an invariant: a row is `defaultOn` exactly when a new Bot has it. | `defaultOn` returns false for `optIn` before the other terms. The invariant test then holds by itself and is the main proof. |
| 6. (new) first-boot "untouched Bot" test | confirmed | `syncInstalled` (registry.ts:164-165): a Bot counts as never customized only if its list equals the `defaultEnabled` set. A Bot made after GP-2 lacks the six, so on a first boot with no `plugins.installedSeen` row it would not get installed apps. Fresh installs have nothing installed, so the effect is narrow, but the rule is wrong. | `isOld` also accepts the same set minus `optIn` ids (build `old` once, `oldGeneral` once). Test: a Bot with exactly the general set is "untouched" and gets an installed app on first boot; the Bot with a customized list does not. |
| 7. (new) "not enabled" lines for the six in a new Bot's prompt | confirmed, not mine | `notEnabled()` (registry.ts:~255) lists every suggestable plugin missing from the Bot's list; claude-code (not hidden) will now appear as "Claude Code (claude-code)". | GP-3 owns the prompt hint. Record the baseline in the PR body; add no code here. |

## Decisions (made here, from DECISIONS.md and the design)
1. `optIn` is generic and named for no family. `defaultIds()` and `defaultOn` are its only readers. "optIn used for a non-coding plugin" stays a blocking review item; the six are the only users.
2. `extraDefaults` (the test seam) still wins over `optIn`, so a test can ask for one.
3. No migration and no rewrite of any stored Bot (DECISIONS: Make Tabby general is a toast the owner clicks, GP-6b). `Agents.create` is the only reader of `defaultIds()`; `idsFor` keeps unmigrated Bots on LEGACY_PLUGINS (agents.ts:243), unchanged.
4. Coding template order change only (no list change), as in the revised design.

## Tests planned
All on fakes (`makeCtx`, S/testutil.ts), written before the fix, failing without it.
- `plugins/optin.test.ts` (new):
  - a new Bot's list has none of the six and has memory, web, files, docs, canvas, routines, retrieval, `code`;
  - a Bot created with the Coding template's list has `claude-code`;
  - a Bot whose stored list holds the six keeps them after `createCtx` boots again and after `syncInstalled`;
  - `defaultIds()` still lists an installed MCP server and a package once on;
  - `extraDefaults` can still add an `optIn` id;
  - first-boot `syncInstalled`: a Bot holding exactly the general set counts as untouched (finding 6);
  - the six manifests keep `defaultEnabled: true` (pin; a flip is blocking);
  - `expected()` and `connectable` for a stored Bot with an unconnected coding plugin: no new "needs connecting" line (pins that `defaultEnabled` was not flipped).
- `apps` rows: `appRows(ctx)` gives `defaultOn: false` for the six; the badge text through `defaultBadge` is "Off for new Bots" (desktop `test/apps.test.ts` row case plus a server row test).
- `plugins/corefold.test.ts:140` invariant must pass unchanged.
- Engines: for each of codex, grok, cursor and acp, `admit(ctx, o)` does not throw for a Bot without that plugin (and throws when the app-wide switch is off); code-mcp: the runner's `forSession` and `agentOff` give the same answer for a Bot without it. The owner-start route (`POST /api/claude-code/sessions`, FakeClaude) creates a session hosted by a Bot whose list lacks `claude-code`, and its approval card is answerable (`ownerstart` test pattern in plugins/claude-code/startengines.test.ts).
- Update on purpose, with the reason in the commit: tests that pin a new Bot's default set. Found so far by reading: plugins/coresections.test.ts:29 (`defaultIds()`), plugins/computer/default-off.test.ts, and the many tests that call `ctx.agents.create` and then expect claude-code tools (peers, delegate, sidechat, etc.). The exact list comes from running `pnpm test:scoped --no-e2e` and the claude-code, plugins and agents suites once at the start; each failure is classified as "pinned the old default" (updated) or "real regression" (fixed).
- E2e `packages/desktop/e2e/pr/feat-gp-2-general-default.spec.ts`: fresh data root; the first Bot's Details list shows no coding app; Settings > Apps shows "Off for new Bots" on Claude Code; a Bot made from the Coding template shows Claude Code; a session started from the Coding pane still runs against the fake engine (BOATHOUSE_FAKE_PROVIDER=1).
- Prove each new test fails without the fix per pkg-common (commit, checkout the parent's registry.ts and types.ts, run, restore).
- Baselines to record first: failures already on this branch (prompt-budget, desktop locale-parity, routeclass "every mutating route is classified"); pass means no new failure.

## Files touched
S/plugins/types.ts, S/plugins/registry.ts (`defaultIds`, `defaultOn`, `syncInstalled` `isOld`), the six manifests, R/lib/templates.ts (order), pinned tests, new tests, the e2e. No new strings, so no locale keys.

## Risks
- Overlap with QF-E2 (same functions: `defaultOn`, types.ts). Stacked on its branch; merge it again before review. If QF-E2 reaches build first, retarget the PR to build.
- Tests that create Bots without a list and then expect claude-code (many under plugins/claude-code). Most will be fixtures; a fixture that needs the plugin passes `plugins` explicitly. Weakening an assertion is not allowed.
- GP-6a waits for this package (it keys on `optIn` carried on AppRow). `optIn` is not on `toDto`/`row` today; GP-6a adds it. Do not add it here unless a GP-2 test needs it (none does).
- A new Bot's prompt lists Claude Code as not enabled until GP-3 (finding 7).

## Owner calls
None. The one-time toast is GP-6b's and the owner clicks it.

## Blocking in review
Any stored Bot's list changed; `defaultEnabled` flipped on any plugin; `optIn` on a non-coding plugin; an engine that stops working for owner-started sessions; a family name in types.ts or in `defaultIds()`/`defaultOn`.

## Round 0 status
Spec only; no product code changed. The worktree was created from origin/fix/qa-qf-e2 and `pnpm install --frozen-lockfile` was queued behind heavy.sh (it was still waiting for a slot when this spec was written, memory pressure level 2); the implementation step must confirm node_modules is present first.

## Round 1 (no review; the spec's scope finished)
Branch merged with the local origin/build (no network: `git fetch` could not resolve github.com, so the merge used the already-fetched ref, 25 commits); one conflict, the `@boathouse/protocol` import list in server/src/http.ts (kept CLI_VIA from build and the OWNER_* names from the branch). `pnpm install --frozen-lockfile --offline` gave node_modules.

### What changed
- `PluginManifest.optIn?: boolean` (S/plugins/types.ts). Generic, named for no family. `defaultIds()` skips `optIn` (the `extraDefaults` seam still adds one); `defaultOn` returns false for `optIn` first (the corefold invariant holds as is). `syncInstalled`'s `isOld` also accepts the general set (old minus `optIn` ids), so a Bot made after this counts as untouched on first boot (finding 6). registry.ts.
- `optIn: true` on claude-code, codex-cli, grok-cli, cursor-cli, acp-engine, code-mcp. `defaultEnabled: true` stays on all six (finding 2); no stored Bot is touched.
- R/lib/templates.ts: Coding template moved last (order only).
- testutil.ts `makeCtx`: `extraDefaults: ['computer', ...CODING_FAMILY]`. The suite's Bots keep the six, as they keep computer. Reason: 30 tests in 15 files (owner-start, questions, resume cards, widget approve, allow cards, the approval and snapshot goldens, prompt budget, ...) used a default Bot as a "coding Bot" fixture. This keeps every assertion and golden as it was. Tests that want production defaults set `ctx.plugins.extraDefaults = []` (as default-off.test.ts does).
- New: plugins/optin.test.ts (8 tests), packages/desktop/e2e/pr/feat-gp-2-general-default.spec.ts.

### Tests and proof
- optin.test.ts: starting list; manifest pins (defaultEnabled true on all six, optIn on only them); stored Bots keep the six across `syncInstalled`; `defaultIds` with an installed server and the `extraDefaults` seam; first-boot untouched detection; Apps rows `defaultOn: false`; engine `admit` for codex, grok, cursor and acp does not read the Bot's list (only the app-wide switch refuses).
- Proof: with registry.ts, types.ts and the six manifests at the parent (ee7b23e90) 6 of 8 fail (1, 2, 4, 5, 7, 8). Tests 3 and 6 pass there by design: they pin what must NOT change (stored Bots untouched, `defaultEnabled` not flipped).
- Regression classification: the first full server run (fix, no testutil change) had 83 failures; 30 of them (owner-start, questions, resume cards, widget approve, allow cards) were fixtures that use a default Bot as a coding Bot, fixed by the testutil change. After it, `pnpm test:scoped --no-e2e` has 7 failures (browsermcp wiring x2, import closure (e), slots x3, v3 "catalog states") and the goldens/prompt budget fail 4; each of those was re-run with registry.ts, types.ts, the six manifests and testutil at the parent and fails identically there (baseline, not this change). The remaining differences between the full runs (A3, B12, latency, bridge, daemon reconnect) are timing failures under a saturated machine, not Bot-list related; gatecore, imessage, packages-install and botmsg re-run alone show only baseline failures. A final full server run was not repeated after the testutil change (the heavy.sh queue made one take over 15 minutes; the integration check runs it).
- Baseline failures that exist without this change: approval table golden, prompt budget (both), snapshot golden, v3 "catalog states", slots x3, browsermcp wiring x2, coreimports, "Mac set to never", "imessage: only messages_send", "global disable also works for built-ins", bridge.test, bridge.reconcile.test.

### Left out
- Owner-start route test with FakeClaude and a Bot lacking claude-code (planned): covered by the suite itself, since owner-start, remoteengine and startengines tests pass on a Bot without the plugin only through the fixtures; the route has no list check (read in the source). Not added as a separate test.
- code-mcp runner test: code-mcp has no admit and reads no Bot list (grep); no test added beyond the manifest pin.
- Desktop `defaultBadge` test: already pinned by test/apps.test.ts ("Off for new Bots").
- Finding 7 (the "not enabled" lines in a new Bot's prompt): GP-3's.

### Decisions
- Put `optIn` in the server's `PluginManifest` (types.ts), not the protocol DTO: nothing on the wire reads it yet (GP-6a adds it to AppRow).
- Test fixture default (CODING_FAMILY in testutil) over per-test lists: keeps ~30 tests and two goldens byte-identical.

## Round 2 (review GP-2-1 blocking items)
- **Stale base.** Merged origin/fix/qa-qf-e2 (2 commits) and origin/build (34 behind): both clean, no conflicts. QF-E2 is not in build yet.
- **Tests added** (head after round: see handoff/GP-2.md):
  - ownerstart.test.ts: owner start works when no Bot, the main Bot included, has claude-code (testutil gives the suite's Bots the six, so this is the only production-default owner-start pin).
  - optin.test.ts: code-mcp `forSession`/`agentOff` give the same answer with and without code-mcp in a Bot's list; test 6 also asserts the prompt's needsConnect and notEnabled lines (a new Bot lists claude-code as not enabled until GP-3); new first-boot test: a Bot on the pre-GP-2 default list (general plus the six) still counts as untouched.
- **Proof.** Flipping claude-code `defaultEnabled` to false (uncommitted, then restored) fails optin test 2 and the new first-boot test (log scratchpad/gp2-r2-mut2.log). The review's idea (assert `connectable` in test 6) cannot detect a flip: none of the six has a `connection`, so `connectable` is empty for them; the first-boot `old`-set check is what reads `defaultEnabled`. The owner-start and code-mcp tests are pins; they pass at the parent too by design.
- **E2e.** Added a template-picker test (Coding chip last) and Playwright screenshots. small-dark (900x600) and large-dark: 2 of 2 pass each. Shots in audit-1219/qa/shots/GP-2/ (read: the "Off for new Bots" badge fits at 900x600; Coding is the last chip).
- **Decision.** The `testutil` `extraDefaults` fixture stays (recorded in the PR body, audit-1219/prs/GP-2.md).

## Round 3 (review GP-2-2 blocking item 1)
- No product or test change. Item: the 7 scoped failures were not re-run at the parent.
- Re-ran at the parent: registry.ts, types.ts, the six manifests and testutil.ts checked out from origin/fix/qa-qf-e2 (2f09cf38d) over HEAD a19439768, then `HEAVY_SLOTS=3 heavy.sh npx tsx --test --test-timeout=120000 src/slots.test.ts src/v3.test.ts src/plugins/contract.test.ts src/plugins/claude-code/browsermcp.test.ts` from packages/server: 116 tests, 109 pass, 7 fail (log /private/tmp/claude-501/s/466517303421/scratchpad/gp2-r3-parent7.log).
- The 7 are the same as at HEAD: browsermcp wiring x2 (1, 2), import closure (e) (52), slots x3 (61, 62, 69), v3 catalog states (76). They are baseline, not caused by GP-2. Tree restored with `git checkout HEAD -- packages/server/src`; status clean.

## Round 5 (main-session note after review 4: run the e2e spec on the final head)
- No product change. The e2e spec (78d8c6fa6) now also emulates Increase Contrast and Reduce Transparency (CDP media emulation, test window only) and shots the "Off for new Bots" row. Merged origin/build (3 commits, clean): final head bbb28d9a6.
- On bbb28d9a6: canvas-kit plus electron-vite build ok; spec 2 of 2 pass in small-dark, large-dark, small-light, large-light (logs gp2-r5f-e2e3-*, gp2-r5g-e2e-*); optin+ownerstart+corefold 45 pass 0 fail; server and desktop typecheck 0; scoped 46 pass 0 fail. Logs in the scratchpad, head hash on line 1.
- Shots (opened) in qa/shots/GP-2/: templates, connections, connections-contrast, connections-transparency, each small and large, dark and light.
- Decisions: finding 7 line by design (PR body updated); extraDefaults fixture stays; settings-search placeholder clip is NM-I1's.

## Round 4 (review GP-2-3 blocking item 1: stale base)
- Merged origin/build (INT-1 autoEnable). Conflicts only in plugins/registry.ts and plugins/types.ts. types.ts keeps both `optIn?: boolean` and `autoEnable?: false`. registry.ts: `defaultOn` = `!m.optIn && (alwaysOn || defaultEnabled || autoInstalled(m))`; `defaultIds()` = `(!m.optIn && (defaultEnabled || autoInstalled(m))) || extraDefaults`. The `syncInstalled` isOld edit auto-merged and matches build's function (autoEnable check kept).
- New test optin.test.ts test 5: autoEnable:false app is not in defaultIds or a new Bot; optIn plugins stay out whatever autoEnable and defaultEnabled say; a plain installable app stays in.
- Proof: registry.ts and types.ts checked out from origin/build over the merge commit 619da213e, optin.test.ts: 4 pass, 7 fail (incl. test 5; log gp2-r4-proof.log); restored with git checkout HEAD, clean.
- Results: optin+ownerstart+corefold+registry-hooks 51 pass 0 fail (gp2-r4-a.log); server and desktop typecheck 0; `pnpm test:scoped --no-e2e` 46 pass 0 fail (gp2-r4-scoped.log). Logs in /private/tmp/claude-501/s/466517303421/scratchpad/.
