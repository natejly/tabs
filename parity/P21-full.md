# P21 (rest) Question panel and secret-request cards: second pass

## Built in this pass
- composer-chat-26: files in question answers. Each question has "Attach files" (and image/file paste into the Other box); up to 100 files across one set of answers. Files upload through the session's existing attachment route (same sniffing and size limits), ride in the answers JSON as `files` ids, and the server (claude-code/answerfiles.ts) appends them to that question's answer: text files fenced as data, pictures and PDFs saved with their real extension in the session's private attachment folder and named by path. Answers JSON cap raised 4000 to 12000 for the ids.
- composer-chat-25 (missing part): the panel collapses to its header and expands again.

## Already built in #1550 (checked in code)
- composer-chat-25 number keys, auto-advance, Previous/Next, Markdown question text; automation-44 request_secret; composer-chat-27 MCP sign-in card (claude-code/elicit.ts).

## Left out
- composer-chat-27 worktree setup card and agent move-thread (handoff) request card: reason 4, P37 (worktree setup progress, git-review-27/36) has not merged (`gh pr list --state merged --head feat/parity-p37` prints nothing); no worktree setup or agent worktree tool exists to raise them.
- composer-chat-27 agent feedback report card ("Send this report to the T3 team"): reason 3, there is no Tabs feedback service to send it to.
- composer-chat-27 link-a-machine request card: reason 4, needs an agent-facing pairing tool from the machines package; none exists in build (grep of plugins/claude-code finds only owner-driven move.ts/ownerstart.ts).
- A one-use `secretRef` for T3 tools: not applicable, Tabs uses the vault + file (decided in #1550).

## Settings
None. 

## QA later
- Real session with AskUserQuestion: attach a text file and an image to an answer; the agent sees the fenced text / path; Collapse/Expand button; Send is disabled while uploading.
- Per-session attachment cap (60 files) still applies to answer files.
- Not verified: Electron, real CLI.
