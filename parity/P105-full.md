# P105 Multi-repository projects and worktree threads (full pass)

Rows built: threads-projects-57, git-review-34, terminal-files-60. Rows left out: none.

Built
- Discovery (multirepo.ts): repositories inside the project folder (one level, plus one inside non-repo folders), worktrees of other repos and submodules skipped, `ignoreRepositories` from .tabs/project.json, tracked folders per computer (CodeRepo.folders, up to 128), `.code-workspace` scan, 8-or-fewer selected by default, empty repos excluded.
- Task folder (taskfolder.ts): one worktree per chosen repo on the session branch under `<parent>/<leaf>/<project>`, links for plain-folder files, external folders as the agent's extra folders, rollback on failure, add a repo to a running session, removal on delete/cleanup. Layout commands receive TABS_WORKTREE_REPOSITORIES.
- Rewind/undo/redo restore every repository (checkpoint.ts extraDirs); skipped repos are reported.
- Git actions per repository: same commit/push/PR routes at `/sessions/:id/repos/:n/git` (gitScope); modified submodules are listed as their own repository.
- UI: Settings > Projects Repositories field, New tab repositories control, Details repositories list + add, commit sheet repository picker.
- Test: multirepo.test.ts.

QA later: real multi-repo start in the app, plain folder + git project cases, rewind across repos, PR per repo against a fake forge, delete with dirty repo, remote machine projects (not supported, task folders are server-only).
Settings added: none (tracked folders live on the project record).
