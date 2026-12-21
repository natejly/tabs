# QF-H review 4 (PR #1775, head 014806ed9)

Verdict: changes.

Closed for og and git(): sec-9-08 '=' names (env config), gpg/editor/credential-url/diff/merge/pager/trailer classes, mixed-burst rate-limit test. Probes through og add/commit/diff/status/fetch with a=b filter, gpgsign+gpg.*.program, merge.x.driver, mergetool path, submodule update, packObjectsHook, filter.process: no marker ran. Touched tests pass (git.harden 13, routes.git 31, inspect.security 18).

## Blocking
1. runner.ts evidenceOf / evidenceOfAsync run `git [...noExec()] -C <worker worktree> status --porcelain`. noExec() is only the fixed HARDEN list: repo-named filter drivers are not emptied and GIT_ATTR_SOURCE is not set. Probe: repo config filter.x.clean=<script>, .gitattributes `a.txt filter=x`, modify a.txt, `git [...noExec()] status --porcelain` -> the clean script ran (marker created). The task item names status explicitly, and a worker controls that config. Same unprotected family: worktreefiles.ts gitRead/check-ignore (hash-object uses --no-filters, ok), addproject.ts run(), clonejobs, remotefiles (other machine). Fix: route evidenceOf* through repoExecPairs + safeEnv (or the git() wrapper with a status shape) and add GIT_ATTR_SOURCE=NO_ATTRS; marker test through evidenceOf with a clean filter.

## Minor
- repoExecPairs is read, then git runs: a concurrent worker can write .git/config in between (TOCTOU). Narrow; the NO_ATTRS source on non-add paths limits it, add/commit stay exposed.
- EXEC_VAR is an allowlist of last words; unlisted ones (path, update, packObjectsHook) are not run by the allowed shapes today, but a new shape would need the list re-audited. A comment or a test pinning that would help.
