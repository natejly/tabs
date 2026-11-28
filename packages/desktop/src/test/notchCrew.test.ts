import assert from 'node:assert/strict'
import { test } from 'node:test'
import { MATE_COLORS, mateFor } from '@boathouse/protocol'
import { decodeTo, encodeTo } from '../renderer/src/lib/notch'
import {
  createThrottle, deriveCrew, dismiss, DONE_MS, emptyTrack, MIN_RUN_MS, nextExpiry, noteError, plain, runPhrase,
  type CrewInput, type CrewTrack,
} from '../main/notchCrew'
import type { RunTrack } from '../main/runs'

const T0 = 1_700_000_000_000
const run = (startedAt: number, tool: string | null = null): RunTrack => ({ startedAt, tool, step: tool ? 1 : 0, seen: new Set() })
const input = (over: Partial<CrewInput> = {}): CrewInput => ({
  live: true, halted: false,
  agents: new Map([['a', { name: 'Ada', status: 'idle' as const, mate: { shape: 'blob' as const, color: 'sky' as const } }], ['b', { name: 'Bo', status: 'idle' as const }]]),
  runs: new Map(), activity: new Map(), tasks: new Map(), approvals: new Map(), visibleChat: null, now: T0, ...over,
})
const states = (r: { crew: { id: string; state: string }[] }) => r.crew.map((m) => `${m.id}:${m.state}`)

test('a Bot with only a running worker is running (the turn ended, the helper did not)', () => {
  const tasks = new Map([['t1', { agentId: 'a', kind: 'subagent' as const, status: 'running' as const, startedAt: T0 - 5000 }], ['t2', { agentId: 'a', kind: 'shell' as const, status: 'running' as const, startedAt: T0 - 1000 }], ['t3', { agentId: 'a', kind: 'build' as const, status: 'running' as const, startedAt: T0 }], ['t4', { agentId: 'a', kind: 'cli' as const, status: 'done' as const, startedAt: T0 }]])
  const { crew } = deriveCrew(emptyTrack(), input({ tasks }))
  assert.equal(crew.length, 1)
  assert.deepEqual([crew[0]!.state, crew[0]!.workers, crew[0]!.startedAt, crew[0]!.phrase], ['running', 2, T0 - 5000, 'Helpers are working'])
})

test('needs beats error beats running beats done, then most recent; max 6', () => {
  const agents = new Map(Array.from({ length: 9 }, (_, i) => [`x${i}`, { name: `Bot ${i}`, status: 'idle' as const }]))
  let track: CrewTrack = emptyTrack()
  // x0..x2 running from different times; x3 asks; x4 finishes after 30 s; x5 errors.
  const runs = new Map([['x0', run(T0 - 3000)], ['x1', run(T0 - 1000)], ['x2', run(T0 - 2000)], ['x4', run(T0 - 40_000)], ['x5', run(T0 - 100)]])
  track = deriveCrew(track, input({ agents, runs, now: T0 - 40_000 + 1 })).track
  track = noteError(track, 'x5')
  track = deriveCrew(track, input({ agents, runs, now: T0 })).track
  runs.delete('x4'); runs.delete('x5')
  const r = deriveCrew(track, input({ agents, runs, approvals: new Map([['ap1', { agentId: 'x3', title: 'Send an email' }]]), now: T0 + 10 }))
  assert.deepEqual(states(r), ['x3:needs', 'x5:error', 'x1:running', 'x2:running', 'x0:running', 'x4:done'])
  const nine = deriveCrew(emptyTrack(), input({ agents, runs: new Map(Array.from({ length: 9 }, (_, i) => [`x${i}`, run(T0 - i)])) }))
  assert.equal(nine.crew.length, 6)
})

test('needs shows the approval title and count; the open id is the first card', () => {
  const approvals = new Map([['ap1', { agentId: 'a', title: 'Run a command on your computer' }], ['ap2', { agentId: 'a', title: 'Other' }]])
  const { crew } = deriveCrew(emptyTrack(), input({ approvals, runs: new Map([['a', run(T0 - 1)]]) }))
  assert.deepEqual([crew[0]!.state, crew[0]!.phrase, crew[0]!.approvals, crew[0]!.approvalId], ['needs', 'Run a command on your computer', 2, 'ap1'])
  assert.ok(encodeTo({ v: 2, op: 'state', voice: { mode: 'off' }, meeting: { recording: false, transcribing: false, startedAt: null }, crew }))
})

