# Recovery search, 2026-12-20

## Found

Extracted to /Users/natejly/Desktop/personal-agent/audit-1219/recovery/found/skills/. Source for all: invoked_skills attachment entries in /Users/natejly/.claude/projects/-Users-natejly-Desktop-personal-agent/46527304-826a-4051-82bc-d4760a6208d8.jsonl (the same bodies also appear 3 times in that file). Extractor: /Users/natejly/Desktop/personal-agent/audit-1219/recovery/extract-skills.js. The extractor takes the longest copy of each body and writes it unchanged.

| File | What it is | Exact and complete? |
|---|---|---|
| userSettings_graphify.md (47162 chars) | Body of ~/.claude/skills/graphify/SKILL.md, as Claude Code injected it. Starts with "Base directory for this skill" and ends with the Honesty Rules section. | Exact text as injected. The YAML frontmatter (name, description) is not included. Files the skill references (for example references/hooks.md) are not recovered. |
| userSettings_be-more-ambitious.md (1632 chars) | Body of ~/.claude/skills/be-more-ambitious/SKILL.md. | Exact, complete body; frontmatter missing. |
| plugin_superpowers_brainstorming.md (15064 chars) | superpowers 7.0.2 brainstorming skill. Reinstallable from the official marketplace. | Exact. |
| bundled_workflow-authoring.md, bundled_update-config.md | Skills that ship with Claude Code. Not user data. | update-config is cut at 60000 chars. |

Other items:
- /Users/natejly/Desktop/personal-agent/audit-1219/recovery/found/skill-listing-union.txt and skill-listing-largest.txt hold the skill listings from the transcript. They were captured after the deletion, so they do NOT contain graphify or be-more-ambitious. Low value.
- Plugins that were installed, from "Plugin directory does not exist" hook errors in the transcript: superpowers@claude-plugins-official 7.0.2, vercel@claude-plugins-official 0.56.0, ponytail@ponytail 4.10.1, understand-anything@understand-anything 2.9.7. Reinstall with /plugin. Hook names and marketplace sources are known only by name.
- Surviving in ~/.claude: projects/-Users-natejly-Desktop-personal-agent (this session's transcript, 37 subagent transcripts, 6 workflow journals wf_*.json, memory/ with 7 files), file-history (copies of memory files and a few scripts, all post-incident), backups/.claude.json.backup.* (5 files; they hold the owner's config and were not opened), state, jobs (screenshots only).
- ~/.zsh_sessions exists: 83 entries (41 .history, the rest .session and one timestamp file), 1.3 MB, dated 2026-11-27 to 2026-12-06. Contents not read. It is the best source for old shell history and may hold secrets.
- Other things that survive in the home folder (listed by name only): ~/.claude.json, ~/.bash_history (16 KB, Mar 2026), ~/.profile, ~/.zcompdump (2024), ~/.zshenv (empty), several .claude.json.* backups from Oct and Nov. ~/.zsh_history is only 78 bytes (new, 07:16).

## Searched and not found

- Global ~/.claude/CLAUDE.md: the marker "Contents of /Users/natejly/.claude/CLAUDE.md" appears only inside the recovery briefs. This session's instruction attachments list only the project MEMORY.md, so the file was probably not loaded in this session, or did not exist.
- settings.json, keybindings.json, agents, commands, plugins config, hooks: no copies. Only plugin names and versions (above).
- .zshrc and old .zsh_history: no copy. Only the QA test shim /Users/natejly/Desktop/personal-agent/wt.noindex/qa-tmp/units/shim-hvY786/.zshrc (140 bytes), which is not the owner's file.
- Transcripts of other projects or sessions: none. /Users/natejly/Library/Application Support/Claude/claude-code-sessions holds 24 desktop session metadata JSON files (8 MB total), not transcripts (not opened). claude-code, claude-code-fixed and claude-code-vm hold app binaries. claude-code-spare, claude-ssh-remote and coder-shell are empty.
- ~/Library/Caches/claude-cli-nodejs and ~/Library/Logs/Claude: MCP logs only (names checked).
- /private/tmp/claude-501: session scratch, no transcripts or skills.
- Documents, Downloads, iCloud Drive and Desktop/personal-agent: no global CLAUDE.md, no graphify or be-more-ambitious SKILL.md, no dotfiles repo, no keybindings.json. The CLAUDE.md and SKILL.md files there belong to repos (animate, choreograph and the like).

## Owner can check

- Re-add graphify and be-more-ambitious from found/skills (add frontmatter: name and one-line description). Reinstall graphify from its source (pip or its repo) to get its references/ folder. be-more-ambitious source: https://felixrieseberg.com/how-to-be-more-ambitious-a-tutorial-for-humans-with-models/
- Look for dotfiles in other places: GitHub, other Macs, Dropbox, Cursor Settings Sync, Backblaze or CCC, and Claude Code Settings Sync on claude.ai if enabled.
- ~/.zsh_sessions/*.history may give the old shell history and PATH and alias lines. Read it yourself.
- ~/.claude.json (intact) still has the MCP server list and project trust entries.
- Old transcripts may exist on other machines or in claude.ai cloud sessions.
