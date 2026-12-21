QF-H: files, archives and git hardening (sec-9)

## Summary

- Fixes sec-9-01 to sec-9-16 from `audit-1219/qa/sec-9.md`, each at its root (spec: `audit-1219/qa/fix-QF-H.md`).
- Archives and files: a malformed tar can no longer hang the server (sec-9-01); zip, EPUB and OpenDocument inflate under hard caps (sec-9-02); SQLite files can no longer run their own views or CTEs (sec-9-03). Inspection runs in the extract worker with a timeout.
- Git: one shared hardening list now stops a repo's own config from running programs (sec-9-08). This covers hooks, pagers, fsmonitor, ssh and proxy commands, gpg and editors, filter and diff and merge drivers, and upload-pack. It applies to every git call, including status, log and clone reads (rounds 1 to 5). Turn diffs skip secret files (sec-9-05).
- Pull requests: `code_pr` is tied to the project's own repo (sec-9-06). Merge is pinned to the reviewed commit (sec-9-09). The GitHub token no longer reaches a worker (sec-9-07).
- Other: file and branch names reach the Bot as quoted text (sec-9-10); terminal scrollback is redacted (sec-9-11); content search stays inside the root (sec-9-12); Open in editor and drag judge the real path (sec-9-13); recovery GET is owner-only (sec-9-14); passwords are POST-only with a 10-per-minute limit (sec-9-15); typed regex has a size and time limit (sec-9-16).
- Round 6: remote session diffs returned no patch, because the pinned empty `diff.external` ran as a program named "" on another computer's git. `remoteGit` now goes through `argvOf` (`--no-ext-diff --no-textconv`).
- Round 7: merged origin/build 64e5c75a4 (one conflict, `packages/desktop/src/main/ipc.ts`, resolved by keeping both sides). Build's `desktop:downloadFile` and `desktop:readTextFile` judged paths lexically, so they now judge the real path (`fileOps` confinement, `real` option).

## What the owner will notice

- Remote diffs work again, and a repo's own external diff program never runs on a paired computer.
- A home or temp folder that is a link to another volume (for example `~/Projects` pointing to `/Volumes/x`) can no longer be downloaded from or read through the app. This now matches how Open and drag already behave. It is by design: confining by real path is the point of sec-9.
- Merge buttons send the reviewed commit; if the head moved since the review, the merge is refused (409).
- A password-protected file locks for a minute after 10 wrong guesses (429). Passwords in a GET are ignored.
- A Bot using `code_pr` on a repo other than the project's own is refused. A renamed or transferred repo, or an unusual remote URL, is refused too (fails closed).

## Tests

- New: `files/inspect.security.test.ts`, `claude-code/git.harden.test.ts`, `claude-code/prtools.confine.test.ts`, `desktop/src/main/fileOps.confine.test.ts`.
- Added to: runner (token, status read with a clean filter), pulls, shellpersist, filesearch, recovery, openInEditor, remotefiles (two tests, both fail before the round 6 fix).
- Round 7 (review 7): `tsx --test` on fileOps.confine, openInEditor and fileLink gives 11 pass, 0 fail. `fileOps.confine.test.ts` fails on build's `fileOps.ts` (0 pass, 1 fail) and passes with the fix.
- Typecheck: desktop (node and web) and server `tsc --noEmit` exit 0.
- `pnpm test:scoped --no-e2e`: 381 pass, 0 fail (server) and 7 pass, 0 fail (desktop).
- Review 6: every `claude-code/*.test.ts` gave 1827 tests, 1809 pass, 16 fail, 2 cancelled; all failures are on origin/build already or come from Cursor not being installed on the review machine. Checkpoint, routes.git and remotefiles re-run alone: 66 of 66 pass.

## Review

- Reviews `audit-1219/qa/reviews/QF-H-1.md` to `QF-H-7.md`: rounds 1 to 4 asked for changes (git drivers and hardening, inflate bombs, password rate limit); round 5 passed; round 6 passed after the integration finding `QF-H-int1.md`; round 7 passed after the build merge (`QF-H-merge.md`).
- The passing verdict is review 7 at 752bad785, with no blocking items. The branch head `origin/fix/qa-qf-h` is 752bad785, so it equals the reviewed head.

## Notes

- Minor items left, from review 7: `allowed()` and `confined()` check the lexical path first, so a path reached through a link to a root is refused (fails closed, same as before). Reviews 5 to 6: a gap of milliseconds between listing repo config and running git; the remote path has no `GIT_ATTR_SOURCE` hardening (the daemon's policy gates it).
- Limits: `dmg` inspection stays on the main thread; a git config key whose program name is not in the list (a future git feature) is not emptied.
- The main session tests this head merged on build and lands it as a merge commit pinned to the reviewed head.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