test('done shows for 2 minutes after a run over 20 s, never for a short run, and goes when the chat is opened', () => {
  const longRun = deriveCrew(emptyTrack(), input({ runs: new Map([['a', run(T0)]]), now: T0 }))
  assert.equal(longRun.crew[0]!.state, 'running')
  const ended = deriveCrew(longRun.track, input({ now: T0 + MIN_RUN_MS + 1 }))
  assert.deepEqual([ended.crew[0]!.state, ended.crew[0]!.phrase, ended.crew[0]!.endedAt], ['done', 'Finished', T0 + MIN_RUN_MS + 1])
  assert.equal(nextExpiry(ended.track), T0 + MIN_RUN_MS + 1 + DONE_MS)
  assert.equal(deriveCrew(ended.track, input({ now: T0 + MIN_RUN_MS + DONE_MS - 5 })).crew.length, 1)
  assert.equal(deriveCrew(ended.track, input({ now: T0 + MIN_RUN_MS + 1 + DONE_MS })).crew.length, 0)
  assert.equal(deriveCrew(ended.track, input({ now: T0 + MIN_RUN_MS + 2, visibleChat: 'a' })).crew.length, 0) // opened
  assert.equal(deriveCrew(dismiss(ended.track, 'a'), input({ now: T0 + MIN_RUN_MS + 2 })).crew.length, 0)
  const quick = deriveCrew(deriveCrew(emptyTrack(), input({ runs: new Map([['a', run(T0)]]) })).track, input({ now: T0 + 5000 }))
  assert.equal(quick.crew.length, 0)
  const seen = deriveCrew(deriveCrew(emptyTrack(), input({ runs: new Map([['a', run(T0)]]), visibleChat: 'a' })).track, input({ now: T0 + MIN_RUN_MS + 5, visibleChat: 'a' }))
  assert.equal(seen.crew.length, 0) // the owner was looking at it
  const again = deriveCrew(ended.track, input({ runs: new Map([['a', run(T0 + 60_000)]]), now: T0 + 60_001 }))
  assert.equal(again.crew[0]!.state, 'running') // a new run replaces the old card
})

test('error: the turn ended with an error entry, shown 2 minutes, even for a short run', () => {
  let t = deriveCrew(emptyTrack(), input({ runs: new Map([['a', run(T0)]]) })).track
  t = noteError(t, 'a')
  const r = deriveCrew(t, input({ now: T0 + 3000 }))
  assert.deepEqual([r.crew[0]!.state, r.crew[0]!.phrase], ['error', 'Something went wrong'])
  assert.equal(deriveCrew(r.track, input({ now: T0 + 3000 + DONE_MS })).crew.length, 0)
  assert.equal(noteError(emptyTrack(), 'a').errored.size, 0) // an error with no live run is not a failed run
})

test('not live or halted: nothing, and the bookkeeping resets', () => {
  const t = deriveCrew(emptyTrack(), input({ runs: new Map([['a', run(T0)]]) })).track
  for (const o of [{ live: false }, { halted: true }]) {
    const r = deriveCrew(t, input(o))
    assert.deepEqual(r.crew, [])
    assert.equal(r.track.running.size, 0)
  }
})

// Real tool ids from the server, including plugin and subagent tools.
const TOOLS = ['web_search', 'web_fetch', 'host_shell', 'box_shell', 'host_read_file', 'host_write_file', 'memory_note', 'memory_recall', 'spawn_subagent', 'task', 'write_document', 'claude_code_start', 'claude_code.start', 'routine_create', 'browse', 'chrome', 'computer', 'execute', 'conversation_search', 'ask_bot', 'request_handoff', 'some_future_tool', 'mcp__github__create_issue', 'gmail.send_email']
const rawId = /^[A-Za-z0-9]+([_.:-][A-Za-z0-9]+)+$|^mcp__|^[a-z]+[A-Z]/

