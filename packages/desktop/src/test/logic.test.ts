import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Agent, AuditEvent, Entry, EntryBody, UsageRow } from '@boathouse/protocol'
import { maxUpdatedSeq, mergeEntries } from '../renderer/src/lib/entries'
import { backoffMs, buildEventsUrl, decodeFrame } from '../renderer/src/lib/sse'
import { validateNewRule, validateRules } from '../renderer/src/lib/rules'
import { auditCategory, filterAudit, summarizeAudit } from '../renderer/src/lib/audit'

const entry = (entryId: string, seq: number, updatedSeq: number, text = ''): Entry => ({
  seq, updatedSeq, entryId, agentId: 'a', sessionId: 's', createdAt: seq,
  body: { kind: 'assistant_text', text, streaming: false },
})

test('mergeEntries keeps highest updatedSeq and orders by seq', () => {
  const a = mergeEntries([], [entry('e2', 2, 5, 'two'), entry('e1', 1, 3, 'one')])
  assert.deepEqual(a.map((e) => e.entryId), ['e1', 'e2'])
  const b = mergeEntries(a, [entry('e2', 2, 9, 'two!'), entry('e1', 1, 1, 'stale')])
  assert.equal((b[1].body as { text: string }).text, 'two!')
  assert.equal((b[0].body as { text: string }).text, 'one')
  assert.equal(maxUpdatedSeq(b), 9)
  assert.equal(mergeEntries(b, [entry('e1', 1, 1)]), b) // no-op returns same reference
})

test('decodeFrame / buildEventsUrl / backoff', () => {
  assert.equal(decodeFrame('entry', '{bad'), null)
  assert.equal(decodeFrame('nope', '{}'), null)
  assert.equal(decodeFrame('task', 'null'), null)
  assert.deepEqual(decodeFrame('agent', '{"id":"x"}'), { channel: 'agent', data: { id: 'x' } } as never)
  const url = buildEventsUrl({ url: 'http://h' }, 't k', { agentId: 'a1', since: 42 })
  assert.equal(url, 'http://h/events?ticket=t+k&agentId=a1&since=42')
  assert.equal(buildEventsUrl({ url: 'http://h' }, 't'), 'http://h/events?ticket=t')
  assert.deepEqual([0, 1, 2, 10].map(backoffMs), [1000, 2000, 4000, 15000])
})

test('auto-review rule limits', () => {
  assert.equal(validateNewRule([], '  '), 'Rule cannot be empty')
  assert.match(validateNewRule([], 'x'.repeat(1001))!, /too long/)
  assert.equal(validateNewRule([], 'x'.repeat(1000)), null)
  assert.match(validateNewRule(Array.from({ length: 20 }, (_, i) => `r${i}`), 'new')!, /At most 20/)
  assert.match(validateNewRule(['a'], 'a')!, /already/)
  assert.equal(validateRules(['ok']), null)
  assert.notEqual(validateRules(Array(21).fill('x')), null)
})

import {
  budgetBar, formatActiveHours, formatCountdown, formatRelative, formatTime12, formatTokens, formatUsd, intervalLabel,
  isValidHHMM, spendLabel, summarizeUsage,
} from '../renderer/src/lib/format'
import {
  agentStatusLabel, fuzzyMatch, groupEntries, isExpiring, rankAgents, summarizeTools,
} from '../renderer/src/lib/groupEntries'

const ent = (seq: number, body: EntryBody): Entry => ({
  seq, updatedSeq: seq, entryId: `e${seq}`, agentId: 'a', sessionId: 's', createdAt: seq, body,
})
const tool = (seq: number, name: string, input: unknown, status: 'running' | 'done' = 'done') =>
  ent(seq, { kind: 'tool_call', toolUseId: `t${seq}`, name, input, status, startedAt: seq })
const text = (seq: number, streaming = false) => ent(seq, { kind: 'assistant_text', text: 'hi', streaming })

test('formatCountdown', () => {
  assert.equal(formatCountdown(581_000), '9:41')
  assert.equal(formatCountdown(5_000), '0:05')
  assert.equal(formatCountdown(4_100), '0:05')
  assert.equal(formatCountdown(11 * 3_600_000 + 59 * 60_000), '11 h')
  assert.equal(formatCountdown(3_599_000), '59:59')
  assert.equal(formatCountdown(0), 'expired')
  assert.equal(formatCountdown(-5), 'expired')
})

