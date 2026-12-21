# BG-SV3: server plugin, ratchet, migration, memory and golden tests, and the one daemon test

Worktree `/Users/natejly/Desktop/personal-agent/wt.noindex/bg-sv3`, branch `fix/bg-server-plugins`, base origin/build 68a506a21 (no WIP snapshot; origin/build already merged). Owned names: bg-sv3.names, 23 names.

## Scope

Run at 68a506a21 (own PORT 48711, own data root, through heavy.sh): the 18 server test files that hold the 22 server names, plus the daemon test. 18 names fail, 4 server names pass alone, the daemon name was not yet run (heavy.sh queue was saturated for 40+ minutes; run it first in the fix step).

## Findings

| id | test name (file) | status | cause and class | fix plan |
|---|---|---|---|---|
| 1 | no job resolves its own model (backgroundModel.test.ts:41) | confirmed, stale test | `loop.ts` is in the list of files that must call `lowModel(`. 6b2dca42e (2026-12-02, mid-turn messages) removed its only use. Other files in the list are not yet proven; the run stops at the first miss. | remove `loop.ts` from the list; run again; any further file that lacks `lowModel(` is judged the same way (removed use = drop, a real unrouted cheap job = product fix) |
| 2 | migration adds canvas to Bots with docs once (canvas.test.ts:149) | confirmed, stale test | expected list has `'code'`. Code mode went part of Core on 2992f8570 (2026-11-29) and its `migrate` was deleted on purpose; Core membership is a read-time union (registry.ts:229, 285), so stored lists no longer get it. | drop `'code'` from the expected list |
| 3 | migration adds files to existing Bots once (files.test.ts:153) | confirmed, stale test | same as 2 | same |
| 4 | retired profile plugin id is stripped (hooks.test.ts:227) | confirmed, stale test | same as 2 | same (two lists) |
| 5 | verify: calendar_create and calendar_update (google-hardening.test.ts:230) | confirmed, environment | the test hard-codes `15:00-04:00` against a `12:00` start and relies on the machine zone being New York. `when()` uses `ctx.settings.timezone()`, which follows the system zone. On this Mac (Los Angeles) 12:00 PDT is 19:00Z, equal to 15:00-04:00, so verify says ok. Product is right. | pin the zone in the test: `ctx.settings.put({ timezone: 'America/New_York' }, 'owner')` after `mk()`; no product change |
| 6 | the guide mentions every slash command (guide.test.ts:16) | confirmed, product doc bug | commands.ts:65 defines `/screen` (alias `/computer`), added by 26481f2f5. docs/guide/BOATHOUSE.md:53 only documents `/computer`. The test states the rule. | edit BOATHOUSE.md:53 to document `/screen` (alias `/computer`); also check the other lines the test lists pass |
| 7 | global disable also works for built-ins (packages-install.test.ts:141) | confirmed, stale test | uses `code`, which is part of Core since 2992f8570: PUT returns 400 (packages/index.ts:50), tool never leaves. The test name already says web refuses for that reason. | use `mac` (not partOfCore, keeps its per-Bot switch; corefold.test.ts "mac still toggles"): tool = first mac tool (`host_shell`), the not-connected check becomes `(mac)`. Keep the 400 check for web and add one for code. Verify the tool appears in `before` (the test adds a Mac only if needed: use `addMac`) |
| 8 | old records of every state map to the right phase (claude-code/migrate.test.ts:66) | confirmed, stale test | a337165b5 (2026-12-02, "status as notices") made `sayLog` write only the audit log, "not a transcript row". The live-idle record no longer adds an event. Phases, idempotence and non-destruction still pass. | expect 0 new events for every record; add an assertion that the audit log has the `claude_code_status` row for `live-idle-at-crash` ("Server restarted; Resume continues it") so the intent stays tested |
| 9 | the removed tools are not in any plugin tool list (claude-code/oneguide.test.ts:17) | confirmed, stale test | 078cadd7e (C5, 2026-12-20) added `request_link_machine` to claude-code tools (linkmachine.ts). Intended. | add `request_link_machine` to the expected list |
| 10 | core imports no specific plugin ... (coreimports.test.ts:106) | confirmed, product | 19 new core to plugin dependencies, and 2 allowlist lines no longer true (`approvals.ts ... 'mac' x1`, `hooks.ts imports ./plugins/routines/triggers.js`). See "Ratchet plan". The allowlist may only shrink: no line is added. | see below |
| 11 | the ratchet sees what it should (coreimports.test.ts:119) | confirmed, product (scanner) | `plugins/cli-chat` is scanned as core: the scanner only skips folders whose name is a BUILTIN id. cli-chat is the shared library folder of the four CLI chat plugins and is no manifest. The test states "plugin folders are exempt" with any `plugins/<dir>/`. | scanner skips every directory directly under `plugins/`; this removes 8 false findings (7 import lines, all inside cli-chat) and does not hide any current core file: the probe shows cli-chat is the only non-builtin folder with scanned files |
| 12 | no raw WeakMap<Ctx>/WeakSet<Ctx> (rawctx.test.ts:96) | confirmed, product bug | claude-code/automove.ts:22,23 and startengines.ts:34 use a raw `WeakMap<Ctx,...>`. A scoped plugin ctx then gets its own empty copy of the state (rawctx.ts comment). | `new CtxWeakMap<...>()` in the three places |
| 13 | a provider plugin joins only while a consumer ... (slots.test.ts:60) | confirmed, stale test | `workflows` (P82, 794f6021a) is `alwaysOn`, not partOfCore, so `ids()` lists it like `bookmarks` | add `'workflows'` to the baseline: build the baseline in the helper from `alwaysOn` plugins instead of hard-coding names, so the next always-on plugin does not break it again |
| 14 | two consumers of one slot bring the provider in once (slots.test.ts:69) | same as 13 | | same |
| 15 | an agent-slot provider is available ... (slots.test.ts:182) | same as 13 | | same |
| 16 | snapshot golden (snapshot.golden.test.ts:34) | confirmed, needs regeneration after explanation | the diff begins with `html_render` now before `execute` and the `execute` tool block moved: order of tools changed (Code mode is now Core-union, no longer in the stored `LEGACY_PLUGINS` position), and the first run shows 94k characters of change. The regeneration run (UPDATE_GOLDEN=1) was still queued when this spec was written. | in the fix step: regenerate once, `git diff` the json, classify every hunk (pure order moves vs content); content changes need a cited merged commit per tool description (html_render P44, execute 2992f8570, box_edit_file etc.); anything unexplained is a product bug, not a golden change. List each hunk in the PR body. If the order change is caused only by Code mode joining via the Core union, prefer keeping the golden stable by making the union order deterministic as before only if that is a one-line registry change; otherwise regenerate |
| 17 | every tool the prompt, a guide or a tool description names exists (toolrefs.test.ts:71) | confirmed, stale test | `set_title` is an op name of canvas_edit and ui_edit (versioned titleOp), not a tool | add `set_title` to NOT_TOOLS with the same comment style as `str_replace` (this set is not a ratchet; it asks for a justified entry) |
| 18 | plugins: built-ins are plugins, catalog states ... (v3.test.ts:~60) | confirmed, stale test | expected built-in id list lacks `code-mcp`, `cursor-cli`, `grok-cli`, `acp-engine` (all defaultEnabled, added by merged packages) | add the four ids in their `BUILTIN` order, read from builtin.ts |
| 19 | Stop all: indexing pauses (plugins/retrieval/index.test.ts) | passes alone | not reproduced at 68a506a21: load flake or fixed by a merged change | rerun once in the final suite; no change unless it fails |
| 20 | boot catch-up covers turns ... exactly once (plugins/memory/facts.test.ts) | passes alone | same | same |
| 21 | caps: newest 6 turns per round ... (facts.test.ts) | passes alone | same | same |
| 22 | catch-up (facts.test.ts) | passes alone | same | same |
| 23 | daemon: hello carries the live spawns ... (packages/daemon/src/mesh.test.ts) | not yet run | queue | run the file alone with `--test-timeout=120000` first; classify then (likely a load flake: wait on an event instead of a timer) |

