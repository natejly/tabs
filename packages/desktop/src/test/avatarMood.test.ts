import assert from 'node:assert/strict'
import test from 'node:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AgentStatus, Entry, EntryBody } from '@boathouse/protocol'
import { avatarMood, CELEBRATE_MS, ERROR_MS, MOODS, SAD_MS, SLEEP_MS, SURPRISE_MS, type MoodInput, type Phase } from '../renderer/src/plugins/avatar/mood'
import { KEY, makePref } from '../renderer/src/plugins/avatar/prefs'

const dir = join(import.meta.dirname, '../renderer/src/plugins/avatar')
const NOW = 1_000_000_000
let n = 0
const en = (body: unknown, at = NOW - 1000): Entry => ({ seq: ++n, updatedSeq: n, entryId: `e${n}`, agentId: 'a', sessionId: 's', body: body as EntryBody, createdAt: at })
const user = (at?: number, steering?: boolean) => en({ kind: 'user_message', text: 'hi', initiator: 'owner', steering }, at)
/** A completed reply carries `turn`; one the owner cut short does not. */
const reply = (at?: number, streaming = false, turn = true) => en({ kind: 'assistant_text', text: 'ok', streaming, ...(turn && !streaming ? { turn: { model: 'm' } } : {}) }, at)
const notice = (at?: number) => en({ kind: 'notice', text: 'Stopped after 20 tool rounds' }, at)
const tool = (at?: number, status = 'done') => en({ kind: 'tool_call', toolUseId: 't', name: 'x', input: {}, status, startedAt: 0 }, at)
const err = (at?: number) => en({ kind: 'error', message: 'boom' }, at)
const deny = (at?: number) => en({ kind: 'approval', approvalId: 'p', toolUseId: 't', surface: 'files', title: '', summary: '', detail: '', status: 'denied' }, at)
const mood = (o: Partial<MoodInput> = {}) => avatarMood({ status: 'idle', needsApproval: false, voice: null, entries: [], now: NOW, ...o })

test('every mood is reachable', () => {
  const got = new Set([
    mood().mood,
    mood({ voice: 'listening' }).mood, mood({ status: 'thinking' }).mood, mood({ voice: 'speaking' }).mood, mood({ status: 'working' }).mood,
    mood({ entries: [user(), err()] }).mood,
    mood({ entries: [user(), tool(), reply()], finishedAt: NOW - 100 }).mood,
    mood({ entries: [user(NOW - 500, true)], steeredAt: NOW - 500 }).mood,
    mood({ entries: [user(), tool(undefined, 'cancelled')] }).mood,
    mood({ entries: [reply(NOW - SLEEP_MS - 5)] }).mood,
    mood({ needsApproval: true }).mood,
  ])
  assert.deepEqual([...got].sort(), [...MOODS].sort())
})

test('approval beats every other input combination', () => {
  const stories = [[], [user(NOW - 10, true)], [reply(undefined, true)], [user(), err()], [user(), tool(), reply()], [reply(NOW - SLEEP_MS - 5)]]
  for (const status of ['idle', 'thinking', 'working', 'waiting'] as AgentStatus[])
    for (const voice of [null, 'listening', 'speaking', 'thinking'] as (Phase | null)[])
      for (const entries of stories)
        for (const finishedAt of [undefined, NOW - 10])
          for (const needsApproval of [true, false]) {
            const m = mood({ status, voice, entries, finishedAt, needsApproval }).mood
            if (needsApproval || status === 'waiting') assert.equal(m, 'approval')
            else assert.notEqual(m, 'approval')
          }
})

