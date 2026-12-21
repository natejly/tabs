# QF-A review 10 (fix/qa-qf-a, 258781cf3)
Verdict: changes.

Method: about 190 probe strings in one probe file written with the Write tool, parsed in-process only by `isDestructive`, `forceOrReset` and the Bot `classify` (full autonomy). Nothing was executed or passed to a shell. Probe file deleted; `git status` is clean.

## Base
0 behind origin/build, 14 ahead. `git merge-tree --write-tree --name-only origin/build HEAD` is clean.

## Closed
- Review 9 blocking 1: `git clone`/`git init` with `-c`, `-ck=v`, `-vc`, `--config`, `--conf=`, `--con`, `--template`, `--tem=`, `--temp=`, `-u`, `-nu`, `--upl=`: floor hits, Bot queues.
- Git class, probed in spellings and wrappers (env, xargs, time, nice, sh -c, bash -lc, timeout, command, exec, sudo, find -exec, /usr/bin/git, quoted git, `-C`, `--no-pager`, `-P`): `rebase -x/--exec/-ix/-rx/--ex`, `pull --rebase --exec`, `bisect run`, `submodule foreach`, `difftool -x/--extc/--extcmd/-yx`, `grep -O/-Ox/--open=`, `send-email --sendmail-cmd/--to-c/--smtp-server /abs`, `ext::`/`EXT::`/`fd::` URLs on clone, remote add/set-url, pull, `--upload-pack`/`--receive-pack`/`--exec` and prefixes, `-c`/`--config-env` (both forms) with off-list keys, `--exec-path=`, instaweb, daemon, maintenance start, filter-branch, for-each-repo, svn, scalar, `git config` writes (`-f`, `--file`, `--file=`, `-f/path`, `--add`, `set`, `--rename-section`). All floor hits and Bot queues.
- Env subscript class: `NAME[0]=`, `NAME["0"]=`, `NAME[0]+=`, subscript with `$`, backtick, `$(..)`, in brace group, subshell, `if`, `export -n`, `typeset -x`, `declare -x`, `local`, `readonly`, `env -i`, `env --`, `command env`, `xargs env`, `sh -c`: floor hits, Bot queues. Harmless names (`CI[0]=1`) still run.
- Tests fail without the fix: with destructive.ts and policy.ts from 345332096, `qfa10.test.ts` and `policy10.test.ts` give 0 pass, 5 fail. Restored; `git status` clean.
- Server typecheck (`tsc --noEmit -p tsconfig.json` from packages/server, via heavy.sh): exit 0.
- `node scripts/test-scoped.mjs --no-e2e` via heavy.sh: 426 tests, 419 pass, 1 fail ("a Bot whose computer lives on a linked computer", remote.integration, fails on build too). No core plumbing file changed, so no full suite.

## Blocking
1. **`git merge-index <merge-program>` runs an arbitrary program and is not in the git class table.** The table claims all 173 commands were read from `git <cmd> -h`, but `merge-index` (usage `git merge-index [-o] [-q] <merge-program> (-a | [--] <file>...)`) is missing. The named program is run for every file with unmerged index entries.
   - Repro (data only): `git merge-index sh -a`, `git merge-index -o ./x -a`, `git merge-index -- ./x f`, `git -C d merge-index ./x -a`.
   - Expected: `isDestructive` and `forceOrReset` true, Bot queues. Actual: all four false at the floors; the Bot at full autonomy gives `run` for `git merge-index sh -a`.
   - Fix direction: add `merge-index` to `GIT_ALWAYS_RUNS` (or hit it whenever it has a program operand). Add three spellings to `qfa10.corpus.ts`. Then re-run the table against the installed `git help -a` list command by command, since one command was missed. Also check `merge-one-file`, `mergetool`, `quiltimport`, `fast-import`, `replay`, `history`, `repo`, `diff-pairs`, `last-modified` (new in 2.54) and write a verdict for each in the table.

## Minor and QF-A2 candidates (not blocking)
- Env values from substitution: `GIT_PAGER=$(echo x) git log` and the backtick form are not floor hits (the substitution is parsed as a nested command); the Bot policy queues them. Floor-only gap.
- Env set by builtins, not by assignment, then exported: `printf -v GIT_PAGER %s x; export GIT_PAGER; git log`, `read GIT_PAGER <<< x; export GIT_PAGER`, `: ${GIT_PAGER:=x}`, `let GIT_PAGER=1`. Not floor hits, and the Bot at full autonomy runs them. New class (variable set by a builtin); a program of the Bot's choosing then runs unvetted as the pager.
- Subscript containing `]` in quotes (`GIT_PAGER["]"]=x`, `GIT_PAGER[']']=x`) does not match `ASSIGN` (`[^\]]*`), so it is not a hit. I could not test in bash that it is a valid assignment (tool guard blocked the call). `GIT_PAGER[a b]=x` and `a[ $x ]=1` split into words in bash, so they are not real assignments.
- `DOCKER_HOST=ssh://x docker ps` is allowed by the `_HOST` suffix rule on the env safe list (re-points docker at another daemon). QF-A2.
- Options that write a file (`git diff/log/show --output=`, `archive -o`, `format-patch -o`, `bundle create`, `fast-export --export-marks`, `checkout-index --prefix`, `config -f`, `credential-store --file`): not floor hits, but the Bot policy denies every path outside the Bot's home, so no escape found. QF-A2 if the floors should cover them too.
- `git push --prune origin` is not a floor hit (the Bot queues it). Abbreviated force options (`--force-w`, `--force-i`, `-fu`, `+refspec`, `--mirror`, `-d`, `:ref`) are all hits.
- `-c safe.directory=*` is on the allowlist; it only matters with a repo that carries config the Bot cannot write without a hit. Noted.
- `git bundle unbundle ext::x` is not a hit; `bundle unbundle` takes a file, so no program runs (not a bug).
- Documented gaps from the notes still stand: awk -f, rsync -e, make -C, python3 -m, vim -c, sqlite3 .shell, tar -I, scp -S, ssh -o ProxyCommand, variable program names and path operands.
- PR body (prs/QF-A.md): not checked in this review; the main session's "For review 10" list of owner-visible changes must be in it.

## Commands and results
- `git fetch origin`; `git rev-list --left-right --count origin/build...HEAD` = 0 14; `merge-tree`: clean.
- Probe via heavy.sh with `tsx --test --test-timeout=120000`: results above (log under $TMPDIR/probe10.log).
- Failure proof: parent sources checked out, `qfa10.test.ts` + `policy10.test.ts`: 0 pass, 5 fail ($TMPDIR/proof10.log); restored, clean.
- tsc (server): exit 0. test-scoped --no-e2e: 426 tests, 419 pass, 1 fail (pre-existing, on build too).
