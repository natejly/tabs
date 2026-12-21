# Independent check: T3 drift chunk server-b vs Tabs 68a506a21

35 items checked (all non-COVERED plus every third COVERED). Method: Tabs read with git show / git grep at 68a506a21; T3 commits read with git show in refs/t3code.

## Verdict summary

- Disagree (3): 9528e0d234 (exit code), 515803e606 (archived list), b4e17566f9 (right status, wrong evidence; see below).
- Agree with a correction (5): fa5043560b/0237b8470a, 986a2d46db, 63a124aa14 group, 6ef04dc1ec, 1127e1b4dc.
- All other items agree.

## Items

### SAME_BUG
1. 6d59d14f04 agree. finish.ts:21-22 sharedWorktree compares `o.cwd === s.cwd` only. assertCanMove (pull.ts:19-23) is used by routes.details.ts:70 (branch switch), pull and PR checkout. A plain-folder session in repo/sub or via a symlink is invisible to it. Also feeds rewind.ts:88, wtcleanup.ts:106 and the discard paths.
2. 92faad2271, 34bb4ed832 agree. inspect.ts:192-193 `decodeURIComponent(href)` is unguarded and runs inside the manifest loop, so a literal `%` in an href throws URIError and the whole book fails. The TOC `add` (about line 205) is also unguarded (but inside try). No fallback item handling; a missing chapter ends in "Chapter missing from the EPUB".
3. fa5043560b, 0237b8470a agree, but narrower than stated. Present in Tabs: no `~` expansion for CLAUDE_CONFIG_DIR/CODEX_HOME (found.ts:192,194, only trim); blank names are kept by pairs() (lines 38-44) and by env_http_headers (line 180). Already covered: Codex headers ARE deduped case-insensitively (`first(..., n => n.toLowerCase())` at the headers block), and env_vars blank names are filtered. JSON `headers` (jsonEntry) has no dedupe, but a JSON object cannot hold two identical keys, so only case variants remain. Fix scope: tilde + blank names.
4. 986a2d46db agree (low). T3's test used a local branch literally named `origin/topic`. Tabs prcheckout.ts:41-42 uses the short `origin/<head>` / `<owner>/<head>` as startRef (rev-parse resolves a tag or local branch of that exact name first). Same hazard, same rarity. Fix: use the fetch's FETCH_HEAD sha or `refs/remotes/...`.
5. 63468145ee agree (low). git.ts resolveBase: with no origin (or remote unknown) it runs `rev-parse -q --verify <name>`, and git ranks a tag above a branch; the resulting ref goes to `worktree add -b` (git.ts:162). With origin present it uses `origin/<name>` and is safe.
6. 9528e0d234 DISAGREE, tabs = COVERED. In T3 the `Error: ` prefix is on the SDK's `toolUseResult`, while the tool_result content text starts `Exit code N`. Tabs reads the tool_result content (timeline.ts:156 `/^Exit code (\d+)/` on `r.tail`), and its own fixtures use that shape (codeTimeline.test.ts:18-20, e2e feat-t3-style-transcript.spec.ts:11). WorkRows.tsx:64 shows the code. No bug seen; allowing an optional `Error: ` is a harmless hardening only.
7. 48d6635b1d, 1c7f143cb8, 3d45936ba5 agree (low). clishim.ts:30-35 uses resolve(), never realpath, for both the PATH entries and shimDir, so a symlinked home or PATH dir gives onPath=false and shadowedBy equal to the app's own launcher.

