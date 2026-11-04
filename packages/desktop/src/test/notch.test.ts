import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { test } from 'node:test'
import type { ChildProcess } from 'node:child_process'
import { captureExclusions, createSck } from '../main/sck'
import { createNotchProc, notchWindowIds } from '../main/notchProc'
import { createPluginHost, panelsIn } from '../renderer/src/lib/pluginHost'
import { notchDesktop } from '../renderer/src/plugins/notch'
import { voiceDesktop } from '../renderer/src/plugins/voice'
import {
  bars, decodeFrom, decodeTo, displayChoices, encodeFrom, encodeTo, notchPrefs, oneLine, pillOf,
  type FromHelper, type NotchState, type ToHelper,
} from '../renderer/src/lib/notch'

const state = (over: Partial<NotchState> = {}): ToHelper => ({
  v: 1, op: 'state',
  voice: { active: false, muted: false, level: [], ...over.voice },
  meeting: { recording: false, transcribing: false, startedAt: null, ...over.meeting },
})

test('protocol v1 round-trips and drops bad messages', () => {
  const samples: ToHelper[] = [
    state({ voice: { active: true, muted: true, level: [0, 0.5, 1] } }),
    state({ meeting: { recording: true, transcribing: true, startedAt: 1_700_000_000_000 } }),
    { v: 1, op: 'settings', hideFullscreen: true, fallback: false, display: '' },
    { v: 1, op: 'settings', hideFullscreen: false, fallback: true, display: '12' },
    { v: 1, op: 'quit' },
    { v: 1, op: 'reply', text: 'On it.' },
    { v: 1, op: 'status', text: 'Listening' },
    { v: 1, op: 'status', text: '' },
  ]
  for (const m of samples) {
    const line = encodeTo(m)
    assert.ok(line && !line.includes('\n'))
    assert.deepEqual(decodeTo(line!), m)
  }
  const back: FromHelper[] = [
    { v: 1, op: 'ready', sharing: 'none', windows: [42] },
    { v: 1, op: 'mute' },
    { v: 1, op: 'end' },
    { v: 1, op: 'stop' },
    { v: 1, op: 'openQuickChat' },
    { v: 1, op: 'submit', text: 'What time is it?' },
    { v: 1, op: 'open' },
  ]
  for (const m of back) assert.deepEqual(decodeFrom(encodeFrom(m)!), m)
  assert.equal(decodeTo('{"v":2,"op":"quit"}'), null)
  assert.equal(decodeTo('{"v":1,"op":"nope"}'), null)
  assert.equal(decodeTo('{"v":1,"op":"state"}'), null)
  assert.equal(decodeTo('{"v":1,"op":"state","voice":{"active":true,"muted":false,"level":[2]},"meeting":{"recording":false,"transcribing":false,"startedAt":null}}'), null)
  assert.equal(decodeTo('{"v":1,"op":"reply","text":""}'), null)
  assert.equal(decodeTo('{"v":1,"op":"status","text":"a\\nb"}'), null)
  assert.equal(decodeTo('{"v":1,"op":"status","text":"a\\u2028b"}'), null)
  assert.equal(decodeTo(`{"v":1,"op":"status","text":"${'x'.repeat(81)}"}`), null)
  assert.equal(decodeTo(`{"v":1,"op":"status","text":"${'x'.repeat(80)}"}`)?.op, 'status')
  assert.equal(decodeTo('{"v":1,"op":"status"}'), null)
  assert.equal(decodeFrom('not json'), null)
  assert.equal(decodeFrom('{"v":1,"op":"ready","sharing":"readOnly","windows":[7]}'), null)
  assert.equal(decodeFrom('{"v":1,"op":"submit","text":"hi\\nthere"}'), null)
})

test('ready sharing none is the capture exclusion list', () => {
  const m = decodeFrom('{"v":1,"op":"ready","sharing":"none","windows":[42,42,7]}')
  assert.equal(m?.op, 'ready')
  if (m?.op !== 'ready') return
  assert.equal(m.sharing, 'none')
  assert.deepEqual(captureExclusions(m.windows), [42, 7])
  assert.deepEqual(captureExclusions([42, 0, -3, 42, 1.5]), [42])
})

test('pill mapping: idle hidden, voice waveform, meeting timer, both', () => {
  const idle: NotchState = { voice: { active: false, muted: false, level: [] }, meeting: { recording: false, transcribing: false, startedAt: null } }
  assert.deepEqual(pillOf(idle), { show: false, voice: false, meeting: false })
  assert.deepEqual(pillOf({ ...idle, voice: { active: true, muted: false, level: [0.2] } }), { show: true, voice: true, meeting: false })
  assert.deepEqual(pillOf({ ...idle, meeting: { recording: true, transcribing: true, startedAt: 5 } }), { show: true, voice: false, meeting: true })
  assert.deepEqual(pillOf({ ...idle, meeting: { recording: false, transcribing: true, startedAt: 5 } }), { show: true, voice: false, meeting: true })
  assert.deepEqual(pillOf({ voice: { active: true, muted: true, level: [] }, meeting: { recording: true, transcribing: false, startedAt: 5 } }), { show: true, voice: true, meeting: true })
  assert.deepEqual(bars([2, -1, 0.25]), [1, 0, 0.25, 0, 0])
  assert.equal(oneLine('  hello\nthere  '), 'hello there')
  assert.equal(oneLine(''), '')
})

