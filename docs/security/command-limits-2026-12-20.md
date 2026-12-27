# Command checks: what they catch and what they do not (2026-12-20)

Every shell check in the server is a tripwire on top of approvals and the sandbox, not a sandbox. This page states the limits plainly so nobody reads a check as a guarantee.

## One wrapper table

`destructive.ts` holds the one table of wrapper programs (`WRAPPERS`) and the one function that strips them (`peel`). The destructive floors, the force-push, merge and repo-delete floors, the Bot computer policy, the Claude Code rules and the session "Always allow" keys all read it. A wrapper is recognised by its program name in any path spelling and any letter case (`/usr/bin/env`, `NICE`). Its flags, flag values and positional operands (`timeout --signal KILL 5`, `sudo --user root`, `flock file`, `taskset -c 0`) are removed, and what is left is judged.

When the operands cannot be read (an unknown long flag, `chrt -p`, `flock -c`, `env -S` holding more than one command, a variable or glob where the program name should be), the command counts as a hit: the floors fire, the Bot policy queues it, the Claude Code rules ask, and no Always-allow key is made.

Redirect words (`2>&1`, `>&2`, `&>f`, `>f`) in front of a command are dropped before the program is read, in the floors and in the Bot policy. In the Bot policy a program word holding `$ * ? [ {` (`sudo${IFS}ls`, `/usr/bin/s?do`) is queued (denied in report mode), and a shell with any bundled `-c` flag (`bash -lc`, `sh -xc`) is queued. `ssh`, like `su`, is an opaque runner; `gxargs`, `gtime` and `gcommand` are their wrappers. Approval cards for Bot commands carry up to 5000 characters, so the whole command and the where-it-runs note stay on the card.

## Not covered by the shell checks

- A shell fed its program is judged on that text when it is literal: `sh <<< "..."`, `echo "..." | sh` and `printf` read as the command they hold (peeled through wrappers); text with `$` or backticks, or any other pipe into a bare shell (`curl x | sh`), is not readable, so the destructive and file-clobber floors ask and the Bot policy queues (denies in report mode). A script file (`sh script.sh`, `sh < script.sh`) and the force-push heading for unreadable text are out of reach.
- `find -exec/-execdir/-ok/-okdir` (ended by `;` or `{} +`; no terminator fails closed) and `fd -x/-X/--exec` run a command that every floor and the Bot policy judge as one more command (`execRuns` in destructive.ts). `watch "cmd"` strings are peeled again until nothing is left to peel (12 levels, then fail closed).

- Shell variable expansion (`${VAR}` as an argument), aliases, functions, here-doc bodies that a shell runs, process substitution.
- Interpreters run with inline code or a script file (`python -c`, `node -e`, `perl`, `osascript`): the check sees the interpreter, not what it does.
- A script file written earlier and run later.

## Approved Bot computer commands

A command the owner approves runs on this computer outside the sandbox, with the owner's git and gh sign-in (`botcomputer/approved.ts`). Its git asks only the owner's own sign-in helpers. Hooks, aliases, helper programs and connection settings that the Bot's repositories set are off, and a push goes to a web or ssh address or to a repository on this computer that the owner allowed as a clone source. Because hooks are off, a repository that uses Git LFS needs `git lfs push` before the push. What the command itself starts (a script, `npm`) is not limited, and the card does not show where a remote's name leads.

## Taint gates in the Bot computer tools

`computer/tools.ts` decides whether a `box_shell` command sends data out or drives the screen by matching a word list (`curl`, `wget`, `nc`, `ssh`, `scp`, `rsync`, `git push`, `/dev/tcp`, `urllib`, `requests.post`, `fetch(`; `xdotool` and friends for the screen). After a turn has read untrusted content, a command that reaches the network another way (`python3 -c "import socket..."`, `perl`, `openssl s_client`, `socat`, `telnet`, a quoted or split program name, a script file written earlier, `node -e "require('https')..."`) is not recognised and runs without the extra card. A word list cannot be made exact here; the real limit on what such a command can reach is the box itself (its own folder and home, no Tabs data, a capability-dropped container). Treat the gate as a speed bump after prompt injection, not a wall. The only exact fix is to run tainted turns with no network, which is not built.

## Host-side limits for linked computers

A linked computer that hosts a Bot computer runs the commands the origin sends. The host checks only that an unsandboxed command is exactly the clone argv. Where the host has no bubblewrap, a second switch (`unsandboxed` on `PUT /api/botcomputer/host-accept`) must be on before it runs anything else, and approval cards say whether the command runs in a sandbox.
