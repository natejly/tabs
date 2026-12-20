import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import Database from 'better-sqlite3'
import { dbStorage, reclaim } from './storage.js'
import { checkVars, clearTheme, readTheme, writeTheme } from './theme.js'
import { summarize } from './trace.js'
import { dailyByModel, validDay } from './usage.js'

test('trace summary: tool latency percentiles, error counts and turn reasons; torn lines and old events are skipped', () => {
  const l = (o: object) => JSON.stringify(o)
  const s = summarize([
    l({ ts: 1, type: 'tool', name: 'bash', status: 'ok', durationMs: 10 }), l({ ts: 2, type: 'tool', name: 'bash', status: 'ok', durationMs: 30 }),
    l({ ts: 3, type: 'tool', name: 'bash', status: 'error', durationMs: 90, error: 'exit 1' }), '{torn', l({ ts: 4, type: 'turn_end', reason: 'done' }), l({ ts: 100, type: 'tool', name: 'web', status: 'ok', durationMs: 5 }),
  ], { since: 2 })
  assert.equal(s.events, 4)
  const bash = s.tools.find((t) => t.name === 'bash')!
  assert.deepEqual([bash.calls, bash.errors, bash.maxMs], [2, 1, 90])
  assert.deepEqual(s.turns, { count: 1, byReason: { done: 1 } })
  assert.equal(s.errors[0]!.error, 'bash: exit 1')
})

test('theme vars: only custom properties with plain values pass', () => {
  assert.equal(checkVars({ '--accent': '#336699', '--radius': '8px' }).ok, true)
  for (const bad of [{ color: 'red' }, { '--a': 'url(http://x)' }, { '--a': 'red; --b: blue' }, { '--a': '@import "x"' }, {}, []]) assert.equal(checkVars(bad).ok, false)
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tabscli-'))
  writeTheme(root, 'Ocean', { '--accent': '#036' }, 5)
  assert.equal(readTheme(root)?.name, 'Ocean')
  assert.equal(clearTheme(root), true)
  assert.equal(readTheme(root), null)
})

test('database reclaim gives back freed pages and a dry run changes nothing', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tabscli-'))
  const db = new Database(path.join(root, 'server.db'))
  db.pragma('journal_mode = WAL')
  db.exec('CREATE TABLE t(x BLOB)')
  const ins = db.prepare('INSERT INTO t VALUES (?)')
  for (let i = 0; i < 200; i++) ins.run(Buffer.alloc(8192, 1))
  db.exec('DELETE FROM t')
  const before = dbStorage(db, root)
  assert.ok(before.freePages > 100 && before.suggested === false)
  assert.equal(reclaim(db, root, { dryRun: true }).reclaimedBytes, 0)
  assert.equal(dbStorage(db, root).freePages, before.freePages)
  const r = reclaim(db, root)
  assert.equal(r.after!.freePages, 0)
  assert.ok(r.reclaimedBytes > 500_000)
  db.close()
})

test('daily usage groups by day and model and flags paid unpriced calls', () => {
  const db = new Database(':memory:')
  db.exec(`CREATE TABLE usage_calls(at INTEGER, day TEXT, agent_id TEXT, session_id TEXT, source TEXT, model TEXT, provider TEXT, billing TEXT, reason TEXT, input INTEGER, output INTEGER, cache_read INTEGER, cache_write INTEGER, usd REAL)`)
  const ins = db.prepare(`INSERT INTO usage_calls VALUES (1,?,'a','s','user',?,'p',?,'',?,?,?,0,?)`)
  ins.run('2026-12-01', 'm1', 'api_key', 100, 10, 50, 0.5); ins.run('2026-12-01', 'm1', 'api_key', 100, 10, 0, 0.5); ins.run('2026-12-02', 'm2', 'api_key', 7, 7, 0, 0); ins.run('2026-11-01', 'm1', 'api_key', 1, 1, 0, 9)
  const r = dailyByModel(db, '2026-12-01', '2026-12-31')
  assert.deepEqual(r.days.map((d) => [d.day, d.model, d.calls, d.input, d.usd]), [['2026-12-01', 'm1', 2, 200, 1], ['2026-12-02', 'm2', 1, 7, 0]])
  assert.deepEqual(r.unpriced, ['m2'])
  assert.equal(validDay('2026-02-30x'), false)
})
