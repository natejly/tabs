import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { badSpec, evaluate, expiringAllow, floatingDeps, inRepo, lockedVersions, parseAudit, staleAllow } from './audit.mjs'

const root = resolve(import.meta.dirname, '..')
const read = (p) => readFileSync(resolve(root, p), 'utf8')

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
test('a vendored tarball elsewhere in this repo is fine; a path out of it, an absolute path or a missing file is not', () => {
  const dir = resolve(root, 'packages/desktop'), ok = inRepo(dir, root)
  assert.ok(!badSpec('file:../server/vendor/xlsx-0.20.3.tgz', ok))
  for (const s of ['file:../../../x.tgz', 'file:../server/vendor/missing.tgz', `file:${resolve(root, 'package.json')}`]) assert.ok(badSpec(s, ok), s)
  assert.deepEqual(floatingDeps({ name: 'p', dependencies: { x: 'file:../server/vendor/xlsx-0.20.3.tgz', y: 'file:../../../y.tgz' } }, undefined, ok), ['p: dependencies.y = "file:../../../y.tgz"'])
})
test('an exception with no readable date does not excuse', () => {
  for (const until of [undefined, 'soon']) assert.equal(evaluate(audit, [{ id: 'GHSA-a', module: 'tar', until }], now).rows[0].status, 'EXPIRED', String(until))
})
const copies = (...versions) => ({ advisories: { 1: { ...adv('GHSA-a', 'tar', 'high'), findings: versions.map((version) => ({ version, paths: [`a > tar@${version}`] })) } } })
const until = '2026-12-31'
test('an exception for one version does not excuse another copy, and the row names the copy that lacks one', () => {
  const allow = [{ id: 'GHSA-a', module: 'tar', version: '1.0.0', until }]
  assert.equal(evaluate(copies('1.0.0'), allow, now).failing.length, 0)
  const [row] = evaluate(copies('1.0.0', '1.2.0'), allow, now).failing
  assert.deepEqual([row.status, row.versions, row.path], ['BLOCKING', ['1.2.0'], 'a > tar@1.2.0'])
})
test('two installed versions are excused by one exception each, and only while both last', () => {
  const allow = (end) => [{ id: 'GHSA-a', module: 'tar', version: '1.0.0', until }, { id: 'GHSA-a', module: 'tar', version: '1.2.0', until: end }]
  assert.equal(evaluate(copies('1.0.0', '1.2.0'), allow(until), now).rows[0].status, 'allowed')
  const [row] = evaluate(copies('1.0.0', '1.2.0'), allow('2026-10-31'), now).rows
  assert.deepEqual([row.status, row.versions], ['EXPIRED', ['1.2.0']])
  assert.equal(evaluate(copies('1.0.0', '1.2.0', '1.3.0'), allow(until), now).rows[0].status, 'BLOCKING')
})
test('a renewed exception counts even when the expired one is still listed', () => {
  const allow = ['2026-10-31', until].map((end) => ({ id: 'GHSA-a', module: 'tar', version: '1.0.0', until: end }))
  assert.equal(evaluate(copies('1.0.0'), allow, now).rows[0].status, 'allowed')
})
test('an advisory that lists no installed copy still blocks', () => {
  const a = { advisories: { 1: { ...adv('GHSA-a', 'tar', 'high'), findings: [] } } }
  for (const allow of [[], [{ id: 'GHSA-a', module: 'tar', version: '1.0.0', until }]]) assert.equal(evaluate(a, allow, now).rows[0].status, 'BLOCKING')
})

const lock = `lockfileVersion: '9.0'

importers:

  .:
    dependencies:
      gone:
        specifier: 1.0.0

packages:

  '@a/b@1.0.0':
    resolution: {integrity: x}
    peerDependencies:
      gone: '*'

  tar@7.5.22:
    resolution: {integrity: x}

  tar@8.1.10:
    resolution: {integrity: x}

  xlsx@file:packages/server/vendor/xlsx-0.20.3.tgz:
    resolution: {integrity: x}

snapshots:

  gone@1.0.0: {}
`
test('lockedVersions reads names, scopes and several versions from packages: only', () => {
  assert.deepEqual(Object.fromEntries(lockedVersions(lock)), { '@a/b': ['1.0.0'], tar: ['7.5.22', '8.1.10'], xlsx: ['file:packages/server/vendor/xlsx-0.20.3.tgz'] })
  assert.deepEqual([...lockedVersions('packages:\n\n  a@1.0.0:\n    x: y\n').keys()], ['a'])
})
test('an exception for a package or version the lockfile no longer has is stale', () => {
  const allow = [{ id: '1', module: 'tar', version: '8.1.10' }, { id: '2', module: 'tar', version: '6.0.0' }, { id: '3', module: 'gone' }, { id: '4', module: '@a/b' }, { id: '5', module: '@a/b', version: '2.0.0' }]
  assert.deepEqual(staleAllow(allow, lock).map((e) => e.id), ['2', '3', '5'])
})
test('an exception that ends within 14 days is listed; an expired or later one is not', () => {
  const ends = (until) => expiringAllow([{ id: until, until }], now).length
  assert.deepEqual(['2026-10-31', '2026-11-01', '2026-11-14', '2026-11-15', '2026-12-31'].map(ends), [0, 1, 1, 0, 0])
})
test('an audit that could not run is an error, not a clean result', () => {
  assert.match(parseAudit('{"error":{"code":"ECONNREFUSED","message":"no route"}}').error, /no route/)
  for (const raw of ['', undefined, 'null', '{}']) assert.ok(parseAudit(raw).error, String(raw))
  assert.equal(parseAudit('{"advisories":{}}').error, undefined)
})

// The checked-in list and package files, without the network.
test('the script passes on a clean answer and fails when the registry did not answer', () => {
  const dir = mkdtempSync(join(tmpdir(), 'audit-'))
  try {
    const run = (body) => { writeFileSync(join(dir, 'a.json'), body); return spawnSync(process.execPath, [resolve(root, 'scripts/audit.mjs'), join(dir, 'a.json')], { encoding: 'utf8' }) }
    const clean = run('{"advisories":{}}')
    assert.equal(clean.status, 0, clean.stdout + clean.stderr)
    const down = run('{"error":{"message":"registry is down"}}')
    assert.equal(down.status, 1)
    assert.match(down.stderr, /NOT checked: registry is down/)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
test('every exception names the version it covers, a reason and an end date', () => {
  for (const e of JSON.parse(read('scripts/audit-allow.json'))) {
    assert.match(e.id, /^GHSA(-[a-z0-9]{4}){3}$/)
    assert.ok(e.module && e.version && e.reason, e.id)
    assert.match(e.until, /^\d{4}-\d{2}-\d{2}$/, e.id)
  }
})
// That the dev server answers only the app is tested in packages/desktop/src/test/electron.vite.config.test.ts.
test('what the vite and app-builder-lib reasons rest on: a local dev server and no AppImage', () => {
  assert.doesNotMatch(read('packages/desktop/electron.vite.config.ts'), /\bhost\s*:/)
  assert.doesNotMatch(read('package.json') + read('packages/desktop/package.json'), /--host\b/)
  assert.doesNotMatch(read('packages/desktop/electron-builder.config.mjs'), /AppImage/i)
})
