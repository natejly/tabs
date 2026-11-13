import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'
import type { Agent, CrewsState, Entry, EntryBody } from '@boathouse/protocol'

// One realistic sample per EntryBody kind, written for the Swift ProtocolFixtureTests to decode.
// The mapped type fails typecheck the day a kind is added without a sample here.
const bodies: { [K in EntryBody['kind']]: Extract<EntryBody, { kind: K }> } = {
  user_message: { kind: 'user_message', text: 'Can you check my calendar for Friday?', initiator: 'user', mentions: [{ type: 'mention', id: 'a-2', name: 'Scout' }], attachments: [{ id: 'up-1', name: 'trip.pdf', kind: 'pdf', size: 20480, pages: 3 }] },
  assistant_text: { kind: 'assistant_text', text: 'Friday is **clear** after 2pm.', streaming: false, tag: '⏰ Reminder', proactive: { source: 'routine', why: 'Morning check' }, turn: { model: 'claude-sonnet-4-5', inputTokens: 1200, outputTokens: 80, cacheReadTokens: 900, cacheWriteTokens: 0, usd: 0.0042, priced: true, ms: 2300, toolCalls: 1 } },
  thinking: { kind: 'thinking', summary: 'Looking at the calendar', streaming: false },
  tool_call: { kind: 'tool_call', toolUseId: 'tu-1', name: 'calendar_list', surface: 'outbound', input: { day: 'friday' }, status: 'done', output: '2 events', startedAt: 1_760_000_000_000, endedAt: 1_760_000_001_000 },
  approval: { kind: 'approval', approvalId: 'ap-1', toolUseId: 'tu-2', surface: 'host_shell', title: 'Run a command', summary: 'ls -la', detail: 'ls -la ~/Documents', status: 'pending', expiresAt: 1_760_000_600_000, presentation: { title: 'Run: ls -la', summary: 'List files', items: [{ icon: 'terminal', primary: 'ls -la', secondary: '~/Documents' }], fields: [{ label: 'Where', value: 'Your Mac' }] }, strength: 'normal' },
  routine_event: { kind: 'routine_event', routineId: 'r-1', name: 'Morning brief', event: 'fired' },
  routine_report: { kind: 'routine_report', routineId: 'r-1', name: 'Morning brief', text: 'Two meetings today.', done: true, proactive: { source: 'routine', why: 'Morning brief' } },
  task_event: { kind: 'task_event', taskId: 't-1', taskKind: 'subagent', title: 'Research flights', event: 'finished', result: 'Found 3 options' },
  document: { kind: 'document', documentId: 'd-1', title: 'Trip plan' },
  artifact: { kind: 'artifact', type: 'canvas', id: 'c-1', title: 'Budget', version: 2 },
  outbox: { kind: 'outbox', id: 'ob-1', pluginId: 'google', summary: 'Email to Sam', dueAt: 1_760_000_030_000, status: 'held', from: { email: 'me@example.com', color: 'blue' }, to: ['sam@example.com'], subject: 'Lunch?', preview: 'Are you free Thursday?', holdMs: 30_000 },
  widget: { kind: 'widget', pluginId: 'core', type: 'core.confirm', data: { question: 'Book it?', options: ['Yes', 'No'] }, fallback: 'Book it? Yes / No', state: 'active' },
  error: { kind: 'error', message: 'Daily spend limit reached', code: 'spend_limit' },
  event_line: { kind: 'event_line', text: 'New routine “Morning digest”', open: { kind: 'routine', id: 'r-1' } },
  notice: { kind: 'notice', text: 'Switched to a new session' },
  crew_event: { kind: 'crew_event', type: 'agreed', botId: 'a-2', text: 'Scout agreed' },
  digest: { kind: 'digest', items: [{ entryId: 'e-9', source: 'routine', why: 'Overnight check', preview: 'Nothing urgent' }] },
  plan: { kind: 'plan', todos: [{ content: 'Find flights', status: 'completed' }, { content: 'Book hotel', status: 'in_progress' }] },
  suggestion: { kind: 'suggestion', suggestionId: 's-1', suggestionKind: 'skill', payload: { kind: 'skill', name: 'trip-planner', description: 'Plan trips', body: 'Steps…' }, title: 'Save a trip-planner skill', reason: 'You planned three trips', status: 'open' },
}

const entry = (kind: EntryBody['kind'], i: number): Entry => ({ seq: i + 1, updatedSeq: i + 1, entryId: `e-${kind}`, agentId: 'a-1', sessionId: 'sess-1', body: bodies[kind], createdAt: 1_760_000_000_000 + i })

const agent: Agent = {
  id: 'a-1', name: 'Scout', emoji: '🚣', color: '#3b82f6', instructions: 'Help with trips.', model: 'claude-sonnet-4-5', kind: 'bot', isMain: false, status: 'idle', currentSessionId: 'sess-1',
  approvalModes: { host_shell: 'needs-approval' }, proactivity: { heartbeat: { enabled: true, everyMinutes: 120 }, activeHours: { start: '09:00', end: '21:00' }, digestTime: '08:30' },
  plugins: ['core', 'google'], homeCrewId: 'crew-1', lastActiveAt: 1_760_000_000_000, role: 'Trip planner', roleBy: 'auto', createdAt: 1_759_000_000_000,
}
const crews: CrewsState = {
  crews: [{ id: 'crew-1', name: 'Trip', color: 'green', collapsed: false, memberIds: ['a-1', 'a-2'], instructions: 'Plan the trip together.', threadSessionId: 'sess-crew', createdAt: 1_759_000_000_000, leadId: 'a-1', style: 'one-voice', discussRounds: 2, participation: {} }],
  layout: { order: ['crew-1', 'a-3'], pins: ['a-1'], members: { 'crew-1': ['a-1', 'a-2'] } },
}

test('protocol fixtures: one JSON sample per EntryBody kind, plus Agent, crews and an SSE entry frame', () => {
  const dir = new URL('../../protocol/fixtures/', import.meta.url)
  fs.mkdirSync(new URL('entries/', dir), { recursive: true })
  const kinds = Object.keys(bodies) as EntryBody['kind'][]
  kinds.forEach((k, i) => {
    assert.equal(bodies[k].kind, k)
    fs.writeFileSync(new URL(`entries/${k}.json`, dir), JSON.stringify(entry(k, i), null, 2) + '\n')
  })
  fs.writeFileSync(new URL('agent.json', dir), JSON.stringify(agent, null, 2) + '\n')
  fs.writeFileSync(new URL('crews.json', dir), JSON.stringify(crews, null, 2) + '\n')
  fs.writeFileSync(new URL('sse-entry.json', dir), JSON.stringify(entry('assistant_text', 0), null, 2) + '\n') // the `data:` of an `event: entry` frame
  assert.equal(fs.readdirSync(new URL('entries/', dir)).length, kinds.length)
})
