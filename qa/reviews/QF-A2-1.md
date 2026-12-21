# QF-A2 review 1 (fix/qa-qf-a2, 9a3d86340)
Verdict: changes.

## Base
- Branch is stacked on fix/qa-qf-a (398b27ed1, same as origin/fix/qa-qf-a). `git merge-tree --write-tree origin/build HEAD` is clean (tree 5f940dc9d). Not stale.

## Closed (held under about 300 probe strings through isDestructive, clobbersFiles and classify at full and workspace)
- A2-1a..g (vim, sqlite3/psql, tar, rsync/scp/sftp, awk/sed -f, lua/php, make -C/-f incl. `-sC`, `-kf`, `--dir=`, `--makef=`): all asked.
- A2-2 python -m (abbreviation-free names, `pip.__main__`, `-m  x`, quoted module): asked; allowlisted modules run.
- A2-3 runners: `npx/pnpm exec/uv run/...` followed by a shell or destructive inline code ask; everyday `npx tsc`, `pnpm test` run.
- A2-4 for plain variable targets in `>`, `>>`, `&>`, `2>>`, tee, cp, mv, touch, mkdir, rm, xargs, `cd $X; touch`.
- A2-5b/c/d/e (DOCKER_/GH_ hosts, printf -v/read/let/mapfile of PAGER/PATH etc, command substitution values, quoted subscript), A2-6a/b/c/d/e, push abbreviations, safe.directory: all asked.
- Everyday list (`pnpm test`, `make`, `vim f`, `tar -czf`, `rsync -av`, `sqlite3 db "select 1"`) still runs.
- Added tests: policy2 and qfa2 pass (my run: 60 of 60 across qfa2, policy2, qfa6 to qfa10, wrappers). The fixer's failure proof (policy2 1,3,4,5 fail and qfa2 fails to load at parent) was not re-run by me; the new exports are absent at the parent so the qfa2 claim is evident.

## Blocking
1. **A2-4 hole: the `>|`, `>>|` and `>&` redirect forms with a variable target run with no card at the Bot policy.** `writeVars` and the policy redirect reader miss them. Probes (classify at full and workspace, every one returns `run`):
   - `cat a >| $F`, `cat a >|$F`, `cat a >>| $F`, `cat a 1>| $F`
   - `OUT_NAME=/Users/o/f; cat a >| $OUT_NAME` (a write to an absolute path outside the Bot's home, via a safe-named variable)
   - `OUT_NAME=/Users/o/f; cat a >& $OUT_NAME`
   The floors hit most of these (D and C), but `>&` is only a clobber hit, so the floor `isDestructive` misses it. Expected: ask or deny, like `cat a > $F` (queue) and `cat a >&$F` (queue). Actual: run. This is a working path to writing the owner's files at full autonomy, which the package brief makes blocking. Fix direction: read `>|`, `>>|`, `>&` (with a following word) and `<>` as write redirects in both `writeVars` and the policy's redirect scan; add all spellings to the corpus (`<>` also opens a file read/write, add it as a hit).
2. **A2-6f: the git file-write options with a variable target run at the Bot policy, and the literal-variable path is not checked.** Probes at full and workspace return `run`: `git diff --output="$X"`, `OUT_NAME=/Users/o/f; git diff --output=$OUT_NAME`, `git bundle create $B HEAD`. The spec says the floors treat a variable as a hit and "reuses A2-4's write-position rule". The floors hit (D) but the policy never asks, so the Bot can write any file through a variable. The literal `--output=/Users/o/f` is denied correctly, so only the variable form is open. Fix direction: in the policy, apply `writeVars` (dyn means ask, literals get the path check) to the option values that `gitWritesOutside` reads.

## Minor
- `make -e` (environment overrides makefile variables including SHELL) runs. Low risk, noted in the handoff as left out.
- `nix run nixpkgs#hello` runs with no card (the spec lists `nix run` as a runner whose inner program is judged; here the inner is a flake ref, so it is judged unknown and allowed). `pipx run sh -c x` is a bare `--` at the floors but the policy queues it, which is fine.
- `python3 -m pip install --user x` runs (pip is allowlisted by the spec; installs to the user site).
- A2-6h left unchanged by decision.

## Commands and results
- `git fetch origin`; merge-tree clean (above).
- `npx tsx --test --test-timeout=120000 src/qfa2.test.ts src/plugins/botcomputer/policy2.test.ts src/qfa6..10.test.ts src/wrappers.test.ts` (heavy.sh): 60 tests, 60 pass, log scratchpad/rv/t1.log. (scratchpad = /private/tmp/claude-501/s/466517303421/scratchpad)
- Probe file `src/plugins/botcomputer/zprobe.test.ts` run twice (rv/p1.log, rv/p2.log, outputs rv/probe.out); deleted afterward; `git status` is clean.
- `pnpm test:scoped --no-e2e` (heavy.sh): 443 tests, 436 pass, 6 skipped, 1 fail = `remote.integration.test.ts` "a Bot whose computer lives on a linked computer" (rv/scoped.log). I did not re-run it at the parent; the fixer reports the same failure there (remote-parent.log). This matches that claim but is unverified by me.
- Typecheck `pnpm -C packages/server exec tsc --noEmit`: started in the background (rv/tsc.log) but was still waiting for a heavy.sh slot (pressure level 2) when I finished. Not verified by me: with the two blocking items above this does not change the verdict, but the next review must run it.
