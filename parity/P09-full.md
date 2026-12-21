# P09 Checkpoint coverage and rewind to a chosen message, second pass (feat/parity-p09-rest)

First pass was #1535 (Edit from here, keep-files). This pass builds the rest of git-review-02 and git-review-03.

## Built
- git-review-02, checkpoints for more session kinds: turns are now recorded for the repo checkout and any worktree (not only worktrees Tabs made) and for plain folders. A plain folder keeps its turns in a private shadow git dir under `<data root>/shadow/<session>.git` (GIT_DIR there, GIT_WORK_TREE the folder), so nothing is written into the folder. The shadow skips dependency and build folders, `.env*`, keys and `.ssh`/`.aws`; a folder that is the home folder, above it, or the filesystem root is refused. Undo, Redo and Rewind run on all of these with the same safety rules; for the owner's own folder the plan says edits made during a turn are part of it.
- git-review-02, turn range: `GET /diff/turns?from=&to=`; the Diff view's Turn tab has a "Since" select (From turn N).
- git-review-02, ignore whitespace: `?ws=1` on turn and range diffs (`diffRange` option, `git diff -w`); files that differ only in whitespace drop out. The existing "Hide whitespace" checkbox now applies to the Turn tab.
- git-review-02, pull/merge separated from turn edits: files that a pull, merge or rebase brought in during the span (found from HEAD's reflog) and that the turn did not edit on top are marked `brought`, hidden by default with a count, and shown by a "Show pulled and merged changes" checkbox.
- git-review-02, `truncated` marker: already in origin/build (`cut` on CodeDiffFile, "partial" tag and a "more lines not shown" row in CodeDiff.tsx); no change.
- git-review-03, first message: a turn-0 rewind point (before the first message). Files go back to where the first turn began; the conversation starts fresh (shared `forgetConversation` with /clear).
- git-review-03, Codex thread rollback: the Codex query counts completed turns (`codexTurns`), each rewind point keeps the count, and a rewind sets `codexDrop`; the next resume calls `thread/rollback` with that many turns. The fake Codex handles the call.
- git-review-03, rewind for checkout and plain-folder sessions: follows from the checkpoint coverage above.
- Sessions with no file checkpoints (a paired computer, or a failed snapshot): rewind points are still recorded (`nf`), so Edit from here works with files kept. The dialog locks "Keep my files" on and says nothing is recorded for the files.

## Left out
- git-review-02 and git-review-03, files on a paired computer: reason 5, no safe path without a spike on a paired computer, which does not exist here. `remoteExec` (machines.ts) runs one shell command with a fixed `timeoutSec: 15`, so a snapshot of a large tree could be cut half done, and the undo path writes files through plain `fs`. Conversation-only Edit from here does work for those sessions.

## Settings added
None.

## Tests changed on purpose
- checkpoint.test.ts RT3 and the state-change test pinned "existing worktree and main checkout get no checkpoints"; they now expect checkpoints (Match T3 fully).
- plainfolder.test.ts pinned `canCheckpoint` false for a plain folder; now true. (That file's "changed" count assertion fails on origin/build too; see baseline.)

## QA later
- Coding session in the repo checkout and in a plain folder: take 2+ turns, open Diff > Turn, check Undo turn, Redo, and Edit from here on the first message (files restored, composer filled, next reply starts a fresh conversation).
- Turn with `git pull` or `git merge` inside it: pulled files hidden, checkbox shows them; "Since" range; Hide whitespace on the Turn tab.
- Codex session with 2+ turns: Edit from here on the second message; next send rolls the thread back (real Codex untested, fake only).
- A paired-computer session: Edit from here shows "Keep my files" locked on.
- Plain folder in the home folder: no checkpoints, the divider says why.
