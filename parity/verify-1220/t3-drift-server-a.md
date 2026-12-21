# T3 drift, chunk server-a (82 commits, 2026-12-19 to 2026-12-20)

Tabs read at build commit 68a506a21 (git objects only). T3 read through git show in refs/t3code.
Commits read: 82. Internal only (no item): 10 (19291d0457, f845b1141f, 04bfea2130, 289a4471b9, dd077d8de4, 4606446aae, 0908160a3e, dad9b96c3b, 49fd64eaeb, a7871cf317).

## Counts by status (41 items)
- COVERED: 17
- SAME_BUG: 9
- NEW_GAP: 8
- NOT_APPLICABLE: 6
- PLANNED: 1

Paths below are under packages/server/src/ unless noted.

## NEW_GAP
1. [medium] fea0b309ad 9ed7a43470 9a18eb312c 37491ea6dd 332bff2502 615eca3d97 d5dbb11a20 e798ca5683 ec7ac5d746 29d5adbaa5. T3 reads RTF, ODT/ODS/ODP, EPUB and .ipynb attachments as text for the agent (Symbol font, position tabs, spaced super/subscripts, form check boxes, empty ODT tables, EPUB spine ids with spaces, notebook Markdown placeholders, CSI P in saved output). Tabs has no extraction for them: uploads/detect.ts:22-27 files epub, odt, ods, odp as "other" with no extracted text; rtf is not listed; no ipynb extractor (search for rtf|epub|odt|ipynb in uploads/ and plugins/files finds only viewers and a thumbnail list). Proposal: add RTF, ODF, EPUB and ipynb extractors to uploads/parse.ts (worker pool) and port these quirks with their tests.
2. [low] cb038ea3f0 c4cf149bd5 5adda9b2be 98bac8e1ae 8d394896d6 8ed3065892. T3 keeps superscripts/subscripts, Word form check boxes and drop-down choices, Symbol-font glyphs and omits empty heading markers in DOCX/PPTX/XLSX text. Tabs gets DOCX text from mammoth HTML with all tags stripped (uploads/parse.ts:73-80, so m2 for m^2 and no check box state), PPTX text from plain a:t runs (parse.ts:172-173) and XLSX from SheetJS formatted cells. Empty heading markers cannot occur (tags removed). Proposal: map sup/sub to ^ and _ markers in docx(), add baseline handling in runs(), emit check box state.
3. [low] ae3a66a81c fec207e353. T3 speech cleanup fixes clock/time-range formatting in dictation. Tabs dictation sends the clip to Whisper (plugins/transcription/whisper.ts) and inserts the text as is; no rule-based cleanup (search o'clock, a.m., inverse text normalisation: none). Proposal: nothing now; only needed if a local speech engine is added.
4. [low] f522f52209. T3 recognises versioned Ruby shebangs (ruby3.2) on extensionless files. Tabs renderer lib/fileText.ts:54-62 shebangLang knows only sh/bash/zsh, python, node-family: Ruby (and Perl, PHP) not detected at all. Proposal: add `ruby[\d.]*` and others to SHEBANG.
5. [low] 1207078db5 447ef92d59 c8d5e8f2c0. T3 session message search perf plus accent and CJK pair matching. Tabs session search is FTS5 unicode61 remove_diacritics 2 (plugins/claude-code/search.ts:19): accents covered, but CJK text is one token per run so substring search in Chinese/Japanese fails. Proposal: index CJK bigrams (or use the trigram tokenizer) for the body column.
6. [low] e3e811cf64. T3 detects that an SSH device host is this very computer by reading current network interfaces. Tabs devicepanel/sources.ts has ssh sources with no check that the host is the local Mac (search networkInterfaces in plugins/devicepanel and sshenv: none). Proposal: refuse or warn when the host resolves to a local address.
7. [low] ecd58acbcb. T3 workflows poll issue trackers and recover after a partial listing. Tabs workflows have only an issue step (workflows/agent.ts:248-252), no issue-opened trigger (search trigger in plugins/workflows: none). Proposal: if an issue trigger is built, treat per-scope errors as incomplete, not empty.
8. [low] 6061e69512 424942268d. T3 PR discovery reads only HEAD and default branch (no working tree scan) and runs background PR reads in a low-priority lane. Tabs plugins/claude-code/facts.ts:45-70 gather() runs status --porcelain, diff and ls-files --others after every turn with the PR check on a large repo. Proposal: take the PR lookup branch-only; keep tree scans for the turn summary.

## SAME_BUG
9. [low] 6f05e8a8f3. Branch list when a removed worktree folder remains. Tabs routes.details.ts:50-56 /branches answers 409 "The working folder is gone" when the folder is missing, and "Branches could not be read" when a leftover folder is not a repo; it never falls back to the repo root as T3 now does. Proposal: fall back to repoOf(...).path.
10. [low] 4d8b4dbf1a. OAuth refresh versus sign-out race. Tabs plugins/mcp/oauth.ts:294-307 refresh() awaits the token call then writes the new sealed tokens into the record unconditionally; signOut (oauth.ts:347-352) revokes and clears tokens. A refresh in flight when the owner signs out lands after it and stores a fresh, unrevoked token pair. Proposal: refresh writes only if the stored sealed secret still holds the refresh token it started with.
11. [low] 65285474f4 dbc079265d 7e7d9b63b8. Symlinked path aliases of one checkout. Tabs control.ts:27-44 uses realpath for the start clash and resume checks, but finish.ts:21-22 sharedWorktree compares o.cwd === s.cwd as plain strings, and wtcleanup.ts:106 and finish.ts:33 rely on it, so a session reached through a symlink alias is not seen as sharing a worktree. Proposal: compare realpaths in sharedWorktree.
12. [medium] e4e81c31c1. Cleanup acts on a stale check. Tabs finish.ts:25-47 cleanupWorktree checks sharedWorktree at the start, then awaits gather and runAutomatic settle scripts (can run minutes) before removing the worktree and pruning checkpoints; no re-check that the session was resumed or that another session took the folder. pollPrs (finish.ts:83) checks s.live before refreshPr, and finish.ts:71 calls cleanupWorktree after more awaits. Plain git remove refuses a dirty tree, but a clean one under a just-resumed session is removed. Proposal: re-check live, queued and sharedWorktree immediately before removeWorktree/prune.
13. [low] c4b146bbc9. Settle versus a new PR watch. Tabs lifestate.ts:16-26 autoSettleDue ignores linkedPrs[].watch, so a session whose PR is being babysat is auto-settled after the idle days (keepPrs defaults off) while prwatch.ts:147-160 keeps polling it. Proposal: skip auto-settle while a watch is on.
14. [low] e8727667a6. Device close when power-off fails. Tabs devicepanel/sim.ts:22 shutdown swallows a failed simctl shutdown; tools.ts:41-42 device_close clears opened.udid first and answers "turned off". The panel loses the device while it still runs. Proposal: propagate the error and keep the entry.
15. [low] b082c8812c 88dd2b8920 5a4a5920ec. Thread handoff when the reply is lost or the receiver restarts. Tabs movecode.ts:172-190 continueOnMachine sends one POST (600 s) and on any failure says "stays here, unchanged"; acceptContinue (movecode.ts:107-155) has no idempotency on h.id, so a lost reply after the receiver created the session leaves two live copies and a retry makes a third. Proposal: receiver records the sender id and answers a repeat with the same session id; sender retries confirm before giving up.
16. [low] a5799bfd89. Webhook replay keys. Tabs routines/hookrules.ts:206-221: with coalesceSec the delivery key is saved as seen when the batch is queued, but the timer's fire() result is ignored (line 218); if admit refuses (routine paused) or the server restarts the delivery is lost and a retry is dropped as duplicate for 7 days. Proposal: save the key when fire succeeds.
17. [low] 3261011ea2. Folder probes on macOS privacy-protected folders. T3 caps concurrent probes because each call can hold a thread about 5 s. Tabs does the same probes synchronously on the main loop (fs.existsSync(s.cwd) per session in wtcleanup.ts:103, finish.ts:30, prwatch.ts, routes.details.ts:54), which would block the whole server on such a folder. Not reproduced; only the pattern is shown. Proposal: async stat with a small permit pool in the periodic sweeps.

## COVERED
18. [low] 781a72173f e06509db9b. Regex whitespace in content search. Tabs filesearch.ts:65-68 compiles the raw query with new RegExp (no word joining), so spaces and tabs are kept.
19. [low] 0db66bc2b5. M4A with 64-bit box sizes. Tabs sendmedia.ts:101 reads only the ftyp brand bytes, no box-size walk.
20. [low] 5d75f23fda. Skills with bracketed argument-hint. Tabs commands.ts:27-49 readMeta is line based, no YAML parse, so brackets cannot make a skill "malformed".
21. [low] 7ec969f9b0. macOS zsh login shell. Tabs shell.ts:130 starts the owner's shell with ['-l'].
22. [low] 08808dccee. Failed turn diff. Tabs checkpoint.ts:189-194 takes the end checkpoint when a turn ended idle, stopped or failed.
23. [medium] 121f8b82a4. Revert keeps force-added ignored files. Tabs checkpoint.ts:112-122 starts the snapshot from a copy of the real index (staged entries kept) and undo skips ignored paths via check-ignore (:285-286).
24. [low] 7232da450a. Commit selected staged ignored files. Tabs routes.git.ts:319-321 runs git add -- and git commit -- on the picked paths without rebuilding the index.
25. [low] 6bdb7f014a. Fork and side chat inheritance. Tabs handoff.ts:340 and sidechat.ts:52 build a new record from fresh(), not a spread copy, so no rewind, limit recovery or settle state carries over.
26. [low] 022896978f. Issue key lookup with uppercase non-ASCII. Tabs issuelinks.ts:12 compares url.toLowerCase() in JS (Unicode aware).
27. [low] fc9cb6b8e2. Long background command in list output. Tabs sdkmsgs.ts:31 cuts task descriptions to 200 chars and keeps 30 tasks.
28. [low] 2c8322303d. Repository added later starts from the thread's base. Tabs taskfolder.ts:129 uses base ?? s.taskRepos[0].base.
29. [medium] 91aefe9295. Resume a message after a missing folder. Tabs wtsafe.ts:45-55 ensureFolder (called runner.ts:2107) rebuilds the folder from the branch, and tells the owner.
30. [low] 89600d01d2. Unlock hint for an interrupted worktree. Tabs git.ts:174-178 removeWorktree unlocks first and relocks on refusal; no creation-lock reason to explain.
31. [medium] e91123a268. Rewind re-reads context under the lock. Tabs checkpoint.ts:171-192 and 406-423 run turn captures and moves in one per-session chain and plan() compares files to the expected snapshot.
32. [low] 0ad938c20c. Secret request retry. Tabs vault/tools.ts:86-87 refuses an existing name and saves once; no stale values kept.
33. [medium] ac7c80d68b. Pairing code and revocation race. Tabs devices/index.ts:309 pair/start is owner-only and the owner token is never revoked (auth.ts:174).
34. [low] 8d3fecec43. Project override merge. Tabs routes.projectdefaults.ts:32-40 reads and writes the whole config synchronously after the body is parsed (no await between), replacing the project's defaults. A stale form can still replace other keys.

## PLANNED
35. [low] 776ba4e3bf. Tracker credential disconnect and resurrection. Queued as INT-4 (connection lifecycle: revoke, Disconnect). Existing Linear and Jira keys in plugins/issues use vault keys.

## NOT_APPLICABLE
36. 862b763cf5. Renamed branch for task folder repositories. Search: no branch rename in plugins/claude-code (git.ts allowlist has only branch -d and --list).
37. 8b66aa9c29 9fc81c7a4b f5b0910400 afc2d1a659 5f87471233. T3 orchestrator thread locks: restart continuations, remote question wakes, settle script slot, PR watch dispatch. Search: no withLock, restartContinuation, remoteChild or pending settle queue in packages/server/src. Tabs settle (flags.ts:8-16), snooze and prwatch.ts are synchronous record changes with a busy flag; runAutomatic (projectactions.ts:37-43) runs per session.
38. 690522a72f a8beef1771 7a8c9769b6 18769836d0. T3 service launcher preflight, self update and managed relay tunnel. Search: servicePreflight, serviceLauncher, ManagedEndpoint, CloudLink: none; Tabs updates through electron-updater in packages/desktop/src/main/updater.ts.
39. 82ce7cbb3e 7bc4535534. Cross-process credential and install locks (Codex ChatGPT auth, Antigravity install). Search: no lockfile use in packages/server/src; Tabs uses one server, ChatGPT sign-in via siwc (plugins/chatgpt/session.ts) and a managed agy copy (providerupdates/antigravity.ts) with no lock.
40. 3b749dc6e0. Remote device hub stop. Search: no hub process or nohup in plugins/devicepanel or sshenv; remote commands are one-shot ssh calls.
41. 256c036d34. Retried attachment send after rejection. Search: no command receipts or commandId replay in plugins/claude-code (only goal.ts idempotency key).
