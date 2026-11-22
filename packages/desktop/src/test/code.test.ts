import type { CodeEvent, CodeSummary } from '@boathouse/protocol'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { codeCommand } from '../renderer/src/plugins/coding/command'
import { eventsToEntries } from '../renderer/src/plugins/claude-code/events'
import { createCodeStore, pollMs } from '../renderer/src/plugins/claude-code/store'
import { slugBranch, stateLabel } from '../renderer/src/plugins/claude-code/text'
import { COMMANDS } from '../renderer/src/lib/commands'

test('/code opens Coding and never stops a session', () => {
  assert.deepEqual(codeCommand(), { kind: 'pane' })
})

test('/code is a listed owner command wired to env.code', () => {
  const c = COMMANDS.find((x) => x.name === 'code')!
  assert.equal(c.args, undefined)
  assert.equal(c.description, 'Open Coding')
  assert.equal(c.advancedOnly, true)
  let got = ''
  void c.run('hi', { code: (a: string) => { got = a } } as never)
  assert.equal(got, 'hi')
})

const ev = (seq: number, e: Record<string, unknown>) => ({ seq, at: 1000 + seq, ...e }) as CodeEvent

test('eventsToEntries: tool_use + tool_result pair into one finished tool_call', () => {
  const out = eventsToEntries([
    ev(1, { kind: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls' } }),
    ev(2, { kind: 'tool_result', toolUseId: 't1', tail: 'a\nb', isError: false }),
  ], 'a1', 's1')
  assert.equal(out.length, 1)
  const b = out[0]!.body
  assert.ok(b.kind === 'tool_call')
  assert.equal(b.status, 'done')
  assert.equal(b.output, 'a\nb')
  assert.deepEqual(b.input, { command: 'ls' })
  assert.equal(b.startedAt, 1001)
  assert.equal(b.endedAt, 1002)
  assert.equal(out[0]!.agentId, 'a1')
  assert.equal(out[0]!.sessionId, 's1')
  assert.equal(out[0]!.seq, 1)
  assert.equal(out[0]!.updatedSeq, 2)
  assert.equal(out[0]!.createdAt, 1001)
})

test('eventsToEntries: error result, unanswered call, stray result', () => {
  const out = eventsToEntries([
    ev(1, { kind: 'tool_use', id: 't1', name: 'Bash', input: {} }),
    ev(2, { kind: 'tool_result', toolUseId: 't1', tail: 'boom', isError: true }),
    ev(3, { kind: 'tool_use', id: 't2', name: 'Read', input: {} }),
    ev(4, { kind: 'tool_result', toolUseId: 'nope', tail: 'x', isError: false }),
  ], 'a', 's')
  assert.deepEqual(out.map((e) => e.body.kind === 'tool_call' && e.body.status), ['error', 'running'])
  const dead = eventsToEntries([ev(3, { kind: 'tool_use', id: 't2', name: 'Read', input: {} })], 'a', 's', false)
  assert.ok(dead[0]!.body.kind === 'tool_call' && dead[0]!.body.status === 'cancelled')
})

test('eventsToEntries: owner and orchestrator notes are user messages without the role prefix', () => {
  const out = eventsToEntries([
    ev(1, { kind: 'note', text: 'Owner: hello from me' }),
    ev(2, { kind: 'note', text: 'Owner (queued): later' }),
    ev(3, { kind: 'note', text: 'orchestrator: ship it' }),
    ev(4, { kind: 'text', text: 'On it' }),
  ], 'a', 's')
  assert.deepEqual(out.map((e) => e.body.kind === 'user_message' ? e.body.text : e.body.kind === 'assistant_text' ? e.body.text : ''), ['hello from me', 'later', 'ship it', 'On it'])
  assert.equal(out[0]!.body.kind, 'user_message')
  assert.equal(out[3]!.body.kind, 'assistant_text')
})

test('eventsToEntries: text, note, result; status events are dropped', () => {
  const out = eventsToEntries([
    ev(1, { kind: 'text', text: 'Hello' }),
    ev(2, { kind: 'note', text: 'Server restarted' }),
    ev(3, { kind: 'status', state: 'running' }),
    ev(4, { kind: 'result', costUsd: 0.4321, turns: 7, durationMs: 72_000, subtype: 'success' }),
  ], 'a', 's')
  assert.equal(out.length, 3)
  assert.deepEqual(out[0]!.body, { kind: 'assistant_text', text: 'Hello', streaming: false })
  assert.deepEqual(out[1]!.body, { kind: 'notice', text: 'Server restarted' })
  assert.deepEqual(out[2]!.body, { kind: 'notice', text: 'Finished · $0.43 · 7 turns · 1m 12s' })
  assert.equal(new Set(out.map((e) => e.entryId)).size, 3)
})

test('poll interval: 5 s visible, 1.5 s with a code panel open, none while hidden', () => {
  assert.equal(pollMs(true, false), 5000)
  assert.equal(pollMs(true, true), 1500)
  assert.equal(pollMs(false, false), null)
  assert.equal(pollMs(false, true), null)
})

test('store schedules by visibility and panel state, and stops with no subscribers', async () => {
  const sum: CodeSummary = { active: 1, queued: 0, waiting: 0, memoryPct: 30, mergeRunning: false, mergeReady: 0 }
  let visible = true
  let fetches = 0
  const delays: number[] = []
  let pending: (() => void) | undefined
  const store = createCodeStore({
    fetchSummary: async () => { fetches++; return sum },
    visible: () => visible,
    setTimer: (fn, ms) => { delays.push(ms); pending = fn; return delays.length },
    clearTimer: () => { pending = undefined },
  })
  const flush = () => new Promise((r) => setTimeout(r, 0))
  assert.equal(store.getSnapshot().summary, null)
  const off = store.subscribe(() => {})
  await flush()
  assert.equal(fetches, 1)
  assert.deepEqual(store.getSnapshot().summary, sum)
  assert.deepEqual(delays, [5000])
  store.setPanelOpen(true)
  await flush()
  assert.equal(delays.at(-1), 1500)
  store.setPanelOpen(false)
  assert.equal(delays.at(-1), 5000)
  visible = false
  store.visibilityChanged()
  assert.equal(pending, undefined) // hidden: no timer
  off()
  const n = fetches
  store.setPanelOpen(true)
  await flush()
  assert.equal(fetches, n) // nobody subscribed: nothing polls
})

test('state labels and branch slug', () => {
  assert.equal(stateLabel({ state: 'waiting' }), 'Waiting for you')
  assert.equal(slugBranch('Add a /hello route!'), 'add-a-hello-route')
  assert.match(slugBranch('x'.repeat(100)), /^[\w.-]{1,64}$/)
  assert.equal(slugBranch('???'), '')
})

test('eventsToEntries: capped string input becomes a { text } object', () => {
  const b = eventsToEntries([ev(1, { kind: 'tool_use', id: 't', name: 'Write', input: '{"content":"xxx' })], 'a', 's')[0]!.body
  assert.ok(b.kind === 'tool_call')
  assert.deepEqual(b.input, { text: '{"content":"xxx' })
})

test('store: 404/409 clears the summary, network errors keep it', async () => {
  const sum: CodeSummary = { active: 1, queued: 0, waiting: 0, memoryPct: 30, mergeRunning: false, mergeReady: 0 }
  let fail: unknown
  const store = createCodeStore({
    fetchSummary: async () => { if (fail) throw fail; return sum },
    visible: () => true, setTimer: () => 1, clearTimer: () => {},
  })
  const off = store.subscribe(() => {})
  await store.refresh()
  assert.deepEqual(store.getSnapshot().summary, sum)
  fail = new TypeError('fetch failed')
  await store.refresh()
  assert.deepEqual(store.getSnapshot().summary, sum)
  fail = Object.assign(new Error('plugin off'), { status: 409 })
  await store.refresh()
  assert.equal(store.getSnapshot().summary, null)
  off()
})

test('addTool trims, drops blanks and duplicates', async () => {
  const { addTool } = await import('../renderer/src/plugins/claude-code/permissions')
  assert.deepEqual(addTool(['git'], '  pnpm test '), ['git', 'pnpm test'])
  assert.deepEqual(addTool(['git'], 'git'), ['git'])
  assert.deepEqual(addTool(['git'], '   '), ['git'])
})
