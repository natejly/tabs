import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { test } from 'node:test'
import type { ChildProcess } from 'node:child_process'
import { captureExclusions, createSck } from '../main/sck'
import { readFileSync } from 'node:fs'
import { trackStatus, trackTool, type RunTrack } from '../main/runs'
import { createNotchProc, notchWindowIds } from '../main/notchProc'
import { createPluginHost, panelsIn } from '../renderer/src/lib/pluginHost'
import { notchDesktop } from '../renderer/src/plugins/notch'
import { voiceDesktop } from '../renderer/src/plugins/voice'
import {
  decodeFrom, decodeTo, displayChoices, encodeFrom, encodeTo, endedVoice, notchPrefs, oneLine, pillOf, voiceFrom,
  type FromHelper, type NotchCrewMember, type NotchState, type ToHelper,
} from '../renderer/src/lib/notch'

const member = (over: Partial<NotchCrewMember> = {}): NotchCrewMember => ({
  id: 'b1', name: 'Ada', shape: 'pebble', color: '#5DB4F6', mood: 'working', state: 'running', phrase: 'Reading the web',
  startedAt: 1_700_000_000_000, endedAt: null, workers: 1, approvalId: null, approvals: 0, ...over,
})
const state = (over: Partial<NotchState> & { crew?: NotchCrewMember[] } = {}): ToHelper => ({
  v: 2, op: 'state',
  voice: { mode: 'off', ...over.voice },
  meeting: { recording: false, transcribing: false, startedAt: null, ...over.meeting },
  crew: over.crew ?? [],
})

test('protocol v2 round-trips and drops bad messages', () => {
  const samples: ToHelper[] = [
    state({ voice: { mode: 'call', muted: true, level: 0.5, partial: 'turn it up' } }),
    state({ voice: { mode: 'dictating' } }),
    state({ crew: [member(), member({ id: 'b2', state: 'needs', approvalId: 'ap:1', approvals: 2, phrase: 'Send an email', startedAt: null }), member({ id: 'b3', state: 'done', phrase: 'Finished', startedAt: null, endedAt: 5 })] }),
    state({ meeting: { recording: true, transcribing: true, startedAt: 1_700_000_000_000 } }),
    { v: 2, op: 'settings', hideFullscreen: true, fallback: false, display: '' },
    { v: 2, op: 'settings', hideFullscreen: false, fallback: true, display: '12' },
    { v: 2, op: 'quit' },
    { v: 2, op: 'reply', text: 'On it.' },
    { v: 2, op: 'flash', text: 'Opened Calendar', ms: 3000 },
    { v: 2, op: 'flash', text: '', ms: 0 },
    { v: 2, op: 'status', text: 'Listening' },
    { v: 2, op: 'status', text: '' },
  ]
  for (const m of samples) {
    const line = encodeTo(m)
    assert.ok(line && !line.includes('\n'))
    assert.deepEqual(decodeTo(line!), m)
  }
  const back: FromHelper[] = [
    { v: 2, op: 'ready', sharing: 'none', windows: [42] },
    { v: 2, op: 'mute' },
    { v: 2, op: 'end' },
    { v: 2, op: 'stop' },
    { v: 2, op: 'openQuickChat' },
    { v: 2, op: 'openBot', id: 'b1' },
    { v: 2, op: 'stopBot', id: 'b1' },
    { v: 2, op: 'openInbox' },
    { v: 2, op: 'submit', text: 'What time is it?' },
    { v: 2, op: 'open' },
  ]
  for (const m of back) assert.deepEqual(decodeFrom(encodeFrom(m)!), m)
  assert.equal(decodeTo('{"v":1,"op":"quit"}'), null) // a v1 peer is dropped, never half-understood
  assert.equal(decodeTo('{"v":2,"op":"nope"}'), null)
  assert.equal(decodeTo('{"v":2,"op":"state"}'), null)
  assert.equal(decodeTo('{"v":1,"op":"state","voice":{"active":false,"muted":false,"level":[]},"meeting":{"recording":false,"transcribing":false,"startedAt":null}}'), null)
  assert.equal(decodeTo('{"v":2,"op":"state","voice":{"mode":"off"},"meeting":{"recording":false,"transcribing":false,"startedAt":null}}'), null) // no crew
  assert.equal(decodeTo('{"v":2,"op":"state","voice":{"mode":"shout"},"meeting":{"recording":false,"transcribing":false,"startedAt":null},"crew":[]}'), null)
  assert.equal(decodeTo(JSON.stringify({ ...JSON.parse(encodeTo(state())!), voice: { mode: 'call', level: 2 } })), null)
  assert.equal(decodeTo(JSON.stringify({ ...JSON.parse(encodeTo(state())!), voice: { mode: 'call', partial: 'x'.repeat(81) } })), null)
  assert.equal(decodeTo('{"v":2,"op":"reply","text":""}'), null)
  assert.equal(decodeTo('{"v":2,"op":"flash","text":"hi"}'), null)
  assert.equal(decodeTo('{"v":2,"op":"flash","text":"hi","ms":-1}'), null)
  assert.equal(decodeTo('{"v":2,"op":"flash","text":"hi","ms":"3"}'), null)
  assert.equal(decodeTo('{"v":2,"op":"flash","text":"a\\nb","ms":5}'), null)
  assert.equal(decodeTo('{"v":2,"op":"flash","text":7,"ms":5}'), null)
  assert.deepEqual(decodeTo('{"v":2,"op":"flash","text":"hi","ms":9999999}'), { v: 2, op: 'flash', text: 'hi', ms: 120_000 })
  assert.equal(encodeTo({ v: 2, op: 'flash', text: 'x', ms: Number.NaN }), null)
  assert.equal(decodeTo('{"v":2,"op":"status","text":"a\\nb"}'), null)
  assert.equal(decodeTo('{"v":2,"op":"status","text":"a\\u2028b"}'), null)
  assert.equal(decodeTo(`{"v":2,"op":"status","text":"${'x'.repeat(81)}"}`), null)
  assert.equal(decodeTo(`{"v":2,"op":"status","text":"${'x'.repeat(80)}"}`)?.op, 'status')
  assert.equal(decodeTo('{"v":2,"op":"status"}'), null)
  assert.equal(decodeFrom('not json'), null)
  assert.equal(decodeFrom('{"v":2,"op":"ready","sharing":"readOnly","windows":[7]}'), null)
  assert.equal(decodeFrom('{"v":2,"op":"submit","text":"hi\\nthere"}'), null)
})

