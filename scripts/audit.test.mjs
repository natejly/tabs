import test from 'node:test'
import assert from 'node:assert/strict'
import { badSpec, evaluate, floatingDeps } from './audit.mjs'

const adv = (id, module_name, severity) => ({ github_advisory_id: id, module_name, severity, url: 'u', findings: [{ paths: ['a > b'] }] })
const audit = { advisories: { 1: adv('GHSA-a', 'tar', 'critical'), 2: adv('GHSA-b', 'ws', 'high'), 3: adv('GHSA-c', 'x', 'moderate') } }
const now = new Date('2026-11-01T00:00:00Z')

test('ignores moderate, blocks unlisted high/critical', () => {
  const r = evaluate(audit, [], now)
  assert.deepEqual(r.rows.map((x) => x.id), ['GHSA-a', 'GHSA-b'])
  assert.equal(r.failing.length, 2)
})
test('allow entry excuses until its date, then expires', () => {
  const allow = [{ id: 'GHSA-a', module: 'tar', reason: 'r', until: '2026-12-31' }, { id: 'GHSA-b', module: 'ws', reason: 'r', until: '2026-10-01' }]
  const r = evaluate(audit, allow, now)
  assert.deepEqual(r.rows.map((x) => x.status), ['allowed', 'EXPIRED'])
  assert.deepEqual(r.failing.map((x) => x.id), ['GHSA-b'])
})
test('allow entry for another module does not excuse', () => {
  assert.equal(evaluate(audit, [{ id: 'GHSA-a', module: 'other', until: '2099-01-01' }], now).failing.length, 2)
})
test('badSpec', () => {
  for (const s of ['latest', '*', '', 'next', 'beta', 'git+https://x/y.git', 'github:a/b', 'https://x/y.tgz', 'a/b', 'file:../x.tgz'])
    assert.ok(badSpec(s), s)
  for (const s of ['1.2.3', '^1.2.3', '~1', 'workspace:*', 'file:vendor/xlsx-0.20.3.tgz', 'npm:foo@1.0.0', '>=2 <3'])
    assert.ok(!badSpec(s), s)
})
test('floatingDeps names the offender', () => {
  const out = floatingDeps({ name: 'p', dependencies: { a: '1.0.0', b: 'latest' }, devDependencies: { c: '*' } })
  assert.deepEqual(out, ['p: dependencies.b = "latest"', 'p: devDependencies.c = "*"'])
})
