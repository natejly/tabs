# sec-9: files, shells and git in coding sessions (read-only review at c097eee6255e813d75991559adf86019947834d7)

Scope: PR #1672, #1666, #1631, #1654, #1746, #1645, #1655, #1660, #1641. Paths below are relative to packages/server/src/plugins unless noted. Nothing was run.

| id | sev | PR | where | title |
|---|---|---|---|---|
| sec-9-01 | high | 1746 | files/inspect.ts:37-48 (via files/describe.ts:20) | Crafted tar/tgz hangs the server in an endless synchronous loop on upload or email attachment |
| sec-9-02 | medium | 1746 | files/inspect.ts:122,210; files/unlock.ts:134,141 | Zip/EPUB/ODT inflate trusts the header's declared size: decompression bomb exhausts memory |
| sec-9-03 | medium | 1746 | files/inspect.ts:139-151 (via describe.ts:21) | Untrusted SQLite view or recursive CTE runs unbounded on the main thread |
| sec-9-04 | medium | 1672 | claude-code/viewroutes.ts:134,140 | file/range and file/raw ignore the "paired phone may review code" gate |
| sec-9-05 | medium | 1654 | claude-code/git.ts:249-253; routes.checkpoints.ts:52-62 | Turn and commit diffs skip the secret filter; snapshots copy unignored .env files |
| sec-9-06 | medium | 1645 | claude-code/prtools.ts:56-72 and gh.ts:21,28-39 | code_pr on GitHub is not tied to the session's repo; reads need no approval |
| sec-9-07 | medium | 1645 | claude-code/runner.ts:1303 | Per-repo gh login puts the owner's gh token in the worker's environment |
| sec-9-08 | low | 1655 | claude-code/git.ts:89; pull.ts:33,82 | git hardening stops at three keys while the server now fetches in the background |
| sec-9-09 | low | 1641 | pulls/pulls.ts:102; pulls/ghrun.ts:48 | Pulls page merge does not pin the head the owner reviewed |
| sec-9-10 | low | 1746 | files/describe.ts:20-22 | File-controlled names reach the Bot as plain text |
| sec-9-11 | low | 1631 | claude-code/shell.ts:80-93,144 | Terminal scrollback is written to disk in plain text |
| sec-9-12 | low | 1666 | claude-code/filesearch.ts:112-116 | Content search follows a symlinked parent folder out of the worktree |
| sec-9-13 | low | 1672 | desktop/src/main/openInEditor.ts:37,62-63; ipc.ts:292-296 | Open (default app) and drag-out check names, not targets; drag has no root check |
| sec-9-14 | nit | 1631 | recovery/index.ts:151 | GET /api/recovery/service has no owner check and returns a home path |
| sec-9-15 | nit | 1746 | files/inspectroutes.ts:58; files/unlock.ts:50-54,143 | Password accepted in a GET query; up to 1M synchronous key-stretch rounds |
| sec-9-16 | nit | 1666 | claude-code/filesearch.ts:64-68,118 | Typed regex runs on the server's main thread with no timeout |

Checked and found sound: Files tree containment (worktreefiles.ts resolveIn/openChecked: realpath, O_NOFOLLOW_ANY, inode recheck, nlink, secret fold); owner checks on shells, scripts, actions, find, grep, download, PUT file, undo/rewind, checkout-pr, pull, branch (all denyNonOwner); shell WebSocket token/role/origin checks; shell scrollback file mode 0600/dir 0700; branch-name regex (no leading dash, no `..`); checkpoint refs under refs/boathouse, git allowlist argv shapes, GIT_ATTR_SOURCE, temp index; undo `obstacle()` refusing symlinked folders; glab/tea/az argv reduced to numbers on the origin host; EPUB frame (sandbox="" plus CSP); service plist XML escaping and marker check.

## Details

### sec-9-01 high: tar/tgz listing loops forever
`tarEntries` (inspect.ts:34-51) reads the size with `parseInt(..., 8)` (line 31), which accepts a leading minus. A header with type `L` (long name, pushes nothing, so the 5000-entry cap at line 37 never trips) and size field `-1000` (octal, = -512) gives `p += 512 + Math.ceil(-512/512)*512 = 0` (line 48). `p` never moves and the loop spins on the main thread. I checked the arithmetic with node; I did not run the server.
Who/how: `describeOriginal` (describe.ts:20) calls `listArchive` for any .tar/.gz/.tgz as part of `readStaged` (uploads/read.ts:32), which also reads Gmail and Drive attachments. Someone emails the owner a 1 KB .tgz; the Bot reads the attachment or the owner drops it in chat; the server stops answering until restarted. A negative size below -512 moves `p` backwards and probably loops the same way.
Fix: in `tarOct` return `Math.max(0, n)` (reject negatives and non-finite), and make the loop require `p` to advance.

