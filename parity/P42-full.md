# P42 (rest) Timeline dividers, run lifecycle rows and turn navigation

Branch feat/parity-p42-rest (first pass: #1549 merged). No settings added.

## Rows built in this pass
- composer-chat-18: the turn rail beside the transcript (TurnRail.tsx, turnRail.ts): one mark per owner message from 2 turns, hover card with the prompt and the start of the reply, click or drag to jump, Up/Down when focused, active mark follows scroll; jumping draws rows the 300-row window had dropped. Bindable keys `previousturn` / `nextturn` (unbound by default, Settings > Keybindings, UNBOUND_LABELS) step the open coding transcript.
- composer-chat-20: "Compacting..." row that folds into "Context compacted" with tokens plus the reason ("after N min idle" from the on-return compaction, "before its cache expires"); "Compaction failed: reason" row. Server writes the notes (sdkmsgs.ts, routes.attach.ts, runner.ts).
- composer-chat-21: "Usage limit reached. Retry after HH:MM" row with Resume now while the session waits (server note in pauseUntilReset; clean.ts no longer hides it); "Forked from conversation" and "Conversation fork" rows with Open chat; "Created thread" row with Open chat on a helper session (from its existing "Started by session" note); "Run interrupted" + Retry was already built.
- composer-chat-01: "Worktree created" row (server note after the worktree is made) and "Worktree setup" rows (project-file on-create actions, prefixed by projectactions.ts); `content-visibility: auto` on long replies so off-screen ones are not laid out (the transcript already windowed at 300 rows).

## Left out
- composer-chat-21 parent-side "Created thread" (row in the parent's transcript): reason 5, writing a note into the parent when a helper starts made delegate.test.ts "a wake the parent refuses for now (low memory)" fail twice (passes with the line removed); the helper's own first row carries Open chat instead.

## QA later
Compact then watch the divider; idle compaction setting "on return"; usage limit wait (Resume now); fork a session (both rows, Open chat); helper session's first row; new worktree session (Worktree created, setup action rows); rail hover/drag/keyboard with 2+ turns and with a window-trimmed long chat; bind Previous turn in Settings > Keybindings.
Pre-existing failures on build: server list_engines, optional-parameter budget; desktop codeTimeline "orchestrating session", design-token and settings-freeze tests.
