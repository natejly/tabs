export const meta = {
  name: 'int-1225',
  description: 'Pre-merge integration test of the 6 packages that passed review and merge cleanly on build bbd7b0f67 (base suites and the batch e2e specs too), checked by an independent verifier, with PR descriptions drafted alongside',
  phases: [
    { title: 'Integrate', detail: 'merge the 6 heads on build bbd7b0f67, typecheck, full suites on base and merged, the batch e2e specs, re-run merged-only failures', model: 'sonnet' },
    { title: 'Verify', detail: 'an independent agent checks the report against the trees and the logs, and re-runs a sample', model: 'sonnet' },
    { title: 'PR text', detail: 'draft or refresh the PR descriptions', model: 'sonnet' },
  ],
}

const P = '/Users/natejly/Desktop/personal-agent'
const B = P + '/audit-1219/recovery/briefs'
const BASE = 'bbd7b0f67'
const PRE = 'You are a workflow agent: do this task yourself with your own tools, and do not start other agents or sessions. Any Delegation section in a CLAUDE.md is for the main session only, not for you. First read ' + B + '/RULES.md and follow it exactly. '

const INT_SCHEMA = {
  type: 'object',
  properties: {
    reportPath: { type: 'string' },
    mergedHead: { type: 'string' },
    mergedTree: { type: 'string' },
    typecheckErrors: { type: 'number' },
    suites: { type: 'array', items: { type: 'object', properties: { pkg: { type: 'string' }, mergedPass: { type: 'number' }, mergedFail: { type: 'number' }, basePass: { type: 'number' }, baseFail: { type: 'number' } }, required: ['pkg', 'mergedPass', 'mergedFail'] } },
    e2e: { type: 'array', items: { type: 'object', properties: { spec: { type: 'string' }, result: { type: 'string' } }, required: ['spec', 'result'] } },
    mergedOnlyFailures: { type: 'array', items: { type: 'object', properties: { file: { type: 'string' }, label: { type: 'string' }, evidence: { type: 'string' } }, required: ['file', 'label'] } },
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
  const i = await agent(PRE + 'Then read ' + B + '/int-1225.md and do it. Return the structured result.',
    { label: 'INT-1225', phase: 'Integrate', schema: INT_SCHEMA, model: 'sonnet' })
  if (!i) { log('INT-1225: the integration agent failed'); return { int: null, verify: null } }
  log('INT-1225: ' + i.verdicts.map(v => v.id + ' ' + v.verdict).join(', '))
  const v = await agent(PRE + 'You are the independent verifier of a pre-merge integration test. Do not trust the report: check it against the git trees and the raw logs, and try to find what it got wrong. The handoff note P/audit-1219/handoff/INT-1225.md is the tester\'s own account, not evidence. ' +
    'Read the brief ' + B + '/int-1225.md (what was asked), then the report ' + i.reportPath + ' and the logs it cites. The integration agent returned: ' + JSON.stringify(i) + '\n' +
    'Check, without changing anything in P/wt.noindex/int-1225 or P/wt.noindex/int-base-1225 except running tests:\n' +
    '1. The merged tree: `git -C ' + P + '/wt.noindex/int-1225 log --first-parent --oneline ' + BASE + '..HEAD` shows one merge per package in the brief\'s order; each brief head is an ancestor of HEAD (`git merge-base --is-ancestor`); HEAD and its tree match the report; `git status --short` is empty. The base worktree is at ' + BASE + ' with a clean status.\n' +
    '2. The numbers: recount every pass and fail total from the logs yourself, for both trees, and compare them with the report. Every failure in the merged logs is either in the base failure list or is listed as merged-only with a label.\n' +
    '3. The labels: re-run, alone and through heavy.sh with --test-timeout=120000 and the brief\'s isolation rules (own PORT, TMPDIR on a real path, BOATHOUSE_DATA_ROOT and user-data-dir under P/wt.noindex/qa-tmp, never port 4000 or ~/.boathouse), up to 8 of the merged-only failures on both trees, choosing first those labelled "passes alone", "flaky" or "pre-existing". For a file labelled flaky on both trees, run it three times on each tree and compare the failure rates. Record each result.\n' +
    '4. Coverage: list the test files this batch added or changed (`git diff --name-only ' + BASE + ' HEAD`, test files only) and confirm each one ran and passed on the merged tree, from the logs or by running it. Confirm native-mac-guards.test.ts and i18n.test.ts were run alone on both trees. Confirm each added or changed Playwright spec ran on the merged tree, and read its log.\n' +
    '5. Typecheck: confirm from the logs that every package was typechecked on both trees and that the error counts are right.\n' +
    'Set agree to false if any claim that decides a package\'s verdict is wrong or unsupported, and list it as blocking. Return the structured result.',
    { label: 'INT-1225 verify', phase: 'Verify', schema: VERIFY_SCHEMA, model: 'sonnet' })
  log('INT-1225 verifier: ' + (v ? (v.agree ? 'agrees' : 'disagrees, ' + v.problems.filter(p => p.severity === 'blocking').length + ' blocking') : 'failed'))
  return { int: i, verify: v }
}

const prText = () => agent(PRE + 'P = ' + P + '. Draft pull request descriptions; the main session opens or edits the PRs. Never push, open or edit PRs, or change git state. ' +
  'Packages: TAB-2 (feat/tab-2-server-hooks), MA-2 (feat/ma-2-other-server), TAB-2b (feat/tab-2b-local-fim), BG-TS (fix/bg-test-scoped-flags) and QF-F1 (fix/qa-qf-f1) need new PRs; QF-I (fix/qa-qf-i, PR #1793) needs its description brought up to date. ' +
  'For each package, read: the fix agents\' draft P/audit-1219/prs/<ID>.md if there is one; its handoff note P/audit-1219/handoff/<ID>.md if there is one; its spec (P/audit-1219/qa/fix-<ID>.md); every review (P/audit-1219/qa/reviews/<ID>-*.md); and `git -C P/app log --oneline --no-merges origin/build..refs/remotes/origin/<branch>`. ' +
  'Required content. QF-I: the Round 5 changes from P/audit-1219/prs/QF-I.md (the label renames, perProvider.openai and the DST fix). MA-2: the Preset row now uses the ui Select, closing native-mac guard G-17. QF-F1: build\'s OWNER_SETTINGS_KEYS check is kept, the two new keys (autoUpdateProviders, providerUpdateChecks) were added to packages/protocol/src/ownerKeys.ts with a test, and the failures its fix agent saw in browsermcp, v3, contract (e) and bridge.reconcile are build failures or load flakes (P/audit-1219/qa/reviews/QF-F1-leftover.md). BG-TS: name the --print-flags option and the flags: line; read scripts/test-scoped.mjs on its head, and if its per-package flags now carry desktop\'s --experimental-test-module-mocks, say that this closes the test:scoped gap NM-D1\'s PR noted. TAB-2: it carries QF-I commits and lands after QF-I. TAB-2b: it carries QF-I, MA-2 and TAB-2 commits and lands after them. ' +
  'Write P/audit-1219/recovery/pr-bodies/<ID>.md with the Write tool, one per package:\n' +
  '- Line 1: a title under 70 characters, "<ID>: <what it does>". For an open PR keep the current title unless it is now wrong (read it with `gh pr view <n> --repo natejly/tabs --json title`).\n' +
  '- Then a blank line and the body in GitHub markdown: "## Summary" (3 to 6 plain bullets naming the findings or rows fixed); "## Tests" (the tests added, and the commands with counts as the passing review states them); "## Review" (the review files and rounds, the passing verdict and the head it covered, and whether the branch head equals that head); "## Notes" (anything left open, owner calls, follow-ups).\n' +
  '- The last line, exactly: 🤖 Generated with [Claude Code](https://claude.com/claude-code)\n' +
  '- No secrets, tokens, personal names or email addresses, and no screenshots of the owner\'s own windows or data.\n' +
  'Return the structured result: one entry per package with its path, title and whether the branch head equals the passing review\'s head.',
  { label: 'PR text', phase: 'PR text', schema: PRB_SCHEMA, model: 'sonnet' })

const out = await parallel([integrate, prText])
return { integration: out[0], prText: out[1] }
