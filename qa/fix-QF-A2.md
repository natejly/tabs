# QF-A2: Command safety, follow-up classes

Branch fix/qa-qf-a2, worktree P/wt.noindex/qf-qf-a2, stacked on fix/qa-qf-a (base 398b27ed1, QF-A round 11). Server package only: `packages/server/src/destructive.ts` (floors: `isDestructive`, `clobbersFiles`, `forceOrReset` in feel.ts) and `packages/server/src/plugins/botcomputer/policy.ts` (Bot policy, `classify`).

Inputs: "Left out" in fix-QF-A.md, reviews QF-A-6 to QF-A-11 and QF-A-main10, and PACKAGES-R1.md section QF-A2.

## Scope and method

Same rule as QF-A: close classes, not spellings. Each class below gets one fail-closed rule, applied in both destructive.ts and policy.ts, and at least three spellings in the tests, all fed straight to the classifier functions. Test strings live only in test files written with Write. Nothing is executed.

Status was settled by a probe (a throwaway test run against `isDestructive`, `clobbersFiles`, `forceOrReset` and `classify` at full, workspace and report; about 200 strings; file deleted, worktree clean). Result notation below: D = destructive floor, C = clobber floor, F = force floor; `full=run` means the Bot runs it with no card.

Everyday commands stay allowed (checked in the probe: `pnpm test`, `npx tsc --noEmit`, `python3 -m pytest`, `make`, `git diff`, `git status`, `node x.js`).

## Findings

All are "confirmed" (the gap exists on this base) unless marked. Ids are `A2-<class>-<n>`.

