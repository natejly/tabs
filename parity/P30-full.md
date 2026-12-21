## P30 PR code review and agent hand-off (full pass)

Builds on the merged Pull requests page (#1641, P29) and the diff viewer (#1607, P08). Everything is unverified against a real account: gh is faked in tests only. The pulls plugin stays off by default and owner-only.

### Rows built
- git-review-42 PR code tab: "Files changed" tab on the PR detail, using the shared diff viewer (tree, find, split, viewed marks) via `PrDiffFiles`. Scope all commits or one commit, wrap, hide whitespace (client-side, `diffws.ts`), hide test files. Review threads draw under their line with reply, resolve/unresolve and edit; threads not on the diff (outdated, or other lines) are listed under "Other conversations". A diff GitHub refuses as too large falls back to the file list; a file GitHub withholds shows that plainly.
- git-review-43 Submit a review: "+" in the line gutter adds a pending line comment, kept on this device (localStorage) until a review is submitted as Comment, Approve or Request changes with a summary (one GraphQL `addPullRequestReview`). Approve is two presses from the header. If commits were pushed, a banner offers "Load new commits"; merge and review submit refuse until they are loaded (server compares the head sha).
- git-review-47 Check out a PR into a thread: owner start takes `pr` (address, `#42`, `gh pr checkout 42`); `prcheckout.ts` fetches the head, same-repo PRs track `origin/<head>`, fork PRs get a head remote named after the fork owner and track it; falls back to `pull/<n>/head`. New worktree or switch the current folder. The session links the PR. Dialog on the PR page picks the folder (approved GitHub folders matching the repo), where, and the agent.
- git-review-48 Hand PR context to an agent: Add to chat (appends to a session composer), Fix in a thread, Ask a question (per comment/review item and per thread), Fix failing checks, Resolve conflicts. Text lands unsent in the composer.

### Left out
- Multi-line (range) line comments: the gutter button comments on one line. Not a listed reason; follow-up. (The server already accepts `startLine`.)
- Paged loading of very long diffs is the viewer's existing 400-line windowing; per-file on-demand fetch of withheld large files is not built: reason 2, GitHub's REST file list omits the patch for those files and there is no API that returns it.

### Settings added
None. New allowlist entries: gh `pr diff`, commit diff, file list, review threads, thread resolve/reply/edit, `addPullRequestReview`; git `remote add` (GitHub https only) and `switch -c <branch> <ref>`.

### QA should check later
Real GitHub: thread shapes (`reviewThreads`, `diffSide`), `addPullRequestReview` with `event` plus `threads` submitting in one call, the large-diff fallback, fork checkout (remote add, tracking), current-folder switch, hide whitespace on real patches, hand-off drafts landing in the composer, glass and light/dark of the new line blocks.

Merged during the owner's QA skip (2026-12-19); QA pending before install.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
