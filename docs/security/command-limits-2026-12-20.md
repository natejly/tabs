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

A command the owner approves runs on this computer outside the sandbox, with the owner's git and gh sign-in (`botcomputer/approved.ts`). Just before it starts, the server reads the git settings of the Bot's repositories that the command can come to. Git then gets these instead of what those repositories set:

- Hooks and aliases are off, and so are helper programs: filters, diff and merge tools, editors, pagers, signing.
- Connection settings are git's defaults, or the owner's own: proxies, fixed addresses for a server, redirects, certificates and TLS, extra headers, cookies, and handing on a Kerberos sign-in.
- Only the owner's own sign-in helpers are asked.

**Which repositories.** The one the command starts in, those in folders it names, and every repository inside them: a submodule (checked out or not), a folder with its own `.git`, a worktree, and what a link leads to in the Bot's home. A command that is not plain (see below) gets the whole home. Git looks for a repository in the Bot's home only, not in the folders around it.

**When nothing runs.** The command is refused, with the reason, when there are more than 100,000 folders or 200 repositories to check, when a folder or a repository's settings cannot be read, when a repository works in a folder outside the Bot's computer, or when a repository has a setting that git does not let another value replace. Those are included settings files, the program that answers a push or a fetch at the other end, `imap.*`, `sendemail.*`, and `credential.*` settings other than the helper, the user name and `useHttpPath`. `ws_pr_open` follows the same rules when it is approved.

**Where a push can go.** To a web or ssh address, or to a repository on this computer that the owner allowed as a clone source. A fetch and a pull follow the same rule. For a repository on this computer, git itself is asked for the final address of each push, fetch and pull, with the settings the command gets, and that has to be the allowed path itself. This works in a plain command: `cd`, the usual git commands that stay in the repository (`add`, `commit`, `status`, `switch` and so on), `gh pr`, `gh issue` and `gh run`, and programs that only read, such as `ls`, with no variables, patterns, groups, background commands or output to a file. A push without a remote's name cannot follow a change of branch in the same command. In any other command git uses no repository on this computer as a remote, and the result says to ask for the push on its own. A pull from a repository on this computer does not go on to submodules.

**What to know.** Because hooks are off, a repository that uses Git LFS needs `git lfs push` before the push. What the command itself starts (a script, `npm`) is not limited, and the card does not show where a remote's name leads.

## Taint gates in the Bot computer tools

`computer/tools.ts` decides whether a `box_shell` command sends data out or drives the screen by matching a word list (`curl`, `wget`, `nc`, `ssh`, `scp`, `rsync`, `git push`, `/dev/tcp`, `urllib`, `requests.post`, `fetch(`; `xdotool` and friends for the screen). After a turn has read untrusted content, a command that reaches the network another way (`python3 -c "import socket..."`, `perl`, `openssl s_client`, `socat`, `telnet`, a quoted or split program name, a script file written earlier, `node -e "require('https')..."`) is not recognised and runs without the extra card. A word list cannot be made exact here; the real limit on what such a command can reach is the box itself (its own folder and home, no Tabs data, a capability-dropped container). Treat the gate as a speed bump after prompt injection, not a wall. The only exact fix is to run tainted turns with no network, which is not built.

## Host-side limits for linked computers

A linked computer that hosts a Bot computer runs the commands the origin sends. The host checks only that an unsandboxed command is exactly the clone argv. Where the host has no bubblewrap, a second switch (`unsandboxed` on `PUT /api/botcomputer/host-accept`) must be on before it runs anything else, and approval cards say whether the command runs in a sandbox.
