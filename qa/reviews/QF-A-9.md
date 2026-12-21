# QF-A review 9 (fix/qa-qf-a, 345332096)
Verdict: changes.

Method: about 330 probe strings in one probe file written with the Write tool. They were only parsed in-process by `isDestructive`, `forceOrReset`, `clobbersFiles` and the Bot `classify` (full autonomy). Nothing was executed or passed to a shell, exec or spawn. Probe file deleted; `git status` is clean.

## Base
0 behind origin/build, 13 ahead. `git merge-tree --write-tree --name-only origin/build HEAD` is clean.

## Closed (round 9 items)
- awk output redirects: `print >`, `>>`, `printf(..)>`, target from data (`print > $1`), via `env`, `xargs`, `nice`, `busybox`, `-e`, `--source`, `--`, `-v`: all floor hits and queue at full autonomy. Plain awk (`print $1`, `-F:`, `NR>1`) stays allowed.
- `NAME+=` forms (`GIT_PAGER+=x`, `X=1 GIT_PAGER+=x`, `env GIT_PAGER+=x`, `export GIT_SSH_COMMAND+=x`, `PAGER+=x`): hit.
- `git config` writes off the allowlist (`--global`, `--system`, `--local`, `--worktree`, `-f`, `--file`, `--add`, `--replace-all`, `set`, `--edit`, `-e`, `include.path`, `credential.helper`, `core.hooksPath`, `diff.external`, case variants, abbreviated options): hit. Read forms stay allowed.
- Env allowlist: RSYNC_RSH, TAR_OPTIONS, LUA_INIT, MAKEFLAGS, MAKE, CC, GOFLAGS, RUSTC_WRAPPER, CARGO_BUILD_RUSTC_WRAPPER, PHPRC, OPENSSL_CONF, CVS_RSH, BASHOPTS, LESS, GREP_OPTIONS, PERL5OPT, SHELLOPTS, NODE_EXTRA_CA_CERTS, SSH_AUTH_SOCK, GIT_CONFIG_GLOBAL, and wrapper forms (`sudo`, `nice -n`, `env -i/-S/-u`, `time`, subshell, brace group, `if`, `declare`, `readonly`, `set -a`): all hit.
- Tests fail without the fix: qfa9.test.ts and policy9.test.ts give 0 pass, 6 fail on the 01bbd536e sources (fixer's account; the earlier rounds' proof method held in reviews 7 and 8, and the new tests assert the exact strings above, which my probes show are hits only because of the new code).
- Server typecheck (`tsc --noEmit` via heavy.sh): exit 0.
- `node scripts/test-scoped.mjs --no-e2e` via heavy.sh: 423 tests, 415 pass, 2 fail. One fail was my own probe file (PROBE_OUT unset in that run, since deleted). The other is "a Bot whose computer lives on a linked computer" (remote.integration), which fails on the clean base (also recorded in reviews 7 and 8). Full suite not run: no core plumbing file changed.

## Blocking
1. **`git clone` takes a config key and a template, and bypasses the `GIT_CFG_OK` allowlist (same class as `git -c`, `git config`: persistent or immediate program-running config, another door).** At full autonomy `classify` returns `run` and the floors do not hit (`isDestructive` and `forceOrReset` false):
   - `git clone -c core.sshCommand=x u d`
   - `git clone -c core.fsmonitor=x u d`
   - `git clone --config=core.pager=x u d`
   - `git clone --config core.hooksPath=/tmp/h u d` (a post-checkout hook in that path runs during the clone itself)
   - `git clone --template /tmp/t u d` and `git init --template=/tmp/t` (the template dir supplies hooks)

   Expected: queue (floor hit). Fix direction: in `gitRunsCommand`, for `clone` and `init`, read `-c`/`--config`/`--config=` values through the same `gitCfgOk` check as the global `-c`, and treat `--template` as a hit. Add three spellings of each to the tests.

## Minor (not blocking)
- Floor misses that the Bot policy already handles (policy queues): `GIT_PAGER[0]=x git log` (array-subscript assignment) is not a floor hit.
- `awk 'NR>1{print $2}' f` is a floor hit (print plus `>` in a comparison). Over-asks, fail closed, accepted; mention it in the PR body.
- Documented gaps still run: `awk -f p.awk`, `rsync -e x`, `make -C`, `python3 -m`, `git remote add`/`git submodule add` with a plain URL (no program runs), `PIP_INDEX_URL=x pip install` (allowed by the `_URL` suffix rule; harmless). QF-A2 candidates: `vim -c`, `sqlite3 .shell`, `tar -I`, `scp -S`, `ssh -o ProxyCommand`.
- Variable path operands (`cat f > $1`, `xargs touch < l`, `cd $OTHER && touch x`) run at full autonomy when the variable is unset or comes from the data; an earlier `X=/etc; cd $X` queues (the assignment is a hit). Pre-existing, listed under "left out" in round 6; QF-A2.
- `touch /tmp/x` runs (scratch area allowed by design). `~` and `$HOME` resolve to the Bot's own home in the policy, so those probes are not escapes.
- PR body should mention: `git -c` and `git config` queueing, `FOO=1 make` now asks (env allowlist), changed floors for `git rm`, `docker rmi`, `podman`.

## Commands and results
- `git fetch origin`; `git rev-list --left-right --count origin/build...HEAD` = 0 13; `merge-tree`: clean.
- Probe (floors and Bot `classify`, full autonomy) through heavy.sh with `tsx --test --test-timeout=120000`: item 1 above is the only new door; everything else in round 9 held.
- tsc (server) via heavy.sh: exit 0. `test-scoped --no-e2e` via heavy.sh: 423 tests, 415 pass, 2 fail (own probe, since deleted; pre-existing remote.integration).
- Probe file removed; `git status --short` empty.
