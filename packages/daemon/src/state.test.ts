import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { claimDaemonState, exitReason, readDaemonState, readPrivateText, writePrivateText } from './state.js'

const base = { ownPid: 10, supervised: true, startedAt: 0, inflight: 0, now: 1_000_000 }
const sup = (at: number) => ({ pid: 1, at })
const mine = { pid: 10, startedAt: 0, generation: 1 }

test('exitReason: superseded', () => {
  assert.equal(exitReason({ ...base, daemon: { ...mine, pid: 11 }, supervisor: sup(base.now) }), 'superseded')
  assert.equal(exitReason({ ...base, daemon: mine, supervisor: sup(base.now) }), null)
  assert.equal(exitReason({ ...base, daemon: null, supervisor: sup(base.now) }), null)
})

test('exitReason: unsupervised only when stale > 90s, no inflight, and --supervised', () => {
  assert.equal(exitReason({ ...base, daemon: mine, supervisor: sup(base.now - 90_000) }), null)
  assert.equal(exitReason({ ...base, daemon: mine, supervisor: sup(base.now - 90_001) }), 'unsupervised')
  assert.equal(exitReason({ ...base, daemon: mine, supervisor: sup(base.now - 200_000), inflight: 1 }), null)
  assert.equal(exitReason({ ...base, daemon: mine, supervisor: sup(base.now - 200_000), supervised: false }), null)
  assert.equal(exitReason({ ...base, daemon: mine, supervisor: null }), 'unsupervised')
})

test('exitReason: suspend gap skips one unsupervised verdict, normal cadence still exits, superseded unaffected', () => {
  const stale = sup(base.now - 3_600_000)
  assert.equal(exitReason({ ...base, daemon: mine, supervisor: stale, lastTick: base.now - 3_600_000 }), null)
  assert.equal(exitReason({ ...base, daemon: mine, supervisor: stale, lastTick: base.now - 10_000 }), 'unsupervised')
  assert.equal(exitReason({ ...base, daemon: { ...mine, pid: 11 }, supervisor: stale, lastTick: base.now - 3_600_000 }), 'superseded')
})

test('claimDaemonState bumps generation and writes 0600', () => {
  const root = mkdtempSync(join(tmpdir(), 'gb-state-'))
  assert.equal(claimDaemonState(root, 5).generation, 1)
  assert.equal(claimDaemonState(root, 6).generation, 2)
  assert.equal(readDaemonState(root)?.pid, 6)
  assert.equal(statSync(join(root, 'local-exec-daemon.json')).mode & 0o777, 0o600)
})

test('machine-id: raw write at 0600, and legacy JSON-quoted file reads back unquoted', () => {
  const f = join(mkdtempSync(join(tmpdir(), 'gb-mid-')), 'machine-id')
  writePrivateText(f, 'abc-123')
  assert.equal(readFileSync(f, 'utf8'), 'abc-123')
  assert.equal(statSync(f).mode & 0o777, 0o600)
  writeFileSync(f, '"abc-123"')
  assert.equal(readPrivateText(f), 'abc-123')
})