test('ready sharing none is the capture exclusion list', () => {
  const m = decodeFrom('{"v":2,"op":"ready","sharing":"none","windows":[42,42,7]}')
  assert.equal(m?.op, 'ready')
  if (m?.op !== 'ready') return
  assert.equal(m.sharing, 'none')
  assert.deepEqual(captureExclusions(m.windows), [42, 7])
  assert.deepEqual(captureExclusions([42, 0, -3, 42, 1.5]), [42])
})

test('pill mapping: idle hidden, wake-armed alone hidden, voice, meeting, crew', () => {
  const idle: NotchState = { voice: { mode: 'off' }, meeting: { recording: false, transcribing: false, startedAt: null } }
  assert.deepEqual(pillOf(idle, []), { show: false, voice: false, meeting: false, crew: false })
  assert.equal(pillOf({ ...idle, voice: { mode: 'wake-armed' } }, []).show, false)
  assert.deepEqual(pillOf({ ...idle, voice: { mode: 'call', level: 0.2 } }, []), { show: true, voice: true, meeting: false, crew: false })
  assert.equal(pillOf({ ...idle, voice: { mode: 'dictating' } }, []).show, true)
  assert.deepEqual(pillOf({ ...idle, meeting: { recording: false, transcribing: true, startedAt: 5 } }, []), { show: true, voice: false, meeting: true, crew: false })
  assert.deepEqual(pillOf(idle, [member()]), { show: true, voice: false, meeting: false, crew: true })
  assert.equal(oneLine('  hello\nthere  '), 'hello there')
  assert.equal(oneLine(''), '')
})

test('notch settings default off, hide in full screen, and a display id', () => {
  assert.deepEqual(notchPrefs(undefined), { on: false, hideFullscreen: true, fallback: false, display: '' })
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
  quit.stdout.emit('data', Buffer.from('{"v":2,"op":"ready","sharing":"none","win'))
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
  proc.send({ v: 2, op: 'status', text: 'Listening' })
  proc.send({ v: 2, op: 'status', text: 'Finishing' })
  await proc.start()
  const sent = f.written.filter((s) => s.includes('"status"'))
  assert.equal(sent.length, 1)
  assert.ok(sent[0]!.includes('Finishing'))
  assert.equal(proc.running(), true)
})

const crewOnly = (crew: unknown) => JSON.stringify({ ...JSON.parse(encodeTo(state())!), crew })

