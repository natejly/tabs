# P12 rest: project actions UI and dev-server preview auto-open

Built in this pass
- threads-projects-55 / terminal-files-23 (UI half): "Project actions" menu in the coding tab's Details panel (not Dev-gated). Pick an action, a dialog shows the exact command, Run sends it (server refuses with 409 if the file changed). Output stays in the session as a note.
- browser-preview-09: an action with `autoOpenPreview` that prints a localhost URL returns early, keeps running, and the Details panel opens the URL as a preview tab in the in-app browser (owner-side open, no Bot approval needed). The menu shows "Stop <name>" while it runs; DELETE /sessions/:id/actions/:aid/run stops it; settle stops it before the worktree is removed. Dev servers do not hold the per-project queue and are not killed by the 10 minute timeout.
- Already built in #1616 and checked: threads-projects-56, git-review-29.

Left out: none.

Settings added: none (existing per-repo "Project file scripts", default off, still gates automatic runs).

QA later: add an action with autoOpenPreview (`pnpm dev`) to .tabs/project.json, run it from Details, see the preview tab open and "Stop" in the menu; stop it; finish a session and check the server dies; run a plain action and see the result note. Unit test: projectactions.test.ts. Typecheck: only the baseline errors (cli-chat client.test.ts, ModelSelect.tsx).