test('a phrase is never a raw tool id, whether it comes from the tool or from the activity line', () => {
  for (const tool of TOOLS) {
    const p = runPhrase(undefined, tool, 0, true)
    assert.ok(p.length > 0 && p.length <= 60, `${tool}: ${p}`)
    assert.ok(!rawId.test(p) && p !== tool, `${tool} -> ${p}`)
    const viaActivity = runPhrase(tool, tool, 0, true) // an activity line that is just the id falls back to words
    assert.ok(!rawId.test(viaActivity) && viaActivity !== tool, `activity ${tool} -> ${viaActivity}`)
    const full = deriveCrew(emptyTrack(), input({ runs: new Map([['a', run(T0, tool)]]), activity: new Map([['a', tool]]) }))
    assert.ok(!full.crew.some((m) => m.phrase === tool || rawId.test(m.phrase)), tool)
  }
  assert.equal(runPhrase('Reading example.com', 'web_fetch', 0, true), 'Reading example.com')
  assert.equal(runPhrase(undefined, null, 0, true), 'Thinking')
  assert.equal(runPhrase(undefined, 'web_search', 0, true), 'Searching the web')
  assert.equal(plain(`a\u0007b\n  c ${'x'.repeat(100)}`).length, 60)
  assert.ok(plain('a'.repeat(59) + '😀😀').endsWith('…'))
})

test('the crew is a valid v2 message even with hostile names and phrases', () => {
  const agents = new Map([['a', { name: ' Ada\nthe\u0007  Bot ' + 'z'.repeat(80), status: 'working' as const}]])
  const { crew } = deriveCrew(emptyTrack(), input({ agents, runs: new Map([['a', run(T0)]]), activity: new Map([['a', 'Reading \u0000 the\nweb ' + 'y'.repeat(200)]]) }))
  const line = encodeTo({ v: 2, op: 'state', voice: { mode: 'off' }, meeting: { recording: false, transcribing: false, startedAt: null }, crew })
  assert.ok(line)
  assert.equal(decodeTo(line!)?.op, 'state')
})

test('throttle: at most 5 a second, only on change, the last change is never lost', () => {
  let now = 0
  const sent: string[] = []
  const timers: { at: number; fn: () => void }[] = []
  const t = createThrottle((j) => sent.push(j), { now: () => now, setTimer: (fn, ms) => { timers.push({ at: now + ms, fn }); return fn }, clearTimer: () => {} })
  const fire = (to: number) => { now = to; for (const x of timers.splice(0).sort((a, b) => a.at - b.at)) { if (x.at <= to) x.fn(); else timers.push(x) } }
  t('a'); assert.deepEqual(sent, ['a'])
  t('a'); t('a'); assert.deepEqual(sent, ['a']) // unchanged
  now = 50; t('b'); now = 80; t('c'); now = 120; t('d')
  assert.deepEqual(sent, ['a']) // inside the 200 ms window
  fire(200); assert.deepEqual(sent, ['a', 'd']) // one trailing push with the latest
  now = 210; t('d'); assert.deepEqual(sent, ['a', 'd'])
  t('e'); fire(400); assert.deepEqual(sent, ['a', 'd', 'e'])
  for (let i = 0; i < 50; i++) { now = 1000 + i * 10; t(`v${i}`); fire(now) }
  fire(1600)
  assert.ok(sent.length <= 3 + 3 + 1 + 5 * 1, `${sent.length} pushes in 0.5 s`)
  assert.equal(sent.at(-1), 'v49')
  t.reset() // a fresh helper process: the same state goes out again
  const n = sent.length
  t('v49')
  assert.equal(sent.length, n + 1)
})

test('each member carries its Crewmate: the stored mate, else one derived from the id; mood follows state', () => {
  const agents = new Map([['a', { name: 'Ada', status: 'idle' as const, mate: { shape: 'blob' as const, color: 'sky' as const } }], ['b', { name: 'Bo', status: 'idle' as const }]])
  const runs = new Map([['a', run(T0 - 1000)], ['b', run(T0 - 500)]])
  const approvals = new Map([['ap1', { agentId: 'b', title: 'Send an email' }]])
  const { crew } = deriveCrew(emptyTrack(), input({ agents, runs, approvals }))
  const a = crew.find((m) => m.id === 'a')!, b = crew.find((m) => m.id === 'b')!
  assert.deepEqual([a.shape, a.color, a.mood], ['blob', '#5DB4F6', 'working'])
  assert.deepEqual([b.shape, b.color, b.mood], [mateFor('b').shape, MATE_COLORS[mateFor('b').color], 'waiting'])
  assert.ok(!('avatar' in a))
  // done and error moods
  let track = deriveCrew(emptyTrack(), input({ agents, runs: new Map([['a', run(T0 - 40_000)], ['b', run(T0 - 40_000)]]), now: T0 - 40_000 + 1 })).track
  track = noteError(track, 'b')
  const end = deriveCrew(track, input({ agents, now: T0 }))
  assert.deepEqual(end.crew.map((m) => `${m.id}:${m.mood}`), ['b:error', 'a:done'])
})
