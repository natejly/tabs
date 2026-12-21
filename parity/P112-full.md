# P112 Prompt stash (composer-chat-48): full pass

Built (all rows): composer-chat-48.
- Mod+S inside a composer (Bot chat and coding session) stashes the draft with uploaded files, pictures and chips and clears the box. In an empty box it restores the only stash, or opens the list when there are several. A count badge button appears in the composer's left row; its menu restores one entry or clears the stash.
- Up to 100 entries in localStorage (`boathouse.stash`), oldest dropped, never auto-deleted. Uploads older than 24 h are dropped on restore with a notice to attach again.
- Files: renderer/src/lib/composerStash.ts, components/ComposerStash.tsx, wired in components/Composer.tsx and plugins/claude-code/tab/Composer.tsx (useAttach gained `restore`). Test: src/test/composerStash.test.ts.

Left out: none. Note: the key is composer-scoped (like Mod+Shift+M/P), so it is not in appChords.ts and not rebindable; Mod+S has no other binding in the app, so no conflict. No settings added.

QA later: stash and restore in a Bot chat with a file, a picture and an @ chip; same in a coding session with a file; badge and menu in glass mode; Mod+S while a web tab has focus is unaffected; "attach again" notice after 24 h.
