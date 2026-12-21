# QF-A2 review 2 (fix/qa-qf-a2, 47747700f)
Verdict: changes.

## Base
- 25 commits behind origin/build, but `git merge-tree --write-tree --name-only origin/build HEAD` is clean (tree f3209f65c). Stacked on QF-A (398b27ed1). Not blocking.

## Closed (round 1 blocking items, about 110 probe strings through classify at full and workspace, plus isDestructive and clobbersFiles)
- Review 1 item 1: `cat a >| $F`, `>|$F`, `>>| $F`, `1>| $F`, `2>| $F`, `&>| $F`, `>& $F`, `>&$F`, `<> $F`, `<>$F`, `3<> $F`, quoted and `${F}` and `$(...)` targets, the `OUT_NAME=/Users/o/f; ... >| / >>| / >& / <> $OUT_NAME` forms, in `sh -c`, `eval`, after `&&` and after a pipe: all non-run. Literal `>| /Users/o/f`, `>& /Users/o/f` ask. Everyday forms still run: `>| out`, `>& out`, `2>&1`, `>&2`, `>& 2`, `2>& 1`, `>&-`, `>& -`, `>/dev/null`, `>| /dev/null`, `<> /dev/null`, `|| true`.
- Review 1 item 2: `git diff/log/show --output(=| )$X` (and `--out=` abbreviation), `archive -o$X`, `format-patch -o $X`, `bundle create $B` (also with `-C .`, `--no-pager`, `-c`, quoted), `fast-export --export-marks=$X`, `checkout-index --prefix=$X`, `credential-store --file`, `range-diff --output`, in `sh -c`, `env`, `command`, `xargs`, `F=$X;` forms: all non-run. `OUT_NAME=/Users/o/f; git diff --output=$OUT_NAME` (and bundle, archive, format-patch, fast-export) ask; `OUT_NAME=out; git diff --output=$OUT_NAME` and literal relative targets run.
- Typecheck `pnpm -C packages/server exec tsc --noEmit`: exit 0 (my run, rv2/tsc.log).
- `pnpm test:scoped --no-e2e`: 444 tests, 437 pass, 6 skipped, 1 fail = remote.integration.test.ts "a Bot whose computer lives on a linked computer" (rv2/scoped.log). I did not re-run it at the parent; the fixer reports the same failure there. Unrelated to the files here (times out waiting on a linked host).

## Blocking
1. **A2-4 x A2-6f: a dynamic `cd` followed by a git file-write command runs with no card.** In `writeVars` the new `if (name === 'git') {...; continue}` branch continues before the `cdDyn`/`a.dyn` check that the other writers get, so a relative target after `cd $D` is never flagged. Probes (classify, full and workspace, all `run`):
   - `cd $D; git bundle create b HEAD`
   - `cd $D; git diff --output=b`, `cd $D && git diff --output=b2`
   - `cd $D; git archive -o b.tar HEAD`, `pushd $D; git archive -o b HEAD`
   - `cd $D; git format-patch -o out HEAD~1`
   - `cd $OLDPWD; git diff --output=b`
   For comparison, `cd $D; touch b`, `cd $D; cat a > b` and `cd $D; cat a >| b` all queue. Expected: the same card. Actual: run, so a variable directory plus a git option writes a file anywhere (the same class as review 1 item 2, "a Bot can write any file through a variable"; the relative-target variant was not closed). Fix direction: in the git branch of `writeVars`, set `dyn = true` when `cdDyn || a.dyn` and `gitWriteTargets(...)` is non-empty (any target, literal or not, since the cwd is unknown); add the spellings above to the A2-4 corpus and to the policy2 literal-variable test.

## Minor
- Failure proof not re-run by me (the package is already `changes`). The new corpus strings go through floors and policy at full, workspace and report in the existing tests; the fixer's proof is 3 of 17 failing at 9a3d86340's destructive.ts. Re-check it in the next round once item 1 adds corpus strings.
- `cat a >| ~/f` runs at the Bot policy while the floors flag it as a clobber; same as the existing `cat a > ~/f` (run), so `~` is read as the Bot's home. Consistent, not a regression.
- `a=1 || b=2` queues (standalone non-safe assignment rule), pre-existing, not from this round.
- Carried over from review 1, still left: `make -e`, `nix run nixpkgs#hello`, `python3 -m pip install --user`, A2-6h.

## Commands and results
- `git fetch origin`; merge-tree clean (above).
- Probe file `src/plugins/botcomputer/zprobe.test.ts` (about 110 should-ask, 25 should-run strings, plus baseline comparisons) run three times via `HEAVY_SLOTS=3 sh heavy.sh npx tsx --test --test-timeout=120000` (rv2/p1.log, p2.log, p3.log; output rv2/probe.out). Deleted afterward; `git status` is clean.
- Typecheck and scoped tests as above. Full server suite not run (destructive.ts is not on the plumbing list; the merge batch runs it).
- scratchpad = /private/tmp/claude-501/s/466517303421/scratchpad