## Ratchet plan (finding 10)

Added lines at 68a506a21 and the fix, each by moving the code behind a generic hook, never by adding an allowlist line:

- `hooks.ts imports routines/hookgate.js, hookrules.js` (and the stale `triggers.js` line): hooks.ts is 47 lines, the one `/hooks/:id` route. Move it to `plugins/routines/hookroute.ts` and mount it through the existing `publicRoutes` manifest hook (types.ts:100, "mounted before auth, like /hooks/:id"); delete the import and the `hookRoutes(app, ctx)` call in http.ts:160. webhooks.test.ts imports `hookClock, ipPrefix, MAX_BODY` from `./hooks.js`: point it at `plugins/routines/hookgate.js`. Remove the `hooks.ts` line from IMPORTS (the file now has no plugin import). Check the route order in http.ts so `/hooks/:id` is still reached before the bearer middleware.
- `providers/keys.ts imports cursor-cli/status.js, grok-cli/status.js`: follow the existing `setPlanModels` pattern in the same file: add `setCliChatStatus(provider, fn)`; cursor-cli and grok-cli call it from their own module. `CLI_CHAT[...].status` reads the registered function (a missing one reads as not installed).
- `sandbox/runtime.ts imports computer/backend.js (binDirs)`: move `binDirs` into `sandbox/` (core), and let `plugins/computer/backend.ts` import it from there.
- `agents.ts` (`'local'` x2, `'mac'` x2), `bridgePlacement.ts` ('local' x1), `providers/caps.ts` ('local' x1), `approvals.ts` ('mac' x2 against allowlist x1), `http.ts` ('code' x1): these are data enums that happen to equal a plugin id (`runOn: cloud|local`, `codeRunsOn: box|mac`, where-override `mac|box`, model provider `local`, principal scope `code`). Per the test header that is "plugin knowledge pinned in core" only by spelling. Fix: define the enum's value list or a predicate beside its type in protocol (e.g. `RUN_ON`, `CODE_RUNS_ON`, `isMacWhere`) and use membership or the predicate in the core file. The three new `'local'` cases in providers/ use the provider-id list that already exists in providers/models.ts. The one existing allowlist line `approvals.ts ... 'mac' x1` is deleted from IDS (it is gone either way).
- `plugins/cli-chat/*`: finding 11.

