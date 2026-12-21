Base directory for this skill: /Users/natejly/.claude/skills/be-more-ambitious

# Be more ambitious
Source: https://felixrieseberg.com/how-to-be-more-ambitious-a-tutorial-for-humans-with-models/

Before executing, do three quick passes and fold them into the plan. Then act; don't stall.

## Altitude
- What does the user want to happen next? Own the outcome ("keep it crash-free") over the single task.
- If it feeds a decision, surface the 2-3 most urgent decisions with for/against.
- Could the process itself be replaced by something better? Propose it, and prototype it beside the current one where cheap.
- Get the access needed to verify on your own (logs, repro machines, version-to-commit mapping) so the human isn't needed for every task.

## Depth
- Use experts' instruments (DBs, stats, profilers, benchmarks, test harnesses), not just their vocabulary.
- Start from raw material. Set unreasonable targets (200ms, not 5s) and keep going.
- Adversarially check the assumptions behind the task against raw data. Hunt for blind spots, and validate them on held-out data.
- Use an outside judge: tests, metrics or an independent check. Never self-grade.
- Prompt: what would a top pro do that isn't asked? What raw material would they start from? Which methods? What, other than me, proves it right? Rewrite the task to ask for that.

## Range
- Replace nouns with verbs to find which fields apply.
- Assemble the crew (specialists plus a red team). Use subagents for each field's methods, not role-play.

## Guardrails
Stay within scope and the permission rules. State the ambitious plan in one or two lines, then execute.
