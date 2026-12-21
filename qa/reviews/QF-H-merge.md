# QF-H merge-round note (fix/qa-qf-h, d35808383, PR #1775)
Verdict: changes.

The main session wrote this note on 2026-12-21 at about 06:15. QF-H passed review 6 at d35808383 (qa/reviews/QF-H-6.md), but it no longer merges with build. Build is now 64e5c75a4, and QF-H is 195 commits behind.

## Blocking

1. **Merge origin/build 64e5c75a4.**
   - Run `git fetch origin`, then merge with a merge commit. Never rebase.
   - `git merge-tree --write-tree --name-only origin/build d35808383` reports one conflict: packages/desktop/src/main/ipc.ts.
   - **The build side of ipc.ts** comes from five commits:
     - 14c810b78 QF-C1: Library and HTML content trust;
     - a1ba14468 NM-D1: window shortcuts, pop-outs, theme-first window colour;
     - e1f9851b9 NM-D1 round 3: pop-out channel test, downloadFile allowed in pop-outs;
     - d8d2b49d8 QF-J round 1: integrations fixes;
     - 35e4b47b4 i18n: nine interface languages.
   - **QF-H's side** comes from d32daaa28:
     - the `confined()` check from openInEditor;
     - `realpathSync` and `realOf()`, so link-resolved paths are judged by where a file really is;
     - the confinement added to the file drag/share check and to `desktop:openInEditor`.
   - **Keep every change from both sides.**
     - QF-H's checks must also cover any IPC handler build added that takes a file path, such as NM-D1's pop-out downloadFile and QF-C1's Library and HTML file routes.
     - For each such handler, say in the handoff note whether it already confines its path, or how it now does. Add a test for any handler you change.
   - Name every combined hunk in the handoff note.
2. **On the merged head, prove nothing was lost:**
   - QF-H's own tests pass, as do the tests of the build-side changes in ipc.ts: NM-D1's pop-out channel test, QF-C1's htmlCsp and Library tests, and QF-J's tests;
   - the desktop typecheck (node and web) passes;
   - `pnpm test:scoped --no-e2e` passes;
   - native-mac-guards.test.ts passes.

   For any red test, compare it with build's failure list: /private/tmp/claude-501/i25-m-desktop.names, plus the INT-1226 merged results in P/audit-1219/recovery/INT-1226.md. Or show it failing alone on build.
3. **Re-prove failure without the fix** for every QF-H test whose ipc.ts hunk the resolution changed, using a scratch checkout of the parent's ipc.ts.

## Also

- Add a "Merge round 7" line to P/audit-1219/prs/QF-H.md.
- Update the handoff note P/audit-1219/handoff/QF-H.md.
- Write files only with the Write and Edit tools.

## For review 7

- Check the ipc.ts resolution hunk by hunk against both parents, and check the path confinement on build's new file-path handlers.
- When QF-H passes, it joins the next merge batch. PR #1775 is already open.
