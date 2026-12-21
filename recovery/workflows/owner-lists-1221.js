export const meta = {
  name: 'owner-lists-1221',
  description: 'Build the owner test checklist (everything merged into build since the Dec 8 install) and the still-to-do list, from merged PRs and the program records',
  phases: [
    { title: 'Gather', detail: 'six PR-range readers and one to-do reader, in parallel' },
    { title: 'Draft', detail: 'one agent merges, dedups and writes both drafts' },
  ],
}

const P = '/Users/natejly/Desktop/personal-agent'
const A = P + '/audit-1219'
const GH = '/opt/homebrew/bin/gh'

const COMMON = `You are a workflow agent (subagent): do this task yourself, with your own tools. Any Delegation section in CLAUDE.md is for the main session only, not for you.
First read ${A}/recovery/briefs/RULES.md and follow it. This task only reads: change no code, no branch and no PR. Do not run tests. Write files only with Write and Edit, and only where this brief says. Use ${GH} for GitHub (repo natejly/tabs). Never print secrets.

Background (main session, 2026-12-21, about 10:00 PST). The product is Tabs: an Electron and Hono desktop app (packages server, desktop, protocol, daemon, ios). It is a general-purpose agent with browser tabs, coding tabs (T3 Code parity), Bots with their own computers (VMs), plugins, MCP, and integrations. The owner's installed Tabs.app is the Dec 8 build, so every PR merged into build since 2026-12-08 is new to them.
Today the owner said "no qa just push everything now". So these PRs were merged today without the final integration check: #1816 QF-A2, #1817 INT-3a, #1818 INT-3b, #1775 QF-H, #1819 NM-S1, #1820 LG-TABS, #1821 CORE-1, #1823 BC-3, #1824 BC-4, #1825 GP-5, #1826 LG-RAIL, #1822 TAB-3 and #1827 INT-4. Mark checks that come from them with risk "landed-today-no-qa".`

const RANGES = ['1508-1560', '1561-1613', '1614-1666', '1667-1719', '1720-1772', '1773-1827']

const readPrompt = (range) => `${COMMON}

YOUR TASK: the owner's test checklist, for merged PRs numbered ${range}.
1. List the PRs merged into build since 2026-12-08: ${GH} pr list --repo natejly/tabs --base build --state merged --search "merged:>=2026-12-08" --limit 1000 --json number,title. Keep only numbers in ${range}.
2. For each one, read its title and body (${GH} pr view <n> --repo natejly/tabs --json title,body). Where a body has a section like "What the owner will notice" or "Behaviour the owner will notice", start from it. Also look at the matching file in ${A}/recovery/pr-bodies/ or ${A}/prs/ if one exists.
3. For every change the owner can see or use, write one check: what to do in the app, step by step and briefly, and what should happen. Merge PRs that change the same feature into one check. Purely internal PRs (refactors, test-only changes, CI, docs) get no check: list them under "skipped" with a few words each, so every PR in your range is accounted for.
4. Only describe what the PRs actually say. Do not invent features, menu names or shortcuts. If a PR is unclear about where a control lives, say what it does and leave the location out.
5. Fill "setup" when a check needs something beyond the app itself: a Docker box, a Slack/Notion/Linear account or app, a model CLI login, an iPhone, a second Mac, a git repo with a GitHub remote, and so on.
6. Priority: "high" for core flows (chat and agent loop, coding tabs, browser tabs, Bots and their computers, security prompts) and for anything landed today without QA; "medium" for normal features; "low" for polish.
Return the structured result.`

const ITEM = {
  type: 'object',
  properties: {
    area: { type: 'string', description: 'one of: Browser and tabs; Coding tabs (T3 parity); Chat, agent loop and orchestration; Models and settings; Bots and their computers; Plugins, MCP and integrations; Autocomplete; Look and feel (native Mac, Liquid Glass, rail); Security and permissions; Languages; iOS and remote; Other' },
    title: { type: 'string' },
    steps: { type: 'string' },
    expect: { type: 'string' },
    prs: { type: 'array', items: { type: 'integer' } },
    setup: { type: 'string' },
    risk: { type: 'string', enum: ['landed-today-no-qa', 'normal'] },
    priority: { type: 'string', enum: ['high', 'medium', 'low'] },
  },
  required: ['area', 'title', 'steps', 'expect', 'prs', 'setup', 'risk', 'priority'],
}
const READ_SCHEMA = {
  type: 'object',
  properties: {
    range: { type: 'string' },
    prsSeen: { type: 'array', items: { type: 'integer' } },
    items: { type: 'array', items: ITEM },
    skipped: { type: 'array', items: { type: 'object', properties: { pr: { type: 'integer' }, reason: { type: 'string' } }, required: ['pr', 'reason'] } },
  },
  required: ['range', 'prsSeen', 'items', 'skipped'],
}

