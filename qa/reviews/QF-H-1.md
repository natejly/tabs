# QF-H review 1 (PR #1775, d32daaa28): verdict CHANGES

Ran: files/*, git.harden, prtools.confine, filesearch, shellpersist, scratch, runner, checkpoint, git, pulls/*, recovery/* (510 tests, 1 fail: macOS Quick Look pdf test, environment), desktop openInEditor (6/6). Probe files deleted; git status clean.

## Blocking
1. sec-9-08, og() fetch: `og(dir, ['fetch','origin','main'])` in routes.git.ts still runs a repo's own `remote.origin.uploadpack` (marker script ran). `-c remote.origin.uploadpack=git-upload-pack` does not beat repo config; only the `--upload-pack=` argv does, and that was added to git() (argvOf) but not to og(). og fetch runs unattended on status refresh. Fix: apply the same argv rewrite in og() (fetch/ls-remote), add a test with a marker script through og().
2. sec-9-08, filter drivers: decision asks for filter and merge drivers. `git(cwd, ['reset','-q','--hard'])`, `worktree add -b ... HEAD`, and `diff HEAD -- file` (dirty file) all ran a repo-defined `filter.evil.smudge/clean/process` marker. GIT_ATTR_SOURCE is set only for hash-object/switch/merge. Fix: set GIT_ATTR_SOURCE=empty tree for reset, worktree add, submodule update, apply, and diff/status calls that read the worktree (or document why not, with owner sign-off). The PR lists this under Limits instead of fixing it.
3. sec-9-02, remaining inflate bomb: plugins/files/officepdf.ts stripExternalRels still does JSZip.loadAsync + f.async('string') on every *.rels of an uploaded docx/pptx/xlsx (up to 50 MB in) on the server's main thread, uncapped. Same class as the finding. Fix: use zipReader with a cap (and skip the repack past it), or run in the worker.
4. sec-9-15 regression: inspectroutes.run calls passwordAttempt on every POST that carries a password, including each entry read after a correct unlock (InspectView sends the password with every list/entry call). Opening more than 10 entries of an unlocked zip in a minute returns 429. Fix: count only attempts that fail (PasswordError wrong) or only the list/unlock call, not reads made with a password that already worked.

## Minor
- DMG listing/read still runs on the main thread, no timeout (loops are bounded by a seen-set, so no hang found).
- code_pr merge (prtools.ts) is not pinned to a reviewed head unless remove-credits is on; Pulls plugin is pinned and tested. Non-GitHub forge merges unpinned.
- termhand.ts readTerminal builds `new RegExp(o.until)` from a Bot-typed pattern with no timeout or length cap (sec-9-16 scope was owner search only).
- jobs.ts git log calls and scratch.ts g() still use only 2-3 -c keys (scratch has no global config, low).
- Drag/openInEditor roots remain the whole home folder and tmp, so a real-path file such as ~/.ssh/id_rsa still passes; realpath is enforced as decided.
- describe.ts: `d.ext` is not passed through quoted().
- ghTokenSync removal: a worker can still run `gh auth token` itself; env-only, as decided.
- Per-attempt limiter keyed per route+id, so /api/files and /api/attachments counts differ; fine.

## Verified closed (bypasses tried)
- Tar: sizes " -1000", "+1000", "-0", "1e3", 12 sevens, spaces, base-256, pax flood 19k, 100k headers gz, L with negative size via listArchive, readEntry, inspectIn, describeOriginal: all ended fast. 200 MB gz bomb: clean error.
- SQLite: view with recursive CTE not listed; forcing table 'v' falls back; worker stops a forced job.
- Zip: 50 MB entry, size lie (5 bytes), size 0xffffffff, 30k entries: bounded.
- Regex: (a+)+$, (a|aa)+$, (a*)*b, nested quantifiers stopped at ~400 ms; length cap 500.
- confine(): case, `..`, `%2e%2e`, `//`, userinfo, www, trailing-dot host all refused (existing tests plus reading).
- isSecretDiffPath: case, full-width, trailing dot, subdir, ./ and // spellings caught; `.env/x`, `.env ` (trailing space) and zero-width variants are not secrets by the shared rule (acceptable).
- Git: core.fsmonitor, hooksPath, sshCommand, gitProxy, askPass, credential.helper (incl. repo helper), diff.external, textconv, status/hash-object/switch filters, push receivepack via og: blocked. Url-scoped `credential.<url>.helper` is not cleared but owner's own gh helpers live there; repo-planted one was not exercised (note).
- Tests fail-before claims were not re-run against origin/build; new tests exist for every finding except items 1-3 above.
