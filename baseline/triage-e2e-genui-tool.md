# Triage: e2e genui "ui_render fails instantly"

Checkout: wt-base at origin/build fcaede318. Class: both, a stale test setup plus a smaller product defect (guide wording).

## Actual error
Tool row detail (read from the server transcript, `GET /api/agents/:id/transcript`, tool_call.status=error):

    ui_render is not loaded yet. Call tool_search {query} to load it, then call it again.

Thrown in `packages/server/src/loop.ts:1940` (`snap.unloaded.has(u.name)`), so the tool never runs. That is why it shows "0 ms" or "2 ms" and an Error mark. The fake model then says "Done." and no card appears.

## Root cause
1. The e2e server runs the fake provider with the default model `claude-cli:claude-opus-5-5`. That is the production default.
2. Commit 7a1a93e3b (2026-11-28, "Remove pasted API-key providers...") changed `DEFAULT_MODEL` from `anthropic:claude-opus-5-5` to `claude-cli:claude-opus-5-5`. It also made `splitModel` send every `anthropic:` or bare Claude id to `claude-cli`.
3. `providerCaps('claude-cli').toolSearch === false` (`providers/caps.ts`), so `snapshot.ts` takes the local branch: `local = !anth && (mode==='local' || many)`. `many` is true because there are more than 15 tools and the default `toolSearch` is `auto`.
4. In local mode every non-hot tool is deferred. `snap.unloaded` is filled and `tool_search` is added. The loop refuses a call to an unloaded tool.
5. `genui` has `hot: []` (`plugins/genui/index.ts`), so `ui_render` is cold.
6. Before 7a1a93e3b the fake model ran as Anthropic, which has native deferred search. `unloaded` is empty there (`new Set(local ? ... : [])`), so a direct call worked.
7. `scripts/genui-bench/golden.ts writeFakeScript` makes the fake model call `ui_render` as its first action with no `tool_search`. A real model cannot do that.

The same break was already fixed once. Commit 73c4ddc33 (2026-11-28, "smoke ... turns tool search off") added to `smoke.spec.ts` the comment "The Claude plan has no native tool search, so auto mode defers request_handoff behind tool_search; the scripted model calls it directly", plus a PUT of `loop.toolSearch: 'off'`. `genui.spec.ts` was missed.

Breaking commit: **7a1a93e3b**. The test-side fix precedent is 73c4ddc33.

Scope of the failures: 30 of 30 `genui.spec.ts` tests in `e2e-large-dark.log` (the golden cases and the interaction tests). All of them go through `ask()`.

## Evidence
All runs used a real server spawned like the fixture (`node --import tsx src/main.ts`, fake provider, `BOATHOUSE_FAKE_SCRIPT`, fresh data root, own port). They were driven over HTTP with a script of my own that touched nothing in the repo.

| Script | Result |
|---|---|
| golden script as is (`tool: ui_render` directly) | tool_call error "ui_render is not loaded yet" |
| `tool_search "ui_components"`, then `ui_render` (what UI_GUIDE tells the model to do) | tool_search loads only ui_components; **ui_render still errors "not loaded yet"** |
| `tool_search "ui_render"`, then `ui_render` | renders; `artifact` card entry written |
| `tool_search "ui_components ui_render"`, then `ui_render` | renders |
| Settings `loop.toolSearch='off'`, then `ui_render` directly | renders; `artifact` card entry written |

Exact-name tool_search queries load only the named tools (`toolsearch.ts` `NAMEISH` branch).

In-process, `genui.test.ts` and `fake.script.test.ts` pass. The unit test calls `ctx.loop.sendPrompt` with a default agent, so the provider path is not the one that fails in the server. I did not dig into why.

## Can a real Bot still render generated UI in the installed product?
Mostly yes, but it takes an extra step, and the documented path is wrong.

Real path (`plugins/claude-plan/client.ts`): the MCP host lists only `snap.params`. In local mode that is `tool_search` plus the hot tools plus anything already loaded. `ui_render` is not listed until `tool_search` loads it.

- If a model calls `mcp__boathouse__ui_render` early, the CLI itself answers "No such tool". The loop never sees the call, so it never sends the friendlier "not loaded yet" text.
- UI_GUIDE (`packages/protocol/src/bui/docs.ts:54`) says: "Before your first UI in a session call tool_search for ui_components". Run literally, that loads only `ui_components`, and `ui_render` stays unloaded (table above, row 2). A model that follows the guide then fails once and has to guess to search again for `ui_render`. The guide names `ui_render` in its first sentence, so a good model will probably recover. No eval measures that on the claude-cli path: `scripts/genui-bench/live.ts` hands the model the guide plus the components doc and bypasses tool loading.
- I did not run a real Claude CLI session (no credentials by rule), so "works after one extra hop" is derived from the code and the fake-provider runs, not observed live.

