export const meta = {
  name: 'int-1226',
  description: 'Pre-merge integration test of the 8 packages that passed review and merge cleanly on build 05f2bb194 (base results reused from INT-1225, whose merged tree is this base), checked by an independent verifier, with PR descriptions drafted alongside',
  phases: [
    { title: 'Integrate', detail: 'merge the 8 heads on build 05f2bb194, typecheck, full suites on the merged tree against INT-1225 merged results, the NM-S1 sweep check, the batch e2e specs, re-run merged-only failures', model: 'sonnet' },
    { title: 'Verify', detail: 'an independent agent checks the report against the trees and the logs, and re-runs a sample', model: 'sonnet' },
    { title: 'PR text', detail: 'draft or refresh the PR descriptions', model: 'sonnet' },
  ],
}

const P = '/Users/natejly/Desktop/personal-agent'
const B = P + '/audit-1219/recovery/briefs'
const BASE = '05f2bb194'
const BASE_TREE = '98d8742880d2b7f0b74d5a1daf038c78d3e57b2e'
const PRE = 'You are a workflow agent: do this task yourself with your own tools, and do not start other agents or sessions. Any Delegation section in a CLAUDE.md is for the main session only, not for you. First read ' + B + '/RULES.md and follow it exactly. '

const INT_SCHEMA = {
  type: 'object',
  properties: {
    reportPath: { type: 'string' },
    mergedHead: { type: 'string' },
    mergedTree: { type: 'string' },
    typecheckErrors: { type: 'number' },
    suites: { type: 'array', items: { type: 'object', properties: { pkg: { type: 'string' }, mergedPass: { type: 'number' }, mergedFail: { type: 'number' }, basePass: { type: 'number' }, baseFail: { type: 'number' } }, required: ['pkg', 'mergedPass', 'mergedFail'] } },
    sweepCheck: { type: 'string' },
    e2e: { type: 'array', items: { type: 'object', properties: { spec: { type: 'string' }, result: { type: 'string' } }, required: ['spec', 'result'] } },
    mergedOnlyFailures: { type: 'array', items: { type: 'object', properties: { file: { type: 'string' }, label: { type: 'string' }, evidence: { type: 'string' } }, required: ['file', 'label'] } },
    fixedByBatch: { type: 'array', items: { type: 'string' } },
    verdicts: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, verdict: { type: 'string', enum: ['safe', 'regression', 'conflict', 'not-tested'] }, evidence: { type: 'string' } }, required: ['id', 'verdict'] } },
    flaggedCommits: { type: 'array', items: { type: 'string' } },
    notes: { type: 'string' },
  },
  required: ['reportPath', 'verdicts', 'mergedHead'],
}
const VERIFY_SCHEMA = {
  type: 'object',
  properties: {
    agree: { type: 'boolean' },
    problems: { type: 'array', items: { type: 'object', properties: { claim: { type: 'string' }, finding: { type: 'string' }, severity: { type: 'string', enum: ['blocking', 'minor'] } }, required: ['claim', 'finding', 'severity'] } },
    spotChecks: { type: 'array', items: { type: 'object', properties: { file: { type: 'string' }, merged: { type: 'string' }, base: { type: 'string' }, matchesReport: { type: 'boolean' } }, required: ['file', 'matchesReport'] } },
    notes: { type: 'string' },
  },
  required: ['agree', 'problems'],
}
const PRB_SCHEMA = {
  type: 'object',
  properties: {
    files: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, path: { type: 'string' }, title: { type: 'string' }, headMatchesReview: { type: 'boolean' } }, required: ['id', 'path', 'title'] } },
    notes: { type: 'string' },
  },
  required: ['files'],
}

