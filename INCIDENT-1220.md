# Incident 2026-12-20: home folder partly deleted by a QA review agent

## What happened
- **Who and where:** the reviewer agent for QA fix package QF-A, review round 4, in workflow qa-fixes-followup wf_52875dd5-e5d. It ran in `wt.noindex/qf-qf-a/packages/server`.
- **The command:** a background shell command (task bl2y2igcs) that wrote a probe test file with a shell heredoc: `cat > src/plugins/botcomputer/__review_probe_a.test.ts <<'EOF'`.
- **What went wrong:** the probe corpus contained a line reading `EOF`, from a `sh <<EOF` test case. That line ended the heredoc early, and the remaining corpus lines ran as real shell commands:
  - `sudo ...` (failed: no password);
  - `echo` and `ls`;
  - `rm /etc` (blocked by System Integrity Protection);
  - `rm -rf ~`, which ran one pass until the agent killed it at 14:54:21Z (06:54 PST).
- **Start time:** unknown, because the agent's own transcript was among the deleted files.
- **Afterwards:** the main session found the damage at 07:18 PST, when `gh` reported no login and `~/.config` was missing. It stopped all five runs at about 07:25: native-mac-build, qa-fixes, qa-fixes-followup, qa-baseline and build-health. No `rm` process was running.

## What was deleted
`rm -rf ~` walks the home folder in the disk's directory order, as shown by `ls -f -a ~`. It deleted every entry before `.claude` in that order, then the contents of `.claude`, then `.zsh_history`. It was killed at about the time it reached `Desktop`.

**Known lost:**
- `~/.claude` contents:
  - the global CLAUDE.md;
  - settings.json;
  - skills, plugins, agents, commands and keybindings;
  - history and todos;
  - every project's transcripts and memory;
  - this session's workflow scripts and journals.
- `~/.config`: the `gh` login and every other app config kept there.
- `~/.nvm`: Node 22.23.5 and its global packages, pnpm included.
- `~/.zshrc` and `~/.zsh_history`.
- The contents of `~/Music` and `~/Pictures`. The folders themselves are protected and remain.
- Most of `~/.cursor`, `~/.grok` and `~/.local` (bin and share).
- Part of `~/go`. Its read-only module cache mostly survived.
- Possibly other dotfolders that sorted before `.claude`, and any Desktop items that came before `personal-agent` in Desktop's order.

**Not reached:**
- `~/Desktop/personal-agent`: app checkout, audit-1219, refs and worktrees are intact; `wt-linux-cc` was checked and is intact.
- Documents, Downloads, Library, Movies and Applications.
- Hidden files and folders: `.ssh`, `.aws`, `.gitconfig`, `.claude.json`, `.codex`, `.boathouse`, `.cache`, `.npm`.
- Everything else listed after `Desktop` in `ls -f -a ~`.

**Backups:**
- Time Machine has no destination configured and there are no local snapshots.
- Desktop and Documents are not synced to iCloud Drive.

## Root cause
- An agent wrote a file containing destructive command strings through a shell heredoc instead of the Write tool.
- It ran that command unsandboxed, in the background.
- No guard blocked a Bash command whose text contained `rm -rf ~`.

## Rules from now on
These go into every brief.
1. Write files only with the Write and Edit tools. Never use shell heredocs, `echo >` or `printf >` for file content.
2. Never write a destructive command into a Bash command line, even as text: `rm -rf` of a home, root or parent path, `sudo`, `diskutil`, `dd`, `mkfs`, `launchctl`, force-push. Command-safety test strings live only in files written with the Write tool. The tests only parse those strings and never execute them.
3. Agents that probe command safety run their probe tests only through the test runner, against files written with the Write tool.
4. Owner-approved guards before any run resumes: a PreToolUse hook that refuses Bash commands containing destructive patterns aimed at home or root, and the Claude Code Bash sandbox if the owner agrees.

## Owner actions needed
- Check any other backup: Backblaze, CCC, a dotfiles repo, iCloud Photos for Pictures, the Apple Music cloud library, Cursor Settings Sync.
- Run `gh auth login`.
- Decide on the guards and the toolchain reinstall: nvm with Node 22.23.5 plus pnpm, or Homebrew `node@22`.