test('crew members round-trip; bad members drop the whole message; unknown fields never pass', () => {
  const ok = state({ crew: [member(), member({ id: 'b2', state: 'needs', approvalId: 'ap:1', approvals: 1, startedAt: null })] })
  assert.deepEqual(decodeTo(encodeTo(ok)!), ok)
  const bad: unknown[] = [
    [member({ id: 'a/b' })], [member({ name: '' })], [member({ name: 'x'.repeat(61) })], [member({ phrase: 'a\nb' })],
    [member({ color: 'red' })], [member({ shape: 'cube' as never })], [member({ mood: 'sleepy' as never })], [member({ color: undefined as never })],
    [member({ state: 'napping' as never })], [member({ workers: -1 })], [member({ workers: 1.5 })],
    [member({ state: 'needs', approvals: 0 })], [member({ approvalId: 'a/b', approvals: 1 })], [member({ approvalId: 'ap', approvals: 0 })],
    [member(), member()], Array.from({ length: 7 }, (_, i) => member({ id: `b${i}` })), 'crew', [null],
  ]
  for (const b of bad) assert.equal(decodeTo(crewOnly(b)), null, JSON.stringify(b))
  assert.equal(decodeTo(crewOnly(Array.from({ length: 6 }, (_, i) => member({ id: `b${i}` }))))?.op, 'state')
  const m = decodeTo(crewOnly([{ ...member(), input: { q: 'SECRET' }, extra: 1 }])) as Extract<ToHelper, { op: 'state' }>
  assert.deepEqual(m.crew[0], member())
})

test('openBot, stopBot and open ids are validated; the notch never approves or denies', () => {
  assert.deepEqual(decodeFrom(encodeFrom({ v: 2, op: 'open', id: 'inbox:a-1' })!), { v: 2, op: 'open', id: 'inbox:a-1' })
  assert.deepEqual(decodeFrom('{"v":2,"op":"open"}'), { v: 2, op: 'open' })
  for (const op of ['openBot', 'stopBot']) {
    assert.deepEqual(decodeFrom(`{"v":2,"op":"${op}","id":"agent-1"}`), { v: 2, op, id: 'agent-1' })
    for (const id of ['a/b', 'a\nb', '', 5, undefined]) assert.equal(decodeFrom(JSON.stringify({ v: 2, op, id })), null)
  }
  for (const id of ['a/b', 'a\nb', '', 5]) assert.equal(decodeFrom(JSON.stringify({ v: 2, op: 'open', id })), null)
  for (const op of ['approve', 'deny']) assert.equal(decodeFrom(`{"v":2,"op":"${op}","id":"x"}`), null)
})

test('voice mode comes from the signals the app has', () => {
  const panel = (phase: string, lines: { who: string; text: string }[] = []) => ({ phase, lines })
  assert.deepEqual(voiceFrom(false, false, 0.9, panel('listening'), false, false), { mode: 'off' })
  assert.deepEqual(voiceFrom(false, false, 0.4, panel('listening'), true, false), { mode: 'listening', level: 0.4 })
  assert.deepEqual(voiceFrom(false, false, 0, panel('listening'), false, true), { mode: 'wake-armed' })
  assert.deepEqual(voiceFrom(true, true, 0.44, panel('listening'), false, true), { mode: 'call', muted: true, level: 0.4 })
  assert.deepEqual(voiceFrom(true, false, 2, panel('speaking', [{ who: 'user', text: 'hi' }]), false, false), { mode: 'speaking', muted: false, level: 1 })
  const said = voiceFrom(true, false, 0, panel('thinking', [{ who: 'user', text: 'old' }, { who: 'assistant', text: 'x' }, { who: 'user', text: ` ${'w '.repeat(60)}` }]), false, false)
  assert.equal(said.mode, 'call')
  assert.ok(said.partial && said.partial.length === 80 && said.partial.endsWith('…'))
  for (const v of [voiceFrom(true, false, 0.2, panel('thinking', [{ who: 'user', text: 'what is next' }]), false, false), voiceFrom(false, false, 0, panel('x'), false, false)]) assert.ok(encodeTo({ v: 2, op: 'state', voice: v, meeting: { recording: false, transcribing: false, startedAt: null }, crew: [] }))
})

test('a call carries its Bot, phase and caption over the same wire, and old lines still decode', () => {
  const bot = { name: 'Drip', shape: 'drop' as const, color: '#FF8A6B', startedAt: 1_700_000_000_000 }
  const meeting = { recording: false, transcribing: false, startedAt: null }
  const call = voiceFrom(true, false, 0.5, { phase: 'speaking', caption: ` ${'w '.repeat(60)}`, lines: [] }, false, false, bot)
  assert.equal(call.mode, 'speaking'); assert.equal(call.phase, 'speaking'); assert.equal(call.name, 'Drip'); assert.equal(call.shape, 'drop')
  assert.ok(call.caption && call.caption.length === 80 && call.caption.endsWith('…'))
  assert.ok(encodeTo({ v: 2, op: 'state', voice: call, meeting, crew: [] }))
  // the caption is spoken text: it never rides while listening
  assert.equal(voiceFrom(true, false, 0, { phase: 'listening', caption: 'old', lines: [] }, false, false, bot).caption, undefined)
  const end = endedVoice(call)
  assert.deepEqual([end.phase, end.mode, end.level, end.caption, end.name], ['ended', 'call', 0, undefined, 'Drip'])
  assert.ok(encodeTo({ v: 2, op: 'state', voice: end, meeting, crew: [] }))
  // a line without any call field is the old v2 voice
  assert.deepEqual((decodeTo(JSON.stringify({ v: 2, op: 'state', voice: { mode: 'call', level: 0.2 }, meeting, crew: [] })) as { voice: unknown }).voice, { mode: 'call', level: 0.2 })
  for (const bad of [{ color: 'red' }, { shape: 'cube' }, { phase: 'warp' }, { caption: 'x'.repeat(81) }, { caption: 'a\nb' }]) assert.equal(decodeTo(JSON.stringify({ v: 2, op: 'state', voice: { mode: 'call', ...bad }, meeting, crew: [] })), null)
})