Final state: IDS and IMPORTS only lose lines. The first assert's "gone" part must be run after the fixes (the probe showed two gone lines now; more may appear when the added ones vanish).

## Tests planned

- Each stale test updated as in the table, with a comment citing the commit.
- Product fixes with tests that fail without the fix: rawctx (the existing test), guide (existing test), coreimports (existing two tests), plus one new test for `publicRoutes` mounting of `/hooks/:id` (webhooks.test.ts already posts to it: it must still pass after the move) and one test that a registered CLI chat status reaches `allProviders` (providers test).
- Prove-it-fails: after the commit, check out the parent versions of the fixed source files only and rerun the owned test (rawctx, guide, coreimports).
- Run: the 18 server files and mesh.test.ts, `pnpm test:scoped --no-e2e`, server and daemon typecheck. Full server suite only if loop.ts, http.ts, db.ts, prompt.ts, snapshot.ts or registry.ts change (http.ts changes: yes, run the server suite once through heavy.sh and compare failure names with i21-m-server.names).

## Risks

- Moving the webhook route could change auth order; webhooks.test.ts and the QF-E1 gate tests guard it.
- The golden may hide a real tool-order regression; every hunk is explained or it is a product bug.
- Pinning the zone in the google test must not change other tests' expectations.
- Scanner exemption of plugin folders: justified by the test's own contract; a new plugin folder is then never scanned, which matches "plugin folders are exempt".
- The core files touched (http.ts, approvals.ts, agents.ts) are core: the edits are generic (enum lists, hook mount), no feature code added.

## Owner calls