const integrate = async () => {
  const i = await agent(PRE + 'Then read ' + B + '/int-1226.md and do it. Return the structured result.',
    { label: 'INT-1226', phase: 'Integrate', schema: INT_SCHEMA, model: 'sonnet' })
  if (!i) { log('INT-1226: the integration agent failed'); return { int: null, verify: null } }
  log('INT-1226: ' + i.verdicts.map(v => v.id + ' ' + v.verdict).join(', '))
  const v = await agent(PRE + 'You are the independent verifier of a pre-merge integration test. Do not trust the report: check it against the git trees and the raw logs, and try to find what it got wrong. The handoff note P/audit-1219/handoff/INT-1226.md is the tester\'s own account, not evidence. ' +
    'Read the brief ' + B + '/int-1226.md (what was asked), then the report ' + i.reportPath + ' and the logs it cites. The integration agent returned: ' + JSON.stringify(i) + '\n' +
    'Check, without changing anything in P/wt.noindex/int-1226 or P/wt.noindex/int-1225 except running tests:\n' +
    '1. The trees: `git -C ' + P + '/wt.noindex/int-1226 log --first-parent --oneline ' + BASE + '..HEAD` shows one merge per package in the brief\'s order; each brief head is an ancestor of HEAD (`git merge-base --is-ancestor`); HEAD and its tree match the report; `git status --short` is empty. The base results are reused from INT-1225: confirm that origin/build ' + BASE + ' has tree ' + BASE_TREE + ', that P/wt.noindex/int-1225 HEAD has the same tree and a clean status, and that the base numbers in the report match the INT-1225 merged logs (/private/tmp/claude-501/i25-m-*.log).\n' +
    '2. The numbers: recount every pass and fail total from the merged logs yourself and compare them with the report. Every failure in the merged logs is either in the INT-1225 merged failure list or is listed as merged-only with a label. Every base failure that passes on merged is listed as fixed by the batch.\n' +
    '3. The labels: re-run, alone and through heavy.sh with --test-timeout=120000 and the brief\'s isolation rules (own PORT, TMPDIR on a real path, BOATHOUSE_DATA_ROOT and user-data-dir under P/wt.noindex/qa-tmp, never port 4000 or ~/.boathouse), up to 8 of the merged-only failures on both trees, choosing first those labelled "passes alone", "flaky" or "pre-existing". For a file labelled flaky on both trees, run it three times on each tree and compare the failure rates. Record each result.\n' +
    '4. Coverage: list the test files this batch added or changed (`git diff --name-only ' + BASE + ' HEAD`, test files only) and confirm each one ran and passed on the merged tree, from the logs or by running it. Confirm native-mac-guards.test.ts, design-tokens.test.ts and i18n.test.ts were each run alone three times on both trees. Run `node scripts/nm-s1-sweep.mjs --check` in P/wt.noindex/int-1226 yourself and compare with the report. Confirm each added or changed Playwright spec ran on the merged tree, and read its log, and that feat-tabstrip-chrome.spec.ts ran on both trees.\n' +
    '5. Typecheck: confirm from the logs that every package was typechecked on the merged tree and that the error counts are right.\n' +
    'Set agree to false if any claim that decides a package\'s verdict is wrong or unsupported, and list it as blocking. Return the structured result.',
    { label: 'INT-1226 verify', phase: 'Verify', schema: VERIFY_SCHEMA, model: 'sonnet' })
  log('INT-1226 verifier: ' + (v ? (v.agree ? 'agrees' : 'disagrees, ' + v.problems.filter(p => p.severity === 'blocking').length + ' blocking') : 'failed'))
  return { int: i, verify: v }
}

