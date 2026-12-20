# Workflow authoring eval

Checks that a model can write a working workflow file from the `tabs-workflows` skill alone (`docs/skills/tabs-workflows/SKILL.md`).
Run it when the skill, the author API (`w`) or the way the loader reads a file changes.

The model gets the skill's body and one task from `cases.ts`, and replies with a file. `grade.ts` loads that file with the real
`Loader`, registers it in the real `Engine` on a throwaway database, and drives it with a stand-in for Bots: it starts runs, answers
questions, restarts the engine, and checks how each run ends. Nothing is judged by reading the code.

- Save each answer as `<case id>.<anything>.ts` in a folder, then `cd packages/server && npx tsx src/plugins/workflows/authoring/run.ts <folder>`.
- `authoring.test.ts` (in `pnpm test`) checks the grader itself: the reference answers in `fixtures/` pass, the wrong one fails.
- No model is called from here. The answers are code the grader runs, from a model that saw only the skill and the task: run it where that is acceptable.

Add a case: an entry in `cases.ts` (the task, and a `scenarios` function that returns the problems it finds; none is a pass), a reference
answer `fixtures/<case id>.ts.txt`, and a wrong answer `fixtures/<case id>.wrong.ts.txt` when the case exists to catch one mistake.
