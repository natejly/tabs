import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createPttController, parsePttLine } from '../main/ptt'
import { heardWake, parseWakeLine } from '../main/wake'

test('ptt helper lines', () => {
  assert.equal(parsePttLine('READY'), 'ready')
  assert.equal(parsePttLine('DOWN'), 'down')
  assert.equal(parsePttLine('UP'), 'up')
  assert.equal(parsePttLine('NEED_INPUT'), 'need-input')
  assert.equal(parsePttLine('ERR no tap'), 'need-input')
  assert.equal(parsePttLine('noise'), null)
})

test('fn hold sends down then up; a failed tap falls back to a toggling shortcut', () => {
  const phases: string[] = []
  const bound = new Set<string>()
  const ptt = createPttController({
    onPhase: (p) => phases.push(p),
    register: (a) => { bound.add(a); return true },
    unregister: (a) => bound.delete(a),
  })
  assert.equal(ptt.armShortcut('Control+Option+Space'), true)
  assert.equal(ptt.mode(), 'shortcut')
  ptt.shortcutFired()
  ptt.shortcutFired()
  assert.deepEqual(phases, ['down', 'up'])
  ptt.line('READY')
  assert.equal(ptt.mode(), 'fn')
  assert.equal(bound.size, 0)
  ptt.line('DOWN')
  ptt.line('DOWN')
  ptt.line('UP')
  assert.deepEqual(phases, ['down', 'up', 'down', 'up'])
  ptt.line('NEED_INPUT')
  assert.equal(ptt.mode(), 'shortcut')
})

test('permission granted while running: READY after NEED_INPUT switches back to fn', () => {
  const phases: string[] = []
  const bound = new Set<string>()
  const ptt = createPttController({ onPhase: (p) => phases.push(p), register: (a) => { bound.add(a); return true }, unregister: (a) => bound.delete(a) })
  ptt.line('NEED_INPUT')
  ptt.armShortcut('Control+Option+Space')
  assert.equal(ptt.mode(), 'shortcut')
  assert.equal(bound.size, 1)
  ptt.line('READY')
  assert.equal(ptt.mode(), 'fn')
  assert.equal(bound.size, 0)
  ptt.line('DOWN')
  ptt.line('UP')
  assert.deepEqual(phases, ['down', 'up'])
})

test('wake phrase is Hey Tabby, with Hey Boathouse as a legacy alias', () => {
  assert.equal(heardWake('Hey Tabby, what is on today?'), true)
  assert.equal(heardWake('Hey Boathouse, what is on today?'), true)
  assert.equal(heardWake('hey boat house'), true)
  assert.equal(heardWake('hey boat'), false)
  assert.equal(heardWake('hey tabs'), false)
  assert.equal(heardWake('hey tabbyx'), false)
  assert.equal(heardWake('they tabby'), false)
  assert.deepEqual(parseWakeLine('ARMED'), { kind: 'armed' })
  assert.deepEqual(parseWakeLine('WAKE'), { kind: 'wake' })
  assert.deepEqual(parseWakeLine('NEED_MIC'), { kind: 'need', why: 'mic' })
  assert.deepEqual(parseWakeLine('STATS cpu=1.25 rss=42000000'), { kind: 'stats', cpu: 1.25, rss: 42000000 })
  assert.equal(parseWakeLine('nope'), null)
})

test('the wake guard drops a phrase heard while locked, asleep or halted, and stops and restarts the helper (sec-8-02)', async () => {
  const { createWakeGuard } = await import('../main/wake')
  const calls: string[] = []
  const g = createWakeGuard({ start: () => calls.push('start'), stop: () => calls.push('stop') })
  assert.equal(g.heard(), false) // not wanted
  g.want(true); assert.equal(g.heard(), true)
  g.block(true); assert.equal(g.heard(), false)
  g.want(true); g.block(true) // repeats start nothing
  g.block(false); assert.equal(g.heard(), true)
  g.want(false); assert.equal(g.heard(), false)
  g.block(true); g.block(false) // unlocking never turns on a listener the owner turned off
  assert.deepEqual(calls, ['start', 'stop', 'start', 'stop'])
})
