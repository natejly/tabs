# P40 full: per-project defaults and settings inheritance

Branch feat/parity-p40, built on origin/build d670fb3ae. No earlier PR existed for this package.

## Rows built in this pass
- threads-projects-53 per-project defaults: default model, fallback model, workspace (new worktree or current checkout), keep checkouts up to date, pull request merge method, commit and PR wording and notes, submodules, per-project engine switches. Stored as `CodeRepo.defaults` (protocol `projectDefaults.ts`), validated by `ProjectDefaultsSchema`, saved through `PUT /api/claude-code/repos/:id/defaults` (read-modify-write, so a stale settings form cannot undo it).
  - Applied where sessions start (`runner.createAdmitted`): project model (Claude Code, when the start names none), fallback model, workspace for owner starts, engine refusal. Auto-pull (`pull.ts`), commit/PR wording (`routes.git.ts`), merge method (`pulls.act`, plus the Pull requests page preselect) read the project value first.
  - New Session box (`NewTabCoding.tsx`): engines a project switched off are not offered, the project's model and workspace are preselected (a model picked in the box wins).
- threads-projects-54 / settings-misc-03 scope and inheritance: "Applying settings for" selector (All projects or one project), resolution project override, all projects, built-in default; each row shows where its value comes from, a layers button lists the chain, undo resets one row to inherit, "Reset all" for a project. All-projects values for model, fallback model and workspace are editable there (workspace is a new `CodeConfig.workspace`); the rest link to their existing rows.
- settings-misc-04 reset to default: the registry-wide per-row reset and Restore defaults already existed on origin/build (`settingRow.tsx`, `defaultsDiff`). Added resets for the code-group rows that have no settings key (project rows and all-projects rows).
- providers-09 per-project provider enable/disable: Engines switches per project; a new session on a switched-off engine is refused (409), running sessions finish.
- automation-56 per-project MCP servers and skills: switch an owner or shared (Settings > Tools) MCP server off for one project; hide skills per project (Claude Code deny rule `Skill(name)`). Adding a server for one project is already Settings > Tools (its Projects list), so no second store was made.
- settings-misc-27 code group pages (built parts): merge method per project and in the merge call, commit/PR wording per project, plus on the Worktrees/source-control rows: Branch naming (fixed, semantic, custom; model-picked prefix with fallback to the fixed one), Submodules in new worktrees (recursive, top, skip; hardened `git -c protocol.file.allow=never -c protocol.ext.allow=never submodule update --init`), Follow pull request templates, Model that writes commits and PRs, Remove agent credits when merging (squash merges from the Pull requests page; new `pulls/credits.ts`, T3 MIT notice added to THIRD_PARTY_NOTICES.md).

## Added in the second pass
- settings-misc-27 review guide model and instructions: new row coding.review-guide (Settings > Coding > Worktrees page) with `reviewModel` and `reviewNotes` on the code config; the Write guide route uses the picked model (background model when unset) and appends the notes to the system prompt (`systemWith`). Unit test in reviewguide.test.ts. Registry count test now 235 / 180 (build's own asserted numbers were stale).

## Rows left out
- settings-misc-27 (project icon, pin, archive): already on origin/build (CodeRepo color/icon/pinned/archived), not rebuilt.
- settings-misc-27 (host accounts and token fields for GitHub/Bitbucket/GitCafe, issue trackers): reason 3, account-gated (DECISIONS answer 3); host sign-in status already shows in the forge card.

## Settings added (registry rows, 16)
coding.scope, coding.default-{model, fallbackModel, workspace, autoPull, mergeMethod, commitStyle, commitNotes, submodules}, coding.project-{engines, mcp, skills}, coding.branch-naming, coding.submodules, coding.pr-templates, coding.writer-model, coding.agent-credits. Defaults: no override (inherit); `followPrTemplate` on; `removeAgentCredits` off; `worktreeSubmodules` recursive; `branchNaming` prefix; `workspace` the engine default; `writerModel` background model. Registry count 217 after merging origin/build (base 200), non-dev 162.

## Tests
protocol `projectDefaults.test.ts`, server `projectdefaults.test.ts` (schema, tidy, engine refusal, MCP merge), `pulls/credits.test.ts`. Registry count test updated on purpose. Existing desktop failures in settingsRegistry (devices.server), settingsFreeze and the label tests are on the baseline.

## QA later
- Settings > Coding > Project defaults: pick a project, change each row, see the hint and the layers popover, Reset and Reset all; All projects scope edits model, fallback model, workspace.
- Start a session in a project with a default model/workspace, with codex switched off (New tab hides it; a Bot start returns the 409 text), with an MCP server switched off and one added, with a skill hidden (check the session cannot call it).
- Pull requests page: project merge method preselected; squash merge with Remove agent credits on, against a real PR carrying a Claude trailer (the `--body` path was only unit-tested, never run against gh).
- Branch naming semantic/custom (needs a model), submodules in a repo with .gitmodules.
- Light-only: nothing run in Electron; layout of the new rows unseen.
