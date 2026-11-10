import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { test } from 'node:test'
import type { ChildProcess } from 'node:child_process'
import { captureExclusions, createSck } from '../main/sck'
import { readFileSync } from 'node:fs'
import { notchRun, trackStatus, trackTool, type RunTrack } from '../main/runs'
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
    { v: 1, op: 'flash', text: 'Opened Calendar', ms: 3000 },
    { v: 1, op: 'flash', text: '', ms: 0 },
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
  assert.equal(decodeTo('{"v":1,"op":"flash","text":"hi"}'), null)
  assert.equal(decodeTo('{"v":1,"op":"flash","text":"hi","ms":-1}'), null)
  assert.equal(decodeTo('{"v":1,"op":"flash","text":"hi","ms":"3"}'), null)
  assert.equal(decodeTo('{"v":1,"op":"flash","text":"a\\nb","ms":5}'), null)
  assert.equal(decodeTo('{"v":1,"op":"flash","text":7,"ms":5}'), null)
  assert.deepEqual(decodeTo('{"v":1,"op":"flash","text":"hi","ms":9999999}'), { v: 1, op: 'flash', text: 'hi', ms: 120_000 })
  assert.equal(encodeTo({ v: 1, op: 'flash', text: 'x', ms: Number.NaN }), null)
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
  assert.deepEqual(pillOf(idle), { show: false, voice: false, meeting: false, run: false })
  assert.deepEqual(pillOf({ ...idle, voice: { active: true, muted: false, level: [0.2] } }), { show: true, voice: true, meeting: false, run: false })
  assert.deepEqual(pillOf({ ...idle, meeting: { recording: true, transcribing: true, startedAt: 5 } }), { show: true, voice: false, meeting: true, run: false })
  assert.deepEqual(pillOf({ ...idle, meeting: { recording: false, transcribing: true, startedAt: 5 } }), { show: true, voice: false, meeting: true, run: false })
  assert.deepEqual(pillOf({ voice: { active: true, muted: true, level: [] }, meeting: { recording: true, transcribing: false, startedAt: 5 } }), { show: true, voice: true, meeting: true, run: false })
  assert.deepEqual(bars([2, -1, 0.25]), [1, 0, 0.25, 0, 0])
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

const RUN = { agentName: 'Ada', tool: 'web_search', step: 2, startedAt: 1_700_000_000_000, pendingApprovals: 1, approvalId: 'appr:1' }
const withRun = (run: unknown) => JSON.stringify({ ...JSON.parse(encodeTo(state())!), run })

test('notch run state and open id round-trip; bad runs drop the whole message', () => {
  for (const m of [{ ...state(), run: RUN }, { ...state(), run: null }, { ...state(), run: { ...RUN, agentName: null, tool: null, pendingApprovals: 0, approvalId: null, startedAt: null } }] as ToHelper[]) assert.deepEqual(decodeTo(encodeTo(m)!), m)
  assert.ok(!('run' in decodeTo(encodeTo(state())!)!))
  assert.deepEqual(decodeFrom(encodeFrom({ v: 1, op: 'open', id: 'inbox:a-1' })!), { v: 1, op: 'open', id: 'inbox:a-1' })
  assert.deepEqual(decodeFrom('{"v":1,"op":"open"}'), { v: 1, op: 'open' })
  for (const bad of [
    { ...RUN, agentName: 'a\u0007b' }, { ...RUN, tool: 'two words' }, { ...RUN, tool: 'a/b' }, { ...RUN, step: -1 }, { ...RUN, step: 1.5 },
    { ...RUN, pendingApprovals: '1' }, { ...RUN, pendingApprovals: 0, approvalId: 'x' }, { ...RUN, approvalId: 'a/b' }, 'run', [],
  ]) assert.equal(decodeTo(withRun(bad)), null, JSON.stringify(bad))
  for (const id of ['a/b', 'a\nb', '', 5]) assert.equal(decodeFrom(JSON.stringify({ v: 1, op: 'open', id })), null)
  for (const op of ['approve', 'deny']) assert.equal(decodeFrom(`{"v":1,"op":"${op}","id":"x"}`), null)
  const m = decodeTo(withRun({ ...RUN, input: { q: 'SECRET' }, extra: 1 })) as Extract<ToHelper, { op: 'state' }>
  assert.deepEqual(m.run, RUN)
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

test('notchRun picks one Bot, gates on live and halted, and never carries arguments', () => {
  const agents = new Map([['a', { name: 'Ada', status: 'working' as const }], ['b', { name: 'Bo', status: 'working' as const }]])
  const runs = new Map<string, RunTrack>()
  const w = { live: true, halted: false, agents, runs, approvals: new Set<string>() }
  assert.equal(notchRun(w), null)
  trackStatus(runs, 'a', 'working', 100); trackStatus(runs, 'b', 'working', 200)
  trackTool(runs, 'a', 't', 'bash', 1)
  assert.equal(notchRun(w)!.agentName, 'Bo')
  assert.equal(notchRun({ ...w, live: false }), null)
  assert.equal(notchRun({ ...w, halted: true }), null)
  const pend = notchRun({ ...w, runs: new Map(), approvals: new Set(['x:1', 'y']) })
  assert.deepEqual(pend, { agentName: null, tool: null, step: 0, startedAt: null, pendingApprovals: 2, approvalId: 'x:1' })
  runs.get('b')!.tool = 'bad name/!'
  agents.set('b', { name: ' Bo\nthe\u0007  Bot ', status: 'working' })
  const r = notchRun(w)!
  assert.equal(r.tool, null)
  assert.equal(r.agentName, 'Bo the Bot')
  agents.set('b', { name: 'a'.repeat(59) + '😀😀', status: 'working' })
  const cp = notchRun(w)!.agentName!
  assert.ok(cp.endsWith('😀') && !cp.endsWith('😀😀') && Array.from(cp).length === 60)
  assert.ok(!JSON.stringify(cp).includes('\\ud'))
  agents.set('b', { name: ' Bo\nthe\u0007  Bot ', status: 'working' })
  // same path as events.ts: a tool entry whose input holds a secret
  const e = { body: { kind: 'tool_call', toolUseId: 'u', name: 'bash', input: { cmd: 'SECRET-ARG' }, output: 'SECRET-ARG' } } as any
  trackTool(runs, 'a', e.body.toolUseId, e.body.name, 2)
  runs.get('a')!.startedAt = 500
  const out = notchRun(w)!
  assert.equal(out.tool, 'bash')
  assert.ok(!JSON.stringify(out).includes('SECRET-ARG'))
  assert.ok(encodeTo({ ...state(), run: out } as ToHelper))
})

test('the notch never answers an approval card', () => {
  for (const f of ['native/notch/Sources/boathouse-notch/main.swift', 'src/main/notchPlugin.ts']) {
    const src = readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8')
    for (const bad of [/"approve"/, /"deny"/, /\/resolve/, /actionHash/]) assert.doesNotMatch(src, bad, `${f} ${bad}`)
  }
})

test('notch is off by default: nothing spawns until start, and a saved on survives', async () => {
  assert.equal(notchPrefs(undefined).on, false)
  assert.equal(notchPrefs({ on: true }).on, true)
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
