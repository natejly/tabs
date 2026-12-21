# QF-H: Files, archives and git (fix/qa-qf-h)

Findings from `audit-1219/qa/sec-9.md` and `sec-9.verified.md`, fixed at their roots. Each finding: what was wrong, the fix, the test that proves it.

## Fixed

- **sec-9-01 (high, tar hang).** `tarOct` took `parseInt(..., 8)`, so a negative size moved the walk backwards and the loop never ended on the server's main thread. Fix: sizes must match `/^[0-7]{1,12}$/` else 0; every header needs a valid checksum or the walk stops; header count capped at 20,000; the long-name read is capped at 4096 bytes. Archive, SQLite, EPUB and office inspection now run in the existing extract worker (`inspectjob.ts`, op `inspect`) with a timeout. Test: `files/inspect.security.test.ts` (tar section). On origin/build the same cases left the test process hung until killed at 60 s.
- **sec-9-02 (zip/EPUB/ODF inflate bombs).** JSZip inflated whole entries unbounded. Fix: JSZip is gone from inspect/unlock; `zipDirectory`/`zipRead`/new `zipReader` inflate with `maxOutputLength`, check the header size first and refuse a stored entry whose size lies. Caps: 1 MB text entries, 4 MB EPUB parts, 16 MB ODF XML, per-picture and total caps for inline media. Note: absolute caps replace a ratio cap; they are stricter. Tests: same file, "zip, EPUB and OpenDocument inflate under a cap".
- **sec-9-03 (SQLite views and CTEs).** Fix: only `type='table'` is listed (never views), `trusted_schema=OFF`, `query_only=ON`, run in the worker with a 20 s limit. Tests: "SQLite files cannot run their own SQL" (recursive-CTE view not listed, `describeOriginal` answers at once, a 1 ms job is stopped).
- **sec-9-05 (turn diffs skip the secret filter).** Fix: `pick()` in `git.ts` drops secret paths (`isSecretDiffPath`: NFKC, `SECRET`, `secretReason`) so `diffFiles`, `diffRange`, `diffCommit` never return them, including with `only=`; the checkpoint snapshot sends an unignored secret to the protected list instead of the snapshot. Tests: `git.harden.test.ts` (two sec-9-05 tests).
- **sec-9-06 (code_pr not tied to the repo).** Fix: `confine()` in `prtools.ts` resolves the project's own origin (session folder or repo path, plus `taskRepos`) and refuses any other repo for link, watch and every GitHub forge call; address matching is strict on host, owner/repo and path (no `..`, `//`, userinfo, trailing-dot host, lookalike names); no origin fails closed; the approval summary names the resolved pull request. Test: `prtools.confine.test.ts`.
- **sec-9-07 (gh token in worker env).** Fix: `sessionGhToken` and `ghTokenSync` removed; the runner deletes any `GH_/GITHUB_(ENTERPRISE_)TOKEN` from the worker env. Forge calls stay on the server's gated path. Test: `runner.test.ts` "a worker never gets a GitHub token".
- **sec-9-08 (git hardening had 3 keys).** Fix: one shared `HARDEN` list in `git.ts` feeds the env config, the `-c` args (`noExec`) and `routes.git.ts`: core.fsmonitor, core.hooksPath, core.pager, protocol.ext.allow=never, remote.origin.uploadpack/receivepack, plus owner-pinned core.sshCommand, core.gitProxy, core.askPass and credential.helper (the owner's own global values are kept, a repo's are overridden). `safe.directory` pairs and `GIT_EXTERNAL_DIFF`/`GIT_PROXY_COMMAND` are dropped; `diff` gets `--no-ext-diff --no-textconv`; `fetch`/`ls-remote` get `--upload-pack=git-upload-pack` (found by test: git reads a repo's own `remote.origin.uploadpack` over an env override). Test: `git.harden.test.ts` builds a repo whose config names a marker script for every key and checks effective config and that no marker ran. `scratch.test.ts` assertions were updated to the shared list.
- **sec-9-09 (merge not pinned).** Fix: merge and auto-merge need the reviewed `sha` (zod refine and `act`), pass `--match-head-commit <sha>`, approve-workflows and the credits path compare with the live head (`sameHead`, 409), and `ghrun` allows the new shape. The desktop sends `sha`. Tests: `pulls.test.ts`.
- **sec-9-10 (names reach the Bot unwrapped).** Fix: `quoted()` in `files/describe.ts` (NFKC, control/bidi/line separators to spaces, `<` defanged, cut, JSON-quoted) for archive entries, tables, chapter titles and the file name. Session-row branch names were already wrapped in `outside.ts`. Test: "names from a file reach the Bot as quoted text".
- **sec-9-11 (= sec-5-13, scrollback plain text).** Fix: `saveShell` runs `redactSecrets` before writing; file mode 0600 and the 24 h purge were already in place. Test: `shellpersist.test.ts`.
- **sec-9-12 (content search follows symlinked parent).** Fix: `searchContents` resolves each hit with `resolveIn` (realpath, containment, secret check) and drops anything outside the root. Test: `filesearch.test.ts`.
- **sec-9-13 (openInEditor and drag check names).** Fix: `confined()` in `openInEditor.ts` judges the real path; `desktop:startFileDrag` uses it; `openInEditor` opens the real target. Test: `openInEditor.test.ts`.
- **sec-9-14 (recovery service GET).** Fix: `denyNonOwner` on `GET /api/recovery/service`. Test: `recovery.test.ts`.
- **sec-9-15 (password in GET, heavy KDF).** Fix: GET inspect ignores `password` (POST body only), and `passwordAttempt` limits unlock tries to 10 per file per minute (429). Test: `inspect.security.test.ts`.
- **sec-9-16 (typed regex no timeout).** Fix: patterns over 500 characters give 400; matching runs in a `vm` context with a 400 ms per-file budget and throws `SlowPattern` (400). Test: `filesearch.test.ts`.

## Not fixed

None.

## Limits to know

- Filter and merge drivers are only neutralised where `GIT_ATTR_SOURCE` applies (snapshot ops); `uploadpack.packObjectsHook` and `safe.directory` are honoured by git only from protected config, so they are not set from a repo anyway; `remote.origin.vcs` cannot be neutralised.
- If the owner has a global `core.sshCommand`, it is kept.
- code_pr is strict for GitHub: a renamed or transferred repo, or an unusual remote URL, is refused (fails closed). Other forges were already tied to the origin host by their own argv.
- `dmg` inspection stays on the main thread (no archive parser exposure beyond the existing one).

## Checks

- New tests: files/inspect.security, claude-code/git.harden, claude-code/prtools.confine, plus additions to runner, pulls, shellpersist, filesearch, recovery, desktop openInEditor.
- Server typecheck: zero new errors (the one error in my own test was fixed). Desktop typecheck: 2 duplicate-identifier errors in untouched `sessions/actions.ts` and 1 in `ModelSelect.tsx`, both on origin/build.
- Touched modules (claude-code, files, pulls, recovery, uploads, routeclass; desktop main): remaining failures are the same ones origin/build already has (browsermcp wiring x2, oneguide removed tools, strict optional budget, old records, one-running-session, remote terminal/session routes, Quick Look, routeclass workflows/manual-order, daemon attach) or load flakes that pass alone (delegate owed wakes fail on origin/build too, runner PermissionRequest, officenet).

## What the QA round should check

- Open a real tar, zip, EPUB, ODT, SQLite file in the Files tab, also a password-protected docx/zip (POST password, 429 after 10 tries).
- A Bot using `code_pr` on a project with a different origin, and on the project's own repo.
- Merge from the PR detail and the Pulls list: the head moves between review and click.
- Real git over ssh and https with the owner's credential helper and ssh command (the pinned owner config), and a clone of an untrusted repo.
- Terminal scrollback after a restart contains no secrets; search with a symlinked folder; drag a file out and Open in editor with a symlink.

QA-prep fix package; adversarial review before merge, full QA round before install.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

## Review round 2 (adversarial review blockers)
- sec-9-08 og fetch: `og()` in routes.git.ts now runs argv through the shared `argvOf` (fetch/ls-remote get `--upload-pack=git-upload-pack`). Marker-script test via og().
- sec-9-08 filter drivers: `GIT_ATTR_SOURCE` (empty tree) is now set on every `git()` call, not just hash-object/switch/merge, and on every `og()` call except `add`/`commit` (the owner's own commit keeps .gitattributes so LFS/eol filters still work; documented limit). Test covers diff HEAD, reset --hard, worktree add and og diff with smudge/clean/process markers. Two tests that pinned "a plain status keeps attributes" (git.test.ts #7, scratch.test.ts git env) were changed on purpose.
- sec-9-02 officepdf: `stripExternalRels` reads `.rels` through `zipReader` (4 MB cap, header and inflate); a bigger one leaves the file untouched; JSZip only rewrites (reusing compressed entries) when something was stripped. Bomb test added.
- sec-9-15 rate limit: only wrong passwords count (`guessing()`); a locked file still answers 429 first. Test: 11 reads with the right password succeed, 10 wrong ones lock.
- Minor: readTerminal `until` refused over 200 chars or with nested repeats, tested on the last 8000 chars only. Not done: DMG on main thread, code_pr non-GitHub pin, jobs.ts/scratch.ts -c keys, openInEditor roots, describe ext quoting (existing test pins the unquoted form), per-route rate-limit key.
- Tests: git.harden, inspect.security, officestrip, termhand, git, scratch pass; claude-code/files/pulls run shows only baseline failures. Fail-before confirmed for the git and rate-limit tests (officestrip bomb test hung the old code until killed).

## Review round 3 (4b9cf44e1)
- sec-9-15: `guessing()` now reserves the attempt before running the worker and refunds it on success or a non-password error (`passwordAttempt` returns the stamp). Test: 20 parallel wrong guesses, at most 10 reach the worker, the rest get 429. Fails before.
- sec-9-08 add/commit: `og()` for `add`/`commit` now lists the repo's own (local/worktree/command scope) `filter.*.clean|smudge|process` keys and passes them as empty `-c` values, plus `filter.X.required=false` (a required filter with no command fails the add). The owner's global/system filters (git lfs) stay. Test through og() with clean/smudge/process markers and `required=true`; fails before. This replaces the "except add/commit" limit.
- Typecheck (server) and git.harden, inspect.security, officestrip, termhand, git, scratch tests pass (72).

## Review round 4
- sec-9-08 `=` in driver names: `og()` no longer passes `-c key=value`; config rides in the environment (`GIT_CONFIG_KEY_n`/`VALUE_n`) through `safeEnv(extra, { repo, hooks })`, so a key may contain `=`. Test: `filter.a=b.clean` through og add/commit with `required=true`; fails before.
- sec-9-08 repo-chosen programs, general rule: `repoExecPairs(cwd)` (git.ts) lists every repo-scope config key (anything not the owner's global or system file) and empties each whose LAST WORD names a program (clean, smudge, process, driver, command, cmd, textconv, program, helper, editor, pager, sshcommand, gitproxy, askpass, fsmonitor, hookspath, uploadpack/receivepack (reset to the plain name), vcs, external, tool, guitool, defaultkeycommand, alternaterefscommand; gpgsign/required/auto set false/0) plus the whole `pager.*` section. It runs for `git()`, `gitIndexed()` and every `og()` call; a hooks-enabled commit keeps the repo's own `core.hooksPath`. Fail closed: a config that cannot be listed, or a listing of odd shape, refuses the call (GitRefused).
- Static list (HARDEN.fixed) now also pins commit.gpgsign, tag.gpgSign, tag.forceSignAnnotated, push.gpgSign, log.showSignature, merge.verifySignatures false, gpg.format and every gpg.*.program, core.editor, sequence.editor, core.alternateRefsCommand, gc.auto, maintenance.auto, diff.external, diff.tool, merge.tool. One list feeds env config, `noExec` and og.
- Tests (git.harden.test.ts): the `=` driver, one marker per key class (gpg programs with gpgsign=true, editors, diff/merge drivers, difftool/mergetool cmd, URL credential helper, other remote's uploadpack/vcs, pager.*, trailer command) through og add/commit/diff/status/fetch and git(), and a broken config refusing. The first two fail before.
- Rate limit: inspect.security.test.ts gains a 20-parallel burst with one correct guess; the right one is answered, nine wrong fit beside it, ten get 429.
- Merged origin/build (conflicts in ipc.ts startFileDrag, gh.ts imports, runner.ts, shellpersist.test.ts resolved keeping both sides).
- Checks: server typecheck clean; claude-code + files tests show only baseline failures (checkpoint passes alone, times out under load).
- Limit left: git config keys naming a program by a last word not in the list (a future git feature) are not emptied; `remote.<n>.vcs` is emptied but a `git-remote-<x>` helper on PATH is outside this repo's control.

## Round 5: repo-chosen executables on git reads (sec-9-08 class)
Root cause: read paths (runner evidenceOf/evidenceOfAsync status, jobs.ts commitsSince log, worktreefiles gitRead/ignoredAmong, addproject run(), clonejobs) used the fixed `noExec()` list or no protection, so a repo's own `filter.x.clean` (with .gitattributes) ran on `git status`.
Fix: one rule in git.ts, `readEnv(repoExecPairs(cwd))` (sync twin `repoExecPairsSync`): repo program settings emptied by name rule, GIT_ATTR_SOURCE=NO_ATTRS, no optional locks, fail closed when the config listing cannot be read. All callers above route through it; clone skips GIT_ATTR_SOURCE (LFS) but empties the parent repo's settings.
Test: runner.test.ts "a repo clean filter never runs on the status read" (fails before, passes after). Not covered: pulls/stack.ts git calls (separate plugin, own sandbox).

## Round 6: remote diffs returned no patch (integration finding QF-H-int1)
- **Root cause (confirmed, not inferred).** Round 5 made `noExec()` emit the whole HARDEN list as `-c` pairs, including `diff.external=` (empty). `remoteGit` (remotefiles.ts, git on a paired computer) passed those but not `--no-ext-diff`, so git tried to run a program named "" ("cannot run : No such file or directory", "external diff died") and every per-file patch failed. Reproduced by hand with `git -c diff.external= diff HEAD -- a`; adding `--no-ext-diff` fixes it. Locally nothing broke because `git()`/`og()` always go through `argvOf`.
- **Fix.** `remoteGit` sends its argv through `argvOf` (diff gets `--no-ext-diff --no-textconv`; fetch/ls-remote get the plain upload-pack). Hardening stays and now also covers remote diffs: a repo's own `diff.external` or textconv never runs there. File: remotefiles.ts.
- **Tests (remotefiles.test.ts).** The existing "diff of a session on another computer..." test, and a new "a remote diff never runs the repo external diff program, and every diff frame says so" (repo `diff.external` marker script, plus every diff frame carries `--no-ext-diff`). Both fail with remotefiles.ts at the pre-fix version (5 pass, 2 fail), pass after.
- **Build merge.** origin/build 2548415c6 (QF-E1, QF-D1) merged into the branch with no conflicts, runner.ts included: git merged both sides automatically, so QF-D1's and QF-H's runner.ts changes are both present.
- Decision: only `remoteGit` changed; `noExec()` keeps the full list because the remote path was its only caller.

## Round 7: merge of origin/build 64e5c75a4 (review QF-H-merge.md)
- **Merge.** Merge commit 752bad785. One conflict, packages/desktop/src/main/ipc.ts, two hunks (imports): kept build's `setSavedTheme` and `loadLocale` plus QF-H's `confined` import and `realOf` helper. No other file needed hand resolution.
- **Path handlers in ipc.ts after the merge.** startFileDrag and openInEditor already confine by real path (round 1). revealPath only reveals, reads nothing, left. Build's `desktop:downloadFile` (now allowed in pop-outs) and `desktop:readTextFile` checked paths lexically only, so a symlink under home or tmp could copy or read a file from elsewhere. Fixed in fileOps.ts: `allowed()` takes an optional `real` resolver and returns the resolved path; ipc passes `real: realOf`. QF-C1 Library/HTML routes are server-side and untouched.
- **Test.** src/main/fileOps.confine.test.ts. Fails with fileOps.ts at d35808383 (0 pass, 1 fail), passes after.
- **Checks.** Desktop typecheck (node and web): 0 errors. Desktop tests: fileOps.confine, qff1, htmlCsp, library*, native-mac-guards, popOut, qfj, fileLink, openInEditor: 99 pass, 0 fail. `pnpm test:scoped --no-e2e`: all green (381 + 7 tests in the two runs). Logs /private/tmp/claude-501/qfh7-*.log.
- **Other QF-H tests whose ipc.ts hunk changed:** none; the resolution changed no QF-H logic, so the openInEditor/drag tests were not re-proved beyond passing.