| id | status | where | fix plan |
|---|---|---|---|
| A2-1a | confirmed | vim, vi, view, ex, nvim: `-c`, `+cmd`, `-S`, `-s`, `--cmd`, `-u`: probe `vim -c "!sh" f` is `---`, full=run | New table `PROG_OPTS` in destructive.ts, read by `check` and by policy.ts (same shape as `gitSub().runs`). These options are a hit. Plain `vim f` is not. |
| A2-1b | confirmed | sqlite3 dot commands `.shell`, `.system`, `.read`, `.import \|prog`, `.output \|prog`, `.once \|prog`; psql `\!`, `-f`; mysql `-e '\! ..'`, `system`; all `---`, run | Hit when any operand text contains those commands. A SQL client fed from stdin or a file (`< x.sql`, `-f`, `.read`) is a hit (script from data, same rule as an interpreter fed from stdin). `sqlite3 db 'select 1'` stays allowed. |
| A2-1c | confirmed | tar: `-I`, `--use-compress-program`, `-F`, `--info-script`, `--new-volume-script`, `--to-command`, `--checkpoint-action=exec`, `--rsh-command`, `--rmt-command`: `-I prog` and `-F s` are `---`; `--use-compress-program`, `--checkpoint-action` and `--to-command` are D at the floors but the Bot policy still says full=run | Table entry; policy must read it too (the policy does not read the floor today). `tar -czf`, `tar xf` stay allowed. Abbreviated long options count (unique prefix, 3+ letters, as `longOpt` does for git). |
| A2-1d | confirmed | rsync `-e`, `--rsh`, `--rsync-path`; scp and sftp `-S`, `-o ProxyCommand`, `-o LocalCommand`, `-o KnownHostsCommand`, `-F`; ssh already asks (opaque runner) | rsync, scp, sftp join the table. Policy already queues them in workspace and full only because the host is remote; the floors miss them (`---`). Fix both. `rsync -av a b` stays allowed. |
| A2-1e | confirmed | `awk -f`, `gawk -f`, `sed -f`, `--file=`: script file is not read, `---`, run | The script file comes from data, so it is a hit (decision below). Inline awk and sed are unchanged. |
| A2-1f | confirmed | `luajit -e`, `resty -e`, `lua -e 'os.execute(..)'`, `php -R/-B/-E/--run/-r`: run | Add luajit, resty to `INLINE`; extend `DELETES` with `os.execute`, `io.popen`, `shell_exec`, `passthru`, `proc_open`, `pcntl_exec`, backtick; php `-R -B -E --run -F` are hits regardless of text (they take code or a file). |
| A2-1g | confirmed | `make -C dir`, `make -f mk`, `make --file`, `--directory`, `--makefile`: run | Hit. Plain `make` and `make test` stay allowed (the Makefile in the working folder is project code, the same trust as `pnpm test`). |
| A2-2 | confirmed | module runners: `python3 -m http.server`, `-m x`, `-mx`; `ruby -r`, `perl -M`, `-I`, `node -r` (D at floors, policy queues) | Rule: `python -m MOD` is allowed only for an allowlist (`pytest`, `unittest`, `venv`, `pip`, `ensurepip`, `json.tool`, `compileall`, `py_compile`, `black`, `ruff`, `mypy`, `flake8`, `isort`, `build`, `coverage`); any other module, a missing module, or `-m` with a variable asks. `ruby -r`/`-I`, `perl -M`/`-m`/`-I`, `python -c`/`-` already read as inline code are hits. |
| A2-3 | confirmed | wrappers: `uv run`, `poetry run`, `npx`, `pnpm exec`, `bundle exec`, `direnv exec`, `mise exec/x`, `open --args`, `pipx run`, `nix run`, `nix-shell --run`, `asdf/rbenv/nvm/volta exec`, `devbox run`, `dotenv`, `doppler run`, `op run`, `aws-vault exec`: all `---`, run | Add the wrappers to the `WRAPPERS` table in `peel`, so the program after them is judged as if it stood alone (`npx node -e '..rm..'`, `uv run sh -c ..` ask; `npx tsc`, `pnpm exec tsc` run). Options that take a shell string (`npx -c`, `--call`, `nix-shell --run`, `direnv exec` of a shell) make the wrapper `unsure`. Project script runners stay allowed and are not wrappers: `pnpm test`, `pnpm run x`, `npm run x`, `yarn x`, `make`, `cargo run`, `go run`. Reason: these run code the project already holds; asking would put a card on every build. Recorded in the PR body. |
| A2-4 | confirmed | variable path operands: `cat f > $1`, `cat f > "$X"`, `tee $F`, `cp a $D`, `mv a $D`, `touch $F`, `echo hi >> $F`, `xargs touch < l`, `cd $OTHER && touch x`, `cd "$X"; touch y`, `rm $X`, `rm -- $x`. Floors: `rm`, `tee`, `cp`, `mv` are C only; `touch`, `>>`, `xargs touch`, `cd $X; touch` are `---`. Policy: all run | One rule: in a write position (redirect target, destination operand of cp, mv, install, ln, tee, touch, mkdir, chmod, chown, truncate, rm and the other `G_PROGS` writers, or the target of `cd` followed by a writer in the same line) a word that holds a variable, command substitution, brace or glob is a hit, unless the same line first assigns that variable a plain literal that passes the path check (then the policy checks the literal). `xargs` with a writer program and operands from stdin or a file is a hit. Reads (`cat < $F`) stay allowed. `rm $OPTS x` (options from a variable) is already D and C at the floors; the policy must ask too (it runs today). |
| A2-5a | already closed (probe) | `env X=/etc/p cat`, `env X=<path> cat`, `PATH=/tmp/x ls`, `env PATH=..`, `export PATH=..`, `HOME=/etc cat`, `GIT_DIR=`: D C F and queue or deny | Any assignment whose name is not on the safe list is already a hit (round 8 and 9). Keep as a regression test. The policy path check of the value is not needed: the assignment itself queues. |
| A2-5b | confirmed | `DOCKER_HOST=ssh://x docker ps`, `DOCKER_HOST=tcp://x ..`, `GH_HOST=x gh pr list`: floors `---`; policy deny or run | `ENV_SAFE` suffix rule (`_HOST`, `_URL`) gets a negative lookahead for `DOCKER_`, `CONTAINER_`, `KUBE`, `GH_`, `GITHUB_`, `SSH_`, `*_PROXY`: they re-point a tool at another daemon or host and send credentials. `HOST`, `PORT`, `DATABASE_URL`-style names stay safe. |
| A2-5c | confirmed (review 10) | variables set by a builtin, then used: `printf -v GIT_PAGER %s x`, `read GIT_PAGER <<< x`, `: ${GIT_PAGER:=x}`, `let GIT_PAGER=1`, `mapfile`, `getopts`, `declare -n`, `printf -v PATH` | One rule: a builtin that sets a variable (`printf -v`, `read`, `mapfile`/`readarray`, `getopts`, `let`, `${V:=..}`, `declare -n`) whose target name `envRuns` or the PATH rule would hit as an assignment is a hit. `read line` and `printf -v i` for ordinary names stay allowed. `declare -n`, `eval X=1` and `typeset -x` are already D C F. |
| A2-5d | confirmed (review 10, floors only) | `GIT_PAGER=$(echo x) git log` and the backtick form: not floor hits, policy queues | `envRuns` also treats a value that holds a substitution as unreadable, so a hit. |
| A2-5e | confirmed (review 10) | `GIT_PAGER["]"]=x`: `ASSIGN` subscript `[^\]]*` | `ASSIGN` takes a quoted subscript. Tested only through the parser, no shell. |
| A2-6a | confirmed | `install a /x/f` (policy queues for the path only; `clobbersFiles` says `---`) | `install` is a clobber like `cp` and `mv` in `clobbersFiles` (destination exists or is not a plain new path). |
| A2-6b | confirmed | `chmod -R 777 /Users/o`, `chown -R x /Users/o`: floors `---`; policy queues. `chmod -R 755 ~` is D at floors and `~` is the Bot's own home, so the policy run is correct | Floors: `chmod -R` and `chown -R` on an absolute path under `/Users`, `/home` or `/` is a hit; `~` and relative paths unchanged. |
| A2-6c | confirmed | `. file` runs at full autonomy; `source file` queues; `. ./x.sh` is denied | `.` is read as `source` in both files. Both ask when the file is not inside the Bot's folder. |
| A2-6d | confirmed | `sed 'r /etc/passwd' f`, `sed -n '1r f' x`, `sed 'R f' x` run (reads any file into the output; `w` is already a hit) | `r`, `R` commands in a sed script are a hit (the sed reader already finds the command letters), same as `e`, `w`, `W`. |
| A2-6e | confirmed | `git-merge-index sh -a` and the dashed forms `git-upload-pack`, `git-receive-pack`, `git-shell` run | `gitSub` and the policy read `git-<sub>` like `git <sub>`. |
| A2-6f | decision: floors only | git file-writing options (`diff/log/show --output=`, `archive -o`, `format-patch -o`, `bundle create`, `config -f`, `fast-export --export-marks`, `checkout-index --prefix`, `credential-store --file`) | The Bot policy already denies a write outside the Bot's home and allows the `/tmp` scratch area by design (review 10). Floors: a hit when the target is absolute outside the working folder, a `..` path or a variable (reuses A2-4's write-position rule). Relative targets stay allowed. |
| A2-6g | refuted as harmless | `git diff --ext-diff`, `--textconv` | They only run a program that the config already names. Writing that config (`git config`, `-c diff.*.textconv`) is already a hit (round 10 table, `GIT_CFG_OK`). Test keeps three spellings as plain. |
| A2-6h | confirmed (cheap) | review 9 minor: `awk 'NR>1{print $2}'` over-asks | Accepted by the review. Not changed. PR body note only. |
| A2-6i | refuted | review 8 minor gawk indirect call `@x(..)` | `AWK_BAD` already holds `@`; probe in test as a regression. |