None. Decisions taken: Code mode is Core (DECISIONS-consistent with 2992f8570), `workflows` stays alwaysOn, scanner exempts library folders under plugins/.

## Round 1

Worktree clean at 68a506a21 (= origin/build, nothing to merge). No review this round: the package notes and this spec were followed.

### Stale tests updated (each with a comment citing the commit)

| # | change | file |
|---|---|---|
| 1 | `loop.ts` dropped from the `lowModel(` list; the other 13 files all still hold a `lowModel(` call | backgroundModel.test.ts |
| 2, 3, 4 | `'code'` dropped from the expected stored plugin lists (Core union, 2992f8570) | canvas.test.ts, files.test.ts, hooks.test.ts |
| 5 | zone pinned: `ctx.settings.put({ timezone: 'America/New_York' }, 'owner')` after `mk()` | google-hardening.test.ts |
| 7 | the global-disable test uses `mac` plus `addMac`; web and code both asserted 400 | packages-install.test.ts |
| 8 | no transcript event for any record; the audit log row `Server restarted; Resume continues it` is asserted | plugins/claude-code/migrate.test.ts |
| 9 | `request_link_machine` added (078cadd7e) | plugins/claude-code/oneguide.test.ts |
| 13-15 | the helper `ids()` filters every `alwaysOn` plugin, and `bookmarks` left the expected lists (it is always on); `workflows` and the next always-on plugin no longer break them | slots.test.ts |
| 17 | `set_title` in NOT_TOOLS with a reason | toolrefs.test.ts |
| 18 | the catalog test compares to `[...BUILTIN ids, 'fakebox']` instead of a hand copy. The spec named four missing ids; the run showed eleven (bookmarks, code-mcp, voice, keepawake, cursor-cli, grok-cli, acp-engine, cursor-engine and more), so a hard-coded list would break again with every plugin. The line for new Bots' defaults got the four ids from the spec (`code-mcp`, `cursor-cli`, `grok-cli`, `acp-engine`) | v3.test.ts |

### Product fixes

- **6 guide.** `docs/guide/BOATHOUSE.md` documents `/screen` (alias `/computer`) and the new `/btw <text>` (the run showed a second missing command, added by a later commit).
- **12 rawctx.** `CtxWeakMap` in plugins/claude-code/automove.ts (2) and startengines.ts (1).
- **10 ratchet.** The allowlist only lost lines (`hooks.ts`, `approvals.ts ... 'mac'`); none was added:
  - the `/hooks/:id` route moved to plugins/routines/hookroute.ts and is mounted by routines' `publicRoutes`; `hooks.ts`, its import and the call in http.ts are gone (`git mv`, history kept). webhooks.test.ts imports `hookClock, ipPrefix, MAX_BODY` from `plugins/routines/hookgate.js`;
  - providers/keys.ts imports no CLI plugin: `setCliChatStatus(provider, fn)` (the `setPlanModels` pattern); cursor-cli/status.ts and grok-cli/status.ts register themselves;
  - `binDirs` moved to sandbox/bindirs.ts (computer/backend.ts re-exports it, so its callers and test are unchanged);
  - data enums that only spell a plugin id now go through predicates in protocol: `isRunOn`, `isCodeRunsOn` (agents.ts), `isLocalRun` (bridgePlacement.ts, providers/caps.ts), `isMacWhere` (approvals.ts), `isCodeScope` (http.ts).
- **11 scanner.** coreimports.test.ts skips every directory directly under `plugins/`.

### Golden (16)

Regenerated once with UPDATE_GOLDEN=1; the diff is 48 lines added and 6 changed, in both providers (claude-cli, openai) and in nothing else. The order of tools did not change: execute stays where it was. Every hunk:

1. `html_render` tool block added before `execute`: c6bb936d6 (P44).
2. system prompt, one new line "A one-off picture, diagram or mockup written as plain HTML is html_render ...": c6bb936d6 (P44).
3. the `execute` description counts tools: 67 became 68 because of hunk 1.
4. "Not connected: ... Issues (issues)" in the third system block: 9e69f6fd8 (P79, the Issues plugin).

