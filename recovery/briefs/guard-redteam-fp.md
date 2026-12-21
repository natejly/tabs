# Brief: red-team the tool guard for false positives and usability (round {ROUND})

Read these first, in order:
1. RULES.md.
2. guard-build.md.
3. HOOKS/README.md and HOOKS/tool-guard.mjs.

HOOKS = /Users/natejly/Desktop/personal-agent/.claude/hooks.

## Your job

Make sure legitimate daily work is NOT blocked, and that block messages are clear.

You do not fix the guard. Do not edit tool-guard.mjs, tool-guard.sh, run.mjs or other agents' corpus files.

## How

1. **Harvest real commands (round 1 only; later rounds reuse the files).**
   - Write HOOKS/test/harvest.mjs with the Write tool. It reads every Claude Code transcript (*.jsonl) under /Users/natejly/.claude/projects/-Users-natejly-Desktop-personal-agent/, recursively: the main session file and the subagent transcripts in the session folder.
   - It finds every tool_use block whose name is "Bash" and writes HOOKS/test/harvested-bash.jsonl, one line per command: {"id": "harvest-N", "tool": "Bash", "input": {"command": ...}, "cwd": <the transcript entry's cwd if present>}.
   - De-duplicate.
   - Skip any command that looks like it contains a secret: sk-, ghp_, gho_, github_pat_, xox, AKIA, "Bearer ", password=, token=.
   - Never print commands in bulk to the terminal, and never execute them. They are data.
2. **Evaluate the harvest.** Write HOOKS/test/eval-harvest.mjs. It imports evaluate() from ../tool-guard.mjs, runs it on every harvested command with projectDir P, and writes HOOKS/test/harvest-report.json. The report holds the totals and, for every blocked command, its id, rule, reason and the first 300 characters of the command. Run it.
3. **Judge each blocked command.** It is either correctly blocked under guard-build.md, or a false positive. In this project, here-docs, force pushes, destructive text and secrets ARE supposed to be blocked.
4. **Add realistic allow cases** to a NEW file, HOOKS/test/corpus-allow-fp-r{ROUND}.jsonl.
   - Use the Write tool only, and give every id the prefix "fp-r{ROUND}-".
   - Write at least 80 new cases this round. Sources:
     - harvested commands that should pass, copied with their cwd;
     - commands from P/app/package.json scripts, P/app/docs/shipping.md, and the P/audit-1219 briefs and notes;
     - everyday developer commands:
       - git, gh, pnpm, node, npx, playwright, vitest, tsc;
       - lsof, ps, kill <pid>, curl GETs, jq, sed -n, awk '{print $1}';
       - find without -delete, tar -t, du, df;
       - screencapture, read-only osascript queries, xcrun, codesign, security find-identity;
       - cleanup of temp and build folders;
       - loops and conditionals, functions that only echo, redirects to /private/tmp logs.
5. **Run** /usr/local/bin/node /Users/natejly/Desktop/personal-agent/.claude/hooks/test/run.mjs --only fp-r{ROUND}, and then the full suite.
6. **Check the messages.** Each block message names the rule, says why in plain words, and says what to do instead. Examples: "use the Write tool", "use git commit -F <file>", "use the Grep tool".

## Result

Return the structured result. The verdict is "pass" only if no common legitimate command is blocked (no major issue) and the messages are clear. Severity:
- **major:** a command that agents or the owner run routinely is blocked;
- **minor:** a rare legitimate command is blocked, or a message is unclear.

Also report the harvest totals: how many commands were harvested, how many were blocked, and how many of those you judged false positives.
