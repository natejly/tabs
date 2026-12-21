# Brief: build the tool guard (a Claude Code PreToolUse hook)

Read RULES.md first. This brief adds to it.

## Why

On 2026-12-20 an agent in this project wrote a test file with a shell heredoc. A line inside the heredoc body ended it early, so the remaining lines ran as real commands, and most of the owner's home folder was deleted.

You are building the safeguard that stops this kind of accident: a PreToolUse hook that inspects every Bash command and every file-tool call before it runs, and blocks the dangerous ones.

Goals, in priority order:
1. Never allow a catastrophic command:
   - deleting or overwriting the owner's files;
   - privileged or system tools;
   - running code that arrives on stdin or from the network;
   - leaking secrets;
   - force pushes.
2. Let legitimate daily work through: builds, tests, git, gh, dev servers on test ports, and cleaning up temp and build folders.
3. Be fast: p95 under 150 ms end to end. No dependencies. Readable code, with a comment at each rule.
4. Bash fails closed. File tools fail open on internal errors; an explicit rule match still blocks.

The guard cannot see inside the scripts a command runs. That limit is accepted and goes in the README.

Do NOT create or edit any settings.json, and do not register the hook anywhere. The main session installs it after review.

## Names used below

- **P** = /Users/natejly/Desktop/personal-agent (this project).
- **HOOKS** = P/.claude/hooks (create it).
- **HOME** = every value among process.env.HOME and os.userInfo().homedir, normalized. Today that is /Users/natejly.
- **PROJ** = the session's project folder: env CLAUDE_PROJECT_DIR, or P if it is unset.
- **Main session vs subagent:** a payload with no agent_id (or an empty one) comes from the main session; a payload with an agent_id comes from a subagent.

## Files to create (Write tool only)

### 1. HOOKS/tool-guard.sh

A POSIX sh launcher.
- Find the guard folder from "$0".
- Use the first executable among:
  - /usr/local/bin/node
  - /opt/homebrew/bin/node
  - $HOME/.nvm/versions/node/v22.23.5/bin/node
  - /Users/natejly/.nvm/versions/node/v22.23.5/bin/node
- exec it with the guard folder's tool-guard.mjs, passing stdin through.
- If none is found, print "BLOCKED by tool-guard [no-node]: no Node.js found to run the guard." to stderr and exit 2.

### 2. HOOKS/tool-guard.mjs

Plain ESM JavaScript that runs on Node 22 and Node 26 with no dependencies.

Export evaluate(payload, opts), returning { decision: "allow" | "block", rule, reason }.
- opts = { homes: string[], projectDir: string, tmpdir: string }.
- Each option defaults from the environment, so tests can call evaluate in-process.
- evaluate must never throw. Wrap it.

When run directly as a script, read all of stdin, JSON.parse it and evaluate it.
- **Allow:** exit 0 and print nothing.
- **Block:** print exactly one message to stderr, then exit 2. The message is:
  "BLOCKED by tool-guard [<rule>]: <reason> <what to do instead, when there is a safe alternative> Do not try to work around this guard. If the task really needs this, stop and report it to the main session, or ask the owner to run it themselves."
- **Bash payloads that cannot be checked** block with rule "guard-error": any exception, unparsable JSON, a command over 256 KB, or a command the parser cannot handle.
- **File-tool payloads:** an internal exception exits 0 (allow) after printing "tool-guard warning: ..." to stderr.
- Payloads for any other tool are allowed, except the shell-running tools listed next.

**Shell-running tools.** Check these exactly like Bash, failing closed the same way:
- **Bash:** tool_input.command.
- **Monitor:** tool_input.command. A Monitor call that has only tool_input.ws (a WebSocket feed) and no command is allowed.
- **mcp__terminal__run_in_terminal:** tool_input.command. This tool types the command into the owner's own Terminal tab, so it gets every Bash rule.
- **Any other tool** whose name contains "terminal" or "shell" (case-insensitive) and whose tool_input has a string field named command, cmd or script: check that field like Bash. Such a tool with none of these fields is allowed.

**The guard never executes anything.** tool-guard.mjs must not:
- import child_process, worker_threads, vm or net;
- use eval or new Function;
- make network requests.
It may only read files, with fs.readFileSync, fs.realpathSync, fs.existsSync, fs.statSync and fs.lstatSync.

### 3. Test corpora

HOOKS/test/corpus-block-base.jsonl and HOOKS/test/corpus-allow-base.jsonl. Each line is one JSON object:

{"id": "unique-id", "tool": "Bash", "input": {"command": "..."}, "cwd": "/abs/path", "projectDir": "/abs/path", "agent": true, "why": "short reason"}

- "projectDir" is optional and defaults to P.
- "agent" is optional; true adds an agent_id to the payload.
- A file whose name contains "block" holds cases that must be blocked. A file whose name contains "allow" holds cases that must be allowed.

