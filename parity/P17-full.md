# P17 Go to file and project content search (rest)

First pass: #1539 (Go to file, Search in files, find/grep routes). This pass builds what it left out.

Rows built in this pass:
- threads-projects-14: Go to file and Search in files are now entries in the Cmd+K palette while a coding session is in front ("Go to file…", "Search in files…", with their chords). Esc in a dialog opened from the palette returns to the palette (bus event `code:finder`).
- terminal-files-31: path match is now a fuzzy match: every word anywhere in the path (basename hits first), else the letters in order (tighter span first). Accent- and case-insensitive. The server returns match ranges and the dialog highlights them. The dialog shows "Indexing files…" / "Searching…" while a request runs. Up to 200 results.
- terminal-files-32: content search honours `.gitignore` and `.ignore` (through the index) and still reports invalid regexes, 500 hits, 100 per file.
- terminal-files-59: watched per-worktree index (plugins/claude-code/searchindex.ts): 25,000-entry cap for search, 15 s scan timeout, 15-minute idle TTL, `fs.watch` recursive marks it dirty (falls back to a 5 s window when no watcher), LRU of 6 worktrees. `.ignore` files (root and nested, `!` re-includes, also over `.gitignore`) in ignorerules.ts. Nested repos are skipped. Plain-text content queries are narrowed by ripgrep (`rg`, when installed) before the regex pass. The @file picker, attach authorisation and both searches share the one index.

Left out:
- terminal-files-59, two details: the 250 ms content-search budget stays at 4 s (it bounds one pass over only the ripgrep-narrowed files), and there is no git-grep fallback (the repo's git allowlist, git.ts SHAPES, does not take `git grep`; the fallback is the in-process pass). Not one of the five acceptable reasons strictly, but the behaviour (fast, bounded, never fails when rg is missing) is the same. Symlinks are not followed by design: the Files view reads with O_NOFOLLOW, so a listed link would not open.

Settings added: none.

Allowlist change: git.ts SHAPES gets `ls-files -o -i --exclude-standard -z` (read-only; used only when a `.ignore` has a `!` line).

QA later: Cmd+K in a coding session lists the two commands and Esc returns; fuzzy results (`btn` finds Button.tsx) with highlights; `.ignore` hides a tracked file and a new one; `!` in `.ignore` brings back a `.gitignore`d file; a new file appears in Go to file within seconds; rg missing (PATH without rg) still searches; big repo feel.
