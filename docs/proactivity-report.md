# Proactivity

The Bot watches jobs it starts, turns a clear time-based ask or a promise into a follow-up, and stays quiet unless something changed.

## Changes

Hidden plugin `proactive` (`packages/server/src/plugins/proactive/`). `start` runs for every plugin, so watches and the digest do not depend on the plugin toggle. `defaultEnabled` is false so it stays out of the suggest list.

1. **Auto-watch.** A running task, an active routine, or a wait gets a watch: subject, end condition, check interval. A job uses the stall interval (`jobStallMin`, default 10 minutes) and ends when it finishes, fails, or the log stalls. Finish and stall messages stay in the job supervisor, so the watch does not send a second one. A sweep that finds the same state only moves the next check.
2. **Intent.** `routineIntent` already created a routine for "every morning", "let me know when", and "keep an eye on". "Remind me at 3pm" is now a one-shot reminder (the text is sent at that time, no model run). A fuzzy ask is an offer and waits for a yes.
3. **Promises.** If the assistant says it will check back or act once something lands, one `Follow up:` routine is scheduled when the Bot may create routines without asking (`automation_write` on always-allow); otherwise it is offered as a suggestion card with that time, and nothing is scheduled until the owner accepts. Act on its own drops a second promise for the same minute or with the same name, without a notice. Where the Bot asks, a promise gets its own card unless one of two things already holds it. One is the very same line, and where that names a time, only for that time. The other is a routine this very turn set for that time: the owner's own "remind me", or the Bot's routine tools. A promise with no time ("I'll ping you then") is held by any routine the turn made, but the owner's one-time reminder does not hold "once the build lands". Nothing is guessed from the wording, because an extra card costs a click and a promise taken for an old one is a reminder that never comes. The card names what is already set for that minute, schedules included. A card whose time has passed is replaced when the promise is made again. The Bot gets a notice whenever a promise does not hold yet, and where something is set that may be it (the owner can change a follow-up before or after adding it), the notice names that and does not deny it. A promise in a turn that read outside content is never scheduled and never a card, in any mode: the Bot gets a fixed notice that quotes nothing from the reply. Only the first line of a reply is read for a promise.
4. **Check-ins.** `routine_report` drops filler ("Still working.", "No change.") unless the watch is done or the text is a real change, a decision, or a blocker.
5. **Next step.** After finished work on a repeated ask, one routine suggestion is created. Nothing is scheduled until the owner accepts.
6. **Morning digest.** One Inbox row for the main Bot, in the digest-time window (default 08:30, open for 60 minutes), once per local day. Overnight runs, what's waiting on you, what's scheduled today. An empty morning posts nothing.
7. **Done watches.** A finished, failed, or cancelled job deletes its watch. A paused routine pauses the watch. `done` deletes it.
8. **Evals.** `packages/server/src/eval/proactive.eval.test.ts` checks that a clear ask creates a watch or routine, a fuzzy ask only offers, a promise is one follow-up, filler is not a check-in, and an empty digest posts nothing.

Context: the coding skill (`docs/skills/coding/SKILL.md`) and the guide (`docs/guide/BOATHOUSE.md`) name these behaviors. The product prompt names watches that delete themselves, no filler updates, a scheduled follow-up, and waiting for a yes. The longer phrasing was shortened so the full-plugin prompt stays under 15,000 tokens.

## Checks

`pnpm typecheck`: protocol, daemon, server, desktop passed.

This repo uses `node:test` via `tsx`, not vitest. Per-package runs used `--test-concurrency=2` (the maxForks equivalent).

| Package | Result |
| --- | --- |
| desktop | 563 pass |
| protocol | 56 pass, 1 fail under parallel load (`longIndex` 2591ms). Alone: pass in 479ms |
| daemon | 76 pass, 1 fail under parallel load (halted sleep 2639ms). Alone: pass in 1011ms |
| server | 1688 run, 1669 pass, 15 skipped, 4 fail on the first full run |

The four server failures: crew authority `waitFor` timed out at 5.2s under load (alone: pass in 169ms); both prompt-budget cases (15136 and 15078 tokens) and the snapshot golden, from the first prompt wording. After the trim, budget and golden passed. The golden file was regenerated for that wording.

## Commits

| What | Hash |
| --- | --- |
| Implementation on `wt-proactive` | `8dfed71b3fd5123f762a77659778c8733c027ead` |
| Merge into `plugin-hooks` | `330a93752bbb73ca666590f1d9e7efc9de406bf9` |
| Merge into `build` | `448e3c596359a3f40d90c98bcdb1504571a3fdc4` |

Both merges were ordinary `ort` merges onto `15b9e23c78166d9b39e35a72840aceb441c9631d` (Playwright lock and QA UI). No conflicts. Pushed without force: `plugin-hooks` `15b9e23..330a937`, `build` `15b9e23..448e3c5`.
