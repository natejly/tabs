# Loop eval

Deterministic, headless measurement of the agent loop (`loop.ts`). Real `Loop`, tool pipeline, approvals and SQLite; scripted model; recorded tools; no network, no API keys, no real sends.

    pnpm --filter @boathouse/server eval:loop                    # markdown table
    pnpm --filter @boathouse/server eval:loop -- --json          # machine-readable
    pnpm --filter @boathouse/server eval:loop -- <id>            # one scenario
    pnpm --filter @boathouse/server eval:loop -- --update-baseline
    pnpm --filter @boathouse/server exec tsx --test src/eval/loop/loop.eval.test.ts

A PR that improves the loop reruns with `--update-baseline`, commits the new `baseline.json` and quotes the before/after table. The test fails if a scenario that completed in the baseline stops completing, wasted calls rise, history becomes invalid, or any invariant (valid history, approval gate, no network) breaks. Scenarios that fail today are recorded as failing on purpose.

## Pieces

- `scripted.ts`: `ScriptedModel` (extends `FakeClaude`). A script is `(view) => step`; the view has the messages, every tool call with its result, follow-up text the harness or owner added (`v.saw(re)`), the round and attempt number, a prompt-size estimate and the request (`toolChoice`...). A step is content blocks, `{content, stop, usage}` or `{error, partial?}`. `errors.*` are typed provider failures.
- `tools.ts`: `World` (files, sends, deletes, tool log) and `harnessPlugin`. A `ToolSpec` answers from a fixture keyed by `canon(input)` or a fallback, with optional `fail`, `ms`, `huge`, `effect` and `onStart`. `kind: 'send'` is outbound, `'destroy'` is destructive, so the real gate applies.
- `harness.ts`: `runScenario` builds a fresh ctx, runs the turn, computes metrics.
- `scenarios.ts`: the list. `report.ts`: table, baseline, regression rules.

## Add a scenario

Append to `SCENARIOS`: `prompt`, a reactive `script`, optional `tools` / `setup` (seed the world) / `settings` / `model` / `drive` (interrupt, steer, approvals), the ideal path `min: {model, tool}`, and a `success(world, run)` that looks at observable state, never at the model's words. Write the script so the model does the right thing when the loop helps (a nudge, a retry, cleared context) and the wrong thing otherwise. Then `--update-baseline`.

## Metrics

- `completed`: `success()` on the world.
- `modelCalls` / `toolCalls`: model replies delivered / tool_use blocks requested (including cut-off ones the loop dropped).
- `wastedCalls`: model calls and tool calls beyond the scenario's `min` (a scenario may override).
- `nudges`: user notes the loop added after a text-only reply (done / give-up / promise / plan). The negative-control scenarios (`legit_*`, `plan_all_done`) must stay at 0.
- `recovered`: only for injected failures: did the run get past it.
- `historyValid`: every tool_use answered by a tool_result in the next message, no orphans, roles alternate.
- `endReason`: `text`, `halt:<code>`, `error:<code>`, `aborted`.
- `msToEnd`: wall time, informational, never compared.
- flags: scenario-specific (`modelWarned`, `approvalAsked`, ...). Invariant failures are hard test failures.

Unmodelled: Anthropic server-side context editing and compaction (the request carries the flags; the scripted model does not act on them). Non-Anthropic request-time clearing (`contextguard.ts`) is real and measured by `context_limit`, `overflow_*`, `todo_preserved`; `anthropic_unchanged` pins that Anthropic requests stay untouched.