const TODO_PROMPT = `${COMMON}

YOUR TASK: the "still to do" list. Sources:
- ${A}/recovery/workflows/resume-r1.js: the PKGS queue (id, branch, spec). The main session's scan says:
  - Passed review, landing right now after conflict merges: QF-M, BG-DD, MA-3, NM-S2, and QF-K-WF (QF-K #1792's .github edits).
  - Stopped mid-round on 12-21 (last review "changes"; their branches and unsaved work are on GitHub, with snapshots under refs/backup/20261221/wip/<worktree>): TAB-4 (review 4, round-5 fix pushed), NM-B2 (review 1), NM-D2 (review 1), INT-5a (review 1), BC-5 (review 1) and GP-6a (review 4).
  - Built but never reviewed, now pushed: MA-4 and MA-5.
  - Never started: TAB-5, TAB-6, TAB-7, TAB-8, TAB-10, NM-E, NM-F1, NM-F3, NM-F2, NM-G1, NM-G2, NM-I2, NM-I1, NM-H1, NM-H3, NM-H2, NM-J1, NM-J2, NM-K, NM-S1b, GP-4, GP-6b, GP-7, GP-8, INT-5b, INT-6, INT-7, INT-8, MA-6, BC-6 and UI-1.
  - MOS (settings for auto-connecting models and the orchestration layer, design accepted at revision 9) joins only after the checkpoint install.
- ${A}/recovery/PACKAGES-R1.md: each package's purpose and spec. Also its "UI-1" section, and the CORE-1 "Follow-up for TAB-3" line.
- The newest review for each stopped package: <ID>-<n>.md with the highest n, in ${A}/qa/reviews/, ${A}/native-mac/reviews/ or ${A}/i18n/reviews/. Take its blocking items as "what is left".
- ${A}/DECISIONS.md (read the last 400 lines in full; search the rest), ${A}/PARITY-BACKLOG.md, ${A}/PARITY-BACKLOG-2.md and ${A}/AUDIT-BACKLOG.md: open items only. Ignore anything marked done, merged or superseded.
- /Users/natejly/.claude/projects/-Users-natejly-Desktop-personal-agent/memory/t3-parity-1219.md (program state, language follow-ups, guard hardening) and incident-1220-home-deletion.md (owner actions).
Facts to include in a group "Fix on build now", because today's landings skipped QA:
1. INT-3a: packages/server/src/plugins/mcp/stdio.test.ts "creation paths" fails. integrations/index.ts imports mcp/servers.js. The fix plan is ${A}/qa/reviews/INT-3a-int1227.md; the stopped fix's WIP is refs/backup/20261221/wip/intg-3a.
2. QF-H: coreimports.test.ts fails. jobs.ts imports plugins/claude-code/git.js, and uploads/extract.worker.ts imports plugins/files/inspectjob.js. The fix plan is ${A}/qa/reviews/QF-H-int1227.md; WIP is refs/backup/20261221/wip/qf-qf-h.
3. QF-M, once landed: contract.test.ts (e) still fails (ctx.gate.ask in claude-code/schedtools.ts; blocking item 1 of ${A}/qa/reviews/QF-M-main7.md).
4. GP-5 landed at 1101568b8 with round 8 unfinished: docs/ui/REFERENCE.md may be stale (pnpm ui:ref), and the sweep check and e2e were not run (${A}/qa/reviews/GP-5-main8.md).
5. LG-RAIL landed at its unreviewed merge with NM-S1 (d131161b1). Its nm-s1-layout.test.ts adjustment is unfinished (WIP refs/backup/20261221/wip/lg-rail), and e2e was not run (${A}/native-mac/reviews/LG-RAIL-main8.md).
6. No integration test ran on the merged result. INT-1227 stopped before its e2e and independent check finished, and nothing tested the later landings. A full run on build is due: typecheck, unit suites, e2e, and the uiReference and sweep checks.
7. Already failing on build before today: the six design tests (design-qa, design-tokens); flaky tests delegate, readopt, probe and bridge.reconcile; remote.integration timeouts; promptbudget twice.
8. TAB-3 with CORE-1: the completer router memoises a missing completer as null. Stop memoising a miss and add a test.
For each item give: group (in-progress, not-started, fix-on-build, follow-up, owner), id (if any), a plain title, its state, and the next step in one line. Keep each item short and concrete. Return the structured result.`