### sec-9-02 medium: zip/EPUB/ODT bombs
`readEntry` (inspect.ts:118-122) and `epubChapter` (line 210) check `_data.uncompressedSize` from the central directory, then call `f.async('nodebuffer'|'string')`. JSZip inflates fully first and only then notices a size mismatch, so a header that says 1 byte and a stream that inflates to GBs allocates all of it. `unlockOdf` (unlock.ts:134) inflates `content.xml` with no cap at all, and `inlineMedia` (inspect.ts:171-175) trusts declared sizes too. Input cap is 64 MB, deflate ratio about 1000:1. `describeOriginal` runs `epubChapter` automatically for .epub uploads and attachments.
Fix: inflate through the existing `zipDirectory`/`zlib.inflateRawSync(..., { maxOutputLength })` path (as `zipRead` does), or use `nodeStream()` and stop at ENTRY_MAX.

### sec-9-03 medium: SQLite from an untrusted file
`sqlitePage` lists views as tables (line 142) and runs `select * from <view>`, `pragma table_info` and `select count(*)` (lines 147-149). A view whose definition is `WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM c) SELECT x FROM c` makes `count(*)` run forever; `zeroblob(2e9)` in a view allocates GBs. better-sqlite3 is synchronous with no progress handler, so the whole server stalls. `describeOriginal` (describe.ts:21) calls it on every uploaded .db/.sqlite file. I have not run it; the SQL semantics are standard.
Fix: only list `type='table'`; set `PRAGMA trusted_schema=OFF` and `defensive`; set a statement time budget (run in a worker or use `db.function` plus an interrupt) and cap `count(*)`.

### sec-9-04 medium: phone-review gate skipped
`GET .../file` and `GET .../files` use `ownerOrReviewPhone` (needs the "Let a paired phone review code" setting, off by default). `GET .../file/range` (viewroutes.ts:134) and `GET .../file/raw` (line 140) use `ownerOrPhone`, which lets any non-revoked paired iOS device in. The comment at line 132 says "same phone read access as GET file"; it is not the same. Path rules still apply (secrets, .git, symlinks), but source files are readable.
Scenario: owner never turned phone review on; a paired phone (or anyone holding its token) lists sessions, then reads `src/...` by guessed path in 1 MB slices, and any media up to 64 MB. This breaks the owner's rule that file access for other devices ships off behind a gate.
Fix: use `ownerOrReviewPhone` on both routes.

### sec-9-05 medium: diffs without the secret filter
`diffFiles` filters with `isSecretPath` (routes.git.ts:267). The new `diffRange` (git.ts:249-253), used by `/diff/turn/:n`, `/diff/turns` and `/diff/commit/:sha`, does not, and `?file=` picks any path in the snapshot. Checkpoint snapshots add every untracked, not-ignored file (checkpoint.ts worktreeTree) and the shadow-repo exclude list applies only to plain folders (SHADOW_EXCLUDE), not to git worktrees or the owner's checkout.
Scenario: a Bot writes `.env` or `config/credentials.json` in the worktree without ignoring it; the next turn diff shows its text. With phone review on, the phone reads it; on the desktop it lands in the diff view and anything that quotes it. The secret also sits in the repo's object store under refs/boathouse until the session is pruned.
Fix: filter `isSecretPath` paths out of `diffRange` results (and `only`), and skip them in `worktreeTree` for non-shadow repos.

