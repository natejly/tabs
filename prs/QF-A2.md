# QF-A2: command safety, follow-up classes

Stacked on QF-A (fix/qa-qf-a, base 398b27ed1). Server package only: `destructive.ts` (floors), `plugins/botcomputer/policy.ts` (Bot policy), plus the tables they share. Spec: audit-1219/qa/fix-QF-A2.md. Handoff: audit-1219/handoff/QF-A2.md.

## What changed and why

One fail-closed rule per class, read by both the floors (`isDestructive`, `clobbersFiles`) and the Bot policy (`classify`). Finding ids are the spec's.

- **A2-1a..g, A2-2** `progRisk` (new, exported): options that run another program or a script. vim/nvim `-c`, `+cmd`, `-S`, `-s`, `-u`, `--cmd`; sqlite3/psql/mysql dot and backslash commands, `-f`, script from stdin; tar `-I`, `-F`, `--to-command`, `--use-compress-program`, `--checkpoint-action` and friends (abbreviations count); rsync `-e`, `--rsh`, `--rsync-path`; scp/sftp `-S`, `-F`, `-D`, `-o ProxyCommand` and the like; php `-R -B -E -F --run`; make `-C -f --file --directory --eval`, `SHELL=`; `python -m` outside the allowlist; ruby `-r -I`; perl `-M -m -I`. `awk -f` and `sed -f` are hits (shared reader). luajit and resty join the inline interpreters; `os.execute`, `shell_exec`, `passthru`, `proc_open`, `pcntl_exec` join the code scan.
- **A2-3** `runnerInner` (new, exported): runners judged by the program after them (npx, bunx, pnpx, uvx, `pnpm|yarn|npm|bun exec|dlx`, `uv|poetry|pipenv|pdm|hatch|rye run`, `bundle exec`, `direnv exec`, `mise exec`, `asdf|rbenv|pyenv|nodenv|volta|nvm exec`, `pipx run`, `nix run`, `devbox run`, `dotenv`, `doppler|op run`, `aws-vault exec`, `conda|mamba run`). Every reading of an unknown option is tried (a value is never mistaken for the program). Options that take a shell string (`npx -c`, `nix-shell --run`, `doppler run --command`) and `open --args` ask.
- **A2-4** `writeVars` (new, exported): a write position (redirect target, every operand of tee/touch/mkdir/rm/chmod..., destination of cp/mv/install/ln/rsync, `dd of=`, `sed -i` files, anything a writer does after `cd` to a non-literal, xargs with a writer) that holds a variable, substitution, glob or brace list is a hit. Sources and reads stay allowed. A variable set to a literal on the same line is read as that literal and path-checked by the policy.
- **A2-5b** `ENV_SAFE` suffix rule no longer covers DOCKER_, CONTAINER_, KUBE*, GH_, GITHUB_, GITLAB_, SSH_ and `*PROXY` names.
- **A2-5c** `builtinSetRuns` (new, exported): `printf -v`, `read`, `mapfile`/`readarray`, `getopts`, `let`, `for NAME in`, `${V:=x}` on a name that is a program or its options (GIT_PAGER, PATH, EDITOR, ...). Ordinary names (`line`, `i`, `REPLY`) are allowed.
- **A2-5d** `unwrap`: an env value built by `$(...)` or backticks is a hit at the floors (parse drops the substitution, so the value used to look empty).
- **A2-5e** `ASSIGN`, `envRuns` and the policy's `word()` read a quoted `]` in a subscript.
- **A2-6a** `install` is a clobber (except `-d`). **A2-6b** `chmod`/`chown -R` on an absolute path outside the tmp areas. **A2-6d** sed `r` and `R`. **A2-6e** dashed git binaries (`git-merge-index`, `git-upload-pack`, ...) read as `git <sub>`; `upload-pack` and `upload-archive` always run a program. **A2-6f** (floors only) git writes to an absolute, `..`, `~` or variable target (`--output`, `archive -o`, `format-patch -o`, `bundle create`, `fast-export --export-marks`, `checkout-index --prefix`, `credential-store --file`). **A2-6c** (policy) `. file` asks like `source`.
- Smaller items from reviews 10 and 11: `git push --prune` and abbreviated force/delete/mirror options (floors and policy); `-c safe.directory=*` removed from the git config allowlist (it lets git run the config and hooks of a repository owned by someone else; nothing in the repo used it).
- The policy's `segments` kept no backslash inside double quotes only when it escapes `"`, `\`, `$` or a backtick (psql `"\! ls"` was read as `! ls`).

Not changed: A2-6g (`--ext-diff`, `--textconv` only run what config already names; tested as plain), A2-6h (awk over-ask, accepted), A2-6i (gawk `@` was already a hit; regression tests added), A2-5a (already closed; regression tests added).

## Decision: why `runnerInner` and not the WRAPPERS table
The spec said "add to the WRAPPERS table in peel". WRAPPERS and `peel` are also read by the Claude Code plugin rules (`PLAIN_WRAPPERS`, `OPAQUE`), where adding npx and friends would change their behaviour. A separate table read only by the floors and the Bot policy gives the same judgement without touching Claude Code.

## New cards the owner may notice (full list; the class can only be closed by asking)
- vim/nvim with `-c`, `+cmd`, `-S`, `-s`, `-u`.
- sqlite3, psql, mysql fed a script (`< x.sql`, a pipe, `-f`, `.read`) or given a dot/backslash/shell command.
- tar, rsync, scp, sftp with a program option.
- `make -f`, `make -C`, `make SHELL=`.
- `awk -f`, `sed -f`.
- `python -m <module not on the list>` (the list: pytest, unittest, venv, pip, ensurepip, json.tool, compileall, py_compile, black, ruff, mypy, flake8, isort, build, coverage). Likeliest to be noticed; the list can grow without changing the rule.
- `ruby -r`, `perl -M`, `php -R`.
- A wrapper whose next program asks; `npx -c`; `open --args`.
- A variable, glob or substitution in a write position (`echo hi > "$TMPDIR/x"`, `rm $X`, `cp a $D`).
- `read GIT_PAGER`-style builtins on program-like names; `. file`.
- `chmod -R` on an absolute path other than under /tmp.
Plain `make`, `make test`, `pnpm test`, `npx tsc`, `pnpm exec tsc`, `python3 -m pytest`, `git diff` still run without a card.

## Tests
New: `src/qfa2.corpus.ts` (shared corpus), `src/qfa2.test.ts` (floors), `src/plugins/botcomputer/policy2.test.ts` (Bot policy at full, workspace and report). Changed: `qfa8.test.ts` (`awk -f prog.awk` moved from plain to hit, by the spec decision). Commands and the failure proof are in the spec's Round 1 and Round 2 sections and the handoff note.

Round 2: `>|`, `>>|`, `>& word` and `<>` redirects and git file-write options (`--output`, `-o`, `bundle create`) with a variable target now ask; a safe-named variable holding an outside path is denied like the literal.

Round 3: a dynamic `cd`/`pushd` (or a command substitution) before a git file-write command (`git diff --output=`, `archive -o`, `bundle create`, `format-patch -o`) now asks, as it does for `touch` and redirects.

Round 4: a variable `git -C`, `--git-dir` or `--work-tree` before a git file-write option (`git -C $D diff --output=b`, `bundle create`, `archive -o`) now asks, like `cd $D; ...`. `git -C $D status` and `git -C sub diff --output=b` still run.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
