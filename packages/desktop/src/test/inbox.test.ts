import type { InboxItem } from '@boathouse/protocol'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { applyInbox, botNeedsYou, pendingApprovals, filterInbox, inboxCrews, inboxRowSummary, showsFullSummary, inboxRowTitle, parseHref, needsYouUnread, splitSections, unreadCount } from '../renderer/src/lib/inbox'

const item = (id: string, o: Partial<InboxItem> = {}): InboxItem => ({
  id, pluginId: 'p', agentId: 'a1', kind: 'result', title: id, summary: '', createdAt: 1, actionable: false, href: `chat/a1?entry=${id}`, read: false, archived: false, ...o,
})

test('applyInbox upserts in place, removes, and keeps newest first', () => {
  let l = applyInbox([], { type: 'upsert', item: item('x', { createdAt: 1 }) })
  l = applyInbox(l, { type: 'upsert', item: item('y', { createdAt: 5 }) })
  assert.deepEqual(l.map((i) => i.id), ['y', 'x'])
  l = applyInbox(l, { type: 'upsert', item: item('x', { createdAt: 1, read: true }) })
  assert.equal(l.length, 2)
  assert.equal(l.find((i) => i.id === 'x')!.read, true)
  assert.deepEqual(applyInbox(l, { type: 'remove', id: 'y' }).map((i) => i.id), ['x'])
  assert.equal(applyInbox(l, { type: 'remove', id: 'nope' }).length, 2)
})

test('unreadCount ignores read and archived', () => {
  assert.equal(unreadCount([item('a'), item('b', { read: true }), item('c', { archived: true }), item('d')]), 2)
})

test('splitSections groups by kind and drops empty sections', () => {
  const s = splitSections([item('a', { kind: 'approval' }), item('b', { kind: 'held' }), item('c', { kind: 'question' }), item('d', { kind: 'info' }), item('e', { kind: 'file' })])
  assert.deepEqual(s.map((x) => [x.title, x.items.length]), [['Needs you', 3], ['Results', 1], ['Files', 1]])
  assert.deepEqual(splitSections([item('r')]).map((x) => x.title), ['Results'])
})

test('filterInbox by Bot, crew and archived', () => {
  const l = [item('a', { crewId: 'c1' }), item('b', { agentId: 'a2' }), item('c', { archived: true })]
  assert.deepEqual(filterInbox(l, {}).map((i) => i.id), ['a', 'b'])
  assert.deepEqual(filterInbox(l, { agentId: 'a2' }).map((i) => i.id), ['b'])
  assert.deepEqual(filterInbox(l, { crewId: 'c1' }).map((i) => i.id), ['a'])
  assert.deepEqual(filterInbox(l, { archived: true }).map((i) => i.id), ['a', 'b', 'c'])
})

test('inboxCrews lists distinct crews sorted', () => {
  assert.deepEqual(inboxCrews([item('a', { crewId: 'z' }), item('b'), item('c', { crewId: 'm' }), item('d', { crewId: 'z' })]), ['m', 'z'])
})

test('parseHref', () => {
  assert.deepEqual(parseHref('chat/a1?entry=e9'), { agentId: 'a1', entryId: 'e9' })
  assert.deepEqual(parseHref('chat/a1'), { agentId: 'a1' })
  assert.equal(parseHref('settings'), null)
})

test('pendingApprovals counts pending (read too), not archived or other kinds', () => {
  const l = [item('a', { kind: 'approval', actionable: true }), item('b', { kind: 'approval', actionable: true, read: true }), item('c', { kind: 'approval', actionable: true, archived: true }), item('d', { kind: 'approval', actionable: false }), item('e', { kind: 'question', actionable: true })]
  assert.deepEqual(pendingApprovals(l).map((i) => i.id), ['a', 'b'])
})

test('botNeedsYou: waiting status or a pending approval for that Bot', () => {
  const l = [item('a', { kind: 'approval', actionable: true, agentId: 'a2' })]
  assert.equal(botNeedsYou({ id: 'a1', status: 'idle' }, l), false)
  assert.equal(botNeedsYou({ id: 'a2', status: 'idle' }, l), true)
  assert.equal(botNeedsYou({ id: 'a1', status: 'waiting' }, []), true)
})

test('inboxRowTitle names the Bot, falling back to "Bot"', () => {
  assert.equal(inboxRowTitle(item('x', { title: 'Run a command?' }), [{ id: 'a1', name: 'Wren' }]), 'Wren: Run a command?')
  assert.equal(inboxRowTitle(item('x', { title: 'Run a command?', agentId: 'gone' }), [{ id: 'a1', name: 'Wren' }]), 'Bot: Run a command?')
})

test('needsYouUnread: an unread info is 0, an unread approval is 1', () => {
  assert.equal(needsYouUnread([item('a', { kind: 'info' })]), 0)
  assert.equal(needsYouUnread([item('a', { kind: 'approval' }), item('b', { kind: 'approval', read: true }), item('c', { kind: 'result' })]), 1)
})

test('auto-check row: full text, and "Add an OpenAI key" only when the key is the reason', () => {
  const legacy = item('classifier_unavailable:a1:2026-11-08', { summary: 'Auto mode could not check a command, so it asked you instead. Add an OpenAI key in Settings to turn the check on.' })
  assert.equal(showsFullSummary(legacy), true)
  assert.equal(showsFullSummary(item('x')), false)
  assert.doesNotMatch(inboxRowSummary(legacy), /OpenAI key/)
  assert.match(inboxRowSummary(legacy), /^Auto mode could not check a command, so it asked you instead\./)
  const noKey = item('classifier_unavailable:a1:d', { summary: 'The check timed out. Add an OpenAI key in Settings to turn the check on later.' })
  assert.equal(inboxRowSummary(noKey), noKey.summary)
  const other = item('y', { summary: 'Add an OpenAI key in Settings to turn the check on.' })
  assert.equal(inboxRowSummary(other), other.summary)
})