### NEW_GAP
8. 6ef04dc1ec agree. The T3 change is mostly perf, but the Tabs equivalent (routes.details.ts:50-61, the branch-switch picker) has a real correctness hole: locals are cut to 200, then `!local.includes(x)` tests against the CUT list, so locals past 200 reappear as remote-only, and they are unreachable. Alphabetical, no query, no paging. (The Diff base picker uses a separate recency-sorted list, git.ts allowlist for-each-ref --sort=-committerdate.)
9. 57b87a87d8 agree. wtsafe.ts:33-52 recreateWorktree and ensureFolder rebuild the folder; neither runs prepareWorktree (submodules, sparse paths) nor queueSetupActions (runner.ts:1775-1776, wttools.ts:73). A rebuilt folder also has no submodules.
10. b4e17566f9 agree on status, evidence wrong. checkpoint.ts:235 NESTED is about rewind, not review. The real condition: T3 failed when the user's `diff.ignoreSubmodules` config hid gitlink changes. Tabs runs diffs with the user's git config (no --ignore-submodules anywhere in packages; SAFE env sets only fsmonitor, hooksPath, pager), so a user with that setting would not see pointer updates in the Diff view. Tabs has no single-commit review view. Low.
11. 9a08a3d00b agree, recommend skip. Tabs forces core.fsmonitor=false on purpose (git.ts:90-91,110; routes.git.ts:63) because a repo's own config can start a program. Perf only.
12. 63a124aa14, 554a0fdabe, 1660039089, 19c44db7b1, 62da8d8e7c, 7fea651170 agree, split by part:
    - ODT: real gap. uploads/detect.ts:22-27 keeps odt/ods/odp as originals with no extracted text.
    - DOCX embedded OLE: Tabs uses mammoth (parse.ts:73), which does not read embedded object settings, so no known bug.
    - Notebook: the attach path treats .ipynb as plain JSON text. The Files viewer NotebookPreview (FileViews.tsx:224-246) prints `o.text` / `text/plain` into a `<pre>` with no ANSI or control-string stripping, so colored stream output shows raw escape text (cosmetic SAME_BUG; React does not interpret the codes). Tracebacks are shown only as ename: evalue.
13. 8b5ff313ad, 86cd0d47f9, 10f21c43a8, 987b235c0f agree (low). dictationLogic.ts:11 only strips control characters; Tabs relies on Apple Speech's own formatting (AppleSpeech.swift). No CRF/BPE subsystem, so it is closer to NOT_APPLICABLE; nothing to port.
14. a0138b02ba agree (low). reviewguide.ts:12-14 builds from git facts and a capped diff only. Forge adapters exist but are not fed in.
15. e973890169 agree. devices/index.ts:322 is the owner's UI only; outside.ts TOOLS has list_repos, list_sessions, session_status, start_session(s), send_message and no device tools. Owner-only by design; do not copy without a decision.
16. 515803e606 DISAGREE, tabs = COVERED (with a small gap). outside.ts:131 `mine` filters only `!s.discardedAt` and the agent's own sessions, so archived sessions started by that agent already show in list_sessions. They are not marked archived, and the agent cannot see sessions it did not start (by design).

### COVERED
17. 1127e1b4dc agree. git.ts:39 `submodule update --init [--recursive]` honors update=none for worktree setup (wtsetup.ts). Handoff (movecode.ts) uses a bundle and does not touch submodules, so the behaviour is covered but by a different path.
18. 31aba624e1 agree. downloads.ts:77 `name: basename(path)` follows Electron's save path; the Bot browser download goes through botDownloads.ts and boathouse-browser/download.ts, which carry the file name.
19. 6b99bc495a agree. routinerun.ts:20-50 `fresh` clears the session each run (clearRec) and keeps one waiting prompt per task; runner.ts:759 drops non-owner queued prompts on error, so nothing stays held.
20. c5fe8878af agree (by design). delegate.ts starts one session per delegated task, so there is no shared remote turn to deliver twice.

