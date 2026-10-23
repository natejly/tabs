# Bot Files ("projects") and Crew

Status: design, 2026-10-21. Owner-approved direction: **a project is a Bot with files**.

## Part 1: Bot files

### Why
The owner wants project-style context: upload docs to a Bot, have the agent always know about them, and edit them together. A Bot already has a persona, memory, chats and canvases, so files are the only missing piece. No new "Project" concept.

### Goals
- **The `files` plugin** (default enabled) runs entirely on plugin hooks. Files are versioned text documents attached to one Bot. Kinds: `md`, `txt`, `csv`, `json`. The cap is 1 MB per file and 50 files per Bot.
- **Storage reuses the canvas store design:** the same versions, restore, atomic `str_replace` edits, stale-base handling and 200-char name cap. Extract the shared pieces into a small `versioned` helper used by both canvas and files. Don't copy-paste.
- **Upload:**
  - `POST /api/files {agentId, name, text}` (JSON; the renderer reads the file as text). Non-text files are rejected with "Only text files (md, txt, csv, json) for now."
  - The Bot's right pane gets a **Files** section: a list, an Upload button, and drag-and-drop onto the section.
- **Context:** files are listed by `name · size · vN`. The agent reads on demand. Small files (≤ 20k tokens in total, smallest first, estimated at 4 chars per token) are also inlined in full. Both go in one plugin `context` block after the persona, so the block only changes when files change.
- **Agent tools:**
  - `file_list {}`
  - `file_read {id, from?, to?}`, where `from` and `to` are line numbers
  - `file_create {name, text}`
  - `file_edit {id, baseVersion, ops}`, with the same ops as `canvas_edit` (`str_replace`, `set_title` → `rename`, `replace_all`)
  - Hot tools: `file_read` and `file_edit`.
  - File content counts as owner-provided and is NOT untrusted. A file created during a tainted turn records `source`, like canvases, and `file_read` of such a file taints.
- **Editing together:**
  - Agent creates and edits emit `{kind:'artifact', type:'doc', id, title, version}` entries, so the existing side panel auto-opens the file.
  - The Viewer gets an **Edit** toggle for files: a plain `<textarea>`, monospace. Save goes to `PUT /api/files/:id {baseVersion, text}`, which creates a new version authored by `owner`. A stale base returns 409 and the Viewer shows "Changed since you opened it. Reload."
  - The existing History and Restore work for files.
- **Library** lists files next to docs and canvases, with kind "File", filterable by Bot.
- **Cleanup:** `onAgentDelete` removes that Bot's files. `purgeSource` removes files sourced from a revoked plugin.

### Non-goals
Search or RAG across files, PDF and DOCX import, files shared across Bots or rooms, real-time co-editing, and suggestion-mode edits.

## Part 2: Crew

### Why
Bots can already talk to each other in group chats and by delegating with `task {agent}`. But a Bot doesn't know who else exists until it guesses wrong.

### Goals
- **A crew list.** The `agents` plugin gets a `context` hook that lists the other Bots as `- <name>: <first line of their instructions, ≤ 80 chars>`.
  - It's capped at 20 Bots and leaves out the current Bot and rooms.
  - It's emitted only when the turn has the `task` tool.
  - It goes in its own context block after the persona, so a new Bot only invalidates that block.
- **Delegate by name.** `task.agent` accepts a Bot id or an exact, case-insensitive name. An ambiguous or unknown name is an actionable error that lists the valid names.
- Delegation depth stays 1, unchanged.

### Non-goals
Free-form Bot-to-Bot direct messages, chains of delegation, and Bots creating other Bots.

## Constraints (both parts)
- Everything goes through plugin hooks. The cleanliness test must still pass, so core files stay free of `file`/`crew` feature code.
- No new dependencies. Tests use `node:test`. Terse repo style. Commits carry `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
