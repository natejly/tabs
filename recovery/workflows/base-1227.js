export const meta = {
  name: 'base-1227',
  description: 'Base results for the next merge batch: typecheck and full unit suites on build 64e5c75a4 (the tree INT-1226 did not test whole), every difference from INT-1226 merged results labelled, checked by an independent verifier',
  phases: [
    { title: 'Base', detail: 'typecheck, full suites and a desktop build on build 64e5c75a4; label every failure that differs from INT-1226 merged results', model: 'sonnet' },
    { title: 'Verify', detail: 'an independent agent recounts the logs and re-runs a sample', model: 'sonnet' },
  ],
}

const P = '/Users/natejly/Desktop/personal-agent'
const B = P + '/audit-1219/recovery/briefs'
const BASE = '64e5c75a4'
const BASE_TREE = '7d3204ae46cd58ce5f35ca61d20eb656f1e5feea'
const PRE = 'You are a workflow agent: do this task yourself with your own tools, and do not start other agents or sessions. Any Delegation section in a CLAUDE.md is for the main session only, not for you. First read ' + B + '/RULES.md and follow it exactly. '

const BASE_SCHEMA = {
  type: 'object',
  properties: {
    reportPath: { type: 'string' },
    head: { type: 'string' },
    tree: { type: 'string' },
    typecheckErrors: { type: 'number' },
    suites: { type: 'array', items: { type: 'object', properties: { pkg: { type: 'string' }, pass: { type: 'number' }, fail: { type: 'number' }, log: { type: 'string' }, names: { type: 'string' }, int1226MergedFail: { type: 'number' } }, required: ['pkg', 'pass', 'fail', 'log', 'names'] } },
    differences: { type: 'array', items: { type: 'object', properties: { test: { type: 'string' }, label: { type: 'string' }, evidence: { type: 'string' } }, required: ['test', 'label'] } },
    desktopBuildLog: { type: 'string' },
    notes: { type: 'string' },
  },
  required: ['reportPath', 'tree', 'suites'],
}
const VERIFY_SCHEMA = {
  type: 'object',
  properties: {
    agree: { type: 'boolean' },
    problems: { type: 'array', items: { type: 'object', properties: { claim: { type: 'string' }, finding: { type: 'string' }, severity: { type: 'string', enum: ['blocking', 'minor'] } }, required: ['claim', 'finding', 'severity'] } },
    notes: { type: 'string' },
  },
  required: ['agree', 'problems'],
}

const b = await agent(PRE + 'Then read ' + B + '/base-1227.md and do it. Return the structured result.',
  { label: 'BASE-1227', phase: 'Base', schema: BASE_SCHEMA, model: 'sonnet' })
if (!b) { log('BASE-1227: the base agent failed'); return { base: null, verify: null } }
log('BASE-1227: ' + b.suites.map(s => s.pkg + ' ' + s.pass + '/' + s.fail).join(', '))
const v = await agent(PRE + 'You are the independent verifier of a base test run. Do not trust the report: check it against the git tree and the raw logs. The handoff note P/audit-1219/handoff/BASE-1227.md is the tester\'s own account, not evidence. ' +
  'Read the brief ' + B + '/base-1227.md, then the report ' + b.reportPath + ' and the logs it cites. The base agent returned: ' + JSON.stringify(b) + '\n' +
  'Check, without changing anything in P/wt.noindex/int-1227-base except running tests:\n' +
  '1. The tree: P/wt.noindex/int-1227-base HEAD is ' + BASE + ' with tree ' + BASE_TREE + ', and `git status --short` is empty.\n' +
  '2. The numbers: recount every pass and fail total from the logs yourself, and confirm each .names file lists exactly the failing tests of its log.\n' +
  '3. The differences from INT-1226 merged results (/private/tmp/claude-501/i26-m-*.log): find them yourself and confirm each is in the report with a label. Re-run up to 5 of them alone through heavy.sh, with --test-timeout=120000 and the brief\'s isolation rules (own PORT, TMPDIR on a real path, BOATHOUSE_DATA_ROOT and user-data-dir under P/wt.noindex/qa-tmp, never port 4000 or ~/.boathouse), and compare with their labels.\n' +
  '4. Typecheck: confirm from the logs that every package was typechecked and that the error counts are right.\n' +
  'Set agree to false if any count or label is wrong, and list it as blocking. Return the structured result.',
  { label: 'BASE-1227 verify', phase: 'Verify', schema: VERIFY_SCHEMA, model: 'sonnet' })
log('BASE-1227 verifier: ' + (v ? (v.agree ? 'agrees' : 'disagrees, ' + v.problems.filter(p => p.severity === 'blocking').length + ' blocking') : 'failed'))
return { base: b, verify: v }