const prText = () => agent(PRE + 'P = ' + P + '. Draft pull request descriptions; the main session opens or edits the PRs. Never push, open or edit PRs, or change git state. ' +
  'Packages: INT-2 (feat/int-2-tool-risk), BG-SV2 (fix/bg-server-safety), BG-SV3 (fix/bg-server-plugins), NM-S1 (feat/native-mac-nm-s1), LG-TABS (feat/lg-tabs) and GP-2 (feat/gp-2-general-default) need new PRs; QF-A (fix/qa-qf-a, PR #1767) and QF-C1 (fix/qa-qf-c1, PR #1770) need their descriptions brought up to date. ' +
  'For each package, read: the fix agents\' draft P/audit-1219/prs/<ID>.md if there is one; its handoff note P/audit-1219/handoff/<ID>.md if there is one; its spec (P/audit-1219/qa/fix-<ID>.md, or for NM-S1 and LG-TABS the sections in P/audit-1219/native-mac/NATIVE-MAC.md and P/audit-1219/recovery/PACKAGES-R1.md); every review (P/audit-1219/qa/reviews/<ID>-*.md or P/audit-1219/native-mac/reviews/<ID>-*.md, main-session notes included); and `git -C P/app log --oneline --no-merges origin/build..refs/remotes/origin/<branch>`. ' +
  'Required content. QF-A: a "What the owner will notice" list that includes the box-provision rule decided in P/audit-1219/qa/reviews/QF-A-int1224.md (a Bot computer on an image without box-provision runs only on the plain node image; any other image is refused, with the message the code shows), and the round 12 test change. QF-C1: the network switch keeps its 12 px size and its text, and its tooltip is now the app\'s Tip instead of the native one. NM-S1: build the body from P/audit-1219/prs/NM-S1.md, keeping its "Behaviour the owner will notice" list (including the solid-rail pressure pill), its "Open items owned by later packages" table, its reference lists (dim to label, G-05, the three G-06 groups) and the NM-S1b follow-up, and name the contact sheets in P/audit-1219/native-mac/shots/NM-S1/sheets/. LG-TABS: what the owner sees with Liquid Glass on (the selected tab is a raised glass pill, separators go, the colour ring of a tab group stays on its selected tab, Reduce Transparency and Increase Contrast variants) and that every rule is scoped to html.glass, so Liquid Glass off looks as before; name P/audit-1219/native-mac/shots/LG-TABS/after-r5/MANIFEST.md. GP-2: the agent is general purpose by default and pull requests live only in coding tabs, as the owner asked; the "Not connected: Claude Code" line in a general chat is by design (the generic list of plugins that are not enabled; GP-3 added a repo hint), per P/audit-1219/qa/reviews/GP-2-main5.md. INT-2: the trust route `PUT /api/apps/mcp/servers/:id/trust` is owner-only and is in routeclass\'s table (P/audit-1219/qa/reviews/INT-2-int1224.md). BG-SV2: its digest.ts fix makes contract.test.ts part (e) pass, which fails on build. BG-SV3: the prompt-budget tests are left to a follow-up after GP-3 (see P/audit-1219/DECISIONS.md, the item "Prompt-budget tests fell through"). ' +
  'Do not tell the reader to merge build into the branch before merging: the main session tests each head merged on build in INT-1226 and lands it as a merge commit pinned to that head. The main session adds the integration result to each body afterwards. ' +
  'Write P/audit-1219/recovery/pr-bodies/<ID>.md with the Write tool, one per package:\n' +
  '- Line 1: a title under 70 characters, "<ID>: <what it does>". For an open PR keep the current title unless it is now wrong (read it with `gh pr view <n> --repo natejly/tabs --json title`).\n' +
  '- Then a blank line and the body in GitHub markdown: "## Summary" (3 to 6 plain bullets naming the findings or rows fixed); "## What the owner will notice" when anything visible changes; "## Tests" (the tests added, and the commands with counts as the passing review states them); "## Review" (the review files and rounds, the passing verdict and the head it covered, and whether the branch head equals that head); "## Notes" (anything left open, owner calls, follow-ups).\n' +
  '- The last line, exactly: 🤖 Generated with [Claude Code](https://claude.com/claude-code)\n' +
  '- No secrets, tokens, personal names or email addresses, and no screenshots or text from the owner\'s own windows or data (never design/owner-rail-ref-1220.webp).\n' +
  'Return the structured result: one entry per package with its path, title and whether the branch head equals the passing review\'s head.',
  { label: 'PR text', phase: 'PR text', schema: PRB_SCHEMA, model: 'sonnet' })

const out = await parallel([integrate, prText])
return { integration: out[0], prText: out[1] }