test('formatRelative', () => {
  const now = new Date(2026, 5, 15, 12, 0, 0).getTime()
  assert.equal(formatRelative(now - 10_000, now), 'just now')
  assert.equal(formatRelative(now + 5_000, now), 'just now')
  assert.equal(formatRelative(now - 5 * 60_000, now), '5m ago')
  assert.equal(formatRelative(now - 2 * 3_600_000, now), '2h ago')
  assert.equal(formatRelative(new Date(2026, 5, 14, 9, 0).getTime(), now), 'Yesterday')
  assert.doesNotMatch(formatRelative(new Date(2026, 5, 1).getTime(), now), /ago|Yesterday/)
})

test('active hours / time formatting', () => {
  assert.equal(formatTime12('08:30'), '8:30 AM')
  assert.equal(formatTime12('00:05'), '12:05 AM')
  assert.equal(formatTime12('12:00'), '12:00 PM')
  assert.equal(formatTime12('21:00'), '9:00 PM')
  assert.equal(formatActiveHours({ start: '09:00', end: '21:00' }), '9:00 AM – 9:00 PM')
  assert.equal(formatActiveHours(null), 'All day')
  assert.ok(isValidHHMM('23:59') && isValidHHMM('00:00'))
  assert.ok(!isValidHHMM('24:00') && !isValidHHMM('9:00') && !isValidHHMM('12:60') && !isValidHHMM(null))
})

test('formatUsd / formatTokens / intervalLabel', () => {
  assert.equal(formatUsd(0.42), '$0.42')
  assert.equal(formatUsd(12.3), '$12.30')
  assert.equal(formatUsd(0.001), '<$0.01')
  assert.equal(formatUsd(0), '$0.00')
  assert.equal(formatTokens(12_345), '12.3k')
  assert.equal(formatTokens(842), '842')
  assert.equal(formatTokens(1_200_000), '1.2M')
  assert.equal(formatTokens(2000), '2k')
  assert.equal(intervalLabel(120), 'Every 2 hours')
  assert.equal(intervalLabel(60), 'Every hour')
  assert.equal(intervalLabel(15), 'Every 15 minutes')
  assert.equal(intervalLabel(90), 'Every 90 minutes')
})

test('budgetBar levels and edge cases', () => {
  assert.deepEqual(budgetBar(1, 5), { pct: 20, level: 'ok', label: '$1.00 of $5.00' })
  assert.equal(budgetBar(3.75, 5).level, 'warn')
  assert.equal(budgetBar(3.7, 5).level, 'ok')
  assert.equal(budgetBar(5, 5).level, 'bad')
  assert.equal(budgetBar(9, 5).pct, 100)
  assert.equal(budgetBar(-1, 5).pct, 0)
  const none = budgetBar(2, 0)
  assert.equal(none.pct, 0)
  assert.equal(none.level, 'ok')
  assert.match(none.label, /no cap/)
})

test('groupEntries groups only consecutive tool calls', () => {
  const items = groupEntries([
    text(1),
    tool(2, 'box_shell', { command: 'ls' }), tool(3, 'box_shell', { command: 'pwd' }),
    ent(4, { kind: 'thinking', summary: 'x', streaming: false }),
    tool(5, 'web_search', { query: 'cats' }),
    text(6),
  ])
  // thinking between tool calls folds into the run
  assert.deepEqual(items.map((i) => i.type), ['entry', 'tools', 'entry'])
  const g = items[1] as Extract<(typeof items)[number], { type: 'tools' }>
  assert.equal(g.entries.length, 4)
  assert.equal(g.summary, 'Used 3 tools')
  const lone = groupEntries([tool(1, 'web_search', { query: 'cats' }), text(2)])
  assert.equal((lone[0] as typeof g).summary, 'Searched the web for cats')
})

