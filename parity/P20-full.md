# P20 Pasted API key protection (second pass)

First pass (#1619): Bot composer chips, vault save, setting secretPasteGuard (default on).

Built in this pass:
- composer-chat-50 / settings-misc-33: the same key chips in the coding-session composer (plugins/claude-code/tab/Composer.tsx), through a shared hook components/usePastedSecrets.tsx (the Bot composer now uses it too). Cmd/Ctrl+Shift+V skips detection there as well.
- settings-misc-33: a single pasted key fills an open secret-request card (the vault request form) instead of making a chip (offerPastedKey/onPastedKey in lib/secretPaste.ts).
- Typed-key backstop: a message that contains a key-shaped word (typed, not pasted) asks "Send what looks like an API key?" before it goes; keys already chosen with "Paste as is" are not asked twice.
- Fixed an origin/build break: CodeComposer used four states (mods, pickedModels, prs, pickedPrs) declared in PermissionChip; moved them back.

Left out:
- Server message sanitiser: reason 5, rewriting an owner's message on the server risks silent data loss and cannot tell "Paste as is" from a leak; the typed-key confirm covers the case on the client. No T3 evidence has a server rewrite.
- Settings credential-field guard: reason 4, settings-misc-31 (secret references in credential fields) belongs to P117, not merged.

Settings added: none (uses secretPasteGuard).
QA later: paste a key in the coding composer (chip, send blocked, Secure key inserts a vault reference); open a vault request card then paste one key in either composer (card field fills, no chip); type a key and send (confirm); the coding composer still sends, queues and shows @ and # pickers (state fix).
