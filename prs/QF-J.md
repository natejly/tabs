# QF-J: integrations fixes (round 1)

Findings: items 02-11 and 13 of `qa/r2-integrations.reverified.md` (12 refuted).

## What changed and why

- 02 The "has not allowed this Bot" message showed a literal `${...}`; now the real settings path.
- 03 Deleting a meeting or a Bot now removes its voiceprints unless another meeting (or a live recording) still uses them.
- 04 The own-mail skip in the Gmail trigger compares the parsed From address instead of a substring.
- 05 Avatars are always on; the stored off value (with no UI to undo it) is gone.
- 06 A draft card's Send now re-checks that the Bot may use the account and that Gmail is at Full.
- 07 The outbox sweep cancels held sends when the send policy is Block.
- 08 Timeouts on Google revoke and userinfo (15 s) and the transcription call (60 s).
- 09 The desktop sign-in loopback ignores a callback whose state is wrong.
- 10 Text reads from Google are capped at 5 MB while streaming.
- 11 Meeting audio upload drops a chunk at once on a 4xx that can never succeed (except 408 and 429).
- 13 `calendar_create` rejects more than 20 attendees; the preview no longer cuts the list silently.

## Tests

New: `packages/server/src/plugins/google/qfj.test.ts`, `packages/server/src/plugins/transcription/timeout.test.ts`, two tests in `packages/server/src/meetings.test.ts`, `packages/desktop/src/test/qfj.test.ts`. Each fails on the parent's source files (proved by checking the parent versions out after committing). Full results are in the spec's Round 1 section.

## Behaviour the owner will notice

- Avatars cannot be switched off (there was no switch).
- A calendar invite with more than 20 attendees is refused.
- Deleting a meeting also forgets speakers heard only in it.
- A held email is cancelled, not sent, if the send policy is switched to Block before it is due.

Round 2: the two avatar e2e specs (feat-avatar, feat-chat-activity) now assert that a stored '0' is ignored, and the working-off CPU scenario is removed. They could not be run here: on the current build, Playwright fails to load any spec that imports settingsNav (src/shared/locales/es.json needs an import attribute under Node 22.23.5). That is a baseline problem (qa-base, older, loads fine), not from this package.

No UI screenshots: the only UI change removes a dead off branch.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