test('groupEntries splits the tool group at progress text so it reads as a sent message', () => {
  const say = (seq: number, t: string, streaming = false) => ent(seq, { kind: 'assistant_text', text: t, streaming })
  const items = groupEntries([
    ent(1, { kind: 'user_message', text: 'go' } as EntryBody), say(2, 'On it'),
    tool(3, 'box_shell', { command: 'ls' }), tool(4, 'box_shell', { command: 'pwd' }),
    say(5, 'Found 3 files'), tool(6, 'box_shell', { command: 'pwd' }), say(7, 'Done'),
  ])
  assert.deepEqual(items.map((i) => i.type), ['entry', 'entry', 'tools', 'entry', 'tools', 'entry'])
  assert.equal((items[2] as Extract<(typeof items)[number], { type: 'tools' }>).entries.length, 2)
  assert.equal((items[3] as { entry: Entry }).entry.seq, 5)
  assert.equal((items[5] as { entry: Entry }).entry.seq, 7)
  const s = groupEntries([tool(1, 'box_shell', { command: 'ls' }), say(2, 'wr', true)])
  assert.deepEqual(s.map((i) => i.type), ['tools', 'entry'])
})

test('subagent transcript is hidden unless dev, then folded under the spawn', () => {
  const spawn = ent(2, { kind: 'tool_call', toolUseId: 'k', name: 'task', taskId: 'abc', input: { description: 'onsite dates' }, status: 'done', startedAt: 2 })
  const child: Entry = { ...ent(3, { kind: 'assistant_text', text: 'March 3', streaming: false }), sessionId: 'sub:abc' }
  const ev = ent(4, { kind: 'task_event', taskId: 'abc', taskKind: 'subagent', title: 'onsite dates', event: 'finished', result: 'March 3' })
  const reply = text(5)
  const hidden = groupEntries([text(1), spawn, child, ev, reply])
  assert.deepEqual(hidden.map((i) => i.type), ['entry', 'tools', 'entry'])
  const shown = groupEntries([text(1), spawn, child, ev, reply], true)
  assert.deepEqual(shown.map((i) => i.type), ['entry', 'tools', 'subagent', 'entry'])
  const fold = shown[2]
  assert.equal(fold.type, 'subagent')
  if (fold.type === 'subagent') {
    assert.equal(fold.title, 'onsite dates')
    assert.equal(fold.entries.length, 2)
  }
  assert.equal(shown.at(-1)?.type, 'entry')
})

test('summarizeTools', () => {
  const sh = (n: number) => Array.from({ length: n }, (_, i) => tool(i, i % 2 ? 'host_shell' : 'box_shell', { command: 'x' }))
  assert.equal(summarizeTools(sh(4)), 'Ran 4 commands')
  assert.equal(summarizeTools([tool(1, 'box_read_file', { path: '/a' }), tool(2, 'host_list_directory', { path: '/b' }), tool(3, 'host_read_file', { path: '/c' })]), 'Read 3 files')
  assert.equal(summarizeTools([tool(1, 'web_search', { query: 'a' }), tool(2, 'web_search', { query: 'b' })]), 'Searched the web 2 times')
  assert.equal(summarizeTools([tool(1, 'box_shell', { command: 'a' }), tool(2, 'web_search', {}), tool(3, 'memory_note', {}), tool(4, 'box_read_file', {}), tool(5, 'web_fetch', {})]), 'Used 5 tools')
  assert.equal(summarizeTools([tool(1, 'box_shell', { command: 'uname -a' })]), 'Ran `uname -a`')
  assert.equal(summarizeTools([tool(1, 'memory_note', {})]), 'Saved a memory')
})

test('isExpiring', () => {
  const base = { kind: 'approval', approvalId: 'p', toolUseId: 't', surface: 'host_shell', title: '', summary: '', detail: '' }
  assert.equal(isExpiring({ ...base, status: 'pending', unattended: true, expiresAt: 5 }), true)
  assert.equal(isExpiring({ ...base, status: 'pending', expiresAt: 5 }), false)
  assert.equal(isExpiring({ ...base, status: 'approved', unattended: true, expiresAt: 5 }), false)
  assert.equal(isExpiring({ ...base, status: 'pending', unattended: true }), false)
})

test('fuzzy matching and agent ranking', () => {
  assert.ok(fuzzyMatch('rsc', 'Research Bot') > 0)
  assert.equal(fuzzyMatch('xyz', 'Research Bot'), -1)
  assert.ok(fuzzyMatch('res', 'Research Bot') > fuzzyMatch('res', 'The Resident'))
  assert.ok(fuzzyMatch('bo', 'Research Bot') > fuzzyMatch('bo', 'Rubicon'))
  const mk = (name: string, role?: string) => ({ name, kind: 'bot', role }) as Agent
  const list = [mk('Team'), mk('Zed'), mk('Alpha', 'Mail & calendar')]
  assert.deepEqual(rankAgents('', list).map((a) => a.name), ['Team', 'Zed', 'Alpha'])
  assert.deepEqual(rankAgents('mail cal', list).map((a) => a.name), ['Alpha'])
  assert.deepEqual(rankAgents('al', list).map((a) => a.name), ['Alpha'])
  assert.deepEqual(rankAgents('ZE', list).map((a) => a.name), ['Zed'])
  assert.equal(agentStatusLabel('waiting'), 'Needs you')
  assert.equal(agentStatusLabel('idle'), 'Ready')
})