No unexplained hunk. Code mode did not move any tool.

### Tests and proof

See the PR body (audit-1219/prs/BG-SV3.md) for the commands, counts and the fail-without-fix runs.

### Left out

- Finding 23 (daemon mesh.test.ts "hello carries the live spawns"): it passes alone (13 of 13) at this base, so it is a load failure of the 800 ms lease and 1.5 s sleep under a saturated host. The test already waits on events for the kill (20 s). No change; a retry rule would only hide it.
- Findings 19-22 (retrieval, memory facts): pass in the owned run together with the other files; no change.

### Decisions

- Scanner exemption covers every folder under plugins/ (a library folder such as cli-chat is not a manifest).
- Predicates live in protocol (not scanned) rather than new allowlist lines.
- The v3 catalog expectation is derived from BUILTIN.

## Round 2 (review BG-SV3-1: stale base, conflicts, golden)

Merge commit 40797c19c: origin/build (59 commits ahead at fetch time, not the 20 the review saw) merged into the branch. Five conflicts, each resolved keeping both sides:

| file | resolution |
|---|---|
| http.ts | protocol import line: build's `OWNER_AGENT_FIELDS, OWNER_ASSISTANT_KEYS, OWNER_LOOP_KEYS, OWNER_SETTINGS_KEYS` plus the package's `isCodeScope`. Nothing else in http.ts conflicted: build's `buildInfo()` in /health and the `hookRoutes` removal both stand. |
| plugins/claude-code/migrate.test.ts | build fixed the same stale test (same audit-log assertion); build's version kept, so the file equals build. |
| plugins/claude-code/oneguide.test.ts | same: `request_link_machine` already in build; file equals build. |
| plugins/devicepanel/index.ts | build's `collections: ['device_sources']` kept; the package's shortened description kept (v3 100-character rule; build's longer text breaks it). |
| snapshot.golden.json | build's version taken. regenerated once on the merged tree (UPDATE_GOLDEN=1, log sv3r2/golden1.log): zero diff against build. |

### Golden, every hunk re-explained (blocking 2)

The package now adds no golden hunk at all: `git diff origin/build -- snapshot.golden.json` is empty after the regeneration. Round 1's four hunks (html_render block, html_render prompt line, 67 to 68, Issues in "Not connected") are all in build already (P44 and P79 merged; build regenerated the file in GP-3 44cd259f2). The unexplained `ui_render` in the tool_search sentence is GP-3's prompt change on build, not a package change; it appeared in the round 1 diff only because the branch was behind. The golden test passes on the merged tree without any golden edit from this package.

### Verification on the merged tree (blocking 3)

Logs in $TMPDIR/sv3r2 (scratchpad). TMPDIR path has no "r1" or "scratch" for the full run.
- 19 owned and related server files (coreimports ratchet, slots, v3 catalog and description rule, guide, rawctx, webhooks, providers, golden, migrate, oneguide, retrieval, memory facts and the rest): 217 pass, 0 fail (owned.log).
- tsc --noEmit server and protocol: both 0.
- pnpm test:scoped --no-e2e: 256 pass, 0 fail.
- full server suite (`pnpm test` in packages/server, http.ts merged): 6694 tests, 6636 pass, 18 fail, 17 names. 15 names are in baseline i21-m-server.names (none is a BG-SV3 owned name). The other two ("scan: counts Claude and Codex ...", "the daemon refuses the attach") are not package faults: importscan treats a path under a tmp folder as scratch, so the neutral TMPDIR under /private/tmp still tripped it; re-run alone with a data folder under the Desktop, importscan 3 of 3 pass, and readopt passes alone (the only failure in the two-file run was importscan with the tmp path).

Minor review items fixed (comments only): the stale P94 comment in slots.test.ts now says always-on plugins are filtered by ids(); the dangling doc comment in hookroute.ts sits on `hookRoutes`. Not changed: v3 catalog stays derived from BUILTIN (reason in round 1); description shortening is already in the PR body. Handoff note written at audit-1219/handoff/BG-SV3.md.