### sec-9-06 medium: code_pr reach
`prtools.ts` takes any `pr` address (line 56-57); `gh.ts` REF_OK (line 21) accepts a URL for any repo, and `prInRepo` is never called here. Reads (`list`, `read`, `diff`, `threads`, `ci_logs`) have no surface (line 30), so they run without approval. Scenario: a prompt-injected Bot reads `https://github.com/<other-org>/<private-repo>/pull/N` with the owner's gh login, then leaks it through any channel it can use. Writes (merge, approve, comment, update, rerun) do ask, but when `pr` is omitted the target is `prsOf(s)[0]` / `claimedPrUrl` / branch (line 61) and the card summary (line 52) names none of them. The GitLab/Forgejo path is tied to the origin host (glabRef); GitHub is not.
Fix: require the resolved URL to pass `prInRepo` (or the session's linked PRs) before any call, and put the resolved URL in the approval summary.

### sec-9-07 medium (unsure how it is gated): gh token in the worker
When a repo has `ghUser`, `ghTokenSync` (gh.ts:63) fetches that login's full gh token and runner.ts:1303 sets `GH_TOKEN` in the worker environment. The worker's Bash can print it; `redactSecrets` hides it from the owner's chat but "the model's history keeps the original" (redact.ts:17), so it reaches the model provider and any raw-network step the policy lets through. It is not scoped to the repo. It only applies when the owner picked a per-repo account.
Fix: keep the token on the server side (the code_pr/gh wrapper already does that), or give the worker a fine-grained, repo-scoped token.

### sec-9-08 low: git config hardening is three keys
`SAFE` (git.ts:89) sets fsmonitor, hooksPath and pager only. `syncRemotes` (pull.ts:82) now runs `git fetch origin <branch>` every few minutes for every open session, unattended, plus `pullFf` and PR checkout (lines 33, 51). Repo config keys such as `core.sshCommand`, `core.gitProxy`, `credential.helper`, `remote.origin.uploadpack`, `url.<x>.insteadOf` and `protocol.ext.allow` would run or redirect on the server, outside the worker's sandbox. scratchops.ts:81 already lists these as dangerous. A worker can only plant them through a write into `.git`, which policy.ts gates (GIT_SEG), but Codex patch application is noted in codex-cli/profile.ts as able to write `.git` without a card. Low because a gate has to fail first.
Fix: add `core.sshCommand=ssh`, `core.gitProxy=`, `credential.helper=` and `protocol.ext.allow=never` to SAFE, or run background fetch with `GIT_CONFIG_GLOBAL`/local config ignored.

### sec-9-09 low: merge not pinned to the reviewed head
`actionCalls` (pulls.ts:102) merges with no `--match-head-commit` unless "remove agent credits" is on (ghrun.ts:48 has the shape). The review route does check the head (routes.ts:55). Scenario: the owner reads PR at sha X, the author pushes Y, the owner presses Merge; Y lands unreviewed. `approve-workflows` (pulls.ts:119) also takes a sha not tied to the PR's current head.
Fix: send the head sha with the action and pass `--match-head-commit`.

### sec-9-10 low (unsure): file-controlled text to the model
`describeOriginal` returns archive entry names, SQLite table names and EPUB chapter titles verbatim (describe.ts:20-22). Tar and zip names can contain newlines. I did not confirm whether the attachment text is wrapped as untrusted downstream. Fix: strip control characters and quote the list, and label it as file contents.

### sec-9-11 low: scrollback on disk
`saveShell` (shell.ts:80) writes up to 512 KB of terminal output per shell as JSON under `<dataRoot>/shells` (0600/0700). Anything printed (tokens from `env`, `cat .env`) persists after the shell ends, is restored after restart, and is deleted only by `sweep`, which runs on list/start calls. Fix: redact with `redactSecrets` before saving, and delete ended shells' files on a timer.

### sec-9-12 low: search through a symlinked folder
`one()` in `searchContents` does `lstat(path.join(cwd, rel))` (filesearch.ts:114), which checks only the last component. A tracked path `dir/x` whose `dir` was swapped for a link to `~/something` is still in `git ls-files --cached`, so its lines come back in the hits. Results go to the owner only, so the harm is small. Fix: resolve with `resolveIn`/`openChecked`.

### sec-9-13 low: Open with and drag-out
`openInEditor` 'default' accepts any file whose name matches DATA_FILE (includes html, svg) and checks the roots with `path.resolve`, not realpath, so a link named `x.txt` pointing at a script can pass (whether LaunchServices then opens the target is unverified). The roots are the whole home folder and tmp. `desktop:startFileDrag` (ipc.ts:292) has no root check at all. Only the app's own windows can call these (sender check in `handle`), so it needs a renderer compromise. Fix: realpath before the extension test, and apply `roots` to the drag.

### sec-9-14 nit
`app.get('/api/recovery/service')` (recovery/index.ts:151) has no `denyNonOwner`; it returns the plist path (home folder, user name). Fix: add the check.

### sec-9-15 nit
The inspect GET route passes `c.req.query('password')` (inspectroutes.ts:58), contradicting the doc comment that passwords travel in POST only. `spin`/`pbkdf2Sync` allow up to 1,000,000 rounds synchronously (unlock.ts:50, 143). Fix: ignore `password` on GET; cap rounds lower or move to a worker.

### sec-9-16 nit
`queryRegex` compiles the owner's regex and `searchText` runs it per line with no timeout; the 4 s budget is checked only between batches (filesearch.ts:118,122). A pattern like `(a+)+$` blocks the server. Owner-typed, so self-inflicted.
