# Brief: search for surviving copies of the deleted files (read-only)

Read RULES.md first.

## Context

On 2026-12-20 most of /Users/natejly/.claude was deleted:
- the global CLAUDE.md and settings.json;
- skills (graphify, be-more-ambitious and others);
- plugins, agents, commands and keybindings;
- every project's transcripts and memory;
- workflow scripts.

~/.zshrc and ~/.zsh_history were deleted too. No Time Machine backup exists. Find surviving copies so they can be restored.

## Where to look

Look at names and sizes first. Open contents only for the targets named below.

**Start with what survived inside /Users/natejly/.claude.** Look in:
- projects/**: session transcripts (*.jsonl), including subagent and workflow transcripts in each session's folder. The current session's transcript is /Users/natejly/.claude/projects/-Users-natejly-Desktop-personal-agent/46527304-826a-4051-82bc-d4760a6208d8.jsonl. Claude Code may store invoked-skill bodies there as attachment entries.
- file-history/**: Claude Code keeps backups of files changed by its Edit and Write tools here. An earlier version of /Users/natejly/.claude/CLAUDE.md may survive.
- jobs/**, state/**, session-env/**, cache/** and backups/**.

Never open .credentials.json or anything else with "credential" or "token" in its name.

1. **Claude desktop app data**, in "/Users/natejly/Library/Application Support/Claude".
   - Look only in these subfolders and files: claude-code, claude-code-sessions, claude-code-fixed, claude-code-vm, claude-code-spare, claude-ssh-remote, coder-shell, ccd-session-presets.json, and Claude Extensions (folder names only).
   - NEVER open: Cookies*, Local Storage, IndexedDB, Session Storage, WebStorage, Partitions, blob_storage, Cache*, Code Cache, GPUCache, DIPS*, TransportSecurity, Trust Tokens*, Network Persistent State, config.json, claude_desktop_config.json, buddy-tokens.json, ant-did, ant-device-registry.json, bridge-state.json.
2. **Caches and logs:** folders named claude*, Claude* or anthropic* in /Users/natejly/Library/Caches, and Claude* in /Users/natejly/Library/Logs.
3. **Session task outputs:** /private/tmp/claude-501.
4. **Documents and project folders:** /Users/natejly/Documents, /Users/natejly/Downloads, iCloud Drive (/Users/natejly/Library/Mobile Documents/com~apple~CloudDocs) and /Users/natejly/Desktop/personal-agent. Look for copies of:
   - CLAUDE.md files that look global rather than belonging to a repo;
   - SKILL.md files, especially graphify and be-more-ambitious;
   - Claude settings.json files and keybindings.json;
   - dotfiles: .zshrc, zshrc, dotfiles repos.
5. **/Users/natejly/.zsh_sessions** (macOS per-session shell history). Report only whether it exists, its file count and its total size. Do not print its contents; it may contain secrets.

## How to recover the texts

- **The global CLAUDE.md.** Claude Code injects it into transcripts with the marker "Contents of /Users/natejly/.claude/CLAUDE.md". Search for that marker with the Grep tool (output mode: files) in the places above.
- **If you find it,** write a Node script with the Write tool that extracts the injected text exactly. It is a JSON-escaped string inside a JSONL line. Write it to /Users/natejly/Desktop/personal-agent/audit-1219/recovery/found/global-CLAUDE.md.
- **Skill descriptions.** Do the same for skill listings, lines like "- graphify: ..." and "- be-more-ambitious: ...".
- **SKILL.md bodies.** Do the same for any SKILL.md body, marked by "Base directory for this skill: /Users/natejly/.claude/skills/...".

## Rules for this task

- Work read-only everywhere except /Users/natejly/Desktop/personal-agent/audit-1219/recovery/. Write there only, with the Write tool or with a Node script you wrote with the Write tool.
- Never print or copy anything that looks like a secret: tokens, keys, cookies, passwords, "Bearer", sk-, ghp_, gho_, github_pat_, xox, AKIA.
- Never read ~/.ssh, ~/.aws, ~/.codex, ~/.cursor, ~/.claude.json, keychains or .env files.
- Use the Grep and Glob tools for searching. Avoid shell grep over large trees.

## Report

Write /Users/natejly/Desktop/personal-agent/audit-1219/recovery/RECOVERY-1220.md with:
- what you found: path, what it is, whether it looks complete and exact, and where you extracted it;
- what you looked for and did not find;
- anything the owner could check themselves.

Return the structured result.
