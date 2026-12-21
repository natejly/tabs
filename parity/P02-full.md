# P02 (rest) Inline review comments from diff and files to the agent (feat/parity-p02-rest)

First pass: #1618 (Quote/Comment on Diff and Files lines, chips above the session composer, Cite on a reply). This pass builds what it listed as left out.

## Built in this pass
- composer-chat-16: "Ask in side chat" (second session in the same folder/engine/model at Ask first, selected text waits as a quote chip, first message carries the parent record via `sessions`); "Read from here" (browser speech synthesis from the selection to the end of the reply, toggles to Stop reading); "Reply to this response" button under each reply, giving a reply chip that carries only the response and its first 200 characters; editable comment on any chip (pencil); click a chip to jump back to its source (file opens at the line, a removed line opens the Diff, a reply quote scrolls and flashes the reply); `chat.citeSelection` binding (id `citeselection`, unbound by default, in Settings > Keybindings, acts only when a reply selection is showing).
- git-review-12 / terminal-files-37: kept comments show in the gutter (Diff rows get a bar beside the number, Files preview gets a bar over the line range, unwrapped).
- composer-chat-34: chips persist across reloads (localStorage per session), Cmd/Ctrl+Z in the empty box restores a removed chip, Cmd+C on a focused chip copies it (plain text plus a record, a paste into the box brings the chip back), terminal excerpts ("Add to chat" on a selection in the dock terminal and the Terminal view).

## Left out
- composer-chat-34: reason 4, picked elements, preview annotations and browser captures as chips belong to P03 (feat/parity-p03) and the browser packages; `gh pr list --state merged --head feat/parity-p03` is not merged here. Terminal excerpts do not expire (T3 expires them), chips sit above the box rather than at the caret (a textarea cannot hold inline chips).
- composer-chat-16: Read from here uses the system voices only; the word highlighting, speed player and local models of read aloud (composer-chat-58) belong to the voice packages P123-P125, none merged.

## Settings
None. One new keybinding id, `citeselection`, unbound by default.

## QA later
- Select reply text: Cite, Ask in side chat (new session opens beside, chip in its box, send brings the parent record), Read from here (speech starts, button becomes Stop reading; leaving the tab stops it). Scratch folders refuse the side chat with a sentence.
- Hover a reply: Reply button; send with a reply chip only and with text.
- Chips: reload keeps them, pencil edits, click opens the file at the line or scrolls the reply, remove then Cmd+Z, Cmd+C then paste.
- Diff (stacked and split) and Files show marks for waiting comments; wrapped files show none.
- Bind a key to "Quote the selected reply text" in Settings > Keybindings.
- Terminal: select output, Add to chat.
- Typecheck matches baseline (one ModelSelect error).
