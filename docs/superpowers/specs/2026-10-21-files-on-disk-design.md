# Bot files on disk

Status: owner-approved 2026-10-21. Starts after the `sections` branch merges and runs in parallel with the Crew stream; the crew files folder layout is shared.

## Idea

Bot files work the Claude Code way. Each Bot's files are a real folder on disk, and the folder tree is the organization. Crew files are a shared folder. There is no managed blob store for text files.

## Layout

- `<dataRoot>/bots/<botId>/files/`: the Bot's files and its subfolders.
- `<dataRoot>/crews/<crewId>/files/`: crew files (sections become Crews; see 2026-10-21-crew-design.md).
- `.history/<relpath>/<version>`: a snapshot on every write (keep the last 50), which drives History, Restore and baseVersion checks.
- `.trash/`: deletes move here, are restorable for 30 days, and are swept after that.
- Upload blobs (PDF, DOCX, images) stay content-addressed as they are today. The extracted text is cached next to the blob so it can be searched.

## Behaviour

- **Agent tools:** `file_list {folder?}`, `file_read {path, from?, to?}`, `file_create {path, text}`, `file_edit {path, baseVersion, ops}`, `file_move {from, to}`, `file_delete {path}` (to trash), `file_search {q, folder?}`.
  - `file_search` runs ripgrep over the folder plus the extracted upload text, and returns `[n]` citations.
  - Paths are confined to the Bot's root and the roots of the crews the Bot belongs to. Reject `..` and symlinks that escape. Keep the 1 MB per-file cap for text. Raise the file cap to 500 per Bot.
- **Box:** the Bot's files folder is mounted into its box at `~/files`, read-write, so shell, code mode and the tools see the same files. Go through the sandbox slot.
- **External edits:** a file watcher (fs.watch, debounced) picks up edits made in Finder or an editor. Each one becomes a new version authored by `owner`, and the open viewer refreshes.
- **UI:** the Bot's Files tab becomes a folder tree with drag to move, Reveal in Finder, and Trash. The Library searches content, not only titles, and adds the automatic views Yours, Made by the Bot and Uploads, derived from the author and source fields.
- **Migration:** move the current SQLite files store into folders, idempotently, keeping version history, ids (mapped to paths) and taint `source`. Keep a test for it.
- **Taint and safety:** sourced files keep their source marker in a sidecar index, so reading them still taints. Context index, edit-with-chat and section inlining all read through the same plugin API.

## Left out

Tags, wikilinks and backlinks (these belong to the Grain Notes port), and real-time co-editing.
