# BC-1: the screen tool for every vision model

Worktree: P/wt.noindex/bc-1, branch feat/bc-1-vision-screen, from origin/build f1961cda9. Background: P/audit-1219/design/computer-tool-providers.md (re-checked against this tree; all its line numbers still hold).

## Scope

Gate the `computer` tool on the turn's model vision flag instead of the provider name. Claude (`anthropic`, `claude-cli`) keeps it unconditionally and unchanged. Cursor and grok stay out. The only core change is plumbing: the turn's model goes to the `forProvider` hook as an optional parameter. No feature logic in loop.ts or snapshot.ts.

## Findings

| id | status | file:line | fix plan |
|---|---|---|---|
| BC1-1 openai Bot gets no `computer` | confirmed | packages/server/src/plugins/computer/index.ts:77 (`provider === 'anthropic' \|\| 'claude-cli'` only). `capsOf('openai:...').vision` is true for every id (providers/caps.ts:65), and the wire already sends result images as `input_image` (providers/openai.ts) | forProvider decides by vision |
| BC1-2 local vision model gets no `computer` | confirmed | same line. `capsOf('local:<id>').vision` follows the regex `VISION` and the server's own model list and the owner override (caps.ts:67, 95) | same rule; `local:default` stays out unless the server reports vision |
| BC1-3 contradictory comment | confirmed | computer/index.ts:75-76 ("Claude-shaped" beside "ordinary function tool") | rewrite as one accurate comment |
| BC1-4 `box_shell` text must follow the tool | confirmed | computer/tools.ts:29 `shellWithoutComputer`, applied only in the non-Claude branch at index.ts:77 | no change to tools.ts: it is applied only when the screen is withheld, so one decision in forProvider drives both the tool list and the description. Pinned by tests |

## Design

1. `plugins/types.ts:52`: add a fifth optional parameter `model?: string` to `forProvider` (generic, documented as "the turn's model id when known").
2. `snapshot.ts`: add `model?: string` to `SnapshotOpts`; pass `o.model` at the single `forProvider` call (snapshot.ts:162). Parameter only.
3. Pass the model where it is already computed next to `provider`: loop.ts:1096 and loop.ts:2173 (`ctx.settings.modelFor(...)`), context.ts:68 and plugins/ctxpanel/system.ts:13 (`model` is a local there). Same expression, one extra key each. Other buildSnapshot callers (task worker allowlists, snapshot.ts:24-45) pass no provider today and keep today's behaviour.
4. `plugins/computer/index.ts` forProvider: `(provider, _c, _a, _r, model) => offersScreen(provider, model) ? {} : { tools: [...] }`, with `offersScreen` a small function in the plugin: true for `anthropic` and `claude-cli`; false for `cursor` and `grok` (explicit, so an owner vision override cannot flip them: nothing shows their CLIs pass images to the model); otherwise `!!model && capsOf(model).vision`. No model (hook called with a provider only) means no screen for non-Claude providers, which is today's behaviour.
5. Custom OpenAI-compatible endpoints (provider id not built in) follow `capsOf(model).vision` too; the owner can correct the flag per model in Settings. Decision recorded: no extra switch.

## Tests planned (all in packages/server/src/plugins/computer/)

- computer-tool.test.ts:145-155: rename and flip. Passes `model` with the provider. Cases: `openai:gpt-6.1-terra` includes `computer` (fails before the fix); `local:llava-1.6` includes it; `local:default` and `local:llama-3-8b` (non-vision) do not; `cursor:auto` and `grok:default` do not, even with an owner vision override set on them; `claude-cli` and `anthropic` include it with or without a model (unchanged); openai still has `box_shell`.
- computer-tool.test.ts:439-441: add openai (with model) to the `box_shell` description test, matching `computer` tool text; a non-vision local model and cursor still get the shell-only text.
- Wire test: a loop turn with an openai-shaped provider stub returning a screenshot result, asserting the request built by `toResponsesRequest` carries the image as `input_image` after the `function_call_output`. If a loop-level stub is heavy, drive `toResponsesRequest` directly with a tool-result message that holds an image block (providers/openai.test.ts style), plus a snapshot assertion that the openai snapshot contains `computer`.
- Regression, unchanged: handoff.test.ts, toolrefs.test.ts (every tool the guide names exists for each provider list), snapshot tests.
- Fail-before proof: commit, check out the parent versions of index.ts, types.ts, snapshot.ts, loop.ts, context.ts, ctxpanel/system.ts, run the new tests, restore.

## Risks

- Existing Bots with computers on that run on OpenAI or a local vision model gain the screen on update. Mitigation: unchanged approval card, `untrusted` taint, `gateWhenTainted`, 60-action cap, all provider-independent. Noted in the PR body.
- Weaker local vision models click poorly. Bounded by the cap and the approval card; the owner controls the per-model vision flag.
- Snapshot cache key (`snap.params`) now differs by model for the same provider; it already differs when tools differ, so no stale snapshot.
- Prompt-guide check: every tool the prompt names must exist for each provider list; covered by toolrefs.test.ts.

## Owner calls

- None blocking. One manual check for the QA round: an openai Bot with its computer on takes a screenshot and clicks through a simple page. Needs the owner's ChatGPT sign-in, so it cannot run in an isolated data root.

## Round 1

Built to the design above (no review this round).

Changed (packages/server/src): `plugins/types.ts` (fifth optional `model` parameter on `forProvider`), `snapshot.ts` (`SnapshotOpts.model`, passed at the one call), `loop.ts` (two buildSnapshot calls), `context.ts`, `plugins/ctxpanel/system.ts` (one extra key each), `plugins/computer/index.ts` (`offersScreen`: anthropic and claude-cli true; cursor and grok false; else `!!model && capsOf(model).vision`; comment rewritten, BC1-3). `tools.ts` unchanged: `shellWithoutComputer` is applied only when the screen is withheld, so the `box_shell` text follows the same decision (BC1-4).

Tests: `computer-tool.test.ts` (provider test flipped and extended: openai and local vision get `computer`; `local:default`, non-vision local, cursor, grok do not, even with an owner vision override via settings; Claude unchanged with and without a model; no model on openai means no screen; the `box_shell` description test covers openai, local vision, non-vision local, cursor); `providers/openai.test.ts` (a screenshot arrives as `input_image` after its `function_call_output`). Proof: with the six source files checked out from the parent commit, two computer-tool tests fail (the provider test and the box_shell description test); restored, the worktree was clean.

Decisions: custom OpenAI-compatible endpoints follow `capsOf(model).vision`; no extra switch. Owner overrides can turn vision on for local models but not for cursor or grok.

Left: the manual openai screenshot-and-click check (needs the owner's ChatGPT sign-in).