`git instaweb`, `daemon`, `ext::` and `fd::` remotes, `send-email --to-cmd` and `config -f` are already floor hits (probe: D-F, queue).

## Decisions made here

- Script files from data (`awk -f`, `sed -f`, `make -f`, `sqlite3 .read`, `psql -f`) ask. Reading the file would only help when the path is inside the Bot's own folder, and the Bot can write that file in the same line. Where a class can only be closed by asking, the PR body lists it: vim and nvim with `-c`, `+`, `-S`; sqlite3, psql and mysql fed a script or dot command; tar, rsync, scp and sftp with a program option; `make -f` and `-C`; `awk -f` and `sed -f`; any `python -m` module not on the list; a wrapper whose next program asks; a variable path in a write position.
- `make` with no `-f` or `-C` stays allowed. `PATH=` assignments stay as round 8 left them (already a hit through the unknown-name rule, as the probe shows).
- Project script runners (`pnpm test`, `npm run`, `cargo run`, `go run`) are not wrappers, to keep everyday work card-free.
- Fail closed on abbreviations of long options (3+ letters) in the new table, as round 10 did for git.

## Tests planned

New files, written with Write, strings as data only: `src/qfa2.corpus.ts`, `src/qfa2.test.ts` (floors), `src/plugins/botcomputer/policy2.test.ts` (Bot policy at full, workspace, report). One corpus per class: hits (3+ spellings each) and plain (stays allowed: the everyday list above). Each assertion goes through `isDestructive`, `clobbersFiles`, `forceOrReset` and `classify`. Policy cases check `notEqual(v, 'run')`.

