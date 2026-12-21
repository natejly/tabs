export const meta = {
  name: 'resolve-and-push-1221',
  description: 'No-QA landing prep (owner, 12-21): resolve build conflicts for QF-M, BG-DD and MA-3, and put the reviewed QF-K workflow patch on its own branch; compile check only, then push',
  phases: [{ title: 'Resolve', detail: 'one agent per package: merge origin/build, resolve, compile check, push' }],
}

const P = '/Users/natejly/Desktop/personal-agent'

const COMMON = `You are a workflow agent (subagent): do this task yourself, with your own tools. Any Delegation section in CLAUDE.md is for the main session only, not for you.

Before anything else, read ${P}/audit-1219/recovery/briefs/RULES.md and ${P}/audit-1219/recovery/briefs/pkg-common.md and follow them. Key rules:
- Write files only with Write and Edit. No heredocs, no echo or printf redirects, no sed -i. No destructive command text in any Bash line.
- Never force-push, never rebase, never use git stash in any form, never push to build or main.
- Never touch ${P}/app (the owner's checkout) or its untracked files.
- Never touch /Applications/Tabs.app, port 4000, ~/.boathouse or ~/.grokbot-clone.
- Kill only processes you started, by PID.
- Run heavy commands (typecheck, pnpm install) through ${P}/audit-1219/tools/heavy.sh.
- Every commit message ends with the line: Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>

The situation (main session, 2026-12-21, about 09:45 PST). The owner said: "no qa just push everything now". The main session has already merged 13 finished packages into build, which is now acd7a00bc. Your package passed adversarial review earlier, but it no longer merges cleanly with build. Your only job is to get it pushed in a state that merges cleanly:
1. Fetch origin. Check the worktree named below with git status. If it is clean and has the branch checked out at the origin head, work there. If it has uncommitted changes, leave them alone. Instead, make a new detached worktree at ${P}/wt.noindex/<id-lowercase>-x from origin/<branch> (git -C ${P}/app worktree add --detach <path> origin/<branch>), run pnpm install --frozen-lockfile --offline there through heavy.sh, and work there.
2. Run git merge --no-ff origin/build. Resolve every conflict so that both sides' intent survives. Never drop a test assertion from either side. Commit the merge.
3. Prove nothing is broken mechanically. There must be no conflict markers: git diff --check against origin/build, and a grep of the changed files for lines starting with <<<<<<< or >>>>>>>. Run the typecheck for every package you touched (the repo's typecheck scripts, through heavy.sh), and it must pass. Do not run test suites, Playwright, e2e or any review: the owner said no QA.
4. Push the merge as a fast-forward: git push origin HEAD:refs/heads/<branch>.
5. In ${P}/audit-1219/recovery/pr-bodies/<ID>.md, add one bullet at the end of the "## Notes" section, above the final "🤖 Generated with" line. It says the branch was merged with build acd7a00bc on 2026-12-21 to resolve conflicts in <files>, with the typecheck passing, and that it landed without further QA on the owner's instruction. Keep everything else in that file.
6. Write your handoff note (path below). Cover: the head you pushed, the files that conflicted and how you resolved each, the exact check commands and their results, and anything left.
Return the structured result. If something blocks you (the merge cannot be resolved without guessing at intent, or the typecheck fails for reasons the merge did not cause), push nothing and explain in "problems".`