const TODO_SCHEMA = {
  type: 'object',
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          group: { type: 'string', enum: ['in-progress', 'not-started', 'fix-on-build', 'follow-up', 'owner'] },
          id: { type: 'string' },
          title: { type: 'string' },
          state: { type: 'string' },
          next: { type: 'string' },
          source: { type: 'string' },
        },
        required: ['group', 'id', 'title', 'state', 'next', 'source'],
      },
    },
  },
  required: ['items'],
}

phase('Gather')
const gathered = await parallel([
  ...RANGES.map((r) => () => agent(readPrompt(r), { label: 'read:' + r, phase: 'Gather', schema: READ_SCHEMA, model: 'sonnet' })),
  () => agent(TODO_PROMPT, { label: 'todo', phase: 'Gather', schema: TODO_SCHEMA, model: 'sonnet' }),
])
const reads = gathered.slice(0, RANGES.length)
const todo = gathered[RANGES.length]
const missing = RANGES.filter((r, i) => !reads[i])
if (missing.length) log('PR ranges with no result: ' + missing.join(', '))
if (!todo) log('The to-do reader returned nothing')

phase('Draft')
const draft = await agent(`${COMMON}

YOUR TASK: write the two owner documents from the gathered material below. Write in plain English for the owner, who will test the app later on their own. Be concise and concrete.

1. ${A}/owner/TEST-CHECKLIST-1221.md, the test checklist.
   - Open with three short lines: what this covers (everything merged into build since the Dec 8 build they have installed); that items marked "today, no QA" were merged without the final integration check, so test those first; and that to test, they need the new build installed, which the main session will do after they say yes.
   - Then a section "Start here: merged today without QA", with the risk "landed-today-no-qa" items.
   - Then one section per area, high priority first inside each. Each check is one line or two: "- [ ] **Title**: steps. Expect: result. (#PR, #PR)". Add "Needs: ..." when setup is not empty.
   - Then a section "Needs special setup", listing the checks with setup again, briefly, grouped by what they need.
   - Dedupe hard: one check per feature, even when several readers or PRs mention it. Drop checks that only say "nothing should change". Do not invent anything that is not in the material.
   - Also add a short section "Landing next (not in build yet)", one line each, for QF-M, BG-DD, MA-3, NM-S2 and QF-K-WF. Use the summaries in ${A}/recovery/pr-bodies/<ID>.md (QF-K-WF's may not exist yet; then use ${A}/qa/fix-QF-K.md).
2. ${A}/owner/STILL-TO-DO-1221.md, the still-to-do list. Sections in this order: "Fix on build now", "Finish (stopped mid-round)", "Landing next", "Not started", "Follow-ups and backlog", "Only you can do". One line per item: "- **ID**: title. State. Next: step." Keep it scannable.
3. Return the paths, the number of checks per section, the number of to-do items per section, and anything you dropped or could not place.

Gathered checklist material (one object per PR range; a null means that reader failed): ${JSON.stringify(reads)}

Gathered to-do material: ${JSON.stringify(todo)}`, {
  label: 'draft',
  phase: 'Draft',
  model: 'sonnet',
  schema: {
    type: 'object',
    properties: {
      checklistPath: { type: 'string' },
      todoPath: { type: 'string' },
      checklistCounts: { type: 'string' },
      todoCounts: { type: 'string' },
      dropped: { type: 'string' },
    },
    required: ['checklistPath', 'todoPath', 'checklistCounts', 'todoCounts', 'dropped'],
  },
})
return { draft, missing, readsOk: reads.filter(Boolean).length, skippedCounts: reads.map((r) => (r ? r.range + ': ' + r.items.length + ' checks, ' + r.skipped.length + ' skipped, ' + r.prsSeen.length + ' seen' : 'null')) }
