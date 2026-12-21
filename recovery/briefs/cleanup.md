# Brief: clean up leftover test processes from the stopped runs

Read RULES.md first.

## Context

Five workflow runs of this session were stopped at about 07:25 on 2026-12-20, after the incident. Their agents may have left processes running: dev servers, Electron instances, Playwright browsers, vitest workers or watchers. Those agents used:
- test ports in 46000-49999;
- temp data roots: BOATHOUSE_DATA_ROOT under /private/var/folders or /private/tmp;
- --user-data-dir folders in temp places or under /Users/natejly/Desktop/personal-agent/wt.noindex.

## Find candidates (read-only first)

- Run lsof -nP -iTCP -sTCP:LISTEN, and keep the listeners on ports 46000-49999.
- Run ps -axo pid,ppid,lstart,etime,%cpu,rss,command. Keep a process only if both hold:
  - its command line contains /Users/natejly/Desktop/personal-agent/wt.noindex/, contains --user-data-dir= pointing into /private/var/folders, /var/folders, /private/tmp or /tmp, or mentions playwright, vitest or heavy.sh;
  - it started before 07:30 today, so it belongs to the stopped runs.
- For a process you are unsure about, you may print just its port and data root with:
  ps eww -p <pid> -o command | tr ' ' '\n' | grep -E '^(BOATHOUSE_DATA_ROOT|PORT)='
  Never print the whole environment.

## Never kill

- Anything listening on port 4000, or using ~/.boathouse or ~/.grokbot-clone.
- Anything whose command contains /Applications/ (Tabs.app, Claude.app, Google Chrome and so on).
- The Claude desktop app and its helpers, or any "claude" CLI process.
- Terminal, shells, Finder, system processes, or any PID below 200.
- Anything started at or after 07:30 today; another agent may own it.
- Anything that does not clearly match the candidate rules.

## Kill

- For each confirmed candidate, run kill <pid> (SIGTERM).
- Wait 5 seconds and check again. Use kill -9 <pid> only for the survivors.
- Use one explicit PID list per command. Never pkill or killall.

## Report

Write a report with the Write tool to /Users/natejly/Desktop/personal-agent/audit-1219/recovery/cleanup-1220.md. It lists:
- every process killed: PID, start time, port, the command trimmed to 200 characters, and the reason;
- every candidate you skipped, and why;
- the top 10 CPU users (read-only), so the main session can spot anything else.

Return the structured result.