test('notch settings default on, hide in full screen, and a display id', () => {
  assert.deepEqual(notchPrefs(undefined), { on: true, hideFullscreen: true, fallback: false, display: '' })
  assert.deepEqual(notchPrefs({ on: false, hideFullscreen: false, fallback: true, display: '9' }), { on: false, hideFullscreen: false, fallback: true, display: '9' })
  assert.equal(notchPrefs({ display: 'main' }).display, '')
  assert.deepEqual(displayChoices([
    { id: 1, internal: true, bounds: { width: 1400, height: 900 } },
    { id: 2, internal: true, bounds: { width: 1800, height: 1100 } },
    { id: 3, internal: false, bounds: { width: 1920, height: 1080 } },
  ]), [
    { id: '1', label: 'Built-in 1400×900' },
    { id: '2', label: 'Built-in 1800×1100' },
    { id: '3', label: 'Display 1' },
  ])
})

test('enabling the notch does not remove the voice widget', () => {
  const h = createPluginHost()
  h.add(voiceDesktop)
  h.add(notchDesktop)
  h.sync(['voice', 'notch'])
  const on = h.snapshot()
  assert.ok(panelsIn(on, 'chat').some((s) => s.pluginId === 'voice' && s.id === 'widget'))
  assert.equal(panelsIn(on, 'chat').some((s) => s.pluginId === 'notch'), false)
  assert.ok(panelsIn(on, 'shell').some((s) => s.pluginId === 'notch' && s.id === 'host'))
  assert.ok(on.settings.some((s) => s.pluginId === 'notch' && s.place === 'notch'))
})

class Fake extends EventEmitter {
  stdout = new EventEmitter()
  stderr = new EventEmitter()
  written: string[] = []
  ended = false
  signals: string[] = []
  exitOnQuit = false
  exitOnEnd = false
  exitOnTerm = false
  stdin = {
    writable: true,
    write: (s: string) => { this.written.push(s); if (this.exitOnQuit && s.includes('"quit"')) this.emit('exit', 0, null); return true },
    end: () => { this.ended = true; this.stdin.writable = false; if (this.exitOnEnd) this.emit('exit', 0, null) },
  }
  kill(sig: string) {
    this.signals.push(sig)
    if (sig === 'SIGKILL' || (sig === 'SIGTERM' && this.exitOnTerm)) this.emit('exit', null, sig)
    return true
  }
}

const tick = () => new Promise((r) => setImmediate(r))

test('helper lifecycle: quit, stdin close, kill, and capture exclusion', async () => {
  const quit = new Fake()
  quit.exitOnQuit = true
  const cmds: FromHelper[] = []
  const proc = createNotchProc({ spawn: () => (quit as unknown as ChildProcess), binary: async () => '/bin/notch', onCmd: (m) => cmds.push(m), quitMs: 20, stdinMs: 20, termMs: 20 })
  await proc.start()
  quit.stdout.emit('data', Buffer.from('{"v":1,"op":"ready","sharing":"none","win'))
  quit.stdout.emit('data', Buffer.from('dows":[42]}\n{"v":9,"op":"mute"}\n'))
  await tick()
  assert.deepEqual(notchWindowIds(), [42])
  assert.equal(cmds.some((c) => c.op === 'ready'), true)
  const cap = new Fake()
  const seen: number[][] = []
  const sck = createSck({
    spawn: (_bin, exclude) => { seen.push(exclude); return cap as unknown as ChildProcess },
    exclude: notchWindowIds,
    binary: async () => '/bin/sck',
    onFrame: () => {},
    onError: () => {},
    killAfterMs: 20,
  })
  const started = sck.start()
  await tick()
  cap.stderr.emit('data', Buffer.from('READY\n'))
  await started
  assert.deepEqual(seen, [[42]])
  await sck.stop()
  await proc.stop()
  assert.equal(notchWindowIds().length, 0)
  assert.ok(quit.written.some((s) => s.includes('"quit"')))
  assert.equal(quit.ended, false)
  assert.deepEqual(quit.signals, [])
  assert.equal(proc.running(), false)

  const closed = new Fake()
  closed.exitOnEnd = true
  const proc2 = createNotchProc({ spawn: () => (closed as unknown as ChildProcess), binary: async () => '/bin/notch', onCmd: () => {}, quitMs: 15, stdinMs: 15, termMs: 30 })
  await proc2.start()
  await proc2.stop()
  assert.equal(closed.ended, true)
  assert.deepEqual(closed.signals, [])

  const stuck = new Fake()
  const proc3 = createNotchProc({ spawn: () => (stuck as unknown as ChildProcess), binary: async () => '/bin/notch', onCmd: () => {}, quitMs: 10, stdinMs: 10, termMs: 10 })
  await proc3.start()
  await proc3.stop()
  assert.equal(stuck.ended, true)
  assert.deepEqual(stuck.signals, ['SIGTERM', 'SIGKILL'])
})

test('status before the helper starts replays only the latest, and not after a restart', async () => {
  const f = new Fake()
  const proc = createNotchProc({ spawn: () => (f as unknown as ChildProcess), binary: async () => '/bin/notch', onCmd: () => {} })
  proc.send({ v: 1, op: 'status', text: 'Listening' })
  proc.send({ v: 1, op: 'status', text: 'Finishing' })
  await proc.start()
  const sent = f.written.filter((s) => s.includes('"status"'))
  assert.equal(sent.length, 1)
  assert.ok(sent[0]!.includes('Finishing'))
  assert.equal(proc.running(), true)
})
