# QF-A2 review 4 (fix/qa-qf-a2, cdd551533)
Verdict: pass.

## Base
- 59 commits behind origin/build; `git merge-tree --write-tree --name-only origin/build HEAD` is clean (tree 9a20ba60). Not blocking.

## Closed
- Review 3 item 1 (`git -C <variable>` with a relative write target): `git -C $D diff --output=b`, `git -C "$D" bundle create b HEAD`, `git -C $D archive -o b HEAD` now queue (untrusted_code, "A write whose target is a variable") at full and workspace.
- Wider probes, all ask at full and workspace (30 spellings): `-C${D}`, `-c a=b` before or after `-C`, `--no-pager` either side, a second `-C $D` after a literal `-C sub`, `command git`/`env git` prefixes, `GIT_DIR=$D`/`GIT_WORK_TREE=$D` env prefixes, `--git-dir $D --work-tree=.`, `--work-tree=$D`, backtick and `$(pwd)` values, `sh -c`/`bash -c` wrappers, `git -C $D log/show/stash show --output=b`, `--output b`, `format-patch -o`, `checkout-index --prefix`, `fast-export --export-marks`, `bundle create`, after `cd sub &&`, and variable built by `x=$(...)`.
- Everyday forms still run: `git -C $D status`, `git -C sub diff --output=b`, `git -C . diff --output=b`, `git -C $D log -p`, `git -C $D diff HEAD`.
- Added tests fail without the fix: with 6f141c737's destructive.ts, qfa2.test.ts + policy2.test.ts give 14 pass, 3 fail (proof.log). Restored; status clean.
- Typecheck `pnpm -C packages/server exec tsc --noEmit`: exit 0.
- `pnpm test:scoped --no-e2e`: 443 tests, 436 pass, 6 skipped, 1 fail = remote.integration.test.ts "a Bot whose computer lives on a linked computer" (same pre-existing failure as reviews 1 to 3; unrelated).

## Blocking
None.

## Minor
- `gitDirDyn` was inserted between `writeVars`'s doc comment and the function, so the `writeVars` JSDoc now sits above `gitDirDyn`. Move the new helper above that comment.
- `D=sub; git -C $D diff --output=b` asks (a standalone assignment to a non-safe name is a hit by design, decision 7); not a regression.
- Carried over: `make -e`, `nix run nixpkgs#hello`, `python3 -m pip install --user`, A2-6h. Full server suite not run (merge batch does).

## Commands
- git fetch origin; merge-tree (clean); diff 6f141c737..HEAD (3 files, one source function plus one branch edit).
- Probe src/plugins/botcomputer/zprobe4.test.ts (30 should-ask, 6 should-run) via heavy.sh `npx tsx --test --test-timeout=120000` (scratchpad rv4/p1.log). Deleted; `git status` clean.
- qfa2, policy2, qfa6..10, botcomputer.test: 64 tests, 63 pass, 1 skipped, 0 fail (rv4/r.log).
- scratchpad = /private/tmp/claude-501/s/466517303421/scratchpad/rv4
