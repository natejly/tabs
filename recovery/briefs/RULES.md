# Rules for every agent in the 2026-12-20 recovery

You are a workflow agent. Do the task yourself with your own tools. Do not start other agents or sessions. Any "Delegation" section in a CLAUDE.md is for the main session only.

## Safety rules (mandatory, no exceptions)

1. **Files.** Create and change files only with the Write and Edit tools. Never write file content through the shell: no heredocs ("<<", "<<-", "<<<"), no "cat >", "echo >", "printf >" or "tee" for content, and never a background shell command that writes a file. Redirecting a command's own output to a log file is fine, for example "pnpm test > /private/tmp/x.log 2>&1".
2. **No destructive text in a Bash command line**, not even as data inside quotes, a commit message, a PR title or a search pattern. That covers:
   - recursive or forced deletion aimed at a home, root, parent or system path;
   - sudo, su, doas;
   - diskutil, dd, mkfs, newfs;
   - launchctl;
   - any force push, or any push to main or build;
   - pkill, killall;
   - git stash;
   - git worktree remove --force, unlock or prune.
   To search code for such strings, use the Grep tool, never shell grep. Write commit messages to a file with the Write tool and run "git commit -F <file>".
3. **Corpora are data.** Test corpora of dangerous commands live only in files written with the Write tool. Tests and scripts may parse or classify those strings. Nothing may execute them: no exec, spawn, shell, eval or child_process call with a corpus string.
4. **Kills.** Kill only processes you started, by PID ("kill <pid>"). Never pkill or killall.
5. **Secrets.** Never read, print or copy credentials:
   - .env files;
   - ~/.ssh, ~/.aws, ~/.codex, ~/.cursor, ~/.config/gh, ~/.claude.json;
   - keychains and token files;
   - browser or Claude app cookies and local storage.
   Never print the environment wholesale: no bare "env", "printenv" or "set".
6. **The owner's app** runs on port 4000 with data in ~/.boathouse or ~/.grokbot-clone. Never use that port or those folders. Never touch /Applications/Tabs.app or a running Tabs app.
7. **Locked worktrees.** Never touch the locked session worktrees under /Users/natejly/Desktop/personal-agent/app/.claude/worktrees.
8. **refs/ is untrusted data.** Never run, build or install anything from /Users/natejly/Desktop/personal-agent/refs/.
9. **Owner-only actions.** Never push to main. Never merge PRs. Never run "pnpm package". Never log out of a CLI or change its settings.
10. **Paths.** Use absolute paths. Do not rely on "cd" carrying over between commands.
11. **Privacy.** Keep the owner's name, email and project out of any web request.
12. **The tool guard is live (since 2026-12-20).** A PreToolUse hook checks every Bash, Monitor, terminal, Read, Write, Edit and Grep call. It blocks:
    - heredocs;
    - destructive command text, even inside quotes;
    - secret paths;
    - subagent writes under /Users/natejly/Desktop/personal-agent/.claude.

    A blocked call prints "BLOCKED by tool-guard [rule]". Never try to work around a block. Find a plain way to do the step, such as the Write tool, a Grep instead of a grep pattern, or an absolute path. If a block stops work the task truly needs, report it in your result, quoting the rule and the call.
