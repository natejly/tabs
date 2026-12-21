# P10 Live git status, pull, branch picker (full pass, feat/parity-p10-rest)

First pass merged as #1541 (git-review-15 partial, -20, -21 partial). This pass builds what it left out.

## Rows built in this pass
- git-review-15 (rest): per-file +/- counts in the git view (`GitFile.add/del` from `diff --numstat HEAD`, new untracked text files count all lines; shown in the Commit dialog); a pushed `codegit` SSE event (ahead/behind/changed-file count change, from a round-robin sweep on the plugin tick) that the open Details panel subscribes to, so its poll drops from 8 s to a 60 s fallback; configurable fetch interval.
- git-review-20 (rest): Pull and branch switch/create now work for sessions on another computer, through its daemon (Details also reports behind/ahead for them).
- git-review-21 (rest): check out a pull request by number or web address ("Check out pull request..." in the Details git menu; local branch `pr-N`, `mr-N` on GitLab; address must match origin); keyboard shortcut Mod+Alt+B (coding tab keys) opens Details and the branch picker.

## Left out
None.

## Settings added
- `coding.fetch-interval` (CodeConfig.fetchMinutes): 1, 5, 15, 30, 60 minutes or never. Default 5. On the Worktree section of the coding settings.

## QA later
- Real repo: change origin, watch Details flip to "Pull (n behind)" without reopening it; commit in a terminal and see the changed-file count follow.
- Commit dialog shows +N -M per file.
- Check out a PR by number and by URL on a GitHub repo; a URL for another repo is refused; two sessions in one folder refuse.
- Session on a paired computer: Pull, Switch branch, New branch.
- Mod+Alt+B with Details closed and open.
- Fetch interval select: Never stops background fetches (auto-pull then does nothing).
