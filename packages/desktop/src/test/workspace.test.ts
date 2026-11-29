import assert from 'node:assert/strict'
import { test } from 'node:test'
import { HOME_WAIT_MS, nextDrop, relaunchArgs, startState, step, tryHome, wantsLocal, workspaceInfo, type LaunchEvent, type LaunchState } from '../main/workspace'

const run = (s: LaunchState, ...evs: LaunchEvent[]) => evs.reduce(step, s)

test('no home configured: local at once, no prompt (behaves as before remote mode)', () => {
  assert.equal(startState({ configured: false, forceLocal: false }), 'local')
  assert.deepEqual(workspaceInfo('local', undefined), { mode: 'local', fallback: false }) // no banner
})

test('home answers in time: home. A relaunch asked for local skips the probe', () => {
  assert.equal(startState({ configured: true, forceLocal: false }), 'probing')
  assert.equal(run('probing', 'ok'), 'home')
  assert.equal(startState({ configured: true, forceLocal: true }), 'local')
})

test('wait elapses: ask. Work locally goes local; Keep trying goes back to probing and an OK then goes home', () => {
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

test('drop watch: needs HOME_WAIT_MS of unbroken failures, and one OK resets the clock', () => {
  let d = nextDrop(null, false, 1000)
  assert.deepEqual(d, { failSince: 1000, dropped: false })
  d = nextDrop(d.failSince, false, 1000 + HOME_WAIT_MS - 1)
  assert.equal(d.dropped, false)
  assert.equal(nextDrop(d.failSince, true, 1000 + HOME_WAIT_MS + 5000).failSince, null)
  assert.equal(nextDrop(1000, false, 1000 + HOME_WAIT_MS).dropped, true)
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