## Product defects
1. UI_GUIDE tells the model to load only `ui_components`, which leaves `ui_render` cold on every non-Anthropic-native provider. This is now the Claude plan, i.e. every default Bot. Severity medium.
   Fix, either of:
   - Change `tool_search for ui_components` to `tool_search for ui_render ui_components` in `packages/protocol/src/bui/docs.ts`. UI_GUIDE goes from 639 to about 649 characters; the cap in `bui/docs.test.ts:21` is 650. Check it still passes.
   - Set `hot: ['ui_render']` in `plugins/genui/index.ts`. This costs prefix tokens on every turn for every Bot, so it is an owner call.
2. `searchDef` text mentions `load_tools` ("load_tools loads one namespace"), but that tool exists only in scoped (Anthropic) mode. In local mode it is a dead hint. Severity low.
3. Same cause, other tools: any non-hot tool is refused until `tool_search` runs, on claude-cli, OpenAI, Fireworks and local models. Examples: `ui_edit`, `ui_read`, `ui_set_data`, the deck tools, and `canvas_*` other than `canvas_create` and `canvas_style`. A script or prompt that names such a tool without searching fails the same way. Other e2e specs scripting a non-hot tool directly would fail identically (not checked here).

## Verdict
Both are wrong, but the larger part is stale tests:
- Test side, the 30 failures: the e2e harness never accounted for the provider change in 7a1a93e3b. Deferring ui_render behind tool_search is intended behaviour for non-native-search providers (commit 3274be9b6 era, `isDeferred`; the `smoke.spec.ts` comment states the same).
- Product side: the guide wording is a real, small bug (defect 1).

## Fix plan (builder)
### A. Test fix, required
File: `packages/desktop/e2e/genui.spec.ts` only. In `ask()`, before `POST /api/agents`, add:

```ts
  // The Claude plan has no native tool search, so auto mode defers ui_render behind tool_search; the scripted model calls it directly.
  const cur = await call('GET', '/api/settings') as { loop: Record<string, unknown> }
  await call('PUT', '/api/settings', { ...cur, loop: { ...cur.loop, toolSearch: 'off' } })
```

- Settings drift is reset per spec file by `resetToBaseline` in `fixtures.ts:109-121`, so no `finally` is needed (smoke restores itself because it shares a file with other tests).
- It is idempotent, so running it in every `ask()` call is fine. Do not put it in a `beforeAll`.
- Do NOT change `fixtures.ts` or `golden.ts`. A global `toolSearch: off` would hide the same cause from every other spec. Do NOT script a `tool_search` step in `golden.ts`: `fake.ts` streams `toolInput` only for the top-level `tool`, not for `steps`, and `genui: the card streams in before the turn finishes` (`__sawLive`) would stop proving streaming.
- All assertions stay as they are. This is a setup change, so no assertion is weakened.

### B. Product fix, recommended
Pick one of the two options in defect 1. Add a server unit test (the `tool_search "ui_components"` flow and the check that `ui_render` gets loaded, or that `ui_render` is hot) so that the next change to the guide or the hot list is caught. Do not change the test-side setting in A as a substitute for this.

### C. Proof commands
```
export PATH="$HOME/.nvm/versions/node/v22.23.5/bin:$PATH"
cd /Users/natejly/Desktop/personal-agent/<builder-worktree>
pnpm --filter @boathouse/desktop build
cd packages/desktop
BOATHOUSE_NO_FOCUS=1 sh /Users/natejly/Desktop/personal-agent/audit-1219/tools/heavy.sh ./node_modules/.bin/playwright test -c e2e/playwright.config.ts --project large-dark --output "$TMPDIR/gu-fix" e2e/genui.spec.ts
```
Expected: 0 failures, i.e. the former `genui golden: *` (about 24) plus the `genui:` interaction tests, 30 in total. Re-run `e2e/smoke.spec.ts` for the handoff test. If B is applied, run from `packages/protocol`: `tsx --test src/bui/docs.test.ts`.

If the tests still fail after A, check the run's transcript for a different tool_call error, because the tool never ran before and any later failure (spec parse, limits) would only show up now.

## Reproduction scripts (scratch, not in repo)
`/private/tmp/claude-501/s/466517303421/scratchpad/http.mts` and `http2.mts`. Run from `wt-base/packages/server` with `./node_modules/.bin/tsx <script>`.
