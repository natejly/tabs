import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { countUnsupervised } from './exit-count.js'
import { exitReason } from './state.js'

const L = (ts: string, m = 'exiting: unsupervised') => `[daemon ${ts}] ${m}`
const text = [
  L('2026-10-30T10:00:00.000Z'),
  L('2026-10-30T11:00:00.000Z', 'exiting: superseded'),
  L('2026-10-31T23:59:59.000Z'),
  L('2026-11-01T00:00:00.000Z'),
  L('2026-11-02T00:00:00.000Z', 'exiting: unsupervised extra'),
  L('2026-11-02T01:00:00.000Z', 'note: saw "exiting: unsupervised" earlier'),
  `[daemon 2026-11-03T00:00:00.000Z] exiting: unsupervised`,
  'plain line exiting: unsupervised',
  L('garbage'),
].join('\n')

test('counts only exact unsupervised lines', () => {
  const r = countUnsupervised(text)
  assert.equal(r.total, 5) // incl. the malformed-ts line
  assert.equal(r.sinceCutoff, undefined)
  assert.equal(r.last, 'garbage')
})

test('byDay uses UTC date; malformed ts counted in total but not byDay or cutoff', () => {
  const r = countUnsupervised(text, Date.parse('2026-11-01T00:00:00.000Z'))
  assert.deepEqual(r.byDay, { '2026-10-30': 1, '2026-10-31': 1, '2026-11-01': 1, '2026-11-03': 1 })
  assert.equal(r.sinceCutoff, 2) // equal counts, 23:59:59 earlier doesn't
})

test('empty text', () => {
  assert.deepEqual(countUnsupervised(''), { total: 0, byDay: {} })
  assert.equal(countUnsupervised('', 0).sinceCutoff, 0)
})

test('drift guard: main.ts log format still matches', () => {
  const main = readFileSync(new URL('./main.ts', import.meta.url), 'utf8')
  assert.ok(main.includes('exiting: ${why}'))
  assert.ok(main.includes('[daemon ${new Date().toISOString()}]'))
  const base = { ownPid: 10, supervised: true, startedAt: 0, inflight: 0, now: 1_000_000 }
  const why = exitReason({ ...base, daemon: { pid: 10, startedAt: 0, generation: 1 }, supervisor: null })
  assert.equal(why, 'unsupervised')
  assert.equal(countUnsupervised(`[daemon ${new Date().toISOString()}] exiting: ${why}\n`).total, 1)
})

test('CLI is read-only, handles missing path and bad --since', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gb-exits-'))
  const f = join(dir, 'daemon.log')
  writeFileSync(f, text + '\n')
  const before = [readFileSync(f), statSync(f).mtimeMs]
  const run = (...args: string[]) => spawnSync(process.execPath, ['--import', 'tsx', new URL('./exit-count.ts', import.meta.url).pathname, ...args], { encoding: 'utf8' })
  const ok = run('--since', '2026-11-01T00:00:00Z', f)
  assert.equal(ok.status, 0, ok.stderr)
  assert.match(ok.stdout, /total unsupervised exits: 5/)
  assert.match(ok.stdout, /: 2\n/)
  assert.deepEqual([readFileSync(f), statSync(f).mtimeMs], before)
  assert.deepEqual(readdirSync(dir), ['daemon.log'])
  const miss = run(join(dir, 'nope.log'))
  assert.equal(miss.status, 0)
  assert.match(miss.stdout, /no log file/)
  assert.equal(run('--since', 'bogus', f).status, 2)
  assert.deepEqual(readdirSync(dir), ['daemon.log'])
})
