# QF-H review 5 (PR #1775, head f9fb1595e)

Verdict: pass.

Item sec-9-08 class (repo-chosen executables on git reads): closed for every caller. evidenceOf, evidenceOfAsync, commitsSince(Async), worktreefiles gitRead/ignoredAmong, addproject run(), clonejobs attempt() all use repoExecPairs(+Sync) and readEnv/safeEnv (GIT_ATTR_SOURCE=NO_ATTRS, optional locks off). Remaining plain git spawns (scratch g, watches engine, pulls stack, botcomputer symbolic-ref) run in own temp/scratch dirs with no repo config or only a non-filtering command.

Probes (through readEnv + repoExecPairs and commitsSince, sync and async), each with a control proving an unprotected status runs the filter: filter.x.clean via .git/info/attributes; core.attributesFile with `* filter=x`; core.fsmonitor; include.path to a file defining the filter; extensions.worktreeConfig with config.worktree filter; uppercase key (CLEAN) and dotted driver name; diff.external + submodule summary. No marker ran. Probe files deleted; git status clean.

Tests: new evidenceOf/evidenceOfAsync marker test covers both paths. Touched modules (runner, git.harden, routes.git, clonejobs, worktreefiles, addproject, jobs): 229 tests, 1 failure (interactive PermissionRequest hook spec) that passes alone and in the claude-code dir run (154/0): load flake, unrelated.

Minor
- Carried over: TOCTOU between config listing and git run; EXEC_VAR allowlist needs re-audit for new git shapes.
- ignoredAmong/gitRead keep `-C cwd` plus unset cwd while evidenceOf uses cwd; harmless inconsistency.
