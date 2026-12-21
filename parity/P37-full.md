# P37 Worktree lifecycle, setup progress and cleanup (full build)

Branch feat/parity-p37 (no earlier PR existed). Built on origin/build 3409b3783.

## Rows built in this pass
- git-review-33 Delete worktree with its thread: DELETE takes ?worktree=remove|keep; the delete dialog has a checkbox; setting `deleteWorktreeWithThread` (ask default / always / never) decides when the caller names none. Plain remove only; git keeps anything holding work. Kept worktrees are unlocked.
- git-review-32 Automatic worktree cleanup + settings-misc-41 storage cleanup + threads-projects-59 cleanup part: rules (inactive days, days after settled, PR merged, no commits), keep level (uncommitted | any local files), per-repo override (follow / never / own rules), runs at startup (90 s), on a config change and hourly, off by default; "Clean up now" with Preview and a report (removed with rule and bytes, kept with reason, orphaned, failed); retention in days for browser captures and rotated server logs.
- git-review-27 Worktree setup progress: stages check, fetch, checkout, submodules, sparse, start with percent and a tail line; GET /api/claude-code/setup/:id, POST .../cancel aborts the git child and create() takes back the worktree it made.
- git-review-30 Submodule, sparse checkout and nested-repo refusal: `worktreeSubmodules` recursive (default) | top | skip; per-repo `sparsePaths` (cone mode, allowlisted shape, path regex); a folder inside a git repo with none of it committed is refused with the repo root named.
- git-review-36 Agent worktree tools: `worktree_list`, `worktree_status` (read-only, no card) and `worktree_handoff` (not offered to Claude Code, which has EnterWorktree; asks through the session's own gate) on the session's loopback host.
- git-review-26 Worktree threads: per-session base branch (New tab "Base branch" chip, `base` on the start request, refs route). Existing-worktree start was already in the New tab.

## Left out
- git-review-26 (same prompt to several models, one worktree each): reason 4, owned by P38 (no feat/parity-p38 PR merged).
- git-review-26 (mode shortcuts): reason 4/none found in evidence beyond P38's send variants; not built.
- git-review-32 third keep level "edited tracked files only": reason 5, it would need `git worktree remove --force`, which the git allowlist and CLAUDE.md forbid; two levels built.
- git-review-27 "run setup script" stage: the script is git-review-29 (other package); the stage is not shown.
- threads-projects-59 branch naming (git-review-28, P11) and fast APFS checkout (git-review-31, P107): other packages.

## Settings added (registry ids, all in Settings > Coding > Worktrees)
coding.worktree-delete (ask), coding.worktree-submodules (recursive), coding.cleanup (off), coding.cleanup-repo (follow general), coding.retention (0 = keep), coding.cleanup-now.

## QA later
- Delete a session with and without the checkbox; a dirty worktree must stay.
- Start a New worktree on a large repo: stages move, Cancel leaves no worktree or branch.
- Repo with submodules and with sparse folders; a nested untracked folder is refused.
- Enable a cleanup rule, Preview then Delete now, read the report; check locked/live/shared worktrees stay.
- Capture/log retention: no current writer of `<data>/captures`; only rotated `server.log.N` files are swept today.
- Codex/Cursor/Grok session: worktree_handoff card and that the next turn runs in the new folder (the running shell does not move; the tool text says so). Unverified live.
- Test note: wtlifecycle.test.ts imports testutil/fakesdk first because the coding plugin graph has an import cycle that fails when a test starts at some modules (worktreesettings.test.ts already fails alone on origin/build).

---

# Second pass (rest of the package)

## Rows built in this pass
- git-review-26 (mode shortcuts and "new thread in this worktree"): `Mod+Shift+X` flips the start box between New worktree and Current checkout (T3 mod+shift+x); `Mod+Alt+N` opens the start box on the open session's project with that session's worktree picked (T3 mod+shift+l, which Tabs already uses for the model picker). Both are in appChords.ts, the cheat sheet and Settings > Keybindings, rebindable. Fan-out to several models was built by P38 (#1656, merged).
- git-review-27 setup-script stage: a "Queueing setup actions" stage between sparse and start, listing the project file's on-create actions (git-review-29, P12 #1616 merged); skipped when none. The actions themselves run right after the agent starts (output in the session), so the stage reports what is queued rather than blocking the start.
- git-review-32 / settings-misc-41 third keep level: "Only edited tracked files": a worktree whose only change is new untracked files is removed, the untracked files deleted first (listed by git, kept inside the folder, never ignored files). Any edited tracked file, unpushed commit, live or shared session still keeps it. The label says so in the select.

## Left out
None. (Earlier "reason 5" for the third keep level was wrong: it needs no `--force`, only deleting git-listed untracked files before the plain remove.)

## Settings added
None new; `coding.cleanup` rules gain keep = tracked. Registry test counts updated after merging origin/build. P40's `coding.submodules` row and per-project `submodules` default replaced this package's duplicate `coding.worktree-submodules` row; the setup stage and wttools now read the per-project value.

## QA later
- Start box: Mod+Shift+X flips the Workspace chip; Mod+Alt+N from an open worktree session shows "On <branch>" picked.
- New worktree on a project with a project-file on-create action and projectScripts on: the stage shows the action name.
- Cleanup with keep = tracked: Preview lists a worktree with only new files; Delete now removes it; one with an edited tracked file stays.
- Typecheck: only cli-chat/client.test.ts and ModelSelect.tsx(45,27) errors, both on origin/build. Desktop tests failing on origin/build too: shortcuts (history chord row), settingsFreeze, webGuard.
