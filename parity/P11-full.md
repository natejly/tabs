# P11 rest: commit on a new branch, writer model, branch naming, git progress (PR into build)

First pass was #1608 (per-file commit dialog, PR text, style settings, phase + elapsed). This pass builds the rows it left out.

Built:
- git-review-17: "Commit on a new branch" in the Commit sheet. On the base or a protected branch the sheet now offers it (forced on, name prefilled) instead of refusing. Server: POST /git/commit takes `newBranch`; one new allowlisted git shape `switch -c <ref>`; the name must match BRANCH_NAME, not be a protected name, not exist; the session follows to the new branch so Push and Open PR work on it. View gains `protectedBranch`.
- git-review-18: writer-model setting (`writerModel`, registry coding.writer-model, ModelField select, default = background model) used by commit message and PR text; model-chosen branch names via POST /git/branch-name (used by the sheet).
- git-review-19: GET /git/progress (phase, hook, last output line, elapsed), POST /git/cancel (aborts the git child; finished commits stay), sheet shows the line, a Stop button, and the PR toast gets an "Open PR" action (CodeDiff). Hook name: git does not name hooks, so it is labelled by phase (pre-commit / pre-push) when the repo opted into hooks.
- git-review-28: `branchNaming` ('static' default | 'semantic' | 'custom') and `branchNotes` (registry coding.branch-naming); new task branches get feat/ fix/ etc. from the background model (8 s timeout, falls back to prefix + title) or a model-written name from the owner's instructions.

Left out: none from the four rows. Note: the start card's branch preview (tools.ts) still shows the static name.

Settings added: coding.writer-model (default background model), coding.branch-naming (static; notes empty).

QA later: protected branch with changes: Commit offers a new branch, commit lands there, Push/Open PR work; Stop during a push; repo with hooks on shows pre-push + last line; semantic naming creates feat/... branch; PR toast Open PR; writer model pick changes the Suggest message model.
Typecheck: server (only cli-chat baseline), desktop (ModelSelect baseline), protocol clean. Unit test: branchname.test.ts. Pre-existing failures seen: worktreesettings.test (routines init cycle), settingsFreeze shortcuts, settings-registry ids test ('tools.share').
