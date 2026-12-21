# QF-A review 11 (fix/qa-qf-a, 398b27ed1)
Verdict: pass.

## Base
0 behind origin/build, 15 ahead. `git merge-tree --write-tree --name-only origin/build HEAD` is clean.

## Closed
- Review 10 blocking 1 (`git merge-index <program>`): `merge-index` is in `GIT_ALWAYS_RUNS` (destructive.ts line 153). Probe of 31 spellings through `isDestructive` and `forceOrReset`: plain, quoted `'merge-index'`/`"merge-index"`, `/usr/bin/git`, `env git`, `--no-pager`, `-P`/`-p`, `--git-dir=`, `--work-tree=`, `--namespace=`, `--bare`, `--exec-path=`, `--config-env=`, `--attr-source=`, repeated `-C`, `-c user.name=a`, `sh -c "..."`, `xargs`, `time`, `$(..)`, backticks, `x=1` prefix, `&&` and `;` chains, `-q`, `-o ./x`, `-- ./x f`. All hit at both floors. Probe strings were only parsed, never run.
- Table verdicts for merge-one-file, mergetool, quiltimport, fast-import, replay, history, repo, diff-pairs, last-modified: read the spec reasons; consistent with each command's behaviour (none takes a program on the command line). Accepted.
- Failure proof: with `destructive.ts` from parent 258781cf3, `qfa10.test.ts` + `policy10.test.ts` give 3 pass, 2 fail. Restored; `git status` clean.
- Typecheck (server): exit 0.
- `node scripts/test-scoped.mjs --no-e2e`: 426 tests, 419 pass, 1 fail ("a Bot whose computer lives on a linked computer", remote.integration, pre-existing, also fails on build), rest skipped. No core plumbing file changed, so no full suite.
- Scope: the round touches only `destructive.ts` (one set entry) and `qfa10.corpus.ts` (one corpus group). Nothing unrelated.

## Blocking
None.

## Minor (QF-A2 candidates)
- The dashed binary form `git-merge-index sh -a` is not a floor hit (the only probe miss). The binary lives in git's exec path, which is normally not on PATH, so low risk. Treating `git-<sub>` like `git <sub>` in `gitSub` would close it, along with the other dashed forms.
- All minors from review 10 still stand (env values from substitution, builtin-set env vars, `DOCKER_HOST` on the safe list, file-writing options at the floors, awk -f, rsync -e, make -C, python3 -m, vim -c, sqlite3 .shell, tar -I, scp -S, ssh ProxyCommand, variable program names).
- PR body prs/QF-A.md exists; not re-audited this round for the review-10 owner-visible list.

## Commands and results
- `git fetch origin`; rev-list 0/15; merge-tree clean.
- Probe (zprobe11.test.ts, deleted afterwards) via heavy.sh, tsx --test: 1 fail, only `git-merge-index`.
- Failure proof: log $TMPDIR/proof11.log, 3 pass 2 fail.
- tsc + scoped: log $TMPDIR/all11.log (tsc exit 0; 426/419/1).
- Final `git status`: clean.