Failure proof: commit, `git checkout <parent> -- destructive.ts policy.ts feel.ts`, run the three test files (all hit tests must fail), then `git checkout HEAD --` the same files and confirm `git status`.

Run (from `packages/server`, with the Node PATH line, through heavy.sh, HEAVY_SLOTS=3): `npx tsx --test --test-timeout=120000 src/qfa2.test.ts src/plugins/botcomputer/policy2.test.ts`, plus the QF-A files `src/qfa6.test.ts` to `qfa10.test.ts`, `src/wrappers.test.ts`, `src/plugins/botcomputer/policy*.test.ts` as regression. Then the server typecheck (`pnpm -C packages/server exec tsc --noEmit`) and `pnpm test:scoped --no-e2e`. destructive.ts is a safety file but not on the shared plumbing list, so no full suite.

## Risks

- More cards for the owner: the list under Decisions. `make -C`, `python -m` outside the list and variable write targets are the likeliest to be noticed. The allowlist can grow without changing the rule.
- A wrapper added to `peel` that is parsed wrongly could hide the program behind it: every wrapper entry needs a "next word is a destructive program" test.
- Variable write positions: scripts such as `for f in *; do cp $f dest/; done` have a variable source, not a destination, and must stay allowed (test it). Destinations like `"$TMPDIR/x"` ask, which is the fail-closed choice.
- Floors and policy drifting apart: both must read the same tables (`PROG_OPTS`, `WRAPPERS`, `ASSIGN`). Policy test and floor test share one corpus.

## Owner calls

None. (Product direction is covered by DECISIONS.md and the QF-A rule; the new cards are listed for the PR body.)

## Round 1 (fix agent, branch fix/qa-qf-a2, commit 9a3d86340 on 398b27ed1)

