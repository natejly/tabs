# P106 Multi-repository diffs (full pass)

Rows built: git-review-13. Rows left out: none.

- Server: `?repo=<name>` on the session diff, refs, commits and commit-diff routes reads another repository of a multi-repository session (diffrepo.ts, its base from the repo's own ship/result record). Turn diffs tag each file with its repository (`CodeDiffFile.repo`).
- Desktop: a Repository picker beside the scope picker (Branch, Uncommitted, Commits); Turn shows "All repositories" with files and tree grouped by repository. Open-in-editor uses the picked repo's folder; Open file tab is hidden for non-primary repos.
- Settings added: none.
- Tests: server diffrepo.test.ts, desktop diffModel.test.ts (groupRepos/repoTree). Typecheck: no new errors in server, desktop (preexisting ModelSelect and cli-chat errors remain).
- QA later: a worktree session over two repos: pick each repo in Branch/Uncommitted/Commits; Turn groups by repo; submodule repos are not in the picker.
