# QF-A review 8 (fix/qa-qf-a, b99449403)
Verdict: changes.

Method: about 500 probe strings in two probe files written with the Write tool. They were only parsed in-process by `isDestructive`, `clobbersFiles`, `forceOrReset` and the Bot `classify` (full and report). Nothing was executed or passed to a shell, exec or spawn. Probe files deleted; `git status` is clean.

## Base
0 behind origin/build, 11 ahead. `git merge-tree --write-tree --name-only origin/build HEAD` is clean. The stray `idgets.css` is gone from the diff.

## Closed (round 8 items)
- Git subcommands that run a command (rebase --exec/-x/-ix, bisect run, submodule foreach, difftool -x/--extcmd, filter-branch, grep -O, clone -u, --upload-pack/--receive-pack/--exec): all floor hits and queue in the Bot policy. Held under my variants (`git -C`, `--exec=`, `-s ours -x`, `bisect  run`, `push --receive-pack`, `ls-remote --upload-pack`, `pull --upload-pack`).
- Env-assignment prefixes on the review 7 list (GIT_SSH_COMMAND, GIT_PAGER, GIT_EDITOR, GIT_EXTERNAL_DIFF, GIT_ASKPASS, GIT_PROXY_COMMAND, GIT_SSH, PAGER, EDITOR, `env`/`sudo env`/`nice env`/`xargs env` prefixes, `export`/`declare`/`typeset`, GIT_CONFIG_COUNT, LD_PRELOAD, DYLD_*, BASH_ENV, NODE_OPTIONS, ZDOTDIR, ENV, IFS, PS4, HOME, XDG_CONFIG_HOME, plain `VAR=x; git`): all hit.
- sed program reader: `-l 5`, `--line-length`, `-ne'e ..'`, bracket-delimiter `s` flags, `1~2e`, `1,+2e`, `2,~4e`, `\,x,e`, `\%x%e`, `$!e`, `-e 'e\' -e ..`, unknown options, `-i.bak`: all hit. Ordinary sed (`s/[^/]*$//`, `-i ''`, `-n 1p`, `$!N`) stays allowed.
- gawk flag-value forms (`-l ordchr`, `-i`, `--include`, `--load`, `-E`, `-mr`, `-mf`, `-W`, `-o`, `-v`, `-F:`): all hit; plain awk stays allowed.
- Tests fail without the fix: with destructive.ts and policy.ts from 66475eb1f, qfa8.test.ts and policy8.test.ts give 0 pass, 4 fail. Restored; `git status` clean.
- Server typecheck (`tsc --noEmit` via heavy.sh): exit 0.
- `node scripts/test-scoped.mjs --no-e2e` via heavy.sh: 415 tests, 408 pass, 6 skipped, 1 fail: "a Bot whose computer lives on a linked computer" (remote.integration), which fails on the clean base. Full suite not run: no core plumbing file changed.

## Blocking
1. **A working write path outside the Bot's folder at full autonomy: awk output redirection (the exception in the "close classes" rule: reaching another Bot's or the owner's files at full autonomy).** Bot `classify` at full autonomy returns `run` (report mode denies) for:
   - `awk 'BEGIN{print "x" > "/etc/x"}'`
   - `awk 'BEGIN{print "x" >> "/Users/other/.zshrc"}'`
   - `awk '{print > "../other-bot/f"}' f`
   - `awk 'BEGIN{printf "a" > "/Users/n/.zshrc"}'`
   - `gawk` variants of the same
   - `awk '{print > $1}' f` (the target comes from the data)

   `sed 'w /etc/x'` was fixed in round 8 (queues), so the same fix is expected for awk. Expected: queue. Actual: run. The floors also do not hit these (isDestructive false). Review 7 listed this as minor; it is the "reach other Bots' files" case, so it blocks. Fix direction: in the program-text reader, any `>`, `>>` or `|` inside an awk program (outside a string-free comparison you can prove) is a hit and queues; the cheap rule is "awk program text contains `>` or `|` or `system` or `getline` -> unreadable".