test('summarizeUsage', () => {
  const row = (day: string, agentId: string, source: UsageRow['source'], usd: number): UsageRow => ({
    day, agentId, source, model: 'm', inputTokens: 100, outputTokens: 10, cacheReadTokens: 5, cacheWriteTokens: 5, usd,
  })
  const s = summarizeUsage(
    [row('2026-06-02', 'a', 'user', 1), row('2026-06-01', 'b', 'routine', 3), row('2026-06-02', 'b', 'user', 2)],
    [{ id: 'b', name: 'Bee' }],
  )
  assert.equal(s.totalUsd, 6)
  assert.deepEqual(s.byDay.map((d) => [d.day, d.usd]), [['2026-06-01', 3], ['2026-06-02', 3]])
  assert.deepEqual(s.byBot.map((b) => [b.name, b.usd]), [['Bee', 5], ['a', 1]])
  assert.deepEqual(s.bySource.map((x) => [x.source, x.usd]), [['user', 3], ['routine', 3]])
  assert.equal(s.byBot[0].inputTokens, 200)
  assert.equal(s.byBot[0].cacheTokens, 20)
  assert.equal(summarizeUsage([]).totalUsd, 0)
})

test('unpriced usage shows a dash, mixed groups show the known cost', () => {
  const row = (priced: boolean | undefined, usd: number): UsageRow => ({ day: 'd', agentId: 'a', source: 'user', model: 'm', inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, usd, ...(priced === undefined ? {} : { priced }) })
  assert.equal(spendLabel(summarizeUsage([row(false, 0)]).byBot[0]), '—')
  assert.equal(spendLabel(summarizeUsage([row(false, 0), row(true, 1.5)]).byBot[0]), '$1.50')
  assert.equal(spendLabel(summarizeUsage([row(undefined, 2)]).byBot[0]), '$2.00') // older server: no flag
})

test('audit helpers', () => {
  const ev = (id: string, kind: string, data: Record<string, unknown>, agentId?: string): AuditEvent => ({ id, ts: 1, kind, data, ...(agentId ? { agentId } : {}) })
  assert.equal(auditCategory('tool_call'), 'tool')
  assert.equal(auditCategory('kill_switch'), 'stop')
  assert.equal(auditCategory('no_reply'), 'heartbeat')
  assert.equal(auditCategory('bridge_expired'), 'bridge')
  assert.equal(auditCategory('whatever'), 'system')
  assert.equal(summarizeAudit(ev('1', 'tool_call', { tool: 'box_shell', input: { command: 'ls -la' }, status: 'ok' })), 'box_shell ls -la (ok)')
  assert.equal(summarizeAudit(ev('1b', 'tool_call', { tool: 'host_shell', input: { command: 'ls', device: 'Mac mini' }, status: 'ok' })), 'host_shell ls (ok · on Mac mini)')
  assert.equal(summarizeAudit(ev('2', 'settings_change', { changes: { model: 1, theme: 2 } })), 'Changed model, theme')
  assert.equal(summarizeAudit(ev('3', 'bridge_expired', { reason: 'timeout' })), 'timeout')
  assert.equal(summarizeAudit(ev('4', 'x', { a: 1, b: 2 })), 'a, b')
  const list = [ev('1', 'tool_call', { tool: 'web_fetch' }, 'a'), ev('2', 'kill_switch', { action: 'stop-all' }), ev('3', 'tool_call', { tool: 'box_shell' }, 'b')]
  assert.equal(filterAudit(list, { agentId: 'a' }).length, 1)
  assert.equal(filterAudit(list, { category: 'tool' }).length, 2)
  assert.equal(filterAudit(list, { category: 'all', query: 'SHELL' }).length, 1)
  assert.equal(filterAudit(list, {}).length, 3)
})