test('plain reply does not celebrate; a tool turn does; an old finish does not', () => {
  assert.equal(mood({ entries: [user(), reply()], finishedAt: NOW - 100 }).mood, 'idle')
  assert.equal(mood({ entries: [user(), tool(), reply()], finishedAt: NOW - 100 }).mood, 'celebrating')
  assert.equal(mood({ entries: [user(), en({ kind: 'task_event', taskId: 't', taskKind: 'subagent', title: 't', event: 'finished' }), reply()], finishedAt: NOW - 100 }).mood, 'celebrating')
  assert.equal(mood({ entries: [tool(NOW - 90_000), user(NOW - 80_000), reply(NOW - 70_000)], finishedAt: NOW - 100 }).mood, 'idle', 'a tool from an earlier turn does not count')
  assert.equal(mood({ entries: [user(), tool(), reply()], finishedAt: NOW - CELEBRATE_MS - 1 }).mood, 'idle')
})

test('no false party: a notice last, a cut-short reply, or no reply at all', () => {
  const fin = { finishedAt: NOW - 100 }
  assert.equal(mood({ entries: [user(), tool(), reply(), notice()], ...fin }).mood, 'idle', 'round limit / no-reply notices come after the work')
  assert.equal(mood({ entries: [user(), tool(), notice()], ...fin }).mood, 'idle')
  assert.equal(mood({ entries: [user(), tool(), reply(undefined, false, false)], ...fin }).mood, 'idle', 'partial text from a stopped reply has no turn stamp')
  assert.equal(mood({ entries: [user(), tool()], ...fin }).mood, 'idle')
})

test('a halt (error entry with loop_detected / denials_stop) reads as error', () => {
  for (const code of ['loop_detected', 'denials_stop']) assert.equal(mood({ entries: [user(), tool(), en({ kind: 'error', message: 'Stopped', code })], finishedAt: NOW - 100 }).mood, 'error')
})

