# QF-H review 3 (PR #1775, head 4b9cf44e1)
Verdict: changes.

1. sec-9-15 rate limit: done. Attempt reserved up front (stamp), refunded on success or non-password error; test with 20 parallel wrong guesses (<=10 reach worker). Existing 58 tests in inspect.security, git.harden, routes.git pass. Minor: >10 concurrent correct-password reads of one file in a minute can get 429 while in flight.
2. sec-9-08 filter drivers for og add/commit: NOT closed. repoFilters() emits `-c key=` pairs, and `-c` splits at the first `=`.
   - Probe: `[filter "a=b"] clean = marker.sh`, `.gitattributes` `* filter=a=b`; og(dir,['add','--','b.txt']) ran the marker (clean.ran created). Names with dots, spaces, uppercase, quotes were neutralised; include.path, info/attributes and worktree-scope config were neutralised.
   - Fix: pass these as GIT_CONFIG_COUNT/KEY/VALUE env pairs (keys may hold `=`), or skip any name containing `=` and refuse the add/commit. Add a marker test with `=` in the filter name.
3. Same path, other repo-chosen executable: `commit.gpgsign=true` + `gpg.program=<script>` in repo config; og commit ran the script. gpg.program/gpg.*.program/user.signingkey are not in HARDEN. Fix: add commit.gpgsign=false (and pin gpg.program/gpg.ssh.program/gpg.x509.program to defaults) for og, with a marker test.