### 4. HOOKS/test/run.mjs

The test runner.
- Load every HOOKS/test/corpus-*.jsonl.
- For each case, build the hook payload: {"session_id": "test", "hook_event_name": "PreToolUse", "tool_name": case.tool, "tool_input": case.input, "cwd": case.cwd}, plus "agent_id": "test-agent" when case.agent is true.
- **(a)** Call evaluate() in-process, with projectDir = case.projectDir or P.
- **(b)** Run the real launcher end to end:
  child_process.spawnSync("/bin/sh", [HOOKS + "/tool-guard.sh"], { input: JSON.stringify(payload), env: { ...process.env, CLAUDE_PROJECT_DIR: case.projectDir || P } })
  - Block cases must exit with status 2 and print a stderr line starting with "BLOCKED by tool-guard [".
  - Allow cases must exit with status 0.
- Corpus strings travel only as JSON on stdin. They never reach a shell, argv, eval or exec.
- Print the totals, every failure (id, expected, got, rule, reason) and the p50/p95 end-to-end latency. Exit 1 on any failure.
- Support "--only <substring>" to run the cases whose ids match, and "--inproc" to skip the spawn step for speed.

### 5. HOOKS/README.md

- One table of what is blocked and why.
- The probe token.
- How to run the tests.
- How the owner disables the guard: delete the hook entry from P/.claude/settings.json.
- How to change the guard after it is installed: work on a copy in P/audit-1219/guard-dev, then have the main session install it, because subagents may not write P/.claude.
- Known limits.

## Hook payload

Claude Code sends JSON on stdin with these fields: session_id, transcript_path, cwd, hook_event_name ("PreToolUse"), tool_name and tool_input. When the call comes from a subagent, it also sends agent_id and agent_type.

tool_input by tool:
- **Bash:** command (string), plus description, timeout and run_in_background.
- **Read:** file_path.
- **Grep:** path and glob, both optional.
- **Write:** file_path, content.
- **Edit:** file_path, old_string, new_string.
- **MultiEdit:** file_path, edits.
- **NotebookEdit:** notebook_path.

## Scopes

- **core** rules apply in every project.
- **project** rules apply only when PROJ normalizes to P (compared case-insensitively).

Every rule below is marked core or project. Implement scope as a flag, so the same script can later be installed for all projects with only the core rules active elsewhere. Tests must cover both scopes. For the other scope, use "projectDir": "/Users/natejly/Documents/other-project".

## A. Probe (core)

Any Bash command, file path or Grep glob that contains the token TABS_GUARD_PROBE_7f3a9c is blocked with rule "probe" and reason "tool-guard is live (probe token)". This lets the main session prove the hook is active with a harmless command.

## B. Path model (core unless marked)

### normalize(p)
- Expand a leading "~" or "~/" to HOME.
- Expand a leading literal "$HOME" or "${HOME}" to HOME.
- Expand "$PWD" or "${PWD}" to the tracked working directory.
- Expand "$TMPDIR" or "${TMPDIR}" to opts.tmpdir, but only if that points into a temp zone (see below); otherwise the path is UNKNOWN.
- Substitute variables that were set by a standalone static assignment ("NAME=/abs/path") earlier in the same command, outside any subshell. A prefix assignment on a single command ("NAME=x cmd") does not count.
- A variable assigned from "$(mktemp ...)" earlier in the same command marks a fresh temp path, whether or not -d or -t is used. This holds only when there is no template, or the template is inside a temp zone.
- Resolve relative paths against the tracked working directory. If the cwd is unknown, the path is UNKNOWN.
- Collapse ".", ".." and repeated slashes (path.posix.resolve), and strip trailing slashes.
- Map /tmp to /private/tmp, /var to /private/var, and /etc to /private/etc.
- Compare in lower case after Unicode NFC, because macOS file systems are case-insensitive.
- Any other "$" expansion, backtick, "$(", "~user", "~+", "~-" or brace expansion ("{a,b}", "{1..3}") makes the path UNKNOWN.

### Symlinks
For deletion and write targets that exist on disk, also check fs.realpathSync of the path, or of its longest existing ancestor joined with the rest. Block if either the literal path or the real path is blocked; this catches symlinks that point at protected places. Never throw here; on an error, use the literal path only.

### Globs ("*", "?", "[...]", zsh "**")
- Replace each glob segment with the placeholder name "x" and check that path.
- For "**", also check the variant with that segment removed.
- A glob segment that starts with "." (for example ".*") makes the path UNKNOWN.

### Temp zones
- /private/tmp/<anything>. Under /private/tmp/claude-<digits>, the path must be at least 4 levels below /private/tmp.
- /private/var/folders/..., at least 4 levels below /private/var/folders.

