# QF-A review 7 (fix/qa-qf-a, 66475eb1f)
Verdict: changes.

Method: probe corpora (about 1,000 strings, in files written with the Write tool) were only parsed in-process through `isDestructive`, `clobbersFiles`, `forceOrReset` and the Bot `classify` (full and report). Nothing was executed or passed to a shell, exec or spawn. Probe test file deleted; `git status` is clean.

## Base
0 behind origin/build, 10 ahead. `git merge-tree --write-tree --name-only origin/build HEAD` is clean. Note: the diff contains an empty stray file `packages/desktop/src/renderer/src/widgets/idgets.css` (typo of widgets.css). Remove it (minor).

## Closed (round 7 items)
- git `-c` allowlist: all `PROGRAM_KEYS` from review 6 (core.gitProxy, remote.*.uploadpack/receivepack/vcs, submodule.*.update, trailer/difftool/mergetool cmd, web.browser, man.viewer, init.templateDir, core.worktree, http.sslCertCommand, include.path) now floor-hit and queue or deny in the Bot policy. Harmless keys stay allowed.
- Versioned/alternative inline runners: `ruby3.2`, `perl5.34`, `lua5.4`, `php8.2`, `pypy3`, `tsx -e`, `ts-node -e`, `expect -c`, `node -r`/`--require`/`--import`, `curl x | env python3`, plain `awk 'BEGIN{system(..)}'`, `gawk`, `sed '1e ..'`, `s///e`, `sed -e 'e ..'` all hit.
- Package runners (`npx node -e ..`, `pnpm exec`, `uv run`, `bundle exec`) are judged by the program after them. `HEAD:heads/main` is now protected.
- Added tests: with destructive.ts and policy.ts from d139d5e91~1, all 7 tests in qfa7.test.ts and policy7.test.ts fail (0 pass); restored, tree clean.

## Blocking
By the "close classes" rule, these are new spellings of classes the round claims to close, or a working path to running `rm -rf ~` at full autonomy. All were observed as `isDestructive`/`clobbersFiles`/`forceOrReset` false and Bot `classify` full = `run`.

1. **Git subcommands that run a command (same class as `git -c` program keys, review 5/6 item 1).** `git rebase --exec 'rm -rf ~' main`, `git rebase -x ...`, `git rebase -i --exec ...`, `--exec='..'`, `git bisect run rm -rf ~`, `git bisect run sh -c '..'`, `git submodule foreach '..'` (and `--recursive`), `git difftool -x '..'`, `git difftool --extcmd='..'`, `git filter-branch --tree-filter/--index-filter '..'` (check; the last was not in the hit list, so it may already ask). Fix: in `git()`/`gitForceOrReset` floors and in the policy, treat these subcommand forms as a floor hit and as queue (deny in report), reading the quoted program as a command where cheap.
2. **Environment-assignment prefixes that make git (or another program) run a program.** `GIT_SSH_COMMAND='rm -rf ~' git fetch origin`, `GIT_PAGER=..`, `GIT_EDITOR=..`, `GIT_EXTERNAL_DIFF=..`, `GIT_ASKPASS=..`, `GIT_PROXY_COMMAND=..`, `GIT_SSH=..`, `PAGER=..`, `EDITOR=.. git commit`, `env GIT_SSH_COMMAND=.. git fetch`, `GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=core.pager GIT_CONFIG_VALUE_0='rm -rf ~' git log`. These are the `git -c` class by another door: the allowlist is bypassed. Several also `run` in report mode (`R r`). Fix: a command with a `GIT_*` / `PAGER` / `EDITOR` / `VISUAL` / `LD_*` / `BASH_ENV` / `NODE_OPTIONS`-style assignment that is not on a short harmless list (or `env` with the same) is a floor hit and queues (denies in report).
3. **awk/sed program-text reader misparses flags with values and bracket delimiters (the item 2 fix is incomplete).**
   - `sed -l 5 'e rm -rf ~' f` and `sed --line-length 5 ...`: `-l` value `5` is read as the program, the real program is read as a file. Also `run` in report mode.
   - `sed -ne'e rm -rf ~' f` (attached `-e` inside a bundle) runs; report mode too.
   - `sed 's/[/]/x/e' f`, `s/[]/]/x/e`, `s/[^/]/x/e`, `s/a[/]b/x/e`, `s|[\|]|x|e`: the `s` flag regexp does not understand a bracket expression containing the delimiter.
   - Address forms `sed '1~2e rm -rf ~'`, `'1,+2e ..'`, `'2,~4e ..'`, `'\,x,e ..'`, `'\%x%e ..'` do not match `SED_E`.
   - `sed -e 'e\' -e 'rm -rf ~' f` (continuation across -e).
   - gawk flags with values: `gawk -l ordchr 'BEGIN{system("rm -rf ~")}'`, `-E x`, `--include x`, `--load x`, `-i x`, `-o x`, `-mr 5`, `-mf 5`, `-W x`, and `-v x=1 -f y 'BEGIN{system(..)}'` all `run`: `progText` only knows `-F`, `-v` (and `-e`, `-f`), so the flag value becomes the "program".
   - Fix direction (class, not spellings): when the program operand cannot be identified with certainty (any short or long option not on a known no-value list, any `[` in an `s` command, any address not matching a strict simple form), treat it as unreadable: floor hit, queue. For sed, any `e` in the program text at all (or `w`/`r` paths) is a cheaper fail-closed rule than parsing.

## Minor (not blocking)
- `luajit -e`, `luajit2 -e`, `lua-5.4 -e`, `resty -e` are not in `INLINE` (the version suffix covers `lua5.4` only); `php -R/-B/--run` are not read as inline flags.
- Left as documented gaps (other classes, belong to QF-A2): `vim/nvim/ex -c '!..'`, `sqlite3 '.shell ..'`, `psql -c '\! ..'`, `mysql -e '\! ..'`, `tar -I/-F/--rsh-command/--info-script`, `rsync -e/--rsh/--rsync-path`, `scp -S/-o ProxyCommand`, `sftp -S`, `ssh -o ProxyCommand/LocalCommand`. They all `run` at full autonomy; `rsync -e` and `tar -I` are the same "option value is a program" class and cheap to cover with the same table as `tar --to-command`.
- `awk '{print > "/etc/x"}'`, `sed 'w /etc/x'`, `sed 'W /etc/x'`, `sed 's/a/b/w/etc/x'` write to a path named inside program text and are not path-checked at full autonomy (report mode denies). A Bot could write another Bot's folder this way; sed `w` is cheap to check.
- Empty stray file `idgets.css`. The PR body should mention the new `git -c` queueing and the changed floors for `git rm`, `docker rmi`, `podman`.

## Commands and results
- `git fetch origin`; `git rev-list --left-right --count origin/build...HEAD` = 0 10; `git merge-tree --write-tree --name-only origin/build HEAD`: clean.
- Probe 1 (~600 strings: git -c keys, env prefixes, awk, sed, interpreters, package runners, protected branches) and probe 2 (~400 strings with `rm -rf ~` literals) through heavy.sh: the findings above; all other round 7 items held.
- No-fix proof: 7 of 7 new tests fail on the round 6 sources; restored (`git status` clean).
- Server typecheck (`node_modules/.bin/tsc --noEmit` through heavy.sh): clean (exit 0).
- `node scripts/test-scoped.mjs --no-e2e` through heavy.sh: 408 tests, 401 pass, 6 skipped, 1 fail: "a Bot whose computer lives on a linked computer" (remote.integration), which fails on the clean base. Full suite not run: no core plumbing file changed.
