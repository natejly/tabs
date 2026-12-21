QF-A2: command safety, follow-up classes

## Summary

- Builds on QF-A (PR #1767, already merged into build). Server package only: `destructive.ts` (the floors), `plugins/botcomputer/policy.ts` (the Bot policy) and the tables they share. Spec: `audit-1219/qa/fix-QF-A2.md`.
- One fail-closed rule per class, read by both the floors (`isDestructive`, `clobbersFiles`) and the Bot policy (`classify`).
- **Programs run through options (A2-1a..g, A2-2).** New `progRisk` covers options that run another program or a script:
  - vim/nvim `-c`, `+cmd`, `-S`, `-s`, `-u`;
  - sqlite3, psql and mysql dot or backslash commands, `-f` and script from stdin;
  - tar `-I`, `-F`, `--to-command`, `--use-compress-program`, `--checkpoint-action`;
  - rsync `-e` and `--rsync-path`; scp and sftp `-S`, `-F`, `-o ProxyCommand`;
  - php `-R`, `-B`, `-E`, `-F`; make `-C`, `-f`, `--eval`, `SHELL=`;
  - `python -m` outside an allowlist; ruby `-r`; perl `-M`; `awk -f` and `sed -f`;
  - luajit and resty join the inline interpreters.
- **Runners judged by the program after them (A2-3).** New `runnerInner` covers npx, bunx, pnpx, uvx, `pnpm|yarn|npm|bun exec|dlx`, `uv|poetry|pipenv|pdm|hatch|rye run`, `bundle exec`, `direnv`, `mise`, `asdf`, `nix run`, `devbox`, `dotenv`, `doppler`, `op run`, `conda|mamba run` and the rest. Options that take a shell string (`npx -c`, `nix-shell --run`) and `open --args` ask.
- **Variables in write positions (A2-4).** New `writeVars`: a redirect target or a write operand (tee, touch, mkdir, rm, chmod, cp, mv, install, ln, rsync, `dd of=`, `sed -i`) that holds a variable, substitution, glob or brace list asks. Reads stay allowed. Covers `>|`, `>>|`, `>&` and `<>` redirects, a dynamic `cd` or `pushd`, and a variable `git -C`, `--git-dir` or `--work-tree` before a git file-write option.
- **Environment and builtins (A2-5b..e).**
  - The safe-suffix rule no longer covers DOCKER_, CONTAINER_, KUBE*, GH_, GITHUB_, GITLAB_, SSH_ and `*PROXY` names.
  - New `builtinSetRuns`: `printf -v`, `read`, `mapfile`, `getopts`, `let`, `for NAME in` and `${V:=x}` on program-like names (GIT_PAGER, PATH, EDITOR) ask.
  - An env value built by `$(...)` is a hit at the floors; a quoted `]` in a subscript is read correctly.
- **Clobbers and git (A2-6).**
  - `install` is a clobber (except `-d`); `chmod` or `chown -R` on an absolute path outside the tmp areas is a clobber.
  - sed `r` and `R` count; `. file` asks like `source` in the Bot policy.
  - Dashed git binaries (`git-upload-pack`, ...) read as `git <sub>`; `upload-pack` and `upload-archive` always run a program.
  - Git file-write options (`--output`, `archive -o`, `format-patch -o`, `bundle create`, `fast-export --export-marks`, `checkout-index --prefix`, `credential-store --file`) to an absolute, `..`, `~` or variable target are hits at the floors.
  - `git push --prune` and abbreviated force, delete and mirror options are caught; `-c safe.directory=*` is gone from the git config allowlist.
- Not changed, on purpose: A2-6g (`--ext-diff` and `--textconv` only run what config already names), A2-6h (awk over-ask accepted); A2-6i and A2-5a were already closed and got regression tests.

## What the owner will notice

New approval cards for commands that used to run silently (the class can only be closed by asking):

- vim or nvim with `-c`, `+cmd`, `-S`, `-s`, `-u`.
- sqlite3, psql or mysql fed a script (`< x.sql`, a pipe, `-f`, `.read`) or given a dot, backslash or shell command.
- tar, rsync, scp or sftp with a program option.
- `make -f`, `make -C`, `make SHELL=`; `awk -f`, `sed -f`.
- `python -m <module not on the list>` (the list: pytest, unittest, venv, pip, ensurepip, json.tool, compileall, py_compile, black, ruff, mypy, flake8, isort, build, coverage). This is the likeliest to be noticed; the list can grow without changing the rule.
- `ruby -r`, `perl -M`, `php -R`; `npx -c`; `open --args`.
- A variable, glob or substitution in a write position (`echo hi > "$TMPDIR/x"`, `rm $X`, `cp a $D`).
- `chmod -R` on an absolute path other than under /tmp.

Plain `make`, `make test`, `pnpm test`, `npx tsc`, `pnpm exec tsc`, `python3 -m pytest` and `git diff` still run without a card.

## Tests

- New: `src/qfa2.corpus.ts` (shared corpus, data only), `src/qfa2.test.ts` (floors) and `src/plugins/botcomputer/policy2.test.ts` (Bot policy at full, workspace and report). Changed: `qfa8.test.ts` (`awk -f prog.awk` moved from plain to hit, by the spec decision).
- Review 4: `qfa2`, `policy2`, `qfa6` to `qfa10` and `botcomputer.test` gave 64 tests, 63 pass, 1 skipped, 0 fail. The added tests fail without the round 4 fix (14 pass, 3 fail against round 3's `destructive.ts`).
- `pnpm -C packages/server exec tsc --noEmit`: exit 0.
- `pnpm test:scoped --no-e2e`: 443 tests, 436 pass, 6 skipped, 1 fail. The failure is `remote.integration.test.ts` "a Bot whose computer lives on a linked computer"; it also fails without this branch and is unrelated.

## Review

- Reviews `audit-1219/qa/reviews/QF-A2-1.md` to `QF-A2-4.md`. Rounds 1 to 3 asked for changes: the `>|`, `>>|`, `>&` and `<>` redirects and git file-write options with a variable target; a dynamic `cd` before a git write; a variable `git -C`. Round 4 passed with no blocking items.
- The passing verdict is review 4 at cdd551533. The branch head `origin/fix/qa-qf-a2` is cdd551533, so it equals the reviewed head.

## Notes

- Why `runnerInner` and not the `WRAPPERS` table: `WRAPPERS` and `peel` are also read by the Claude Code plugin rules, where adding npx and friends would change their behaviour. A separate table read only by the floors and the Bot policy gives the same judgement without touching Claude Code.
- Minor items left (review 1 and 4): `make -e`, `nix run nixpkgs#hello`, `python3 -m pip install --user`, A2-6h; the `writeVars` doc comment sits above `gitDirDyn` instead of `writeVars`. The full server suite is not run on this branch; the merge batch does it.
- The main session tests this head merged on build and lands it as a merge commit pinned to the reviewed head.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