### NOT_APPLICABLE
21. 9cd641c336, 8b27095803, 7774583db3, 3cb4a58296 agree. Tabs search (server/src/search.ts, claude-code/search.ts, searchindex.ts, renderer threadFind) is in-memory/index based; no SQLite JSON payload tables (orchestration_v2, projection_threads, payload_json: 0 files).
22. 6f455be597 agree. Tabs handles `[::1]` at the URL level (daemon tabs/client.ts:19, botRelay.ts:83, sitePerms.ts:20) and no code passes a URL hostname to net.connect (only unix sockets: cua.ts:99, supervisor.ts:125).
23. ab957da81f, 1b22e76e9d agree. No NonBlockingSpawner; macOS only; plain child_process.
24. 96e39a7056, 6c2a4bafe4 agree. providers/background.ts picks the cheapest model by tierModel and price, no name regex; no text-generation connection test. Local runtime probe is plugins/local/runtime.ts:83.
25. 6913a54fda agree. codex-cli has subagents.ts (maps child threads for display) but never calls thread/archive (only notices.ts names the notification), so the restart bug cannot occur.
26. b34c65b32d agree. Cross-engine continuation is a digest (handoff.ts, continuedOn); no provider-thread compaction model.
27. 9950cb66e9 agree. No Claude-in-Chrome extension detection (grep claude-in-chrome, claudeInChrome, NativeMessagingHosts: none). Tabs reads Chrome profiles only for import (desktop/main/chromeOwnerRead.ts), a different path.
28. 7fc5165c6d agree. No cloud link; the device pairing and mesh code has no queued removal log (grep unlink/tombstone/removals: only fs unlink and spawnreg).
29. 13947a5081 agree. openInEditor.ts lists Zed by app name (EDITOR_APPS) and launches by name; no version probe.
30. 31726b96a6 agree. No server-side HTML render that inlines images. Tabs's markdown preview resolves relative images with decoding (FileViews.tsx:163-181, decodeURIComponent before resolve), and it skips any scheme, so file: URLs are not handled and not inlined.
31. 9b13413232, bad5d26a5b, 68a2567e1b agree. Antigravity exists only as an ACP agent preset (acp-engine/agents.ts:19), and no usage scanner reads other tools' transcripts or zstd; pricing is the static table providers/models.ts:30-70.
32. d327381872 agree. Only static Dockerfile apt-get lines; no apt-cache probes.
33. 42bff390ac agree. Tabs sniffs the ftyp brand only (sendmedia.ts:101, libupload.ts:17-26); no moov parsing.
34. 07098e75b5 agree, but note: an issues plugin does exist on build (plugins/issues: github, gitlab, azure, forgejo, jira, linear). It folds keys with JS toUpperCase (linear.ts:17,113), no SQL lower(), and keeps no linked-thread table. No bug.
35. a512dd69f3 agree. No viewed-files tracking (grep viewed: only unrelated chat/read state).

## Missed commits (user-facing, not in the 35)

- 565befbe70 skill frontmatter colon/trailing space: COVERED. skills.ts parseFrontmatter is a line parser (no YAML quoting step), trims values and splits on the first colon.
- 9505e40a72 remote-only bases in multi-repo worktrees: COVERED. taskfolder.ts baseFor accepts a base that exists only as `origin/<x>` and resolveBase uses the fetched ref.
- 5e687ad3be, 41526a5f34 multi-repo branch names (case collisions, parallel renames): NOT_APPLICABLE as written. Tabs uses ONE branch name for every repo of a task folder (taskfolder.ts:116 addTaskRepo), so there is no per-repo name derivation to collide.
- d7e740de0d cyclic $ref schemas in runOutput: COVERED. typedoutput.ts check() recurses over the data, never follows $ref, and the schema is JSON text, so no stack overflow (it simply ignores $ref).
- 1fefa5afea, 5958330c20 other threads' edits in turn diffs of a shared worktree: not verified in depth. Tabs refuses checkpoint operations when the folder is shared (routes.checkpoints.ts:26 isShared; rewind.ts:88), but a turn diff of a plain folder shared with another live session may still include the other session's edits. Worth one targeted check of checkpoint.ts.
- 16f65b9140 (test only) fork PR watch inheriting a stopped parent watch: not verified. Tabs has plugins/watches (engine, poll, store). Worth one check of how a forked session copies its watches.
- 9655c02e2f attachments up to 2 GiB on LAN: Tabs limits are in uploads/limits.ts; not compared. Low.
- df070d3aca (child exit shown instead of stdin write error): Tabs spawns CLIs for several engines; not checked for EPIPE handling. Low.
