# P23 Model picker, options and fallback: full pass (feat/parity-p23, PR #1621)

## Rows built in this pass
- providers-28: searchable model picker in the coding chip (name or id), Cmd/Ctrl+1..9 jumps to a row, arrows + Enter, Cmd+Shift+K opens it (first pass), Cmd+Alt+E opens the effort menu.
- providers-29: favorites keep the owner's order with move up/down in the picker; hide and a "Hidden models" restore list (first pass: star, hide).
- providers-30: custom ids accept `id | Display name` (Models > Coding agents).
- providers-31: Speed submenu (Claude fast mode via applyFlagSettings; Codex `serviceTier: fast` on turn/start), Context window (Claude `[1m]` variant), Ultrathink (prefixes owner messages, not slash commands), effort steps (Ctrl+Shift+, and . on macOS; Ctrl+Alt+, and . elsewhere), effort shown as label or bars.
- providers-33: Fallback coding model setting; a new session started while its engine is out of usage starts on it and the chip says "Out of usage until HH:MM. Using X. Use default".
- providers-58: When a limit is hit: resume at reset (default, as before), snooze until the owner resumes, or stop with the error; a resumed turn that is refused again retries after 2, 5, 15 minutes.
- providers-18: Auto-compact after N tokens (Claude `--autocompact`), idle compaction "when I return" and "before the cache expires" for Claude Code sessions over 200k tokens.

## Left out
- providers-18 (Labs "Background compaction" that prepares summaries beside the turn): reason 2, Claude Code, Codex CLI expose no API to prepare a summary beside a running turn; the only compaction entry is the `/compact` slash message, which is what idle compaction uses.
- providers-28 (provider/account sidebar, Legacy fold, mod+shift+up/down provider switch inside the picker): not built; the coding chip lists one engine's models, so there is no provider list to switch (Claude Code and Codex are separate sessions).
- providers-58 ("Copy request for admin" for ChatGPT workspace limits): reason 3, needs a ChatGPT workspace account, no fake exists here.

## Settings added (defaults)
codeLimitRecovery 'resume', codeFallbackModel '', codeAutoCompact 0, codeIdleCompaction 'never', codeEffortDisplay 'label' (first pass: codeModelFavorites, codeModelHidden, codeCustomModels, all empty). Rows on Models > Coding agents.

## Verification
Unit tests: limitpolicy, idlecompact, modelPrefs. Server runner.test.ts, modelswitch.test.ts pass. Typecheck: no new errors (server tools.ts(73), cli-chat client.test and desktop ModelSelect.tsx(45) are not in touched files). parity.test.ts and settings-registry.test.ts fail on origin/build as well (duplicate route /sessions/:id/prs; stale row count).

## QA later
- Cmd+Shift+K: type to filter, Cmd+1 picks, star/move/hide work; Cmd+Alt+E and Ctrl+Shift+,/. step the effort.
- Set limit recovery to snooze in a fake-limit session: it waits past the reset and Resume now sends it on.
- Compaction settings with a real >200k session; Codex fast tier against a live Codex CLI (the `serviceTier` turn param is unverified live).
