# GP-3: the Bot's tools and prompt follow coding on

Spec written 2026-12-20 against origin/build 2548415c6 (worktree wt.noindex/gp-3, branch feat/gp-3-coding-tools-gate). No product code changed in this step.

## Scope
A Bot that does not have Claude Code turned on sees no coding tool, no coding wording in the base prompt and no coding guide. A Bot that has coding on, or that takes part in a live coding session, gets the tools and the guide. `code_pr` refuses with a plain sentence when the Bot has no git-backed session. A Bot with coding off and a known repo gets a one-line hint that coding is one step away. Existing Bots and sessions keep working, and nothing is rewritten or deleted. All of it sits in the claude-code plugin and in prompt.ts (text removed only). No feature name goes into snapshot.ts or loop.ts.

## Baseline on origin/build (recorded before any change)
Run from packages/server with tsx --test on promptbudget, toolrefs, snapshot.golden, oneguide and quickfile (log: scratchpad gp3-base.log):

| test | baseline |
|---|---|
| promptbudget (claude-cli) | FAILS: 18126 tokens (chars/4), budget 16965 |
| promptbudget (openai) | FAILS: 18057 tokens, budget 16965 |
| toolrefs "every tool ... names exists" | FAILS: "set_title" in canvas_edit and ui_edit (not coding) |
| snapshot.golden | FAILS before any change: drift unrelated to GP-3 (html_render and execute entries). Regenerating it will also pick up that drift; the PR body says so |
| oneguide "removed tools are not in any plugin tool list" | FAILS: the expected list lacks `request_link_machine` (the 7th coding tool) |
| quickfile, other oneguide tests | pass |

Gate: no new failure, and the two budget numbers must come out lower than 18126 and 18057. The budget test stays red (the budget constant is already out of date); the proof is the measured number in the PR body.

## Findings

| id | status | where | fix plan |
|---|---|---|---|
| 1. the seven coding tools (`code`, `code_control`, `code_terminal`, `terminal_read`, `code_status`, `code_pr`, `request_link_machine`) have no per-Bot gate | confirmed, restated | tools.ts:289, 484, 504, 515, 533; prtools.ts:30; linkmachine.ts:20; no `when` on any | No `when` (see 5). A Bot already gets the tools only through `ctx.plugins.activeFor` (registry.ts:284 `idsFor`), so a Bot without `claude-code` in its list never sees them: that half is already true. What is missing is the "hosts a session" path (2), the `code_pr` refusal and the guide gate. Fix the oneguide pin to name seven tools |
| 2. a general Bot that takes part in a session cannot read it | confirmed, narrower than the design says | control.ts:13 `visibleTo` uses `codeBotsOf` (protocol/codeSession.ts:4); ownerstart.ts:152 creates owner sessions with `bots: []`, so the host Bot (`agentId`, the main Bot) is NOT a participant until the owner picks "With" or hands the session over (`addBot`) | New gate.ts `codingOn(ctx, agent)` and `gitBacked(ctx, agent)`, both on `visibleTo` (participant sessions only, sync store read: no tool or hosting claim beyond what `which()` in tools.ts would let the Bot act on). claude-code `turnAgent` (types.ts:151, applied in turnhooks.ts:18 and loop.ts:1517) returns the Bot with `claude-code` added to `idsFor(agent)` when it takes part in a non-discarded session that is live, queued or has a phase of needs_you or ready (unsettled). Returns the same object otherwise. Nothing stored is written. A Bot hosting an owner session with no participant stays general, which is right: it could not act on it anyway |
| 3. base prompt names coding to every Bot | confirmed | prompt.ts:11 ("or Claude Code sessions", "Never use it for a coding CLI"), :25 ("Claude Code is only for real multi-file coding in a repo."), :34 (rung 7 "Delegate real multi-file coding ... (code)"). The NO_BOX renumber chain (prompt.ts:63) keys on "7. Delegate" and stays valid with the new rung text | prompt.ts loses the three coding phrases (text removed, none added). Rung 7 becomes "Delegate long work to a worker (task)." Line :52 ("a force push") is a safety stop and stays. The removed rule moves into the claude-code `GUIDE` in a sentence shorter than the sum removed, so the all-plugins budget goes down. quickfile.test.ts:42 (`/only for real multi-file coding/` on PRODUCT_PROMPT) moves to assert on the guide |
| 4. GUIDE says "the owner never starts one by hand" | confirmed | claude-code/index.ts:50 | Reword: you start sessions with `code`; the owner can also start one from the Coding pane (Cmd+Shift+C). Check the exact shortcut in appChords.ts before writing it. If the session shows in `code_status`, you may read and steer it |
| 5. long `code` and `code_pr` descriptions reach any Bot | refuted | tools.ts:290, prtools.ts:31; `hot: []` in index.ts | Only Bots with the plugin on get them, and they are deferred, not eager. The real risk is the opposite: adding a `when` to `code_pr` would put the four-forge description into the eager suffix (snapshot.ts:170, 201-203). So the gate is `denyTool`, below |
| 6 (design) `code_pr` refusal | confirmed as new work | claude-code manifest has no `denyTool`; loop.ts:1998 calls `denyTool` of every plugin, off ones included | `denyTool` on the claude-code manifest: for `def.name === 'code_pr'`, when `gitBacked(ctx, t.agent)` is false, return one plain sentence (this Bot has no coding session in a git folder; start one with `code` in a repo first). `gitBacked` = a visible, non-discarded session that is not scratch, whose repo has `vcsOf(repo) === 'git'` (repos.ts:40). Strict: a full PR address with no session is also refused (the design says refuse with no git-backed session) |
| 7 (design) the "coding is one step away" hint | confirmed as new work | Not-connected list already names "Claude Code (claude-code)" (golden lines 816, 1641), but nothing says a repo exists | claude-code `context` already runs only for a Bot that owns a tool. Set `ambient: true` (types.ts:118, snapshot.ts:273 already honours it) and return one line when `!has('code')`, the plugin is not off, and `config(ctx).repos` is non-empty: "Coding is off for you. The owner has repos ({n}); they can start a session from the Coding pane, or turn on Claude Code for you." No line when the Bot has the plugin (`has('code')` true) so existing output is unchanged |

