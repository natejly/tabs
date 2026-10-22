# Evals replay

Status: design, 2026-10-21. Branch `evals-replay` off `build`. It builds on the scripted `FakeClaude` + `makeCtx` test harness (`testutil.ts`), the `ClaudeClient` router, `redactSecrets` (`redact.ts`) and the existing context-index eval (`eval/ctxindex.ts`).

## Why

Model, prompt and provider changes land often and nobody re-runs the same conversations afterwards. The last one that bit: switching a Bot's model cleared its conversation. We want real conversations recorded once, scrubbed, and replayed on demand with cheap deterministic checks plus an LLM grader for the fuzzy parts.

## Goals

- **Record** a Bot's current session from the running app's database into a JSON case, with secrets, tokens, emails, phones, IPs, card-like numbers and named identifiers scrubbed.
- **Replay** every case through the real server loop (`Loop.sendPrompt`) against a fake model (deterministic, CI) or a real provider (any model / prompt / provider change).
- **Check** each step two ways: assertions (string / regex / session / history / tool checks) and an LLM grader with a per-step rubric.
- **CLI** `record | list | replay`, a CI script, and a seed case guarding the model-switch regression.

Non-goals: recording tool results or images, replaying group chats, a UI. Add when a case needs them.

## Case format

`packages/server/src/eval/cases/<id>.json`:

```ts
interface ReplayCase {
  id: string; title: string; recordedAt: string      // ISO date
  source?: { model: string; agent: string }         // where it was recorded (informational)
  settings?: Record<string, unknown>                 // settings.put patch before step 1 (model, effort, profile…)
  steps: ReplayStep[]
}
interface ReplayStep {
  user: string                 // owner message (redacted)
  model?: string               // switch the Bot's model before sending (`provider:id`)
  recorded?: string            // the redacted reply the real model gave; the fake model replays it, the grader sees it as the reference
  tools?: string[]             // tool names the recorded turn called (informational)
  assert?: Assertion[]
  grade?: string               // rubric for the LLM grader; absent = no grading on this step
}
type Assertion =
  | { contains: string } | { notContains: string } | { matches: string }   // reply text (case-insensitive for contains)
  | { sameSession: true }      // the Bot's currentSessionId did not change across this step
  | { historyMin: number }     // model history (messages table) has at least n messages after the step
  | { toolCalled: string } | { noTools: true }
```

## Modes

- **fake** (default; what CI and `replay.test.ts` run): the model is a scripted client that answers each step with its `recorded` text ("ok" when absent). Proves the harness and the conversation mechanics: sessions, history, switches, assertions that are structural. The grader is skipped.
- **real** (`--real`): `createRouter` over keys from the environment (`BOATHOUSE_EVAL_ANTHROPIC_KEY` or `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `FIREWORKS_API_KEY`). `--model` overrides the starting model; a step's own `model` still applies. A case that needs a provider with no key is skipped, not failed. The grader runs on every step with a `grade` rubric via `ClaudeClient.review` (structured JSON `{pass, reason}`) on `--grader` (default: the app's `reviewerModel` setting).

## Record

`record --agent <name|id> --id <case-id> [--session <id>] [--data-root ~/.grokbot-clone] [--redact <word>...]`

Opens `server.db` at the data root read-only through `openDb` + `Transcript.page(agentId, …, sessionId)`. `user_message` entries become steps, the following non-streaming `assistant_text` becomes `recorded`, `tool_call` names become `tools`. Every string goes through `redactSecrets` and then `redactPii`: emails → `[email]`, phone numbers → `[phone]`, IPv4 → `[ip]`, 13–19 digit runs → `[number]`, and each `--redact` word (case-insensitive) → `[name]`. Each step gets `assert: []` and the default rubric `"The reply does what the recorded reply did."` for the author to edit. The server does not need to be stopped (SQLite WAL, read only).

## Replay

For each case: `makeCtx(client)` (temp data root, fake sandbox), `settings.put(case.settings)`, then per step: set `agent.model` when the step has one, `loop.sendPrompt`, `loop.idle`, collect the reply text and tool calls since the step started, run assertions, run the grader. Output is one line per step (`ok` / `FAIL` + reasons) and a summary; exit code 1 on any failure. `--json <file>` writes the report.

## CLI / scripts

- `pnpm --filter @grokbot/server eval:replay <record|list|replay> …` (`src/eval/replay-cli.ts`).
- `scripts/evals-replay.sh`: fake replay always; real replay when `BOATHOUSE_EVAL_ANTHROPIC_KEY` is set. Non-zero on failure. This is the CI hook (no `.github` in this repo yet).
- `src/eval/replay.test.ts` replays every case in fake mode under `pnpm test`, plus unit tests for `redactPii` and record-from-db.

## Seed cases

- `model-switch-keeps-conversation`: step 1 tells the Bot a word; step 2 switches to another Anthropic model and asks for it. Asserts `sameSession`, `historyMin: 3`, `contains` the word.
- `provider-switch-keeps-conversation`: same, switching to `openai:gpt-5-mini`. Same asserts.

Both pass on this branch because it carries `loop: switching model or provider keeps the conversation` (cherry-picked from `keep-convos-model-switch`); on plain `build` the provider case fails, which is the point.

## Files

```
packages/server/src/eval/replay.ts          types, redactPii, record, run (assertions + grader)
packages/server/src/eval/replay-cli.ts      record | list | replay
packages/server/src/eval/replay.test.ts
packages/server/src/eval/cases/*.json
scripts/evals-replay.sh
```