const TASKS = [
  {
    id: 'QF-M',
    prompt: `

YOUR PACKAGE: QF-M (security stragglers). Worktree ${P}/wt.noindex/qf-qf-m. Branch fix/qa-qf-m. Origin head 997c33577: round 7's commit "setup stage text names only the commands that will run", which has not been reviewed. Its last reviewed pass was 33184ede5 (review 6).
Expected conflict: packages/server/src/plugins/claude-code/runner.ts. Round 7 changed the queueSetupActions stage text (around line 1776) so it lists only the pinned commands that runAutomatic will run. Build's runner.ts changed through other packages that landed today (QF-A2, QF-H, TAB-3 and others). Keep both sides.
Not your job now: blocking item 1 of ${P}/audit-1219/qa/reviews/QF-M-main7.md (contract.test.ts (e) and ctx.gate.ask in claude-code/schedtools.ts). Leave it for later and say so in the handoff note.
Typecheck: the server package, and any other package the merge touched.
Handoff note: ${P}/audit-1219/handoff/QF-M.md (update it).`,
  },
  {
    id: 'BG-DD',
    prompt: `

YOUR PACKAGE: BG-DD (desktop design and guard tests green). Worktree ${P}/wt.noindex/bg-dd. Branch fix/bg-desktop-design. Origin head e9162a466 (review 6 passed there).
Expected conflicts: packages/desktop/src/renderer/src/components/bookmarksbar.css, packages/desktop/src/renderer/src/plugins/claude-code/tab/tab.css, and packages/desktop/src/renderer/src/styles.css. These conflict with NM-S1's CSS value sweep (type scale, colours, hairlines, dims), which is now in build. There may also be conflicts in packages/desktop/src/test/design-qa.test.ts and design-tokens.test.ts with GP-5, which is also in build.
Resolution rule for CSS: wherever NM-S1 replaced a raw value with a token, keep the token. Wherever BG-DD changed layout or behaviour (for example the PR row's 12ch minimum and wrapping badges, and the busy hint), keep BG-DD's change, written with NM-S1's tokens. For the tests, keep every assertion from both sides.
Read ${P}/audit-1219/qa/reviews/BG-DD-main7.md for the conflict guidance the main session wrote earlier. Follow its conflict guidance, but skip its test and e2e steps.
Extra mechanical check: NM-S1's sweep check must report 0 files. Find its command in package.json scripts or scripts/ (search for nm-s1-sweep).
Typecheck: the desktop package (node and web configs).
Handoff note: ${P}/audit-1219/handoff/BG-DD.md (update it).`,
  },
  {
    id: 'MA-3',
    prompt: `

YOUR PACKAGE: MA-3 (model capabilities from data, one source, owner can correct them). Worktree ${P}/wt.noindex/ma-3. Branch feat/ma-3-caps. Origin head 343c5440d (review 7 passed there).
Expected conflict: packages/desktop/src/renderer/src/components/modelpicker.css. It conflicts with NM-S1's CSS value sweep (tokens for type scale, colours, hairlines and dims), and may touch GP-5's and LG-RAIL's styling, all now in build.
Resolution rule: wherever NM-S1 replaced a raw value with a token, keep the token. Keep MA-3's own changes, written with NM-S1's tokens.
Extra mechanical check: NM-S1's sweep check must report 0 files. Find its command in package.json scripts or scripts/ (search for nm-s1-sweep).
Typecheck: every package the merge touched (MA-3 changes server and desktop code).
Handoff note: ${P}/audit-1219/handoff/MA-3.md (update it).`,
  },
  {
    id: 'QF-K-WF',
    prompt: `

YOUR PACKAGE: QF-K-WF. This is not a conflict merge. QF-K (PR #1792, review 3 passed at 29bfd490f) is already in build without its .github workflow edits. Those edits could not be pushed then because the token lacked the workflow scope. The owner has now added that scope.
Steps (these replace steps 1, 2, 4 and 5 above; keep steps 3 and 6):
a. git -C ${P}/app fetch origin. Then: git -C ${P}/app worktree add -b fix/qf-k-workflows ${P}/wt.noindex/qf-k-wf origin/build
b. Apply ${P}/audit-1219/recovery/patches/QF-K-workflows.patch: git apply first; if that fails, git apply --3way. If a hunk still does not apply, resolve it by hand only where the intent is clear from the patch and QF-K's spec (${P}/audit-1219/qa/fix-QF-K.md). Otherwise stop and report.
c. Check that every changed workflow file parses as YAML, with any parser available on this Mac (no installs from the network). Also run actionlint if it is installed. No typecheck is needed unless the patch touches code.
d. Commit, with a message that names QF-K #1792 and says these are its reviewed .github edits. Push with git push -u origin fix/qf-k-workflows.
e. Write ${P}/audit-1219/recovery/pr-bodies/QF-K-WF.md. Line 1 is "# QF-K-WF: CI workflow fixes from QF-K"; line 2 is blank; from line 3: a Summary (what each workflow edit does, from the patch and QF-K's spec), a note that CI cannot run on this repo right now because GitHub Actions is blocked by billing, and the final line "🤖 Generated with [Claude Code](https://claude.com/claude-code)".
Handoff note: ${P}/audit-1219/handoff/QF-K-WF.md (create it).`,
  },
]

const SCHEMA = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    pushed: { type: 'boolean' },
    branch: { type: 'string' },
    head: { type: 'string', description: 'full or short sha now at origin/<branch>' },
    worktree: { type: 'string' },
    conflicts: { type: 'array', items: { type: 'string' } },
    resolution: { type: 'string', description: 'how each conflict was resolved, briefly' },
    checks: { type: 'string', description: 'exact commands and results' },
    problems: { type: 'string' },
  },
  required: ['id', 'pushed', 'branch', 'head', 'conflicts', 'resolution', 'checks', 'problems'],
}

phase('Resolve')
const results = await parallel(TASKS.map((t) => () => agent(COMMON + t.prompt, { label: 'resolve:' + t.id, phase: 'Resolve', schema: SCHEMA, model: 'sonnet' })))
return results