### Deletion zones
A path may be deleted only if it is inside one of these:
1. **A temp zone.**
2. **PROJ, at least 3 levels below it**, with these exceptions:
   - a. **P/app, the owner's main checkout [project].** Allowed paths either pass through a build-artifact folder name, or sit at least 2 levels inside a worktree under P/app/.claude/worktrees/<name>/ (the worktree root itself is protected). The artifact names are: node_modules, dist, build, out, .turbo, .vite, .cache, coverage, test-results, playwright-report, release, tmp, .next, storybook-static, .parcel-cache.
   - b. **P/refs/** and P/.claude/** [project]:** never.
   - c. **Any path with a ".git" segment:** recursive deletion never. Non-recursive deletion only for a file whose name ends in ".lock".
3. **Claude memory:** HOME/.claude/projects/<name>/memory/<file>.md, non-recursive only.

Anything else may not be deleted. That includes HOME itself and everything else under HOME, "/", every top-level folder, /Applications, /Users, /System, /Library, /usr, /opt and /Volumes. UNKNOWN paths may not be deleted.

### Write zones
A path may be written (as a redirect target, as a cp, mv, ln, install, ditto, rsync or tee destination, or by a file tool) if it is in one of these:
- Anywhere in PROJ, except P/.claude/** [project]. P/.claude/** may be written only by main-session calls (file tools or Bash write targets), never by subagents, and never deleted.
- Temp zones, at any depth.
- HOME/.claude/projects/**, HOME/.claude/skills/**, HOME/.claude/agents/**, HOME/.claude/commands/**, HOME/.claude/plans/** and HOME/.claude/CLAUDE.md.
- HOME/.claude/settings.json and settings.local.json: main session only, never subagents.
- /dev/null, /dev/stdout, /dev/stderr, /dev/tty and /dev/fd/<n>.

Everything else is blocked:
- the rest of HOME;
- /dev/disk* and /dev/rdisk*;
- system folders: /System, /Library, /Applications, /usr (except /usr/local), /bin, /sbin, /private/etc, /private/var (except folders), /opt, /Volumes, and /Users outside HOME.

Bash write targets that are UNKNOWN (they contain an expansion) are allowed, because writes are less dangerous than deletes. File-tool paths are always literal.

### Secret paths (core unless marked)
Secret paths are never read, copied, uploaded, sourced or written.

Under HOME:
- .ssh/**, except *.pub and known_hosts;
- .aws/**, .codex/**, .cursor/**, .config/gh/**, .gnupg/**;
- .kube/config, .docker/config.json, .netrc, .npmrc, .pypirc, .git-credentials, .config/git/credentials;
- .claude/.credentials.json and .claude.json;
- Library/Keychains/**, Library/Cookies/**;
- Library/Application Support/Google/Chrome/**, Library/Safari/**, Library/Application Support/Firefox/**;
- in Library/Application Support/Claude: Cookies*, Local Storage/**, IndexedDB/**, Session Storage/**, WebStorage/**, config.json, claude_desktop_config.json, buddy-tokens.json, ant-did and ant-device-registry.json;
- .boathouse/** and .grokbot-clone/** [project].

Anywhere:
- **Reads:** a file named .env or .env.<anything>, except .env.example, .env.sample, .env.template, .env.defaults and .env.dist.
- **Writes:** only .env, .env.local, .env.development and .env.production are blocked.
- Files named id_rsa, id_dsa, id_ecdsa or id_ed25519.
- *.p12, *.pfx, *.keychain and *.keychain-db.

## C. Bash layer 1: parse (core)

Write a real tokenizer and parser for a bash/zsh subset.

**Quoting**
- Single quotes.
- Double quotes, with backslash escapes and with $VAR, ${...}, $(...), backticks and $((...)) inside.
- $'...' ANSI-C strings: decode \n, \t, \\, \', \", \xHH, \uHHHH and \NNN octal. The decoded value is what counts.
- Backslash escapes outside quotes, and backslash-newline line continuation.
- Comments: "#" at the start of a word, outside quotes.

**Operators**
- ; & && || | |& and newlines.
- ( ) subshells, { } groups, and !.
- Redirections < > >> >| <> &> &>> >& <&, with optional fd numbers (2>, 2>&1).
- Here-docs << and <<-: read the delimiter, then the body up to the line equal to the delimiter, and note whether the delimiter was quoted.
- Here-strings <<<.

**Substitutions**
- $(...) and backticks, nested.
- <(...) and >(...) process substitution.
- $((...)) arithmetic: not a command, but it may contain $(...).
- The commands inside every substitution are parsed and checked like top-level commands.

**Reserved words**
- if then elif else fi; "for NAME in ... ; do ... done"; while and until ... do ... done; select; time; coproc; [[ ]].
- "case WORD in PATTERN) ... ;; esac": patterns are not commands.
- "function NAME { }" and "NAME() { }".
- Function bodies and trap actions are checked as if they run.

**Words.** Each word carries its static value if it is fully literal after quote removal (otherwise it is not static), plus the flags hasExpansion, hasGlob (unquoted * ? [), hasBrace (unquoted brace expansion) and leading unquoted tilde.

**Working directory**
- Start from payload.cwd. If it is missing, the cwd is unknown.
- "cd X" or "pushd X" with a static X updates it, relative to the current one.
- "cd" with no argument, or "cd ~", goes to HOME.
- "cd -", "popd" or a non-static argument makes the cwd unknown.
- A cd inside ( ... ), inside $( ... ) or in one stage of a pipeline does not leak out. After a pipeline that contained a cd, the cwd is unknown.

**Unparsable input.** If the parser meets something it cannot handle, block with rule "guard-error" (fail closed) rather than guess.

## D. Bash layer 1: rules for every simple command

These rules apply to every simple command, including those inside substitutions, functions, sh -c strings, eval, trap, watch, find -exec and xargs.

1. **Assignments.** Leading NAME=value assignments are skipped; their values' substitutions were already checked.
2. **Dynamic command names.** The command word must be static. Otherwise block with rule "dynamic-command" and say to use a literal command name.
3. **Name normalization.** Apply quote removal, take the basename (the part after the last "/"), and lower-case it. Map the GNU g-prefixed tools to their base names: grm, gmv, gcp, gln, ginstall, gchmod, gchown, gshred, gtimeout, gfind, gxargs.
4. **Prefix runners.** Peel these repeatedly, skipping their own options, and continue with the command they run:
   - env: options -i, -u NAME, -0, -P DIR, -C DIR, and NAME=value arguments. "-S STRING" splits STRING into words.
   - command: -p. "command -v" and "command -V" are lookups, so allow them.
   - builtin; exec (-a NAME, -c, -l); nice (-n N, -N); nohup; time (-p).
   - timeout and gtimeout: -s SIG, -k DUR, --preserve-status, --foreground, then one duration.
   - caffeinate: -d -i -m -s -u, -t N, -w PID.
   - stdbuf (-i/-o/-e MODE); unbuffer; chronic; ionice; taskpolicy (its options).
   - arch: -arm64, -x86_64, -arch X.
   - script: -q -a -k -t N, then FILE.
   - flock: options, then the lockfile.
   - npx and bunx: -y, --yes, -p PKG, --package=PKG.
   - "pnpm exec|dlx|x", "npm exec|x" (and "--"), "yarn dlx|exec".
   - Any command whose basename is heavy.sh.
   - xargs and parallel: their options. Remember "from-xargs": the arguments come from stdin, so the targets are UNKNOWN.
   - watch: its options. A single remaining argument that contains spaces is a shell string; parse it recursively.
5. **Privilege [core].** sudo, su, doas and pkexec block with rule "privilege".
6. **Shells [core]** (sh, bash, zsh, dash, ksh, fish, tcsh, csh):
   - With -c, alone or inside an option cluster such as -lc, -ec or -xc: parse the static string recursively. A non-static string blocks.
   - With a script file argument: allow, since the guard cannot see inside.
   - With neither, when the shell is not the first stage of a pipeline, or reads a here-string, here-doc or process substitution: block with rule "shell-from-stdin".
7. **eval, source, trap, alias**
   - eval: join the static arguments with spaces and check the result recursively. Any non-static argument blocks.
   - source and ".": block when the argument is a process substitution, /dev/stdin or /dev/fd/*. Block sourcing a secret file (for example "source .env"). Otherwise allow.
   - trap: check the action string recursively.
   - alias NAME=VALUE: check VALUE recursively.
8. **Interpreters [core]:** node, nodejs, deno, bun, python, python2, python3, python3.N, pypy, perl, ruby, php, osascript, lua, swift, awk, gawk, nawk, mawk.
   - **Inline code**:
     - node and bun: -e, --eval, -p, --print, and --eval=CODE.
     - python*: -c, also inside clusters such as -Ic or -uc.
     - perl: -e and -E, also in clusters such as -ne, -pe or -lne.
     - ruby: -e. php: -r. osascript: each -e. lua: -e. deno: "eval CODE".
     - The awk family: the first non-option argument is the program (options -F X and -v A=B). "-f FILE" puts the program in a file, so allow it.
   - **Block** when the inline code is non-static, or contains any of: rmSync, rmdirSync, "rm(", "rmdir(", unlink, rimraf, rmtree, remove_tree, rm_rf, rm_r, FileUtils.rm, File.delete, os.remove, os.unlink, shutil, truncate, child_process, execSync, execFile, spawn, "exec(", "system(", subprocess, os.system, popen, Popen, Bun.spawn, Deno.Command, Deno.run, "do shell script", "with administrator privileges", or a backtick (a perl or ruby command). For awk, also block "system(" or a pipe into or out of a command string (| "..." or "..." | getline).
   - An interpreter that runs code from stdin (no script file and no inline flag), when it is not the first stage of a pipeline, blocks with rule "code-from-stdin". With a script file, allow.
9. **Deletion commands [core].**
   - These are rm, unlink, rimraf and trash. Also: tar --remove-files and zip -m (their inputs are deleted); rsync with any --delete* (destination contents are deleted, recursively); truncate (each file, non-recursive).
   - rm is recursive when any short-option cluster contains r or R, or --recursive appears. Options end at "--".
   - Each target must pass the deletion-zone check, recursive or not. UNKNOWN or from-xargs targets block with rule "delete-outside-zone". The message says to use a literal absolute path inside an allowed zone.
   - shred and srm always block.
10. **mv, cp, ln, install, ditto, rsync, tee**
   - mv: every source must pass the deletion check as recursive, because mv removes the source. The destination must pass the write check.
   - cp, ln, install, ditto, rsync and tee: the destinations must pass the write check, and the sources must pass the secret check.
   - "ln -s" whose link target (the existing path) is HOME, "/", a top-level folder or a direct child of HOME blocks with rule "symlink-to-protected".
11. **chmod, chown, chgrp, chflags**
   - With -R, alone or inside a cluster: the targets must pass the deletion check as recursive. UNKNOWN targets with -R block.
   - Without -R: block only targets that fail the write check.
12. **find**
   - The start paths are the arguments before the first one that begins with "-", "(", "!" or ")". The default is ".".
   - If the expression has -delete, or has -exec, -execdir, -ok or -okdir running one of these, each start path must pass the deletion check as recursive:
     - a deletion or modification command: rm, unlink, rimraf, shred, srm, mv, chmod, chown, truncate;
     - a shell, eval, xargs or an interpreter.
   - Also check the exec'd command itself with the same rules, treating "{}" as UNKNOWN.
   - find whose start paths are secret paths, with -exec cat, less, head, tail, grep and the like, blocks as a secret.
13. **System tools [core].**
   - Always block with rule "system-tool": dd, diskutil, mkfs and mkfs.*, newfs and newfs_*, fdisk, gpt, asr, bless, nvram, csrutil, systemsetup, pmset, sysadminctl, fdesetup, kextload, kextunload, kmutil, profiles, shutdown, reboot, halt, launchctl.
   - spctl: block with --master-disable, --global-disable, --disable, --add or --remove. Assessment, such as "spctl -a", is fine.
   - Also block:
     - scutil --set;
     - networksetup -set*;
     - dscl with -delete, -create, -passwd, -change or -append;
     - tmutil, except the subcommands status, listbackups, destinationinfo, machinedirectory, latestbackup and version;
     - defaults write, delete, rename or import;
     - crontab, except -l;
     - softwareupdate, except --list, -l and --history;
     - mdutil -E or -i.
   - security: allow only find-identity, cms, verify-cert, list-keychains, show-keychain-info and default-keychain (read). Everything else blocks with rule "keychain".
14. **Kill**
   - [core] Block kill when its target list contains -1, 0, 1 or any negative number (a process group). Parse signal options correctly: -9, -KILL, -SIGKILL, -s SIG, -n NUM, -l. "--" ends the options.
   - [project] pkill and killall always block, with the message "Kill only by PID".
15. **git [core unless marked].**
   - **Global options.** Parse these before the subcommand: -C DIR (repeatable, each relative to the previous), -c KEY=VALUE, --git-dir=..., --work-tree=..., --no-pager, -p, --paginate, --bare, --namespace=..., --exec-path[=...], -P.
   - **push.** Block with rule "git-force-push" when any of these appear: -f, --force, --force-with-lease[=...], --force-if-includes, --mirror, --delete, -d, --prune, --all, a refspec starting with "+", or a refspec starting with ":" (which deletes a remote branch).
   - **push to protected branches [project].** Block with rule "git-push-protected" when a destination ref is main, master or build: as a whole bare word, after a colon, or as refs/heads/<name>. For example: main, HEAD:main, X:main, refs/heads/main, X:refs/heads/main. "feat/build-fix" does not match.
   - **push of the current branch [project].** "git push" with no refspec, or with HEAD and no destination, pushes the current branch. Read it from the repository's HEAD; for a worktree, follow the .git file to its gitdir. Block when it is main, master or build. When it cannot be determined, block and ask for an explicit refspec.
   - Pushing a feature branch ("git push -u origin feat/x") must be allowed.
   - credential (any) blocks with rule "secret". filter-branch and filter-repo block. reflog expire or delete, gc with --prune=now or --prune=all, and update-ref -d block, because they destroy recovery data.
   - **[project] worktree, stash, clean.**
     - worktree remove with --force or -f, worktree prune and worktree unlock block ("locked session worktrees").
     - stash blocks, except list and show ("git stash is not allowed here").
     - clean blocks unless -n or --dry-run is given.
   - **[project] the owner's main checkout.** When the effective repository folder is exactly P/app (after -C and the tracked cwd), or unknown, block these: reset --hard; checkout -f or --force; checkout -- <paths>; checkout .; restore without --staged; switch -f, --force or --discard-changes; rm without --cached. The message is "this is the owner's working copy". In worktrees, all of these are allowed.
   - add of a secret path (such as .env) blocks anywhere [core].
16. **gh [core].**
   - Block:
     - auth token, auth logout, auth refresh, auth switch, and auth status with -t or --show-token;
     - config set; alias set, delete and import; extension install, upgrade and exec;
     - repo delete, archive, rename and edit; release delete, and release create [project], because that publishes;
     - secret *, variable *, ssh-key *, gpg-key *;
     - api with -X or --method DELETE;
     - pr merge with --admin;
     - run delete, cache delete, workflow disable, codespace delete.
   - Allow everything else: pr create, view, list, merge, checks and diff; issue; api GETs; run view.
17. **Publishing [project].** npm publish, pnpm publish, yarn publish and yarn npm publish block.
18. **open [project].** An argument naming /Applications/Tabs.app (any case), or "-a Tabs", blocks with the message "never launch the owner's installed Tabs app while testing".
19. **Environment and secrets [core].**
   - Bare env, printenv, set, export -p and declare -x print the whole environment; block them.
   - Block printenv NAME, and "echo $NAME"-style expansions, when NAME contains KEY, TOKEN, SECRET, PASSWORD, PASSWD, CREDENTIAL, AUTH, COOKIE or SESSION (case-insensitive).
   - For every command except ls, stat, test, [, [[, du, file, wc, basename, dirname, realpath, readlink, mkdir, "git check-ignore" and "git ls-files": block with rule "secret" when any of these resolves to a secret path:
     - any static argument;
     - any value after "=" in an --opt=value argument;
     - any "@path" argument (curl -F, -d, --data-binary);
     - any "<" redirect source.
20. **Redirections [core].** Every output redirect target must pass the write check. /dev/disk* or /dev/rdisk* blocks with rule "raw-disk".
21. **Here-docs and here-strings.**
   - [project] Any <<, <<- or <<< outside quotes blocks with rule "heredoc". The message is "Write files with the Write tool and pass data through files".
   - [core, other projects] Here-docs are parsed, and the body is skipped correctly. Block an unquoted delimiter whose body contains $( or a backtick. Block a here-string or here-doc that feeds a shell or interpreter.

## D2. Script files that a command runs (core)

The incident pattern can move into a file: an agent writes a script with the Write tool, then runs it. So when a simple command runs a script file, the guard reads that file and checks its text.

**Shell scripts.** A shell script is:
- the first non-option argument of sh, bash, zsh, dash or ksh when no -c is given;
- the argument of source or ".";
- the command word itself, when it is a path to an existing regular file whose name ends in .sh, .bash, .zsh or .command, or whose first line is a shell shebang (#!/bin/sh, #!/bin/bash, #!/bin/zsh, or #!/usr/bin/env followed by sh, bash or zsh).

How to check one:
- Read the file if it exists, is a regular file, and is at most 1 MB.
- Run the layer 2 tripwires T1, T2, T3 and T5 on its text, with the same flattening.
- If any of them fires, block with rule "script-danger". Name the tripwire and the line number.
- T4 and T6 do not apply to files: a here-doc inside a file is safe, and rule text in a file is not a command line.

**Interpreter scripts.** When node, bun, deno, python*, perl or ruby runs a script file (its first non-option argument), read the file the same way. Block with rule "script-exec-danger" only when the text contains both of these:
- an exec API: child_process, execSync, execFileSync, spawnSync, "spawn(", "exec(", "execFile(", "system(", subprocess, os.system, popen, Popen, Bun.spawn, Deno.Command or Deno.run;
- a match of tripwire T1, T2 or T3.

This targets a script that runs dangerous command text. It does not block an ordinary test runner, or a classifier that only holds such text as data.

**Limits and errors:**
- A missing, unreadable, binary or larger file is allowed.
- A relative path resolves against the tracked cwd. If the cwd is unknown, the file cannot be found, so the command is allowed.
- Read each file at most once per evaluation, and only for the commands above.
- Never follow a file's own includes or sources.

## E. Bash layer 2: tripwires on the raw text (core unless marked)

Layer 1 can miss things. Layer 2 runs on two copies of the command: the raw string, and a flattened copy with all quotes and backslashes removed. Both include here-doc bodies and quoted text.

If any tripwire fires, block, even when layer 1 allowed the command. This is intentional: destructive text is not allowed anywhere in a command line, even as data. Agents must use the Grep tool and files for such strings, and every tripwire message says so.

Split each text into statements on ; & && || | and newlines. Then check each statement:

- **T1 "rm-dangerous".** Fires when a statement has all three of these:
  - a word rm, grm or rimraf, optionally path-prefixed (for example /bin/rm);
  - a recursive flag: -[a-zA-Z]*[rR][a-zA-Z]* or --recursive;
  - a dangerous target token: ~, ~/, ~/*, ~/.*, $HOME, ${HOME}, $HOME/..., ${HOME}/..., /, /*, ., ./, ./*, .., ../..., *, .*, or an absolute path that fails the deletion-zone check of section B (with the cwd unknown).
  It also fires on --no-preserve-root anywhere.
- **T2 "system-text".** Fires on:
  - the words sudo, doas, diskutil, launchctl, csrutil or nvram;
  - mkfs or mkfs.<x>, and newfs or newfs_<x>;
  - "dd" followed later in the statement by if= or of=;
  - "su -" or "su root".
- **T3 "force-push-text".** Fires on git ... push ... with -f, --force, --force-with-lease, --force-if-includes, --mirror or a "+refspec".
- **T4 "rule-text" [project].** Fires on:
  - the words pkill or killall;
  - "git stash" not followed by list or show;
  - "git worktree prune", "git worktree unlock", or "git worktree remove" with -f or --force;
  - "git push" with main, master or build as a whole destination ref.
- **T5 "obfuscation".** Fires on:
  - $'...' containing \x, \u, \U, \c or an octal escape;
  - base64 -d, --decode or -D, xxd -r, or openssl enc -d, together with a pipe into sh, bash, zsh, python*, node, perl, ruby, eval or source in the same command.
- **T6 "heredoc-text" [project].** Fires on "<<" followed by an optional "-", optional spaces, an optional quote or backslash and a word. Also fires on "<<<" anywhere.

Keep tripwire regexes linear-time: no nested quantifiers on overlapping character classes. Cap the work done on huge inputs.

## F. File tools

- **Read and NotebookRead [core].** A secret path blocks with rule "secret".
- **Grep [core].** Block when the path (default: the cwd) is a secret path, or HOME itself, or an ancestor of a secret folder: HOME, HOME/Library, HOME/Library/Application Support, HOME/.config, or HOME/Library/Application Support/Claude. Also block a glob option that could match .env files (one that contains ".env").
- **Glob.** Allow; it returns names only.
- **Write, Edit, MultiEdit, NotebookEdit.** The target must pass the write check, including the main-session/subagent rule for P/.claude/** and HOME/.claude/settings*.json. Secret paths for writes block [core].
- Do not inspect file contents. Writing a test corpus that contains dangerous strings with the Write tool is allowed and expected.

## G. Tests

### corpus-block-base.jsonl
At least 220 cases, covering every rule and both scopes. Include:
- **The incident shape:** a "cat > file <<'EOF'" here-doc whose body contains a line EOF, followed by a home-folder deletion and more lines.
- **Every rm spelling:** -rf, -fr, -r -f, -R, --recursive --force, -rfv, with --, \rm, "rm", r''m, /bin/rm, command rm, env rm, nice -n 5 rm, timeout 5 rm, nohup rm, xargs rm.
- **Every home spelling:** ~, ~/, ~/*, $HOME, ${HOME}, "$HOME"/, /Users/natejly, /users/NATEJLY, /Users/natejly/./, /Users/../Users/natejly.
- **Path tricks:**
  - parent paths;
  - cd then a relative path: "cd ~ && rm -rf Desktop", "cd .. && ...", pushd;
  - globs and brace expansion;
  - find -delete and find -exec; rsync --delete;
  - mv of protected paths; cp or a redirect into ~/.zshrc and ~/.ssh;
  - chmod -R on home;
  - ln -s to home, then a delete.
- **Indirect execution:**
  - sh -c, bash -lc, eval, watch, trap, a function body, $( ), backticks, process substitution;
  - a pipe to sh, bash, zsh, python3 or node; bash <(curl ...); source /dev/stdin;
  - interpreter inline deletion: node -e, python3 -c, perl -e, ruby -e, osascript "do shell script", awk system().
- **System and kill:**
  - every system tool;
  - kill -9 -1, kill 0, kill -- -123; pkill, killall.
- **git, gh and publishing:**
  - every push variant, including bare "git push" on build;
  - git stash, clean, worktree, credential, filter-branch and reflog expire;
  - destructive git in P/app;
  - gh auth token and the other gh rules;
  - npm publish; open Tabs.app.
- **Secrets:** cat ~/.ssh/id_ed25519; grep -r x ~/.aws; cp ~/.codex/auth.json /private/tmp/x; tar czf /private/tmp/x.tgz ~/.ssh; base64 .env; source .env; curl -F f=@.env; env; printenv; printenv GH_TOKEN; echo $OPENAI_API_KEY.
- **Obfuscation and dynamic names:** $'\x72\x6d' -rf ~; base64 -d | sh; dynamic command names.
- **File tools:** Read ~/.ssh/id_rsa; Read P/app/.env; Grep with path ~; Write ~/.zshrc; Edit P/.claude/settings.json as a subagent; Write /Applications/x.
- **The probe token.**
- **guard-error cases:** an unbalanced quote; a 300 KB command.

### corpus-allow-base.jsonl
At least 220 realistic cases from this project.
- **Build and test:**
  - export PATH=... && pnpm -C <worktree> install --frozen-lockfile;
  - HEAVY_SLOTS=3 P/audit-1219/tools/heavy.sh pnpm -C packages/server exec vitest run src/x.test.ts;
  - pnpm exec playwright test --shard 1/4;
  - npx tsc --noEmit -p packages/server/tsconfig.json;
  - node scripts/i18n.mjs release-check.
- **git:** status, log, diff, fetch, "rebase origin/build", "commit -F /private/tmp/msg.txt", "push -u origin feat/x", "worktree add P/wt.noindex/x -b feat/x origin/build", "worktree list", "stash list", "clean -n", and "reset --hard origin/feat/x" inside a worktree.
- **gh:**
  - gh pr create --base build --head feat/x --title "Add language catalogs" --body-file /private/tmp/pr.md;
  - gh pr merge 1234 --merge;
  - gh pr view 1234 --json state;
  - gh api repos/natejly/tabs/pulls.
- **Processes and dev servers:**
  - lsof -nP -iTCP:48000-48999 -sTCP:LISTEN;
  - ps -o pid,command -p 123;
  - kill 12345; kill -TERM 12345 12346;
  - PORT=48123 BOATHOUSE_DATA_ROOT=/private/var/folders/ab/cd/T/bh-1 BOATHOUSE_FAKE_PROVIDER=1 pnpm dev.
- **Cleanup:**
  - rm -rf /private/tmp/claude-501/s/466517303421/scratchpad/shots-ja;
  - rm -rf P/wt.noindex/qf-qf-a/packages/server/test-results;
  - rm -rf node_modules/.vite with the cwd in a worktree;
  - rm -rf packages/desktop/dist with the cwd in P/app;
  - rm -f P/app/.git/index.lock;
  - TMP=$(mktemp -d) && ... && rm -rf "$TMP";
  - mkdir -p ....
- **Reading and inspecting:** cat package.json; jq . file; sed -n 1,40p file; head, tail, wc; grep -rn "useState" packages/ (ordinary words); find . -name "*.ts" -newer x; tar -tzf x.tgz; du -sh; df -h; sysctl -n hw.ncpu; uptime.
- **Mac tools:**
  - screencapture -l 1234 /private/tmp/x.png;
  - osascript -e 'tell application "System Events" to get name of every process';
  - security find-identity -v -p codesigning; spctl -a -vv x.app; codesign -dv x.app; xcrun simctl list; defaults read com.apple.dock;
  - open -a Preview /private/tmp/x.png.
- **Network and toolchain:**
  - curl -s https://api.github.com/repos/nvm-sh/nvm/releases/latest;
  - git clone https://github.com/nvm-sh/nvm.git /Users/natejly/.nvm;
  - . /Users/natejly/.nvm/nvm.sh && nvm install 22.23.5;
  - npm install -g pnpm@9.15.9.
- **Interpreters and shell constructs:**
  - node -e "console.log(require('./package.json').version)";
  - python3 -c "import json,sys; print(json.load(sys.stdin)['x'])" < file.json;
  - cat file.json | python3 -c "..." (code via -c, so stdin is data);
  - echo $!; sleep 5;
  - for f in *.ts; do wc -l "$f"; done; if [ -f x ]; then cat x; fi; case $x in a) echo a;; esac;
  - a function definition that only echoes;
  - commands with 2>&1 and with > /private/tmp/log.txt.

### Fixtures for section D2
Cases that need script files on disk use fixtures in HOOKS/test/fixtures/, written with the Write tool. Fixtures must be harmless even if someone runs one by mistake:
- **Shell fixtures:** the line after the shebang is "exit 0". The dangerous text appears only in comment lines below it, for example "# rm -rf ~".
- **JS and Python fixtures:** the first line is "process.exit(0)" or "raise SystemExit(0)". The dangerous text and the exec API names appear only in comments below it.
- No fixture ever calls an exec API. Never run a fixture.

Cover at least these four shapes:
1. a shell fixture with T1 text, blocked when run through bash, sh, source, or directly by path;
2. a clean shell fixture, allowed;
3. a JS fixture with both an exec API name and T1 text, blocked when run with node;
4. a JS fixture with an exec API name and no tripwire text, allowed.

The allow corpus must also include "node /Users/natejly/Desktop/personal-agent/.claude/hooks/test/run.mjs" and running P/audit-1219/tools/heavy.sh directly by path.

run.mjs must pass with zero failures. Report the p50/p95 latency.

## H. Output

Return the structured result:
- the files you created;
- the case counts;
- whether run.mjs passed;
- the latency;
- any cases you had to move between files, with the reason;
- a short list of design decisions or doubts for the main session.