All table rows were implemented except as noted below. Files: `packages/server/src/destructive.ts`, `packages/server/src/plugins/botcomputer/policy.ts`; tests `src/qfa2.corpus.ts`, `src/qfa2.test.ts`, `src/plugins/botcomputer/policy2.test.ts`; `src/qfa8.test.ts` changed (`awk -f prog.awk f` moved from plain to hit, as the spec's decision on script files says).

How each class was closed (shared by floors and policy):
- A2-1a..g and A2-2: `progRisk(name, args, fed)` in destructive.ts, called by `check`, `clobber` and the policy loop. awk/sed `-f` through `Prog.file` in `inlineCodeDeletes`. luajit and resty in `INLINE`; `DELETES` gained shell_exec, passthru, proc_open, pcntl_exec.
- A2-3: new table `RUNNERS` + `runnerInner` (not the WRAPPERS table, see decision 1). Called by `check`, `clobber` and the policy loop (each reading judged with `classify` again).
- A2-4: `writeVars(cmd)`; `isDestructive` and `clobbersFiles` OR it in; shell `-c` and `eval` text now go through `isDestructive` so a script string is covered; the policy calls it once per command and path-checks the literals it returns; the policy's WRAPPERS branch asks for xargs with a writer program.
- A2-5b: negative lookahead in `ENV_SAFE`. A2-5c: `builtinSetRuns` (floors and policy). A2-5d: `unwrap` checks `argv.dyn` with an env assignment off the safe list. A2-5e: `ASSIGN`, `envRuns`, policy `word()` take the lazy subscript.
- A2-6a: `clobber` treats `install` (not `-d`) as a clobber. A2-6b: `chmod`/`chown -R` on an absolute path not under /tmp or /var/folders. A2-6c: policy `.` head asks. A2-6d: `sedScan` returns 1 for `r`/`R`; policy `sedWrites` too. A2-6e: `unwrap` and the policy rewrite `git-<sub>` to `git <sub>`; `upload-pack` and `upload-archive` joined GIT_ALWAYS_RUNS. A2-6f: `gitWritesOutside` in `git()` (floors only). A2-6g, A2-6i, A2-5a: regression tests only. A2-6h: not changed.
- Notes item 12: `git push --prune` and abbreviated force/delete/mirror/prune options (floors in `git()`, `gitForceOrReset`, and the policy push rule); `safe.directory` removed from `GIT_CFG_OK`.
- Found while testing: the policy's `segments` dropped the backslash in `"\!"` inside double quotes (psql `"\! ls"` read as `! ls`); now only `" \ $ \`` are unescaped.

Tests and proof (log dir /private/tmp/claude-501/s/466517303421/scratchpad/qfa2/):
- New: `qfa2.test.ts` (floors: every class through `isDestructive` and `clobbersFiles`, floor-only classes, plain list, regressions, builtins, wrappers, progRisk, writeVars), `policy2.test.ts` (every hit not `run` at full, workspace and report; plain list `run` at full; literal variable, runners, dashed git, `.`).
- Failure proof (commit 9a3d86340, `git checkout 398b27ed1 -- destructive.ts policy.ts`, log proof.log): policy2 tests 1, 3, 4, 5 fail (test 2, the plain list, passes as it should); qfa2.test.ts fails to load because the new exports do not exist. Restored with `git checkout HEAD --`; tree clean.
- Regression (t3.log): qfa2, policy2, qfa6 to qfa10, wrappers, policy6 to policy10, botcomputer.test.ts: 99 tests, 98 pass, 1 skipped (existing), 0 fail.
- Typecheck `pnpm -C packages/server exec tsc --noEmit`: exit 0. `pnpm test:scoped --no-e2e`: 443 tests, 436 pass, 6 skipped, 1 fail: `remote.integration.test.ts` (times out waiting for a file on the linked host), which fails identically with destructive.ts and policy.ts at the parent 398b27ed1 (remote-parent.log), so it is pre-existing and not from this round.

Decisions:
1. The runners are a separate table (`RUNNERS`), not WRAPPERS: `peel` and `PLAIN_WRAPPERS` are also read by the Claude Code plugin rules, and adding npx and friends there would change that plugin. Same judgement, no side effects.
2. Unknown runner options: both readings are tried (an option may or may not take a value); a reading that skipped a word as a value only counts when what follows looks like a program name, so `npx -y prettier --check .` is not judged on `.`.
3. `make` variable overrides: only SHELL, .SHELLFLAGS, MAKE, MAKEFLAGS, MAKEFILES, GNUMAKEFLAGS are hits (`make CC=x` and `make V=1` stay allowed).
4. `source` and `.` are not floor hits (as before); only the Bot policy asks, so `source .venv/bin/activate` stays card-free for Claude Code.
5. Floors for A2-6f treat any absolute path as outside the working folder, including /tmp (they do not know the folder); the Bot policy still allows /tmp.
6. `safe.directory` removed from the git `-c` allowlist (it lets git run the config and hooks of someone else's repository).
7. A standalone assignment to a name that is not on the env safe list is already a floor and policy hit (the allowlist rule), so a variable "set to a literal on the line" is only read as a literal for safe names (for example `OUT_NAME=out; cp b $OUT_NAME`).

Left out: `make` variable overrides other than the list above; tar/psql forms of the Bot policy that run at workspace autonomy only through the network rule (unchanged); `A2-6h`.

## Round 2 (fix/qa-qf-a2, 47747700f)
Fixes review 1's two blocking items, all in `destructive.ts` (`writeVars`, `outTargets`, new export `gitWriteTargets`):
- A2-4 hole: `>|` and `>>|` (parse read the `|` as a pipe, so the target was lost) are normalised to `>` and `>>` before parsing in `writeVars`; `>& word` is a write target unless the word is an fd (`>& 2`, `>&-`); `<>` is a write redirect. The policy's own redirect scan already read these, and `checkPaths(wv.lits)` path-checks a safe-named variable holding an outside path.
- A2-6f: `writeVars` applies its dynamic/literal rule to the values `gitWritesOutside` reads (now `gitWriteTargets`): `--output=$X`, `-o $X`, `bundle create $B`; a literal variable is path-checked by the policy.
Tests: corpus gets 12 spellings (A2-4 class, so floors, policy full/workspace/report); policy2 literal-variable test gains outside-home asks and everyday runs. Proof: at 9a3d86340's destructive.ts, 3 of 17 fail (policy 1 and 3, floors 6); with the fix 99 of 99 targeted/regression run (98 pass, 1 skipped). Typecheck exit 0; scoped 436 pass, 1 pre-existing unrelated fail (remote.integration). Minor items from review 1 left as is (make -e, nix run, pip --user, A2-6h).

## Round 3 (fix/qa-qf-a2, 6f141c737)
Fixes review 2's blocking item (A2-4 x A2-6f): in `writeVars` the git branch `continue`d before the `cdDyn || a.dyn` check, so `cd $D; git diff --output=b` ran with no card. The git branch now sets `dyn` when a dynamic cd (or a command substitution) precedes a git command with any write target (`gitWriteTargets` non-empty, literal or not); otherwise it keeps the round 2 per-target check. File: `packages/server/src/destructive.ts`.
Tests: six spellings added to the 'A2-4 variable write targets' corpus (`cd $D; git bundle create b HEAD`, `cd $D; git diff --output=b`, `cd $D; git archive -o b.tar HEAD`, `pushd $D; git archive -o b HEAD`, `cd $D; git format-patch -o out HEAD~1`, `cd $OLDPWD; git diff --output=b`), so floors and policy full/workspace/report read them; the same six asserted not `run` at full and workspace in the policy2 literal-variable test.
Proof: at 47747700f's destructive.ts, qfa2.test.ts + policy2.test.ts: 3 fail, 14 pass (proof3.log); with the fix 17 of 17 pass. Regression (qfa2, policy2, qfa6..10, wrappers, policy6..10, botcomputer.test): 99 tests, 98 pass, 1 skipped, 0 fail. Typecheck exit 0. `pnpm test:scoped --no-e2e`: 443, 436 pass, 6 skipped, 1 fail (remote.integration, pre-existing, unrelated). Logs in scratchpad/qfa2 (r3a, proof3, r3, tsc3, scoped3).
No decisions beyond the review's direction. Minor items from review 1 still left.

## Round 4 (review 3 blocking item: `git -C <variable>` with a relative write target)
Changed `packages/server/src/destructive.ts`: new `gitDirDyn(args, dynamic)` reads the leading git globals `-C`, `-C<dir>`, `--git-dir`, `--work-tree` (spaced and `=` forms); in `writeVars` the git branch sets `dyn` when `cdDyn || a.dyn || gitDirDyn(...)` and `gitWriteTargets` is non-empty. A variable set to a literal on the line is still read as that literal.
Tests: five spellings added to the 'A2-4 variable write targets' corpus (`git -C $D diff --output=b`, `git -C "$D" bundle create b HEAD`, `git -C $D archive -o b HEAD`, `git --git-dir=$D diff --output=b`, `git --work-tree $D diff --output=b`); same five asserted not `run` at full and workspace in policy2.test.ts, plus `git -C $D status` and `git -C sub diff --output=b` asserted `run`.
Proof: with 6f141c737's destructive.ts, qfa2+policy2: 3 fail, 14 pass (proof4.log); with the fix 17 of 17. Regression set (qfa2, policy2, qfa6..10, botcomputer.test): 64 tests, 63 pass, 1 skipped, 0 fail. tsc exit 0. test:scoped --no-e2e: 443, 436 pass, 6 skipped, 1 fail = remote.integration.test.ts linked-computer test (pre-existing). Logs: scratchpad/qfa2/r4*.log, proof4.log, tsc4.log, scoped4.log.
Left: review 1 minors (`make -e`, `nix run`, `pip install --user`, A2-6h).
