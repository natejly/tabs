# QF-A2 review 3 (fix/qa-qf-a2, 6f141c737)
Verdict: changes.

## Base
- 49 commits behind origin/build; `git merge-tree --write-tree --name-only origin/build HEAD` is clean (tree 6426a0b8). Not blocking.

## Closed
- Review 2 item 1 (dynamic `cd`/`pushd` then git file write): all of these ask at full and workspace: `cd $D; git diff --output=b2`, `cd $D && ...`, `cd "$D"`, `cd ${D}`, `cd $(pwd)/..`, backtick cd, `cd -P $D`, `(cd $D; ...)`, `sh -c`/`bash -c` forms, `--no-pager`/`-c a=b`/`command git`/`env git` prefixes, git log/show/archive/format-patch/fast-export/checkout-index/range-diff, newline separator, `pushd $D >/dev/null`, `|| exit`, `X=$D; cd $X`, piped and `&& ` follow-ups. Everyday forms still run: `git diff --output=out`, `git status`, `cd sub; git diff`, `cd $D; git status/log/diff HEAD`, `git bundle verify b`.
- Added tests fail without the fix: with 47747700f's destructive.ts, qfa2.test.ts + policy2.test.ts give 14 pass, 3 fail (proof.log). Tree restored, status clean.
- Typecheck `pnpm -C packages/server exec tsc --noEmit`: exit 0.
- `pnpm test:scoped --no-e2e`: 443 tests, 436 pass, 6 skipped, 1 fail = remote.integration.test.ts "a Bot whose computer lives on a linked computer" (same failure as reviews 1/2 and the fixer's parent run; unrelated).

## Blocking
1. **`git -C <variable> ... <write option with a relative target>` runs with no card** (same class as review 2 item 1: the directory is unknown, so a relative target writes anywhere). The round 3 check only looks at `cdDyn || a.dyn`; the `-C` value is not considered. Probes (classify, full and workspace, all `run`):
   - `git -C $D diff --output=b`
   - `git -C "$D" bundle create b HEAD`
   - `git -C $D archive -o b HEAD`
   For comparison, `git -C /Users/o diff --output=b` and `git -C ../.. diff --output=b` ask, and `cd $D; git diff --output=b` asks. Expected: the same card as `cd $D; ...`. Fix direction: in the git branch of `writeVars`, treat a dynamic value of `-C` (also `--git-dir`, `--work-tree` if gitSub exposes them) like `cdDyn` when `gitWriteTargets` is non-empty; add the three spellings to the A2-4 corpus and the policy2 literal-variable test.

## Minor
- `git -C ~ bundle create b HEAD` runs; consistent with the existing `~` = Bot home reading (see review 2 minor), not blocking.
- Carried over: `make -e`, `nix run nixpkgs#hello`, `python3 -m pip install --user`, A2-6h. Full server suite not run (merge batch does).

## Commands
- git fetch origin; merge-tree (clean); diff of round 3 (3 files, one source line).
- Probe file src/plugins/botcomputer/zprobe.test.ts (~33 should-ask, 7 should-run, 3 -C extras) via `HEAVY_SLOTS=3 sh heavy.sh npx tsx --test --test-timeout=120000` (scratchpad rv3/p1.log, p2.log). Deleted; `git status` clean.
- scratchpad = /private/tmp/claude-501/s/466517303421/scratchpad