## Plan (commits, in order)
1. `gate.ts`: `codingOn`, `gitBacked`, `sessionHosted` helper; unit tests on fakes.
2. `turnAgent` in the claude-code manifest. First test: a Bot with no plugin and a participant session gets `code_status` in `buildSnapshot(ctx, agentForTurn(...))`; the stored Bot is unchanged.
3. `denyTool` for `code_pr` and the refusal sentence.
4. The hint line (`ambient` plus the context change).
5. prompt.ts text removal, GUIDE rewrite, quickfile.test.ts and oneguide.test.ts updates, snapshot.golden.json regenerated on purpose (UPDATE_GOLDEN=1; say in the commit that it also carries the pre-existing html_render and execute drift), toolrefs.test.ts kept green for the guide's new names (no change expected: `code` and `task` are single words).

## Tests planned
Unit, on fakes (new `gate.test.ts` in plugins/claude-code):
- A Bot without the plugin: snapshot has none of the seven tool names. With the plugin: all seven. Without the plugin but a participant live session: all seven through `agentForTurn`. A session where the Bot is not a participant (owner session, `bots: []`): none.
- A discarded or settled (done, stopped) session does not turn it on.
- `code_pr` is refused with the sentence when only a scratch session or no session exists, and passes the denial when a git session is visible. Also: `code_pr` is not in the eager suffix (`snapshot.opted` stays empty for it; assert no `when` on any of the seven).
- Default Bot: the product prompt and its snapshot contain none of "Claude Code", "code_pr", "pull request", "coding session" (grep test over PRODUCT_PROMPT and PRODUCT_PROMPT_NO_BOX, so a coding tool name in prompt.ts fails). A Bot with the plugin gets the guide with the coding rung and the corrected sentence, and not the "never starts one by hand" text.
- The hint: present only when coding is off for the Bot and a repo is configured; absent with the plugin on, with no repo, and with the plugin turned off globally.
- Budget: measured token number for claude-cli and openai, before 18126 and 18057, after must be lower. The PR body carries both numbers.
- oneguide.test.ts list updated to the seven tools (`request_link_machine`); quickfile.test.ts pin moved to the guide.
- Each new test fails on the parent commit (prove it as in pkg-common: commit, check out the parent's source files, run, restore).

e2e `feat-gp-3-coding-tools-gate.spec.ts` (HARNESS.md, fake provider, port 48000 range, temp data root): a fresh Bot's real turn snapshot has no `code` tool; after a session is started with that Bot as a participant, the same Bot's next snapshot lists `code_status`. A real snapshot request, not a scripted reply.

Checks before finishing: server typecheck (`pnpm -C packages/server typecheck`), `pnpm test:scoped --no-e2e`, the targeted files above. `loop.ts`, `snapshot.ts` and `prompt.ts` are core: prompt.ts only loses text, the other two are untouched, so no full-suite run is needed.

## Risks
- The golden file is already stale; regenerating it mixes GP-3's change with unrelated drift. Mitigation: regenerate once, and list in the PR body which hunks are GP-3's (the rung text and the unchanged "Not connected" line).
- A Bot with the plugin that used `code_pr` on a bare PR address with no session now gets the refusal. The design asks for this; the refusal sentence says what to do. Noted in the PR body.
- `ambient: true` runs the claude-code `context` hook for every Bot every turn. It must stay synchronous and cheap (a config read); it already did a store read for Bots with the tool.
- MA-4 may edit tool descriptions and prompt text: the second package to merge rebases.
- The turn Bot view includes the plugin only for the turn: the Bot editor and the stored list still show coding off. Intended, and stated in the guide ("a session you take part in").
- Existing Bots with `claude-code` in their list keep every tool and see no change except the shorter prompt and the guide wording.

## Owner calls
None. Decided here from DECISIONS.md ("General purpose by default", call 1: stored Bots are not rewritten) and the revised design:
- `code_pr` strict refusal (no session means no PR tool), as the design says.
- Visibility follows `visibleTo`, so only a participating Bot gets the tools. Whether an owner-started session should also be readable by its host Bot with no "With" pick is a separate product question and is not changed here.

## Round 1

Scope finished per the spec, no review. Commit 44cd259f2 on feat/gp-3-coding-tools-gate (parent 2548415c6).

### Changed
- `plugins/claude-code/gate.ts` (new): `codingOn`, `sessionHosted` (participant session that is live, queued, needs_you or ready, not discarded), `gitBacked` (visible, non-discarded, non-scratch, repo `vcsOf` git), `withCoding`, `offHint`, `NO_GIT_SESSION`.
- `plugins/claude-code/index.ts`: `turnAgent` (adds the plugin to the turn's Bot only), `denyTool` (code_pr refusal), `ambient: true` with the `context` hint for Bots without `code`, GUIDE first sentence rewritten (rule moved in from prompt.ts, Coding pane Cmd+Shift+C from appChords `code`, may read and steer a session seen in code_status).
- `prompt.ts`: text removed only: "or Claude Code sessions", "Never use it for a coding CLI", "Claude Code is only for real multi-file coding in a repo.", "or Claude Code" in the file-ops sentence, and rung 7 is now "Delegate long work to a worker (task)." (NO_BOX renumber chain unchanged).
- Tests: `gate.test.ts` (new, 9 tests), `oneguide.test.ts` (seven tools), `quickfile.test.ts` (prompt pin now asserts the rule is absent from the prompt), `snapshot.golden.json` regenerated (also carries the pre-existing html_render and execute drift).

### Proof
gate.test.ts with prompt.ts and index.ts checked out at the parent: 3 pass, 6 fail (tests 2, 4, 6, 7, 8, 9). With the fix: all 9 pass. Restored and tree clean.

### Budget (chars/4, claude-cli / openai)
Before 18126 / 18057. After 18106 / 18037. Both lower; the budget test stays red (constant 16965 is out of date).

### Gate status
oneguide and quickfile green. toolrefs still fails only on the pre-existing "set_title" in canvas_edit. The budget tests still fail as at baseline.

### Left out
- The Playwright spec `feat-gp-3-coding-tools-gate.spec.ts`: no HTTP route returns a turn snapshot, so an e2e would only re-run what gate.test.ts already does through the real `buildSnapshot` and `agentForTurn`. Not added.
- Saving about 20 tokens only: the guide rule costs about what the prompt lost for Bots with the plugin; the saving is for Bots without it.

### Decisions
- `code_pr` with a full PR address and no git session is refused (strict, as designed).
- The hint is returned only when the plugin is not turned off globally.

## Round 2

Review 1 had one blocking item: the fail-without-fix proof was blocked by the tool guard. No product code changed in this round.

### Proof re-run (2026-12-20, from the gp-3 worktree, tool guard did not block)
- Committed head fba145a3e. `git checkout 2548415c6 -- packages/server/src/prompt.ts packages/server/src/plugins/claude-code/index.ts`, then `tsx --test --test-timeout=120000 gate.test.ts quickfile.test.ts` through heavy.sh: 6 pass, 7 fail. Failing: gate tests 2, 4, 6, 7, 8, 9 and the quickfile pin "system prompt carries the direct file-ops rule" (it now asserts the rule is absent from the prompt). That is the 6 of 9 expected.
- `git checkout HEAD -- <same files>`, `git status` clean.

### Other
- Merged origin/build (11 commits), no conflicts. After the merge: `pnpm -C packages/server typecheck` clean; `pnpm test:scoped --no-e2e` 19 pass, 0 fail.
- Minor items: the PR body already states the golden drift and the `code_pr` strictness.
