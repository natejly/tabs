import assert from 'node:assert/strict'
import test from 'node:test'
import type { CodeEvent, Entry, EntryBody } from '@boathouse/protocol'
import { visibleEntry } from '../renderer/src/lib/visibility'
import { groupEntries } from '../renderer/src/lib/groupEntries'
import { buildTimeline, withoutWork } from '../renderer/src/plugins/claude-code/tab/timeline'

const e = (body: EntryBody, n = 1): Entry => ({ seq: n, updatedSeq: n, entryId: `e${n}`, agentId: 'a', sessionId: 's', body, createdAt: n })
const tool = (name: string, n: number, input: Record<string, unknown> = {}): Entry => e({ kind: 'tool_call', toolUseId: `t${n}`, name, input, status: 'done', startedAt: 1 }, n)

test('Bot chat: Show tool calls off drops tool rows only', () => {
  const keep: EntryBody[] = [
    { kind: 'user_message', text: 'hi', initiator: 'user' },
    { kind: 'assistant_text', text: 'hey', streaming: false },
    { kind: 'error', message: 'boom' },
    { kind: 'widget', pluginId: 'core', type: 'core.confirm', data: {}, fallback: 'f', state: 'active' },
    { kind: 'plan', todos: [{ content: 'Ship', status: 'pending' }] },
  ]
  for (const dev of [false, true]) {
    for (const b of keep) assert.equal(visibleEntry(e(b), dev, false), true, `${b.kind} dev=${dev}`)
    assert.equal(visibleEntry(tool('calendar_list', 1), dev, false), false)
    assert.equal(visibleEntry(tool('calendar_list', 1), dev), true) // default on
    assert.equal(visibleEntry(tool('calendar_list', 1), dev, true), true)
    assert.equal(visibleEntry(tool('message_bot', 1, { to: 'Bot 2', text: 'x' }), dev, false), true) // a Bot-to-Bot card is a message, not a tool line
  }
})

test('Bot chat: no tool group is built, and the text around a hidden run sits together', () => {
  const feed = [e({ kind: 'assistant_text', text: 'one', streaming: false }, 1), tool('a', 2), tool('b', 3), e({ kind: 'assistant_text', text: 'two', streaming: false }, 4)]
  const shown = feed.filter((x) => visibleEntry(x, false, false))
  assert.deepEqual(groupEntries(shown).map((i) => i.type), ['entry', 'entry'])
  assert.deepEqual(groupEntries(feed.filter((x) => visibleEntry(x, false, true))).map((i) => i.type), ['entry', 'tools', 'entry'])
})

let n = 0
const ev = (x: Record<string, unknown>): CodeEvent => ({ seq: ++n, at: n * 1000, ...x }) as unknown as CodeEvent
const use = (id: string, name: string, input: unknown) => ev({ kind: 'tool_use', id, name, input })
const res = (id: string) => ev({ kind: 'tool_result', toolUseId: id, tail: '', isError: false })
const text = (t: string) => ev({ kind: 'text', text: t })
const done = () => ev({ kind: 'result', costUsd: 0.1, turns: 1, durationMs: 22_000, subtype: 'success' })

test('code session: withoutWork drops single calls and groups, keeps messages', () => {
  n = 0
  const t = buildTimeline([ev({ kind: 'note', from: 'owner', text: 'Owner: go' }), use('1', 'Bash', { command: 'a' }), res('1'), use('2', 'Bash', { command: 'b' }), res('2'), text('mid'), use('3', 'Read', { file_path: 'x' }), res('3'), text('end')])
  assert.ok(t.some((i) => i.kind === 'group' || i.kind === 'work'))
  const q = withoutWork(t)
  assert.ok(q.length > 0 && q.every((i) => i.kind === 'row'))
  assert.deepEqual(q.map((i) => (i.kind === 'row' && i.row.kind === 'text' ? i.row.text : i.kind === 'row' ? i.row.kind : '')), ['owner', 'mid', 'end'])
})

test('code session: a settled turn fold opens so its narration stays', () => {
  n = 0
  const t = buildTimeline([ev({ kind: 'note', from: 'owner', text: 'Owner: go' }), text('narration'), use('1', 'Bash', { command: 'a' }), res('1'), use('2', 'Bash', { command: 'b' }), res('2'), text('final'), done()])
  assert.ok(t.some((i) => i.kind === 'fold'))
  const q = withoutWork(t)
  assert.equal(q.some((i) => i.kind === 'fold' || i.kind === 'group' || i.kind === 'work'), false)
  const texts = q.flatMap((i) => (i.kind === 'row' && i.row.kind === 'text' ? [i.row.text] : []))
  assert.deepEqual(texts, ['narration', 'final'])
})

test('code session: the live activity row and a pending approval survive', () => {
  n = 0
  const t = buildTimeline([ev({ kind: 'note', from: 'owner', text: 'Owner: go' }), use('1', 'Bash', { command: 'pnpm test' })], { live: true, open: true })
  assert.ok(t.some((i) => i.kind === 'live'))
  assert.ok(withoutWork(t).some((i) => i.kind === 'live'))
  const a = buildTimeline([use('1', 'Write', { file_path: '/etc/x' })], { live: true, open: true, approval: { title: 'Write /etc/x' } })
  assert.ok(withoutWork(a).some((i) => i.kind === 'approval'))
})
