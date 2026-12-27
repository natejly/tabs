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

- Hooks and aliases are off, and so are helper programs: filters, diff and merge tools (with `mergetool.*.layout`, which git's script for vimdiff runs), editors, pagers.
- Connection settings are git's defaults, or the owner's own: proxies, fixed addresses for a server, redirects, certificates and TLS, extra headers, cookies, and handing on a Kerberos sign-in.
- Only the owner's own sign-in helpers are asked.
- A repository does not decide whether a commit or a tag is signed, or with which program. Commits and tags are signed when the owner's own git settings say so, with the owner's program and key.
- Options that a repository adds to a merge, a rebase or a push are off (`branch.*.mergeOptions`, `rebase.instructionFormat`, `push.pushOption`, `push.followTags`, `remote.*.mirror`).
- A repository does not choose git's way to merge. For more than two branches (`pull.octopus`) git gets its default, because with `ours` it drops what was pulled. For every other merge (`pull.twohead`) the command stops, see below.
- Git does not copy from, or write to, a file or a folder that a repository names in its settings: `init.templateDir`, `commit.template`, `format.signatureFile`, `format.outputDirectory`, `fetch.bundleURI`.
- Git's record of earlier conflicts (`rerere`) is off, also when the owner uses it: git takes the names of the files for it from a list that the Bot can write.

**Filters.** A file that has to go through a filter (`filter.*.required`, which git-crypt and a local Git LFS set) is not stored without it: git stops, and the result says why. A filter that the owner set up under the same name is used instead. A filter that is not required is left out, as git does when it is not set up, so the file goes in as it is.

**Which repositories.** The one the command starts in, those in folders it names, and every repository inside them: a submodule (checked out or not), a folder with its own `.git`, a worktree, and what a link leads to in the Bot's home. A command that is not plain (see below) gets the whole home. Git looks for a repository in the Bot's home only, not in the folders around it. What counts is what is there when the command starts. A folder that the command itself brings in with git, such as one in a commit, is not used as a repository because it looks like one (`safe.bareRepository`). For the same reason, a repository without a working folder has to be named: `git --git-dir=<folder>`.

**When nothing runs.** The command is refused, with the reason, when:

- there is too much to check: more than 100,000 folders, 200 repositories or 1,000 files and links that lead to a git folder, or more than 200,000 links and file names to follow. Or a folder or a repository's settings cannot be read;
- a repository goes on outside the Bot's computer: its working folder, its git folder or more of its objects (`objects/info/alternates`) are there, a link leads to a repository there, or the command takes git into one there. A repository that the owner allowed as a clone source is fine. A link inside a git folder may not lead outside at all, because git writes through it. In a command that is not plain, neither may the note that git keeps for a worktree (`.git/worktrees/<name>/gitdir`), because `git worktree repair` writes a file in the folder it names. One that names a folder that is gone is fine;
- the index of a repository names a file that is not in its working folder, or one in a `.git` folder. Git does not check that itself, and `git add -A`, `git restore .` or `git rm` would read, write or delete the file. The same goes for a tracked file or a submodule behind a link that leads outside, which `git rm` would delete, also in a folder that the command has git work in (`--work-tree`, `--git-dir`). When only the shell or another program can read which folder that is (a variable, `sh -c`), or the command changes `core.worktree`, it can be any folder in the Bot's home;
- the command has a `git mv` to a place that a link leads to outside, also when a `git mv` before it gave that link another name. The link itself can be moved. When only the shell or another program can read the `git mv` (a variable, `sh -c`, `git rebase -x`, `git submodule foreach`, an alias that the command sets), no link in a repository's working folder may lead to a folder outside. The word `mv` in a commit message or in the name of a branch does not count;
- a repository has a setting that names a file outside the Bot's computer, and git shows what is in that file: `blame.ignoreRevsFile`, `fsck.skipList`, `fetch.fsck.skipList`, `core.attributesFile`, `mailmap.file`. A `~` in one counts as outside, because it is the owner's home here;
- git's own files are where git also writes working files: a link in a git folder, or a `.git` that is a file or a link, leads into a working folder. A checkout could then change the settings after they were read. Links in `hooks` and `info` are fine;
- a repository has a setting that git does not let another value replace. Those are included settings files, the program that answers a push or a fetch at the other end, `remote.*.push`, `gc.recentObjectsHook`, `gc.repackFilterTo`, `imap.*`, `sendemail.*`, `credential.*` settings other than the helper, the user name and `useHttpPath`, and `pull.twohead` with anything but `ort` or `recursive`, git's usual way to merge. A rebase and a cherry-pick take the first value of that one: with `ours` they drop commits, and for a name that is not git's own they start a program;
- the command can go on with a rebase, and the list of steps that the repository kept for it has anything but git's own steps in it (`exec` runs a program);
- the command can go on with a rebase, a cherry-pick or a revert, and the repository kept a merge strategy for it that is not git's own (git runs a program for another one);
- the command can push, and a repository says in another way which branch that goes to: a file in `.git/remotes` or `.git/branches`, or a name that stands for another branch, also when it is a file beside `refs` in the git folder. In a plain command only the names it pushes count.

A command takes git into a folder with `cd`, `git -C`, `--git-dir` or `--work-tree`. A folder outside that it only copies from or deletes (`cp`, `mv`, `rm`, `rsync`) may be in a repository. When only the shell can read the command, because it has a variable, a pattern or output to a file in it, any folder that it names counts.

`ws_pr_open` follows the same rules when it is approved, and its push names the branch in full on both sides.

**Which branch a push updates.** The one that the command names, or the one that is checked out. `push.default` can only be `simple`, `current` or `nothing` here. When a repository or the owner has another value, git gets the owner's if that is one of the three, and `simple` otherwise.

**Where a push can go.** To a web or ssh address, or to a repository on this computer that the owner allowed as a clone source. A fetch and a pull follow the same rule. For a repository on this computer, git itself is asked for the final address of each push, fetch and pull, with the settings the command gets, and that has to be the allowed path itself. This works in a plain command: `cd`, the usual git commands that stay in the repository (`add`, `commit`, `status`, `switch` and so on), `gh pr`, `gh issue` and `gh run`, and programs that only read, such as `ls`, with no variables, patterns, groups, background commands or output to a file. A push without a remote's name cannot follow a step that can change the branch or its remote (`switch`, `branch`, `stash branch`, `rebase <upstream> <branch>`, `rebase --continue`). In any other command git uses no repository on this computer as a remote, and the result says to ask for the push on its own. A pull from a repository on this computer does not go on to submodules.

**What to know.** Because hooks are off, a repository that uses Git LFS needs `git lfs push` before the push. What the command itself starts (a script, `npm`) or unpacks is not limited, and it can read what the owner can read. The checks see what is there when the command starts, not every folder or link that it brings in on the way. Apart from `git mv`, a command that names the place it writes to (`cp`, `git clone`, `git worktree add`) follows a link there. The card does not show where a remote's name leads. In the sandbox a command has a `/tmp` and a `/dev/shm` of its own, which are gone when it ends.

## Taint gates in the Bot computer tools

`computer/tools.ts` decides whether a `box_shell` command sends data out or drives the screen by matching a word list (`curl`, `wget`, `nc`, `ssh`, `scp`, `rsync`, `git push`, `/dev/tcp`, `urllib`, `requests.post`, `fetch(`; `xdotool` and friends for the screen). After a turn has read untrusted content, a command that reaches the network another way (`python3 -c "import socket..."`, `perl`, `openssl s_client`, `socat`, `telnet`, a quoted or split program name, a script file written earlier, `node -e "require('https')..."`) is not recognised and runs without the extra card. A word list cannot be made exact here; the real limit on what such a command can reach is the box itself (its own folder and home, no Tabs data, a capability-dropped container). Treat the gate as a speed bump after prompt injection, not a wall. The only exact fix is to run tainted turns with no network, which is not built.

## Host-side limits for linked computers

A linked computer that hosts a Bot computer runs the commands the origin sends. The host checks only that an unsandboxed command is exactly the clone argv. Where the host has no bubblewrap, a second switch (`unsandboxed` on `PUT /api/botcomputer/host-accept`) must be on before it runs anything else, and approval cards say whether the command runs in a sandbox.
