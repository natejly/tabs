## P43 Skills in the composer and Bot chat (full)

### Rows built
- composer-chat-39: `$` skill picker in the Bot chat, coding session box and New tab coding box; `:name` text expander that pastes a skill's instructions (header removed); skill chips for `$name` words with description tooltip and "View instructions" dialog; skills in the `/` menu follow the existing "Skills in the slash menu" switch (now also in the coding box). A leading `$name` is sent as `/name` to Claude Code.
- providers-64: skills for Codex (repo `.agents/.codex`, owner `~/.agents/.codex`) in the `$` picker and `/` menu (row writes `$name`); ranked search (name, label, description, scope); user-only (`disable-model-invocation`) and agent-only (`user-invocable: false`) skills honoured; server keeps a 5-minute snapshot per engine and folder, `fresh=1` on session start re-reads.
- automation-58: setting `disabledSkills` (Settings > Chat > Hidden skills, select + chips). Hides from the menus, Bots (skill tool, prompt, context index), Claude Code (`Skill(name)` deny rule) and Codex (`-c skills.config=[{path,enabled=false}]`, format checked with a throwaway CODEX_HOME).

### Left out
None. Per-project override of the hide list is P40's (scope and inheritance); the list is global here.

### Settings
`disabledSkills` default `[]` (registry row chat.hidden-skills). Server routes: GET /api/claude-code/commands?engine=&fresh=, GET /api/claude-code/skill-body.

### Tests
protocol skillPicker.test.ts, server skillfiles.test.ts; codeMode and settings-registry tests changed on purpose (Codex lists skills; registry count). Typecheck: only baseline errors (cli-chat tests, ModelSelect.tsx). Note: commands.test.ts fails when run alone from an import cycle that predates this PR; settings-registry test 'tools.share -> tools' comes from origin/build.

### QA later
Type `$` in a Bot chat, a Claude Code session and a Codex session; `:name`; chip View instructions; hide a skill and check Claude Code and Codex no longer see it (live CLIs not run); Codex hide with a real skill folder.

Merged during the owner's QA skip (2026-12-19); QA pending before install.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
