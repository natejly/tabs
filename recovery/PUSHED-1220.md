# Push all code, 2026-12-20

All pushes went to feature or backup/ branches on origin (natejly/tabs). No force, no build/main/master, no PRs, no auth failures. Each push was verified with ls-remote (sha equal).

## Needs the owner's attention (deletions pushed before the no-deletions rule arrived)

The coordinator's rule "never commit a tracked-file deletion" reached me after these were pushed. Both pushes were fast-forwards of existing remote branches, so the old tips are still reachable as the parent commits.

| Worktree | Branch on origin | Commit | Deleted tracked files | Previous remote tip |
|---|---|---|---|---|
| wt-linux-cc | fix/linux-claude-code-spawn | 1d30b39420836b88cdafc42c39aa42a1ba63f512 | 54 (ARCHITECTURE.md, QA-FINDINGS-1028.md, clients/browser-extension/*, clients/macos, mobile-ref, pnpm-lock.yaml, tsconfig.base.json, shots-crew-rooms; 15015 lines) | f9b2e3e8da5626c077291edad0119f5cba576965 |
| wt-ios-chat-first | feat/ios-chat-first | 67da1317782bd81602bea27a2e2d1457bde98d2a | 1 (Boathouse.xcscheme) plus project.pbxproj -318/+110 | cfcb2d84f093644a621f22896fe2a2004929a2b0 |

Both look like incident damage, not intentional work. Do not merge either branch. Fixing needs a remote reset to the previous tip, which is an owner-only force action, so I did not do it. wt-install-src has the same iOS change (1 deletion); it went to a backup/ branch only.

## Pushed

| Source | What | Commit | Ref pushed | Files | Excluded |
|---|---|---|---|---|---|
| wt-bg-e2e-genui-tool | uncommitted | fa42f51cc34d8f7793f7b15831201d0699080ef9 | fix/e2e-genui-tool | 3 | none |
| wt-bg-desktop-design | uncommitted | cbc13a97785b7198d4a89ecc1fbb8722bda7e62e | fix/base-green-desktop-design | 11 | none |
| wt-bg-desktop-logic | uncommitted | 17695d66bde9b304a65cd8a026f5b53c9a8e1f50 | fix/base-green-desktop-logic | 13 | none |
| wt-bg-server-coding | uncommitted | 8804189e703ccccbfce70d3600d1e9def8561ec4 | fix/base-green-server-coding | 12 | none |
| wt-install-src (detached) | iOS project | 9bbfe4610d8ff2d5d84fe948d953bc4974d2e5a0 | backup/wt-install-src-20261220 | 2 | none |
| wt-ios-chat-first | iOS project | 67da1317782b | feat/ios-chat-first | 2 | none |
| wt-linux-cc | see above | 1d30b39420836b8 | fix/linux-claude-code-spawn | 54 (all deletions) | none |
| wt-tri-server-core (detached) | server triage | 5478603b4c4444c211eaea34205562eb64481431 | backup/wt-tri-server-core-20261220 | 27 | none |
| wt-tri-two-chats (detached) | e2e two chats | 8ddbbe1c56725d08a3f35efe9085453744d51b8f | backup/wt-tri-two-chats-20261220 | 6 | none |
| wt-triage-core (detached) | server tests | 415f88a6bb408e78a4b7c57c7678bc15fe5cd5c3 | backup/wt-triage-core-20261220 | 3 | none |
| wt.noindex/health-3 | build-health fixes | def30fb8690690e572d3793b2ab11953ff785e5c | fix/build-health-3 | 17 | none |
| wt.noindex/nm-s1 | NM-S1 partial | 896fd2b85f5822d880713e2e90eecbdc42b31b4a | feat/native-mac-nm-s1 | 43 | none |
| wt.noindex/nm-shots (detached) | config file | 1a85de2d4d1d4ce0e42fa2314db378287794d368 | backup/nm-shots-20261220 | 1 | none |
| wt.noindex/qa-base (detached) | 4 regenerated PNGs (each under 1 MB) | 6c0edbf2b9afc7c3a124b9b0e8623d3eef978c40 | backup/qa-base-20261220 | 4 | none |
| wt.noindex/qf-qf-b | QF-B | df2e808c4ebaa39d0de3960b3450d403924597e4 | fix/qa-qf-b | 13 | none |
| wt.noindex/qf-qf-e2 | QF-E2 | d20337f89e786c23f25d3bb6df2ff64a00e55752 | fix/qa-qf-e2 | 38 | none |
| wt.noindex/qf-qf-f1 | QF-F1 | 612ae4430792f381814b633ade7723778cbfd44b | fix/qa-qf-f1 | 44 | none |
| wt.noindex/qf-qf-c1 (mid-merge) | temp-index snapshot, parents HEAD + MERGE_HEAD, 3 files still conflicted (UU) | a86fcfdaac1f185a799d9c94df976cc28a1c7420 | backup/qf-c1-merge-wip-20261220 | 68 | none |
| app (owner checkout) | temp-index snapshot, parent HEAD | 31198e26c8b7a5c117424aeea1d0e358ff38d669 | backup/app-checkout-untracked-20261220 | 1 (.gitattributes) | .superpowers/ (34 files, scratch), packages/desktop/native/notch/.build (SwiftPM build output, incl. an embedded repo). native/notch holds nothing else: the Swift sources are gone. |
| local branch fix/audit-a10-files-move-data-loss | 1 unpushed commit (merge of origin/build) | 9e247834dcb6acfce8641bdc860e1599f635db8f | fix/audit-a10-files-move-data-loss (fast-forward) | n/a | n/a |
| stash 0 "lockfile cpu churn" | stash | 8b1b02003379cfe0b305264f597389da40c9081a | backup/stash-app-0-20261220 | | |
| stash 1 "pre-port keepalive/terminal/settings" | stash | cc3589bd14d47b89377f296677e821155dc75af1 | backup/stash-app-1-20261220 | | |
| stash 2 "WIP on fix/qa2-e2e-d" | stash | 0b0f7352f1d0083c530068d41c8e553672a6c133 | backup/stash-app-2-20261220 | | |
| stash 3 "WIP on feat/settings-ia" | stash | 4082d3b237d0a7942b141f5279097df343cf4637 | backup/stash-app-3-20261220 | | |

The four stashes are shared by all worktrees (one stash list), so they are pushed once, labelled app.

Verification: the second inventory shows every unskipped worktree with dirty=0 and unpushed=0, except app (3 untracked, snapshot pushed, status unchanged) and qf-qf-c1 (still mid-merge, 68 entries: 11 A, 54 M, 3 UU; HEAD 442346321, MERGE_HEAD f1961cda9, unchanged).

## Protected PR branches
fix/qa-qf-e1, fix/qa-qf-h, fix/qa-qf-d1, feat/native-mac-nm-d1: worktrees were clean with nothing unpushed. I added no commit to them; local and remote shas match (750802b5e, 5181a048f, bf6caabfa, 11908e52b).

## Skipped (read-only counts)
- Locked Tabs sessions (8 under app/.claude/worktrees: context-monitor-update-immediate-8e32, for-the-repo-kigo-382b, hello-14b1, hi-5675, rebuild-and-reinstall-tabs-92d9, rebuild-tabs-with-codex-9cc0, remote-coding, test-session-repo-overview-d3b7): each dirty=0, unpushed=0. The unlisted agent-ab2e0f7dfd2cf876f also dirty=0, unpushed=0.
- Prunable, folder missing (11): wt-bg-e2e-two-chats, wt-bg-server-engines, wt-chrome-tabs, wt-design-shots, wt-md-outline, wt-queued-all-grey, wt-run-build, wt-skip-covers-all, wt-skip-red, wt-triage-desktop-logic, wt-unified-composer. Not pruned. Their work, if any, could not be read.

## Failed
Nothing failed. No auth errors.