test('Ava is memoized so streaming tokens do not re-render it', () => {
  assert.match(readFileSync(join(dir, 'Ava.tsx'), 'utf8'), /export const Ava = memo\(function Ava/)
})

test('windows expire and until is the first ms the answer can differ', () => {
  const s = user(NOW - 60_000, true)
  assert.deepEqual(mood({ entries: [s], steeredAt: NOW - SURPRISE_MS }), { mood: 'surprised', until: NOW + 1 })
  assert.notEqual(mood({ entries: [s], steeredAt: NOW - SURPRISE_MS, now: NOW + 1 }).mood, 'surprised')
  assert.notEqual(mood({ entries: [user(NOW - 500, true)], steeredAt: NOW - SURPRISE_MS - 1 }).mood, 'surprised', 'steering seen over 2500ms ago is not surprised')
  assert.notEqual(mood({ entries: [user(NOW - 500, true)] }).mood, 'surprised', 'never seen live: no steeredAt')
  const e = err(NOW - ERROR_MS)
  assert.deepEqual(mood({ entries: [e] }), { mood: 'error', until: NOW + 1 })
  assert.notEqual(mood({ entries: [e], now: NOW + 1 }).mood, 'error')
  const d = en({ kind: 'approval', approvalId: 'p', toolUseId: 't', surface: 'files', title: '', summary: '', detail: '', status: 'denied' }, NOW - SAD_MS)
  assert.deepEqual(mood({ entries: [d] }), { mood: 'sad', until: NOW + 1 })
  assert.notEqual(mood({ entries: [d], now: NOW + 1 }).mood, 'sad')
  assert.deepEqual(mood({ entries: [user(), tool(), reply()], finishedAt: NOW - CELEBRATE_MS }), { mood: 'celebrating', until: NOW + 1 })
})

test('sad runs from the decision time, not the approval card', () => {
  const run = (endedAt: number) => mood({ entries: [user(NOW - 6 * 60_000), en({ kind: 'tool_call', toolUseId: 't', name: 'x', input: {}, status: 'denied', startedAt: 0, endedAt }, NOW - 5 * 60_000), deny(NOW - 5 * 60_000), reply()], finishedAt: NOW - 100 })
  assert.deepEqual(run(NOW - 1000), { mood: 'sad', until: NOW - 1000 + SAD_MS + 1 })
  assert.notEqual(run(NOW - SAD_MS - 1).mood, 'sad')
  assert.notEqual(run(NOW - SAD_MS - 1).mood, 'celebrating')
})

test('a denied step stays sad through the reply; a failed tool blocks the party without sadness', () => {
  const fin = { finishedAt: NOW - 100 }
  const denied = [user(NOW - 4000), tool(NOW - 3000, 'denied'), deny(NOW - 2000), reply(NOW - 1000)]
  assert.deepEqual(mood({ entries: denied, ...fin }), { mood: 'sad', until: NOW - 2000 + SAD_MS + 1 })
  assert.equal((() => { const now = NOW - 2000 + SAD_MS + 1; return mood({ entries: denied, finishedAt: now - 100, now }).mood })(), 'idle', 'after SAD_MS: idle, not a party')
  const failed = [user(), tool(undefined, 'error'), reply()]
  assert.equal(mood({ entries: failed, ...fin }).mood, 'idle')
  assert.equal(mood({ entries: [user(), tool(), tool(undefined, 'error'), reply()], ...fin }).mood, 'idle')
  assert.equal(mood({ entries: [user(), tool(), reply()], ...fin }).mood, 'celebrating')
  assert.equal(mood({ entries: [deny(NOW - 5000), user(NOW - 4000), tool(NOW - 3000), reply(NOW - 1000)], ...fin }).mood, 'celebrating', 'an earlier turn\'s denial is not this turn')
})

test('idle turns to sleeping after 10 minutes; empty transcript stays idle', () => {
  const r = reply(NOW - SLEEP_MS)
  assert.deepEqual(mood({ entries: [r] }), { mood: 'idle', until: NOW + 1 })
  assert.deepEqual(mood({ entries: [r], now: NOW + 1 }), { mood: 'sleeping' })
  assert.deepEqual(mood({ now: NOW + 10 * SLEEP_MS }), { mood: 'idle' })
})

test('streaming reply speaks; noise lines do not hide an error; a later reply clears it', () => {
  assert.equal(mood({ entries: [user(), reply(undefined, true)] }).mood, 'speaking')
  assert.equal(mood({ entries: [user(), err(), en({ kind: 'notice', text: 'x' })] }).mood, 'error')
  assert.equal(mood({ entries: [user(), err(), reply()] }).mood, 'idle')
})

test('pref: default on, round trips, survives throwing storage', () => {
  const m = new Map<string, string>()
  const ok = makePref(() => ({ getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v) }))
  assert.equal(ok.get(), true)
  ok.set(false)
  assert.equal(m.get(KEY), '0')
  assert.equal(makePref(() => ({ getItem: (k) => m.get(k) ?? null, setItem: () => {} })).get(), false)
  const bad = makePref(() => { throw new Error('blocked') })
  assert.equal(bad.get(), true)
  bad.set(false)
  assert.equal(bad.get(), false, 'toggle still works for this session')
})

test('css has the reduced-motion rule', () => {
  const css = readFileSync(join(dir, 'avatar.css'), 'utf8')
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{ \.ava, \.ava \* \{ animation: none !important; transition: none !important; \} \}/)
  assert.doesNotMatch(css, /(^|[\s,])\.pb\b/m)
  assert.match(readFileSync(join(dir, '../../styles.css'), 'utf8'), /html\.blurred \*, html\.blurred \*::before/)
})

test('plugin sources are display only: no network, no api calls', () => {
  for (const f of readdirSync(dir).filter((f) => /\.(ts|tsx|css)$/.test(f))) {
    const src = readFileSync(join(dir, f), 'utf8').replace(/xmlns="http:\/\/www\.w3\.org\/2000\/svg"/g, '')
    for (const bad of [/\bfetch\b/, /XMLHttpRequest/, /WebSocket/, /\bapi\./, /https?:\/\//]) assert.doesNotMatch(src, bad, `${f} ${bad}`)
  }
})
