import test from 'node:test'
import assert from 'node:assert/strict'
import { queryRegex, searchText } from './filesearch.js'

test('search options: case, whole word, regex, invalid regex', () => {
  const t = 'Foo bar\nfoobar\nfoo_1 FOO'
  assert.deepEqual(searchText('a', t, queryRegex('foo', {})).map((h) => h.line), [1, 2, 3])
  assert.deepEqual(searchText('a', t, queryRegex('foo', { matchCase: true })).map((h) => h.line), [2, 3])
  assert.deepEqual(searchText('a', t, queryRegex('foo', { word: true })).map((h) => h.line), [1, 3])
  assert.deepEqual(searchText('a', 'x.y xzy', queryRegex('x.y', {}))[0]!.ranges, [[0, 3]])
  assert.deepEqual(searchText('a', 'x.y xzy', queryRegex('x.y', { regex: true }))[0]!.ranges, [[0, 3], [4, 7]])
  assert.throws(() => queryRegex('(', { regex: true }), /Invalid regular expression/)
})

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { QUERY_MAX, SlowPattern, searchContents } from './filesearch.js'

test('sec-9-16: a pattern that backtracks without end is stopped, not run on the server for minutes', () => {
  const evil = queryRegex('(a+)+$', { regex: true })
  const t0 = Date.now()
  assert.throws(() => searchText('a.txt', `${'a'.repeat(60)}b\n`, evil), SlowPattern)
  assert.ok(Date.now() - t0 < 3000, 'stopped within the budget')
  // the next search works: the stopped one left nothing behind
  assert.equal(searchText('a.txt', 'foo bar', queryRegex('bar', {})).length, 1)
  for (const p of ['(x+x+)+y', '^(a|aa)+$', '(a*)*b']) assert.throws(() => searchText('a.txt', `${p.includes('x') ? 'x'.repeat(60) : 'a'.repeat(60)}!`, queryRegex(p, { regex: true })), SlowPattern, p)
})

test('sec-9-16: an over-long pattern is a 400, and an ordinary search still reports every line', () => {
  assert.throws(() => queryRegex('a'.repeat(QUERY_MAX + 1), { regex: true }), (e: { status?: number }) => e.status === 400)
  assert.throws(() => queryRegex('a'.repeat(QUERY_MAX + 1), {}), (e: { status?: number }) => e.status === 400)
  queryRegex('a'.repeat(QUERY_MAX), {})
  assert.deepEqual(searchText('a', 'x\r\nfoo\nbar foo', queryRegex('foo', {})).map((h) => [h.line, h.text, h.ranges]), [[2, 'foo', [[0, 3]]], [3, 'bar foo', [[4, 7]]]])
})

test('sec-9-12: a tracked folder swapped for a link out of the worktree is not searched, and neither is a link into a secret folder', async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bh-fs-')))
  const wt = path.join(root, 'wt'), outside = path.join(root, 'outside')
  fs.mkdirSync(path.join(wt, 'dir'), { recursive: true }); fs.mkdirSync(outside); fs.mkdirSync(path.join(wt, 'secrets'))
  fs.writeFileSync(path.join(wt, 'dir/x.txt'), 'needle inside\n'); fs.writeFileSync(path.join(wt, 'ok.txt'), 'needle ok\n'); fs.writeFileSync(path.join(wt, 'secrets/y.txt'), 'needle secret\n')
  fs.writeFileSync(path.join(outside, 'x.txt'), 'needle OUTSIDE\n')
  const g = (...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: wt, env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } })
  g('init', '-q'); g('add', '-A'); g('commit', '-qm', 'x')
  const before = await searchContents(wt, 'needle', { matchCase: true })
  assert.deepEqual(before.hits.map((h) => h.path).sort(), ['dir/x.txt', 'ok.txt'])
  // the folder is swapped for a link to a folder outside; git still lists dir/x.txt
  fs.rmSync(path.join(wt, 'dir'), { recursive: true }); fs.symlinkSync(outside, path.join(wt, 'dir'))
  const after = await searchContents(wt, 'needle', { regex: true })
  assert.deepEqual(after.hits.map((h) => h.path), ['ok.txt'])
  assert.ok(!JSON.stringify(after).includes('OUTSIDE'))
  // a link to a folder inside the worktree that is a secret folder
  fs.rmSync(path.join(wt, 'dir')); fs.symlinkSync(path.join(wt, 'secrets'), path.join(wt, 'dir'))
  assert.deepEqual((await searchContents(wt, 'needle', { regex: true })).hits.map((h) => h.path), ['ok.txt'])
})
