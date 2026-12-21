export const meta = {
  name: 'int-1227',
  description: 'Pre-merge integration test of the 7 packages that passed review and merge cleanly on build 64e5c75a4 (base results from BASE-1227, which runs alongside), checked by an independent verifier, with PR descriptions drafted alongside',
  phases: [
    { title: 'Integrate', detail: 'merge the 7 heads on build 64e5c75a4, typecheck, full suites on the merged tree against BASE-1227, coreimports entries, the NM-S1 sweep check, the batch e2e specs, re-run merged-only failures', model: 'sonnet' },
    { title: 'Verify', detail: 'an independent agent checks the report against the trees and the logs, and re-runs a sample', model: 'sonnet' },
    { title: 'PR text', detail: 'draft or refresh the PR descriptions', model: 'sonnet' },
  ],
}

const P = '/Users/natejly/Desktop/personal-agent'
const B = P + '/audit-1219/recovery/briefs'
const BASE = '64e5c75a4'
const BASE_TREE = '7d3204ae46cd58ce5f35ca61d20eb656f1e5feea'
const PRE = 'You are a workflow agent: do this task yourself with your own tools, and do not start other agents or sessions. Any Delegation section in a CLAUDE.md is for the main session only, not for you. First read ' + B + '/RULES.md and follow it exactly. '

const INT_SCHEMA = {
  type: 'object',
  properties: {
    reportPath: { type: 'string' },
    mergedHead: { type: 'string' },
    mergedTree: { type: 'string' },
    steps: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, merge: { type: 'string' }, tree: { type: 'string' } }, required: ['id', 'merge', 'tree'] } },
    typecheckErrors: { type: 'number' },
    suites: { type: 'array', items: { type: 'object', properties: { pkg: { type: 'string' }, mergedPass: { type: 'number' }, mergedFail: { type: 'number' }, basePass: { type: 'number' }, baseFail: { type: 'number' } }, required: ['pkg', 'mergedPass', 'mergedFail'] } },
    coreimports: { type: 'string' },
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
  const i = await agent(PRE + 'Then read ' + B + '/int-1227.md and do it. Return the structured result.',
    { label: 'INT-1227', phase: 'Integrate', schema: INT_SCHEMA, model: 'sonnet' })
  if (!i) { log('INT-1227: the integration agent failed'); return { int: null, verify: null } }
  log('INT-1227: ' + i.verdicts.map(v => v.id + ' ' + v.verdict).join(', '))
  const v = await agent(PRE + 'You are the independent verifier of a pre-merge integration test. Do not trust the report: check it against the git trees and the raw logs, and try to find what it got wrong. The handoff notes P/audit-1219/handoff/INT-1227.md and BASE-1227.md are the testers\' own accounts, not evidence. ' +
    'Read the brief ' + B + '/int-1227.md (what was asked), then the report ' + i.reportPath + ', P/audit-1219/recovery/BASE-1227.md, and the logs they cite. The integration agent returned: ' + JSON.stringify(i) + '\n' +
    'Check, without changing anything in P/wt.noindex/int-1227 or P/wt.noindex/int-1227-base except running tests:\n' +
    '1. The trees: `git -C ' + P + '/wt.noindex/int-1227 log --first-parent --oneline ' + BASE + '..HEAD` shows one merge per package in the brief\'s order; each brief head is an ancestor of HEAD (`git merge-base --is-ancestor`); HEAD, its tree and every step tree match the report; `git status --short` is empty. Confirm that origin/build ' + BASE + ' has tree ' + BASE_TREE + ', that P/wt.noindex/int-1227-base HEAD has the same tree and a clean status, and that the base numbers in the report match the BASE-1227 logs (/private/tmp/claude-501/i27-b-*.log).\n' +
    '2. The numbers: recount every pass and fail total from the merged logs (/private/tmp/claude-501/i27-m-*.log) yourself and compare them with the report. Every failure in the merged logs is either in the base failure list or is listed as merged-only with a label. Every base failure that passes on merged is listed as fixed by the batch.\n' +
    '3. The labels: re-run, alone and through heavy.sh with --test-timeout=120000 and the brief\'s isolation rules (own PORT, but use only ports 48891 to 48899, which are yours; TMPDIR on a real path, BOATHOUSE_DATA_ROOT and user-data-dir under P/wt.noindex/qa-tmp, never port 4000 or ~/.boathouse), up to 8 of the merged-only failures on both trees, choosing first those labelled "passes alone", "flaky" or "pre-existing". For a file labelled flaky on both trees, run it three times on each tree and compare the failure rates. Record each result.\n' +
    '4. Coverage: list the test files this batch added or changed (`git diff --name-only ' + BASE + ' HEAD`, test files only) and confirm each one ran and passed on the merged tree, from the logs or by running it. Confirm native-mac-guards.test.ts, design-tokens.test.ts and i18n.test.ts were each run alone three times on both trees, and uiReference.test.ts three times on merged. Compare the coreimports entries on both trees yourself. Run `node scripts/nm-s1-sweep.mjs --check` in P/wt.noindex/int-1227 yourself and compare with the report. Confirm each added or changed Playwright spec ran on the merged tree, read its log, and confirm feat-lg-tabs-surfaces.spec.ts ran three times.\n' +
    '5. Typecheck: confirm from the logs that every package was typechecked on the merged tree and that the error counts are right.\n' +
    'Set agree to false if any claim that decides a package\'s verdict is wrong or unsupported, and list it as blocking. Return the structured result.',
    { label: 'INT-1227 verify', phase: 'Verify', schema: VERIFY_SCHEMA, model: 'sonnet' })
  log('INT-1227 verifier: ' + (v ? (v.agree ? 'agrees' : 'disagrees, ' + v.problems.filter(p => p.severity === 'blocking').length + ' blocking') : 'failed'))
  return { int: i, verify: v }
}