test('a v1 helper or a v2 message it cannot read stays hidden: main drops v1 lines, v2 drops v1', () => {
  assert.equal(decodeFrom('{"v":1,"op":"ready","sharing":"none","windows":[7]}'), null)
  assert.equal(decodeFrom('{"v":1,"op":"mute"}'), null)
  assert.equal(JSON.parse(encodeTo(state())!).v, 2)
})

test('run tracking: steps, idle, late tools', () => {
  const runs = new Map<string, RunTrack>()
  trackStatus(runs, 'a', 'thinking', 100)
  assert.equal(trackTool(runs, 'a', 't1', 'bash', 110), true)
  assert.equal(trackTool(runs, 'a', 't1', 'other', 120), false) // running -> done update
  assert.deepEqual([runs.get('a')!.step, runs.get('a')!.tool], [1, 'bash'])
  trackStatus(runs, 'a', 'working', 130)
  assert.equal(runs.get('a')!.startedAt, 100)
  assert.equal(trackTool(runs, 'a', 't2', 'read', 140), true)
  assert.deepEqual([runs.get('a')!.step, runs.get('a')!.tool], [2, 'read'])
  trackStatus(runs, 'a', 'idle', 150)
  assert.equal(runs.size, 0)
  assert.equal(trackTool(runs, 'a', 't3', 'bash', 160), false)
  assert.equal(runs.size, 0)
})

test('the notch never answers an approval card', () => {
  for (const f of ['native/notch/Sources/boathouse-notch/Model.swift', 'native/notch/Sources/boathouse-notch/Views.swift', 'native/notch/Sources/NotchCore/Wire.swift', 'src/main/notchPlugin.ts']) {
    const src = readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8')
    for (const bad of [/"approve"/, /"deny"/, /\/resolve/, /actionHash/, /allow-once/]) assert.doesNotMatch(src, bad, `${f} ${bad}`)
  }
})

test('notch is off by default: nothing spawns until start, and a saved on or off survives', async () => {
  assert.equal(notchPrefs(undefined).on, false)
  assert.equal(notchPrefs(null).on, false)
  assert.equal(notchPrefs({}).on, false)
  assert.equal(notchPrefs({ on: 'yes' }).on, false) // junk never turns it on
  assert.equal(notchPrefs({ on: true }).on, true)
  assert.equal(notchPrefs({ on: false, fallback: true }).on, false)
  // setNotch merges a patch over what is stored: a patch without `on` must not flip it either way
  for (const stored of [true, false]) assert.equal(notchPrefs({ ...notchPrefs({ on: stored, display: '3' }), ...{ hideFullscreen: false } }).on, stored)
  let spawned = 0
  const f = new Fake()
  const proc = createNotchProc({ spawn: () => { spawned++; return f as unknown as ChildProcess }, binary: async () => '/bin/notch', onCmd: () => {} })
  assert.equal(spawned, 0)
  assert.equal(proc.running(), false)
  await proc.start()
  assert.equal(spawned, 1)
  assert.equal(proc.running(), true)
  await proc.stop()
})

test('a helper that crashes is restarted with backoff; stop cancels the restart', async () => {
  let spawned = 0
  let restarted = 0
  const make = () => { spawned++; return new Fake() }
  const procs: Fake[] = []
  const proc = createNotchProc({ spawn: () => { const f = make(); procs.push(f); return f as unknown as ChildProcess }, binary: async () => '/bin/notch', onCmd: () => {}, restartMs: 10, onRestart: () => { restarted++ }, quitMs: 10, stdinMs: 10, termMs: 10 })
  await proc.start()
  procs[0]!.emit('exit', 1)
  assert.equal(proc.running(), false)
  await new Promise((r) => setTimeout(r, 60))
  assert.equal(spawned, 2)
  assert.equal(restarted, 1)
  assert.equal(proc.running(), true)
  procs[1]!.emit('exit', 1)
  await proc.stop()
  await new Promise((r) => setTimeout(r, 60))
  assert.equal(spawned, 2)
  assert.equal(proc.running(), false)
})
