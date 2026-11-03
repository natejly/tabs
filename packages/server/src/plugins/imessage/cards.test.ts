import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import imessage from './index.js'
import { imessageCards } from './cards.js'
import { haltOutbox, outbox } from './outbox.js'
import { imessageWidgets } from './widgets.js'

const T = (o: object = {}) => ({ id: 'iMessage;-;+1', title: 'Sam', handles: ['+14155550100'], isGroup: false, lastAt: 5, unread: 0, last: 'see you', ...o })
const M = (o: object = {}) => ({ id: 1, thread: 'iMessage;-;+1', fromMe: false, sender: 'Sam', at: 5, text: 'hi', attachments: 0, ...o })
const model = (type: string, raw: unknown) => imessageCards[type]!.model(imessageWidgets[type]!.parse(raw), 'active')

test('threads: round trip through parse, unread chip, one row per thread', () => {
  assert.deepEqual(model('imessage.threads', { threads: [T({ unread: 2 }), T({ id: 'u0' }), T({ id: 'b', title: '', handles: ['+1999'], last: '' }), T({ id: 'c', title: '', handles: [] })] }), {
    title: 'Messages', chip: '1 unread', lines: [], actions: [],
    rows: [{ id: 'iMessage;-;+1', title: 'Sam', detail: 'see you' }, { id: 'u0', title: 'Sam', detail: 'see you' }, { id: 'b', title: '+1999', detail: undefined }, { id: 'c', title: 'Unknown', detail: 'see you' }],
  })
  assert.deepEqual(model('imessage.threads', { threads: [] }), { title: 'Messages', lines: ['No conversations'], rows: [], actions: [] })
  assert.deepEqual(model('imessage.threads', { threads: [T()], stale: true })!.lines, ['may be a few seconds behind'])
})

test('thread: round trip, group chip, long text cut, attachment-only, empty, stale', () => {
  const c = model('imessage.thread', { thread: T(), messages: [M(), M({ id: 2, fromMe: true, sender: '' }), M({ id: 3, sender: '', text: '', attachments: 1 }), M({ id: 4, text: 'x'.repeat(700) })] })!
  assert.deepEqual({ ...c, rows: c.rows.slice(0, 3) }, {
    title: 'Sam', chip: '+14155550100', lines: [], actions: [],
    rows: [{ id: '1', title: 'Sam', detail: 'hi' }, { id: '2', title: 'Me', detail: 'hi' }, { id: '3', title: 'Unknown', detail: '[attachment]' }],
  })
  assert.equal(c.rows[3]!.detail, `${'x'.repeat(600)}…`)
  assert.equal(model('imessage.thread', { thread: T({ isGroup: true, handles: ['a', 'b', 'c'], title: '' }), messages: [], stale: true })!.chip, '3 people')
  assert.deepEqual(model('imessage.thread', { thread: T({ isGroup: true, handles: ['a', 'b', 'c'], title: '' }), messages: [], stale: true })!.lines, ['No messages', 'may be a few seconds behind'])
  assert.equal(model('imessage.thread', { thread: T({ title: '', handles: [] }), messages: [] })!.title, 'Messages')
  assert.equal('chip' in model('imessage.thread', { thread: T({ title: '', handles: [] }), messages: [] })!, false)
})

test('malformed data gives undefined and never throws', () => {
  for (const type of Object.keys(imessageCards)) for (const bad of [null, undefined, 'x', 5, [], {}, { threads: 'x' }, { messages: [] }, { thread: null, messages: [] }, { thread: {}, messages: {} }])
    assert.equal(imessageCards[type]!.model(bad, 'active'), undefined, `${type} ${JSON.stringify(bad)}`)
})

test('manifest has cards for exactly the widget keys', () => {
  assert.deepEqual(Object.keys(imessage.cards ?? {}).sort(), Object.keys(imessage.widgets ?? {}).sort())
})

test('haltOutbox cancels only held texts, erases them, audits, and a second call is a no-op', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const base = { agentId: 'a', tAgentId: 'a', entryId: 'e', to: '+1', createdAt: 1, dueAt: 2 }
    const e = (id: string) => ctx.tx.add('a', 's', { kind: 'outbox', id, pluginId: 'imessage', summary: id, dueAt: 2, status: 'held' } as never, 'x' as never).entryId
    outbox(ctx).put({ ...base, id: 'h1', entryId: e('h1'), text: 'one', status: 'held' })
    outbox(ctx).put({ ...base, id: 'h2', entryId: e('h2'), text: 'two', status: 'held' })
    outbox(ctx).put({ ...base, id: 's1', text: '', status: 'sent' })
    assert.equal(haltOutbox(ctx), 2)
    for (const id of ['h1', 'h2']) assert.deepEqual([outbox(ctx).get(id)!.status, outbox(ctx).get(id)!.text], ['cancelled', ''])
    assert.equal(outbox(ctx).get('s1')!.status, 'sent')
    const logged = ctx.audit.list({ limit: 50 }).filter((a) => a.kind === 'imessage_send_cancelled')
    assert.deepEqual(logged.map((a) => (a.data as { why: string }).why), ['halted', 'halted'])
    assert.equal(haltOutbox(ctx), 0)
  } finally { cleanup() }
})
