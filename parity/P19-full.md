# P19 Find in thread, remaining rows (feat/parity-p19-rest)

Checked first-pass #1543 against the code. Rows composer-chat-17 and threads-projects-15 were built for Bot chats only. Built now:
- Coding sessions: Cmd/Ctrl+F in the coding Transcript opens the same find bar over the whole session history (not just the 300-item window); stepping widens the window, opens a fold that holds the match, highlights with the Custom Highlight API.
- Plans: Bot-chat plan entries are searched server-side (transcript.find); coding plan rows are searched client-side.
- Zen: the Zen tool-call filter is lifted while the find bar is open (Bot chat and coding), so a match in a hidden reply shows.
- Left out: tool-call cards (not messages or plans in T3's search either), subagent-internal text. `chat.find` rebind entry: reason 4, P18 (keybinding editor) owns it; Mod+F already exists in appChords.ts.
- Settings added: none.
- Tests: server transcript.test.ts (plan steps), desktop src/test/codeFind.test.ts.
- QA later: Cmd+F in a coding tab with focus in composer/body; not stealing from Files/Diff find; match inside a "Worked for" fold; Zen on; match older than 300 items; plan card highlight.
