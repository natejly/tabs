# Coding sessions by language

The owner says what they want in chat. The Bot starts, steers, finishes and stops the right coding session. No picker, form or settings detour to start or steer. Approval cards (new folder access, per-tool approvals inside a session, push/PR/merge gates, anything destructive) stay exactly as they were and are not counted as selections.

## What the owner met before (dev run, fake SDK and fake Codex, temp git repos)

Recorded with a scripted fake model calling the old tools as a real one would. Screenshots: `qa-shots/coding-by-language/before/` (not committed). "Selection" = a picker, select or settings click. "Approval" = an owner tap on an approval or Allow card.

| Phrase | Tool calls | Selections | Approvals / Allow | Notes |
|---|---|---|---|---|
| a. fix the failing test in a known repo | 1 (`claude_code_start`) | 0 | 0 | straight into its tab |
| b. "use codex" | 1 | 5 (right-click Bot, Bot settings, More, Coding engine select, Save) | 0 to 1 | no engine parameter existed; the engine was the Bot's setting, so every later start stayed on Codex until changed back |
| c. start on a new folder | 1 | 0 | 1 Allow | |
| d. "also run the tests" | 2 (status for the id, then steer) | 0 | 1 | the status read taints the chat, so the steer was carded: "Steer coding session 193eccd3-…" with a UUID |
| e. "how's it going?" | 1 | 0 | 0 | |
| f. "stop it" | 2 (status, stop) | 0 | 0 | needed the id |
| g. "ship it" | 2 (status, steer with free text) | 0 | 1 | no ship verb; the Bot had to write the push/PR instruction itself |
| h. "use opus, think harder" | 1 | 0 | 1 | model was free text, effort not expressible at all |
| i. two repos named alike | 1 | 0 | 1 | the start was carded first, then answered "Not started: more than one repo": a card for nothing |

## Design

One coding tool, `code`, with `action`: `start`, `message`, `finish`, `stop`. A second tool, `code_status`, reads.

- **Why two and not one.** `code_status` is the only call that reads worker text. It must stay `readOnly` (the only coding call allowed in plan mode), `poll`, and listed as an `untrusted` source so a sibling outbound call in the same round is gated. Folding it into `code` would either taint every start or drop that protection. Gating of `code` is per action: `surface` returns `writes` for start/message/finish and nothing for stop; `taintGate` is false for stop; `parentOnly` and `outboundWhenTainted` as before.
- **What the Bot infers from language, server-side** (`plugins/claude-code/intent.ts`):
  - Repo: unchanged (`resolveRepo`: name, path, last used, only approved). An ambiguous or unknown repo is now refused in `prepare`, before any card, with the question in plain words.
  - Engine: free words (`codex`, `use codex`, `openai`, `open code`, `claude`) mapped to `claude-code | opencode | codex`. Per session; the Bot's setting is untouched and stays the default. An engine asked for by name that is not available is refused with "ask whether to use <default> instead"; it is never silently swapped.
  - Model: aliases (`opus`, `sonnet`, `haiku`) and `claude-*` ids for Claude Code, `provider/model` ids for the others. A Claude alias on another engine or an unknown word falls back to the default with a one-line note in the result.
  - Effort: free words (`go hard`, `think harder`, `quick`, `max`) mapped to low/medium/high/xhigh/max. Claude Code only (SDK `effort`, CLI `--effort`). OpenCode and Codex have no such knob here: the word is ignored with a note.
  - Title, branch, worktree: as before (title from the brief, branch from the title, new worktree by default; `none` for in place).
  - Follow-up routing: `session` is optional. No words: the one running session (else the latest, which `message` resumes). Words: matched on id, title, repo, branch or engine. Several fit: the call is refused in `prepare` with the list, so the Bot asks in words and no card is raised. The per-turn context line now includes "Running now: ..." so the Bot rarely needs a status call before messaging.
  - Finish: `finish` sends the session the server's own ship contract (`contractFor`, same text as at start), so the Bot cannot widen what may be pushed. In branch mode the result says plainly that nothing will be pushed and why. If a PR is already open it says so and sends nothing.
- **Silent defaults:** new worktree and task branch, Claude Code unless the Bot or the words say otherwise, the engine's own model and effort, last repo.
- **Still one tap (all unchanged):** Allow for a folder that is not approved; per-tool approvals inside a session per the owner's mode; a push or `gh pr create` that the start approval did not already authorise (shipAllowed); merge (never by the Bot); the taint gate: after the Bot has read a worker's status, the next start/message/finish in that chat is carded because worker text is untrusted.
- **Deleted:** `claude_code_start`, `claude_code_steer`, `claude_code_resume`, `claude_code_stop`, `claude_code_status` (five tools become two); the `branch` and `expectedTurnId` parameters from the Bot's surface (the server derives the branch; the Bot no longer holds a turn id because it no longer addresses sessions by id). The desktop start UI had already gone in the earlier repo work; the Bot editor's default engine select and Settings > Models stay as defaults only. Adapters (`CodeEngine`, OpenCode, Codex) are untouched.

## Tool budget

Optional parameters (Anthropic strict mode counts them): before 9 across 5 tools (start 6, status 1, steer 1, resume 1); after 10 across 2 tools (`code` 9, `code_status` 1). Three fewer tool definitions in every request that offers coding. The strict-budget tests pass unchanged.

## Verification

- `intent.test.ts`: engine/model/effort words and unknown words.
- `tools.test.ts`: prepare mapping, ambiguity refused before a card, unavailable engine refused, one vs several running sessions, finish, per-action gating.
- `phrases.test.ts`: phrases a to i through the real loop, tool pipeline and approval gate with a scripted fake model.
- e2e `feat-coding-by-language.spec.ts`: starts with zero cards, Codex by name, one Allow card, follow-up reaches the session, stop, finish, and a `git push` from a session still waits on its Approve card.
- Not tested: a real model following the new descriptions; real Codex/OpenCode/Claude CLIs; a real `gh` PR; packaged app.
