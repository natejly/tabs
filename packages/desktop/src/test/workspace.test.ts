import assert from 'node:assert/strict'
import { test } from 'node:test'
import { HEALTHY_BEAT_MS, RETRY_STEPS_MS, WATCH_OK, retryDelayMs, watchStep, relaunchArgs, startState, step, tryHome, wantsLocal, workspaceInfo, type LaunchEvent, type LaunchState } from '../main/workspace'

const run = (s: LaunchState, ...evs: LaunchEvent[]) => evs.reduce((x, e) => step(x, e), s)

test('no home configured: local at once, no prompt (behaves as before remote mode)', () => {
  assert.equal(startState({ configured: false, forceLocal: false }), 'local')
  assert.deepEqual(workspaceInfo('local', undefined), { mode: 'local', fallback: false }) // no banner
})

test('home answers in time: home. A relaunch asked for local skips the probe', () => {
  assert.equal(startState({ configured: true, forceLocal: false }), 'probing')
  assert.equal(run('probing', 'ok'), 'home')
  assert.equal(startState({ configured: true, forceLocal: true }), 'local')
})

test('wait elapses: ask. Use local goes local; Keep trying goes back to probing and an OK then goes home', () => {
  assert.equal(run('probing', 'wait-elapsed'), 'asking')
  assert.equal(run('probing', 'wait-elapsed', 'work-locally'), 'local')
  assert.equal(run('probing', 'wait-elapsed', 'keep-trying'), 'probing')
  assert.equal(run('probing', 'wait-elapsed', 'keep-trying', 'ok'), 'home')
})

test('a late OK after the run went local does not flip it (nor does anything else)', () => {
  const s = run('probing', 'wait-elapsed', 'work-locally')
  for (const ev of ['ok', 'wait-elapsed', 'keep-trying', 'work-locally'] as const) assert.equal(step(s, ev), 'local')
})

test('an OK while the prompt is open is ignored: the owner answer decides', () => {
  assert.equal(run('probing', 'wait-elapsed', 'ok'), 'asking')
})

test('home is final too: a stray choice cannot send a connected run local', () => {
  assert.equal(run('probing', 'ok', 'work-locally', 'wait-elapsed'), 'home')
})

test('workspaceInfo: home run, and the fallback flag only when a home is configured', () => {
  assert.deepEqual(workspaceInfo('home', 'https://h'), { mode: 'remote', fallback: false, homeUrl: 'https://h' })
  assert.deepEqual(workspaceInfo('local', 'https://h'), { mode: 'local', fallback: true, homeUrl: 'https://h' })
})

test('retry delays: 1,2,4,8,16,30 s, capped, jitter within +-20%', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 50].map((n) => retryDelayMs(n, () => 0.5)), [1000, 2000, 4000, 8000, 16_000, 30_000, 30_000, 30_000])
  for (const n of [0, 3, 9]) {
    const base = RETRY_STEPS_MS[Math.min(n, RETRY_STEPS_MS.length - 1)]!
    assert.equal(retryDelayMs(n, () => 0), Math.round(base * 0.8))
    assert.equal(retryDelayMs(n, () => 0.999999), Math.round(base * 1.2))
  }
})

test('watch: failures climb the ladder, one OK resets', () => {
  let w = WATCH_OK
  const mid = () => 0.5
  let r = watchStep(w, false, 1000, mid)
  assert.deepEqual([r.delayMs, r.watch.failSince], [1000, 1000])
  r = watchStep(r.watch, false, 3000, mid)
  assert.equal(r.delayMs, 2000)
  w = r.watch
  r = watchStep(w, true, 5e6, mid)
  assert.deepEqual([r.watch, r.delayMs], [WATCH_OK, HEALTHY_BEAT_MS])
  assert.equal(watchStep(r.watch, false, 6e6, mid).delayMs, 1000) // restarted from the first step
})

test('Try home again: relaunches only when home answers (no relaunch loop while it is down)', async () => {
  let relaunched = 0
  const down = await tryHome(async () => false, () => void relaunched++)
  assert.equal(down.ok, false)
  assert.match(down.error ?? '', /Still can't reach/)
  const throws = await tryHome(async () => { throw new Error('boom') }, () => void relaunched++)
  assert.equal(throws.ok, false)
  assert.equal(relaunched, 0)
  const up = await tryHome(async () => true, () => void relaunched++)
  assert.deepEqual(up, { ok: true })
  assert.equal(relaunched, 1)
})

test('relaunch args: the local flag is added once, and dropped when going home', () => {
  const argv = ['.', '--user-data-dir=/x']
  const local = relaunchArgs(argv, 'local')
  assert.deepEqual(local, ['.', '--user-data-dir=/x', '--workspace=local'])
  assert.equal(wantsLocal(local), true)
  assert.deepEqual(relaunchArgs(local, 'local'), local)
  assert.deepEqual(relaunchArgs(local, 'home'), argv)
  assert.equal(wantsLocal(argv), false)
})

test('remote only (thin client) never asks for the local server', () => {
  assert.equal(step('probing', 'wait-elapsed', true), 'probing')
  assert.equal(step('probing', 'wait-elapsed'), 'asking')
  assert.equal(startState({ configured: true, forceLocal: true, remoteOnly: true }), 'probing')
})
