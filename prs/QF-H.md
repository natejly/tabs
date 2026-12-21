# QF-H: files, archives and git hardening

Fixes sec-9-01 to sec-9-16 (see audit-1219/qa/fix-QF-H.md for each finding, the fix and its test).

Round 6: remote session diffs returned no patch because the pinned empty `diff.external` ran as a program named "" on another computer's git. `remoteGit` now uses `argvOf` (`--no-ext-diff --no-textconv`). Tests: remotefiles.test.ts (two, both fail before the fix). origin/build 2548415c6 merged, no conflicts.

Behaviour the owner will notice: remote diffs work again; a repo's own external diff program never runs on a paired computer.

Merge round 7: origin/build 64e5c75a4 merged (one conflict, packages/desktop/src/main/ipc.ts, resolved keeping both sides). Build's `desktop:downloadFile` (allowed in pop-outs) and `desktop:readTextFile` judged paths lexically, so a link under home or tmp could hand out a file from elsewhere; both now judge the real path (fileOps `real` option, test `fileOps.confine.test.ts`, fails on the parent's fileOps.ts).

No UI change, no screenshots.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
