import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { BotExchange, Entry, EntryBody } from '@boathouse/protocol'
import { CARD_TEXT_MAX, exchangeStatus, filterExchanges, findExchange, involvesCrew, mergeExchanges, plain, resolveTarget, toolTarget } from '../renderer/src/lib/exchanges'
import { groupEntries } from '../renderer/src/lib/groupEntries'
import { visibleEntry } from '../renderer/src/lib/visibility'

const e = (body: EntryBody, n = 1): Entry => ({ seq: n, updatedSeq: n, entryId: `e${n}`, agentId: 'a', sessionId: 's', body, createdAt: n })
const tool = (name: string, toolUseId: string, input: unknown = {}, via?: string): EntryBody => ({ kind: 'tool_call', toolUseId, name, input, status: 'done', startedAt: 1, ...(via ? { via } : {}) })
const ex = (o: Partial<BotExchange>): BotExchange => ({ id: 'x1', kind: 'message', from: 'a', to: 'b', text: 't', replyTo: false, hop: 1, status: 'delivered', at: 1, fromChat: 'a', ...o })

test('pass is hidden in every mode; Bot-to-Bot cards are visible in simple mode', () => {
  for (const t of [false, true]) assert.equal(visibleEntry(e(tool('pass', 'p')), t), false)
  for (const name of ['message_bot', 'ask_bot']) assert.equal(visibleEntry(e(tool(name, 't1')), false), true)
  assert.equal(visibleEntry(e(tool('task', 't1', { agent: 'Budget' })), false), true)
  // non-Bot tool rows show in every mode while showTools is on (the default), and hide when it is off
  assert.equal(visibleEntry(e(tool('task', 't1', { title: 'x' })), false), true)
  assert.equal(visibleEntry(e(tool('task', 't1', { title: 'x' })), false, false), false)
  assert.equal(visibleEntry(e(tool('box_shell', 't2', {}, 'ask1')), false), true)
  assert.equal(visibleEntry(e(tool('box_shell', 't2', {}, 'ask1')), false, false), false)
  assert.equal(visibleEntry(e(tool('box_shell', 't2', {}, 'ask1')), true), true)
})

test('an incoming Bot message shows in simple mode; other agent prompts stay hidden', () => {
  const from = { agentId: 'p', name: 'Planner', hop: 1, exchangeId: 'x' }
  assert.equal(visibleEntry(e({ kind: 'user_message', text: 'hi', initiator: 'agent', from }), false), true)
  assert.equal(visibleEntry(e({ kind: 'user_message', text: 'hi', initiator: 'agent' }), false), false)
})

test('ask_bot nests calls with a matching via; others group as before; cards never join a tool group', () => {
  const list = [
    e(tool('box_shell', 'a'), 1),
    e(tool('ask_bot', 'ask1', { bot: 'Budget', question: 'q' }), 2),
    e(tool('web_search', 'n1', {}, 'ask1'), 3),
    e(tool('web_fetch', 'n2', {}, 'ask1'), 4),
    e(tool('box_shell', 'b'), 5),
    e(tool('message_bot', 'm1', { to: 'Budget', text: 'x' }), 6),
  ]
  const items = groupEntries(list)
  assert.deepEqual(items.map((i) => i.type), ['tools', 'entry', 'tools', 'entry'])
  const ask = items[1]!
  assert.equal(ask.type === 'entry' && ask.entry.entryId, 'e2')
  assert.deepEqual(ask.type === 'entry' && ask.entry.nested?.map((n) => n.entryId), ['e3', 'e4'])
  assert.equal(items[3]!.type === 'entry' && items[3]!.entry.nested, undefined)
})

test('a via call whose ask card is not in the list stays in the flow', () => {
  const items = groupEntries([e(tool('web_search', 'n1', {}, 'gone'), 1)])
  assert.deepEqual(items.map((i) => i.type), ['tools'])
})

