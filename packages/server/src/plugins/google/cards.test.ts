import assert from 'node:assert/strict'
import { test } from 'node:test'
import { googleCards } from './cards.js'
import { agendaCard, draftCard, emailCard, eventCard, tasksCard } from './widgets.js'

const m = (type: string, data: unknown, state?: string) => googleCards[type]!.model(data, state)

test('email: title, unread chip, from + snippet lines, reply/archive/open when active', () => {
  const { data } = emailCard({ id: 'm1', threadId: 't1', snippet: 'hello there', labelIds: ['UNREAD'], internalDate: '1700000000000' }, 'Sam Lee <sam@x.com>', 'Lunch?', 'UTC')
  const c = m('google.email', data, 'active')!
  assert.equal(c.title, 'Lunch?'); assert.equal(c.chip, 'Unread'); assert.deepEqual(c.lines, ['From Sam Lee', 'hello there'])
  assert.deepEqual(c.actions.map((a) => a.action), ['reply', 'archive', ''])
  assert.equal(c.actions[0]!.textKey, 'body'); assert.match(c.actions[2]!.url!, /^https:\/\/mail\.google\.com/)
})

test('thread: count chip and a row per message', () => {
  const c = m('google.thread', { threadId: 't', subject: 'S', count: 2, messages: [{ id: 'a', from: { email: 'a@x.com' }, date: 1, snippet: 'one' }, { id: 'b', from: { name: 'B', email: 'b@x.com' }, date: 2, snippet: '' }] })!
  assert.equal(c.chip, '2 messages'); assert.deepEqual(c.rows.map((r) => [r.id, r.title, r.detail]), [['a', 'a@x.com', 'one'], ['b', 'B', undefined]])
  assert.deepEqual(c.actions.map((a) => a.action), ['reply', 'archive'])
})

test('draft: To + body lines, send (confirm) and discard; Draft chip only when active', () => {
  const { data } = draftCard({ id: 'D', agentId: 'a', to: ['p@y.com', 'q@y.com'], subject: 'Hi', body: 'Body' })
  const c = m('google.draft', data)!
  assert.equal(c.chip, 'Draft'); assert.deepEqual(c.lines, ['To p@y.com, q@y.com', 'Body'])
  assert.deepEqual(c.actions.map((a) => [a.action, !!a.confirm]), [['send', true], ['discard', false]])
  assert.equal(m('google.draft', data, 'done')!.chip, undefined)
})

test('event: RSVP chip + yes/maybe/no with response input; none for organizer or a done card', () => {
  const { data } = eventCard({ id: 'e1', summary: 'Standup', start: { dateTime: '2026-01-05T09:00:00Z' }, end: { dateTime: '2026-01-05T09:30:00Z' }, location: 'Room 1', attendees: [{ email: 'me@x.com', self: true, responseStatus: 'accepted' }], htmlLink: 'https://calendar.google.com/e/1' } as never, 'primary', 'UTC')
  const c = m('google.event', data)!
  assert.equal(c.title, 'Standup'); assert.equal(c.chip, 'Going'); assert.deepEqual(c.lines, ['Mon, Jan 5 · 9:00 AM – 9:30 AM', 'Room 1'])
  assert.deepEqual(c.actions.filter((a) => a.action === 'rsvp').map((a) => a.input), [{ response: 'yes' }, { response: 'maybe' }, { response: 'no' }])
  assert.equal(c.actions.at(-1)!.label, 'Open')
  assert.equal(m('google.event', { ...data, organizerIsMe: true })!.actions.some((a) => a.action === 'rsvp'), false)
  assert.deepEqual(m('google.event', data, 'done')!.actions, [])
})

test('agenda: date title, a row per event, empty line, no actions', () => {
  const { data } = agendaCard([{ id: 'x', summary: 'A', start: { dateTime: '2026-01-05T10:00:00Z' }, end: { dateTime: '2026-01-05T11:00:00Z' } } as never], '2026-01-05', 'UTC')
  const c = m('google.agenda', data)!
  assert.equal(c.title, 'Mon, Jan 5'); assert.deepEqual(c.rows.map((r) => [r.id, r.title, r.detail]), [['x', 'A', 'Mon, Jan 5 · 10:00 AM – 11:00 AM']]); assert.deepEqual(c.actions, [])
  assert.deepEqual(m('google.agenda', agendaCard([], '2026-01-05', 'UTC').data)!.lines, ['Nothing scheduled'])
})

test('tasks: checkbox rows with toggle {taskId, done}; no toggles when inactive', () => {
  const { data } = tasksCard([{ id: 't1', title: 'A', due: '2026-01-06T00:00:00Z', status: 'completed' }, { id: 't2', title: 'B', status: 'needsAction' }], 'L')
  const c = m('google.tasks', data)!
  assert.deepEqual(c.rows.map((r) => [r.id, r.done, r.detail, r.toggle?.input]), [['t1', true, '2026-01-06', { taskId: 't1', done: false }], ['t2', false, undefined, { taskId: 't2', done: true }]])
  assert.equal(c.rows[0]!.toggle!.action, 'toggle')
  assert.ok(m('google.tasks', data, 'done')!.rows.every((r) => !r.toggle))
  assert.deepEqual(m('google.tasks', tasksCard([], 'L').data)!.lines, ['No tasks'])
})

test('malformed data gives undefined and never throws', () => {
  for (const type of Object.keys(googleCards)) for (const bad of [undefined, null, 'x', 42, [], {}, { messages: 'x', tasks: {}, events: 3, to: 'a', start: 5, from: 'x' }, { tasks: [null, 7], events: [null], messages: [null], to: [1], start: 'nope', from: {} }])
    assert.doesNotThrow(() => googleCards[type]!.model(bad, 'active'), `${type} ${JSON.stringify(bad)}`)
  assert.equal(m('google.tasks', { tasks: 'x' }), undefined)
  assert.equal(m('google.email', 'x'), undefined)
  assert.equal(m('google.event', { title: 'no start' }), undefined)
})