const prText = () => agent(PRE + 'P = ' + P + '. Draft pull request descriptions; the main session opens or edits the PRs. Never push, open or edit PRs, or change git state. ' +
  'Packages: QF-A2 (fix/qa-qf-a2), INT-3a (feat/int-3a-catalog), INT-3b (feat/int-3b-connect), NM-S1 (feat/native-mac-nm-s1), LG-TABS (feat/lg-tabs) and CORE-1 (fix/core-1-plugin-hooks) need new PRs; QF-H (fix/qa-qf-h, PR #1775) needs its description brought up to date. Earlier drafts for NM-S1 and LG-TABS are in P/audit-1219/recovery/pr-bodies/ from INT-1226: update them for round 6. ' +
  'For each package, read: the fix agents\' draft P/audit-1219/prs/<ID>.md; its handoff note P/audit-1219/handoff/<ID>.md if there is one; its spec (P/audit-1219/qa/fix-<ID>.md, or for NM-S1 and LG-TABS the sections in P/audit-1219/native-mac/NATIVE-MAC.md and P/audit-1219/recovery/PACKAGES-R1.md, and for INT-3a and INT-3b the section "General purpose by default, and integrations" in PACKAGES-R1.md); every review (P/audit-1219/qa/reviews/<ID>-*.md or P/audit-1219/native-mac/reviews/<ID>-*.md, main-session notes included); and `git -C P/app log --oneline --no-merges origin/build..refs/remotes/origin/<branch>`. ' +
  'Required content. QF-H: in "What the owner will notice", that a home or temp folder which is a link to another volume (for example ~/Projects pointing to /Volumes/x) can no longer be downloaded from or read through the app, matching Open and drag (P/audit-1219/DECISIONS.md "QF-H passed its merge round"); and the round 7 merge with its fileOps confinement. NM-S1: keep the earlier body\'s lists and tables, and add that round 6 regenerated docs/ui/REFERENCE.md (INT-1226 found it stale) and that its WIP snapshot commit 896fd2b85 holds only its own CSS work and passed a secret scan. LG-TABS: keep the earlier body, and add round 6: the Terminal-tabs e2e failure came from the narrow chat drawer covering the New tab in small windows (stage.css, not this package); the test now opens the Full layout first; and the commits 73817b3c2 and e43a32410 share a title but differ (the second only touches the two e2e specs). INT-3a and INT-3b: what the owner can now do with integrations, in plain words; INT-3b contains INT-3a, so INT-3a lands first; TAB-3 is stacked on INT-3b. QF-A2: the command-safety classes it adds on top of QF-A. CORE-1: in plain words, core code no longer names the botcomputer and local plugins; a generic inbox hook (an approval card of a built-in plugin may declare a longer summary, clamped to 300..5000 characters) and a completer registry replace the hard-coded checks; there is no behaviour change; the coreimports test goes green, which is what PR #1767 (QF-A) and PR #1814 (BG-SV3) promised; the remaining \'local\' comparison at router.ts line 29 stays allowlisted (removing it needs a second registry); review 1\'s minor item that the router memoises a missing completer, so a completer registered after the router is built is not seen, goes to TAB-3. ' +
  'Do not tell the reader to merge build into the branch before merging: the main session tests each head merged on build in INT-1227 and lands it as a merge commit pinned to that head. The main session adds the integration result to each body afterwards. ' +
  'Write P/audit-1219/recovery/pr-bodies/<ID>.md with the Write tool, one per package:\n' +
  '- Line 1: a title under 70 characters, "<ID>: <what it does>". For an open PR keep the current title unless it is now wrong (read it with `gh pr view <n> --repo natejly/tabs --json title`).\n' +
  '- Then a blank line and the body in GitHub markdown: "## Summary" (3 to 6 plain bullets naming the findings or rows fixed); "## What the owner will notice" when anything visible changes; "## Tests" (the tests added, and the commands with counts as the passing review states them); "## Review" (the review files and rounds, the passing verdict and the head it covered, and whether the branch head equals that head); "## Notes" (anything left open, owner calls, follow-ups).\n' +
  '- The last line, exactly: 🤖 Generated with [Claude Code](https://claude.com/claude-code)\n' +
  '- No secrets, tokens, personal names or email addresses, and no screenshots or text from the owner\'s own windows or data (never design/owner-rail-ref-1220.webp).\n' +
  'Return the structured result: one entry per package with its path, title and whether the branch head equals the passing review\'s head.',
  { label: 'PR text', phase: 'PR text', schema: PRB_SCHEMA, model: 'sonnet' })

const out = await parallel([integrate, prText])
return { integration: out[0], prText: out[1] }
