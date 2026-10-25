# Ambition in Boathouse

Source: Felix Rieseberg, "How to be more ambitious: a tutorial for humans with models". The framework has three axes:

- **Altitude**: aim at the goal beyond the goal. Own the outcome ("keep it crash-free"), not only the ticket.
- **Depth**: work like a top expert does. Use their instruments (profilers, stats, test harnesses), start from raw data, set targets that are hard to hit, and use an outside judge instead of grading your own work.
- **Range**: bring in other fields' methods (replace nouns with verbs to see which fields apply), with specialists and a red team.

Goal: every Bot works this way by default, and an optional skill is not enough. The framework is built into the turn itself. Three limits apply: chit-chat must stay as fast as it is now, there is no extra model call per turn, and the cached prompt prefix must not change from turn to turn.

## What already exists (reused, not duplicated)

| Existing piece | Where | How ambition uses it |
|---|---|---|
| Persistence ladder, `errorNudge`, give-up auto-continue (`loop.persistence`, PR #199) | `feel.ts`, `loop.ts` | Ambition sets how high a Bot aims and persistence sets how hard it keeps trying. They are separate settings and ambition does not touch the ladder. |
| `DONE_NUDGE` + `looksVerified` (a test/merge/commit actually succeeded) | `feel.ts`, `loop.ts` | Also the outside-judge signal for the plan card's verdict. No second regex. |
| Plugin `notes` hook (owner-turn head blocks, no cache impact) | `plugins/types.ts` | Carries the per-turn ambition note on gated turns only. |
| `task` / `run_in_background` workers | core tools | These are the crew. Specialists and the red-team critic are `task` workers, which means real subagents rather than role-play. |
| Routines (cron, watch `until`, `routine_report`) | `plugins/routines`, `scheduler.ts` | An outcome is a routine with a verification check. |
| Widget cards (`ctx.tx.add({kind:'widget'})`, desktop `widgets/<plugin>`, iOS `WidgetCards`) | core widgets | The ambition plan card. |
| Proactivity sweep (Inbox nudges) | `plugins/proactive` | Not changed. Failing outcomes are reported in chat the way routine results already are. |

## Design

### 1. Gated planning step (no extra model call)

`sizeOf(text)` is a local, deterministic check that sorts an owner message into `chat`, `task` or `big` in microseconds:

- `chat`: short messages, greetings and thanks, and questions that have no action verb. No note is added, so the turn is the same as today.
- `task`: an action verb (build, fix, write, research, analyze, debug, plan, design, set up, migrate, compare, audit, ...) or a long message.
- `big`: a very long message, several asks, or a large-scope verb (build/implement/redesign/migrate/audit/research ... thoroughly) combined with scope words.

Each Bot has an **ambition level** (`Agent.ambition`: `off | normal | high`, default `high`):

| level | chat | task | big |
|---|---|---|---|
| off | none | none | none |
| normal | none | none | plan note |
| high (default) | none | plan note | plan note + crew note |

The plan note is about 70 tokens and goes in the head of the owner's message through the `notes` hook. It tells the Bot to call `ambition_plan {altitude, depth, range, verify}` *in the same message as its first real tool calls*, so the plan does not cost an extra round, and then to execute. A message the gate scores as `chat` gets nothing, so chit-chat has no added latency or tokens.

The stable "depth defaults" (raw data, real instruments, hard targets, outside judge) go in the plugin `guide`, which is part of the cached persona. It adds about 80 tokens once per Bot prefix, not per turn.

### 2. Outcome ownership

`outcome_set {goal, check, cron?}` creates a standing outcome. Each outcome is a routine (default every morning) whose prompt is: own this outcome, run the check, fix what is in scope, record what you learned with memory, tighten the check with `outcome_update` when it missed something, and reply NO_REPLY when everything is healthy. The check starts as the Bot's first verification loop and the Bot rewrites it over time. `outcome_list` and `outcome_update` work like their routine counterparts. Outcomes are stored in a plugin collection keyed by routine id. A short `context` block lists a Bot's active outcomes (goal + check), so the Bot keeps them in mind on every turn. Removing the routine also removes the outcome. All of this lives in the routines plugin, because an outcome is a routine with a goal and a check attached.

### 3. Outside judge by default

The plan card has a `verify` line that says what will prove the work right. When the work is finished, the Bot calls `ambition_plan {verdict: pass|fail, evidence, judge}`, where `judge` is one of `tests | tool | verifier | owner`. The server does not trust that self-report:

- A `pass` verdict counts only when the turn also ran a real check. That means `looksVerified` matched, a `verifier` worker (`task`) ran, or a non-error tool result was used as evidence. Otherwise the card says "unverified".
- If a planned turn ends with no verdict but tools ran, `turnEnd` marks the card "not verified" so the owner can see it, and it never claims success.

Because the verdict appears on the card in chat, the owner can see how the result was checked.

### 4. Range via crew

On `big` turns at `high`, the note adds this instruction: split the work by field. Hand each field's method to a `task` worker, run one red-team `task` worker that tries to break the result, and fold the results back together. Nothing new is spawned automatically. The existing worker caps (`subagentMaxConcurrent`, crew cost brakes) still bound the cost.

### 5. Depth defaults

These live in the guide: start from raw data (logs, the database, the actual files) before summaries, use the experts' instruments, set a target that is hard to reach and say it, check the task's assumptions against the data, and never grade your own work.

### 6. UI

- **Plan card** (`ambition.plan` widget): one subtle line by default, for example `↑ keep the app crash-free · ⌖ profile with Instruments · ⇄ SRE + QA red team`. It expands to show altitude, depth, range, verify and the verdict. Desktop has a renderer and iOS has a `WidgetCards` model. The card only appears on turns that passed the gate.
- **Settings**: Bot editor › "Ambition" select (Off / Normal / High), default High. It is per Bot, next to the other per-Bot behaviour fields.

## Cost and latency

- Chat turns: no change, because the gate is a local regex and adds no note.
- Gated turns: about 70 note tokens, plus the plan tool call (about 60 output tokens) in the first tool round. The guide (about 80 tokens) is cached.
- Crew is used only on `big` turns at `high`, and it goes through the existing worker caps.

## Not built (and why)

- A separate model call that writes the plan. It would add latency to every turn, and the Bot's own first message can write the plan at no extra cost.
- An automatic verifier worker on every turn. Its cost would scale with chat volume. The verdict gate and the card make missing verification visible instead, and `big` turns are told to use a red-team worker.
- A new transcript entry kind. The plan is a plugin widget, which keeps the core transcript generic.

## Tests

- `sizeOf` table test (chat, task and big examples, including "thanks!", "what time is it", "fix the login bug", and a long multi-part brief).
- The level/size matrix produces the right note (or none).
- `ambition_plan` posts and then updates one card per turn. A pass verdict with no real check is shown as unverified. `turnEnd` marks an unverified planned turn.
- Outcomes: `outcome_set` creates a routine and a record, the context lists the outcome, and deleting the routine removes the outcome.
- Agent `ambition` field is validated and persisted. Desktop scoped e2e: the Bot editor select and the plan card render.