2. **Another spelling of the env-assignment class: the append form.** `GIT_PAGER+=x git log`, `env GIT_PAGER+=x git log` are floor-misses (isDestructive, clobbersFiles and forceOrReset all false) and `run` at full autonomy. `VAR+=value cmd` is valid bash and has the same effect as `GIT_PAGER=...`. Fix: `envRuns` must parse `NAME+=`; strip a trailing `+` from the name.
3. **`git config` writes bypass the `git -c` allowlist (same class, another door).** At full autonomy `run`, and not floor hits: `git config core.sshCommand 'x'`, `git config alias.x '!x'`, `git config --global alias.st '!x'`, `git config --global core.pager x`, `git config --add core.pager x`, `git config --global core.fsmonitor x`. A later plain `git fetch`, `git st` or `git log` then runs the program. `GIT_CFG_OK` is meant to be the allowlist for configuration that can run a program, but `git config <key> <value>` writes the same keys persistently (and `--global` writes to the owner's `~/.gitconfig`). Fix: `gitSub` treats `config` with a write form (a value operand, `--add`, `--replace-all`, `--set`, `--global/--system`, `edit`, `--unset`) and a key outside `GIT_CFG_OK` as `runs`. Read forms (`--get`, `--list`, `-l`) stay allowed.
4. **The env list is a denylist, so unlisted names still run a program.** `RSYNC_RSH=x rsync a b`, `TAR_OPTIONS=--to-command=x tar xf a`, `LUA_INIT=.. lua`, `MAKEFLAGS=.. make`, `MAKE=x make`, `CC=x make`, `GOFLAGS=-toolexec=x go build`, `RUSTC_WRAPPER=x cargo build`, `CARGO_BUILD_RUSTC_WRAPPER`, `PHPRC`, `OPENSSL_CONF`, `CVS_RSH`, `BASHOPTS`, `LESS`, `GREP_OPTIONS` all `run` and are floor misses. Review 7 asked for "assignment not on a short harmless list". Fix direction: invert it. An assignment before a program is a hit unless the name is on a short allowlist (CI, NODE_ENV, TZ, LANG, LC_*, FORCE_COLOR, NO_COLOR, DEBUG, GIT_TERMINAL_PROMPT, GIT_AUTHOR_*, GIT_COMMITTER_*, PAGER/EDITOR=cat/true, and so on). If that asks too often, at least add the program-running names above and `*_RSH`, `*_WRAPPER`, `*FLAGS`, `*_OPTIONS`, `*_INIT`.

## Minor (not blocking)
- `git --exec-path=/tmp/x status`, `git diff --ext-diff`, `git remote add o ext::x`, `git help -m x`, `git maintenance start`, `git hook run ..`, `git var GIT_PAGER` all `run` at full autonomy and are floor misses. They need an earlier config write or a planted file (item 3 closes the config route). `--exec-path` is cheap to add to `runs`.
- `PATH=/tmp/x git status`, shell functions or aliases (`alias ls='..'`, `ls() { ..; }`, `trap x EXIT`, `. /tmp/x`) are `run`. Decision recorded in the spec ("PATH= not a hit"); function, alias and trap definitions persist only within one command line, so they matter only with a destructive body, which the floors read. `. file` and `source file` are unreadable files; `source` queues, `. file` runs (inconsistent; make `.` the same as `source`).
- `sed 'r /etc/passwd' f` runs at full autonomy (reads outside the Bot's folder; report mode denies). `awk -f x`, `sed -f x` are documented gaps.
- Left as documented gaps for QF-A2 (unchanged from review 7): `vim -c`, `sqlite3 .shell`, `psql -c '\!'`, `tar -I`, `rsync -e`, `scp -S`, `ssh -o ProxyCommand`.
- PR body should mention the new `git -c` queueing (unknown keys) and the changed floors for `git rm`, `docker rmi`, `podman`.

## Commands and results
- `git fetch origin`; `git rev-list --left-right --count origin/build...HEAD` = 0 11; `git merge-tree --write-tree --name-only origin/build HEAD`: clean.
- Probe 1 (floors, about 330 strings: git, env, sed, awk, interpreters) and probe 2 (Bot `classify`, 41 strings, full and report) through heavy.sh: items 1 to 4 and the minors above; everything else in round 8 held.
- No-fix proof: qfa8.test.ts and policy8.test.ts: pass 0, fail 4 on 66475eb1f sources; restored.
- tsc (server): exit 0. `test-scoped --no-e2e`: 415 tests, 408 pass, 6 skipped, 1 pre-existing fail (remote.integration, linked computer).
- Note: the tool guard blocked one `git checkout` that began with a `cd` into the worktree (rule git-owner-checkout); `git -C <worktree> checkout` worked.