test('findExchange, resolveTarget and toolTarget', () => {
  const bots = [{ id: 'b', name: 'Budget' }], crews = [{ id: 'c', name: 'Money' }]
  assert.equal(findExchange({ x1: ex({ fromEntryId: 'e7' }) }, 'e7')?.id, 'x1')
  assert.equal(findExchange({ x1: ex({}) }, 'e7'), undefined)
  assert.deepEqual(resolveTarget('@budget', bots, crews), { kind: 'bot', id: 'b', name: 'Budget' })
  assert.deepEqual(resolveTarget('c', bots, crews), { kind: 'crew', id: 'c', name: 'Money' })
  assert.deepEqual(toolTarget('ask_bot', { bot: 'Budget' }, bots, crews)?.id, 'b')
  assert.deepEqual(toolTarget('task', { agent: 'Budget' }, bots, crews)?.id, 'b')
  assert.deepEqual(toolTarget('message_bot', { to: 'Money' }, bots, crews)?.kind, 'crew')
})

test('exchangeStatus: Delivered -> thinking -> Replied, and the failure states', () => {
  const idle = { name: 'Budget', status: 'idle' as const }, busy = { name: 'Budget', status: 'working' as const }
  assert.equal(exchangeStatus(ex({}), idle).label, 'Delivered')
  assert.equal(exchangeStatus(ex({}), busy).label, 'Budget is thinking')
  assert.equal(exchangeStatus(ex({ status: 'thinking' }), idle).label, 'Budget is thinking')
  assert.equal(exchangeStatus(ex({ status: 'replied' }), idle).label, 'Replied')
  assert.equal(exchangeStatus(ex({ kind: 'ask', status: 'replied' }), idle).label, 'Answered')
  assert.equal(exchangeStatus(ex({ status: 'blocked', note: 'paused' }), idle).label, 'Blocked: paused')
  assert.equal(exchangeStatus(ex({ status: 'failed' }), idle).tone, 'bad')
  assert.equal(exchangeStatus(ex({ status: 'muted' }), idle).tone, 'warn')
  assert.equal(exchangeStatus(undefined, idle, { kind: 'ask', status: 'running' }).label, 'Budget is thinking')
  assert.equal(exchangeStatus(undefined, idle, { kind: 'ask', status: 'done' }).label, 'Answered')
})

test('mergeExchanges keeps the newest N; filterExchanges scopes to a crew and a Bot, newest first', () => {
  const m = mergeExchanges({}, [ex({ id: 'a', at: 1 }), ex({ id: 'b', at: 3 }), ex({ id: 'c', at: 2 })], 2)
  assert.deepEqual(Object.keys(m).sort(), ['b', 'c'])
  const crew = { id: 'c1', memberIds: ['m1', 'm2'] }
  const all = [ex({ id: '1', from: 'm1', to: 'zz', at: 1 }), ex({ id: '2', from: 'zz', to: 'c1', toCrew: true, at: 2 }), ex({ id: '3', from: 'x', to: 'y', at: 3 }), ex({ id: '4', from: 'q', to: 'm2', at: 4 })]
  assert.equal(involvesCrew(all[2]!, crew), false)
  assert.deepEqual(filterExchanges(all, { crew }).map((x) => x.id), ['4', '2', '1'])
  assert.deepEqual(filterExchanges(all, { crew, botId: 'm1' }).map((x) => x.id), ['1'])
  assert.deepEqual(filterExchanges(all, {}).map((x) => x.id), ['4', '3', '2', '1'])
})

test('card text: Bot-written text is capped and never altered into markup', () => {
  assert.equal(plain('<img src=x onerror=alert(1)> **hi**'), '<img src=x onerror=alert(1)> **hi**') // shown as plain text by React, not parsed
  const long = plain('x'.repeat(CARD_TEXT_MAX + 500))
  assert.equal(long.length, CARD_TEXT_MAX + 1)
  assert.ok(long.endsWith('…'))
})

test('the /clear divider renders nothing in any mode (it only marks the cut)', () => {
  for (const dev of [false, true]) {
    assert.equal(visibleEntry(e({ kind: 'notice', fresh: true, text: 'New topic' } as EntryBody), dev), false)
    assert.equal(visibleEntry(e({ kind: 'notice', text: 'New conversation' } as EntryBody), dev), true)
  }
})
