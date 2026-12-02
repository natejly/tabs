import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { isWidgetUrl } from '@boathouse/protocol'
import { renderers as core } from '../renderer/src/plugins/core/widgets'
import { renderers as google } from '../renderer/src/plugins/google/widgets'
import { renderers as imessage } from '../renderer/src/plugins/imessage/widgets'
import { confirmStep, CONFIRM_MS, createActor, type WidgetProps } from '../renderer/src/widgets/kit'
import { WidgetFrame } from '../renderer/src/widgets/WidgetFrame'

const all = { ...core, ...google, ...imessage }
const calls: string[] = []
const act = async (a: string) => (calls.push(a), true)
const html = (type: string, data: unknown, state: WidgetProps['state'] = 'active') =>
  renderToStaticMarkup(createElement(all[type]!, { data, state, createdAt: Date.now(), act }))

const long = 'x'.repeat(5000)
const rtl = 'مرحبا שלום 😀🎉'
const evil = '<script>alert(1)</script>'
const email = (o: object = {}) => ({ id: 'a', threadId: 't', from: { name: 'Sam', email: 's@x.co' }, subject: 'Hi', snippet: 'yo', date: 1, unread: true, url: 'https://mail.google.com/x', ...o })
const thr = (o: object = {}) => ({ id: 'c1', title: 'Sam', handles: ['+15550100'], isGroup: false, lastAt: Date.now(), unread: 1, last: 'see you at 5', ...o })
const msg = (i: number, o: object = {}) => ({ id: i, thread: 'c1', fromMe: i % 2 === 0, sender: 'Sam', at: Date.UTC(2026, 9, 20 + (i >> 2), 14, i), text: `m${i}`, attachments: 0, ...o })
const fixtures: Record<string, unknown[]> = {
  'imessage.threads': [{ threads: [] }, { threads: [thr(), thr({ title: long, last: long, unread: 0 }), thr({ title: evil + rtl, last: '<img src=x onerror=alert(1)>', handles: [] })], stale: true }, { threads: Array.from({ length: 200 }, (_, i) => thr({ id: `t${i}` })) }, { threads: [null, 5, 'x', { lastAt: 'bad' }] }],
  'imessage.thread': [
    { thread: thr(), messages: [] },
    { thread: thr({ isGroup: true, handles: ['a', 'b', 'c'] }), messages: Array.from({ length: 40 }, (_, i) => msg(i, i === 3 ? { text: long, attachments: 2 } : i === 5 ? { text: '<img src=x onerror=alert(1)>' + rtl } : {})), stale: true },
    { thread: thr({ title: evil }), messages: [msg(1, { text: rtl, sender: evil }), null, 7, { at: 'bad', text: 5 }] },
  ],
  'core.choice': [{ title: 'Pick', options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }] }, { title: long, options: [] }, { title: evil, body: rtl, options: [{ id: 'x', label: evil }] }],
  'core.plan': [{ title: 'P', summary: 's', steps: ['a', 'b'] }, { title: long, summary: long, steps: Array.from({ length: 30 }, () => long), files: [evil], risks: [rtl], assumptions: [], path: 'plans/x.md' }, {}],
  'core.questions': [{ title: 'Q', questions: [{ id: 'q1', header: 'H', question: 'Which?', options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }], multi: false }] }, { title: evil, questions: [{ id: 'q', question: long, options: [], multi: true }] }, {}],
  'core.confirm': [{ title: 'Go?', label: 'Do it' }, { title: rtl, label: evil }],
  'core.connect': [{ pluginId: 'google', name: 'Google', hint: 'Sign in.' }, { pluginId: 'x', name: long, hint: long, enable: true }, { pluginId: evil, name: evil + rtl, connected: true }],
  'core.notice': [{ title: 'Heads up', summary: 'Something happened', actions: [{ id: 'a', label: 'Open', style: 'primary' }] }, { title: evil + rtl, summary: long, actions: Array.from({ length: 10 }, (_, i) => ({ id: `a${i}`, label: i ? long : evil })) }],
  'google.email': [email(), email({ subject: long, snippet: long, from: { email: long } }), email({ subject: evil, snippet: rtl, url: 'javascript:alert(1)' }), email({ snippet: '' })],
  'google.thread': [{ threadId: 't', subject: 'S', count: 3, messages: [{ id: 'm', from: { email: 'a@b.c' }, date: 1, snippet: 'hey' }] }, { threadId: 't', subject: evil, count: 0, messages: [] }],
  'google.draft': [{ draftId: 'd', to: ['a@b.c'], subject: 'S', body: 'hello' }, { draftId: 'd', to: [long], subject: evil, body: long }],
  'google.event': [
    { id: 'e', calendarId: 'primary', title: 'Standup', start: '2026-10-21T09:00:00Z', end: '2026-10-21T09:30:00Z', allDay: false, attendees: [], myResponse: 'needsAction', organizerIsMe: false, url: 'https://calendar.google.com/x' },
    { id: 'e', calendarId: 'primary', title: evil + rtl, start: '2026-10-21', end: '2026-10-22', allDay: true, location: long, attendees: Array.from({ length: 10 }, (_, i) => ({ email: `p${i}@x.co`, status: 'accepted' })), organizerIsMe: true },
  ],
  'google.agenda': [{ date: '2026-10-21', events: [] }, { date: '2026-10-21', events: Array.from({ length: 30 }, (_, i) => ({ id: `e${i}`, title: i ? long : evil, start: '2026-10-21T09:00:00Z', end: '2026-10-21T10:00:00Z', allDay: false, url: 'https://calendar.google.com/x' })) }],
  'google.tasks': [{ listId: 'l', title: 'Tasks', tasks: [] }, { listId: 'l', title: 'Tasks', tasks: Array.from({ length: 30 }, (_, i) => ({ id: `t${i}`, title: i % 2 ? long : evil + rtl, due: '2026-10-21', done: i % 3 === 0 })) }],
}

test('every renderer handles no data, an empty list, the maximum list, long strings and RTL/emoji', () => {
  for (const type of Object.keys(all)) {
    assert.ok(fixtures[type], `fixtures for ${type}`)
    for (const f of [undefined, null, {}, ...fixtures[type]!]) assert.doesNotThrow(() => html(type, f), `${type} ${JSON.stringify(f)?.slice(0, 40)}`)
  }
})

test('hostile strings render as text: no raw tags, no links, no javascript: urls', () => {
  for (const [type, fs] of Object.entries(fixtures)) {
    for (const f of fs) {
      const out = html(type, f)
      assert.ok(!out.includes('<script'), type)
      assert.ok(!/<a[\s>]/.test(out), `${type} has a link`)
      assert.ok(!/href=|javascript:/i.test(out), `${type} has href/javascript:`)
    }
  }
  assert.match(html('google.email', email({ subject: evil })), /&lt;script&gt;/)
})

test('actions: email has Reply/Archive/Open; done and failed states hide them', () => {
  const out = html('google.email', email())
  assert.match(out, /Reply/); assert.match(out, /Archive/); assert.match(out, /Open/)
  for (const st of ['done', 'failed'] as const) assert.doesNotMatch(html('google.email', email(), st), /<button/)
  assert.doesNotMatch(html('google.email', email({ url: 'javascript:alert(1)' })), /Open/)
})

test('event: RSVP only for invitees who are not the organizer', () => {
  const [mine, org] = fixtures['google.event']! as any[]
  assert.match(html('google.event', mine), /Maybe/)
  assert.doesNotMatch(html('google.event', org), /Maybe/)
})

test('tasks render checkboxes and a done row is struck through', () => {
  const out = html('google.tasks', { listId: 'l', title: 'T', tasks: [{ id: '1', title: 'a', done: true }, { id: '2', title: 'b', done: false }] })
  assert.equal(out.match(/type="checkbox"/g)?.length, 2)
  assert.match(out, /wg-task done/)
})

test('confirm needs two activations and resets after 4 s', () => {
  const a = confirmStep({}, 1000)
  assert.equal(a.fire, false)
  assert.equal(confirmStep(a.state, 1000 + CONFIRM_MS - 1).fire, true)
  const late = confirmStep(a.state, 1000 + CONFIRM_MS)
  assert.equal(late.fire, false)
  assert.deepEqual(confirmStep(confirmStep(a.state, 1500).state, 1600).fire, false) // fired once, a third click re-arms
})

test('busy guard ignores a second activation while an action is running', async () => {
  let n = 0
  const states: boolean[] = []
  const go = createActor(async () => { n++; await new Promise((r) => setTimeout(r, 20)) }, { busy: (b) => states.push(b), error: () => {} })
  const [a, b] = await Promise.all([go('x'), go('x')])
  assert.deepEqual([n, a, b], [1, true, false])
  assert.deepEqual(states, [true, false])
  const errs: (string | null)[] = []
  const bad = createActor(async () => { throw new Error('nope') }, { busy: () => {}, error: (e) => errs.push(e) })
  assert.equal(await bad('x'), false)
  assert.deepEqual(errs, [null, 'nope'])
})

const entry = (type: string, state: 'active' | 'done' | 'failed', note?: string, createdAt = Date.now()) => ({ entryId: 'e1', createdAt, body: { type, data: email(), fallback: 'Email from Sam\nmore', state, note } })
const frame = (e: ReturnType<typeof entry>, now?: number, renderers: typeof all = all) => renderToStaticMarkup(createElement(WidgetFrame, { entry: e, renderers, post: async () => {}, now }))

test('frame: unknown type renders the fallback as plain text; known types get a labelled group', () => {
  const out = frame(entry('other.thing', 'active'))
  assert.match(out, /Email from Sam/)
  assert.match(out, /role="group"/)
  assert.doesNotMatch(out, /<button/)
  assert.match(frame(entry('google.email', 'active')), /aria-label="Email from Sam"/)
  assert.doesNotMatch(frame(entry('toString', 'active')), /Reply/)
})

test('frame: done shows the note and no actions; failed shows the note as an alert; old cards say as of', () => {
  const done = frame(entry('google.email', 'done', 'Archived'))
  assert.match(done, /Archived/); assert.doesNotMatch(done, /<button/)
  const failed = frame(entry('google.email', 'failed', 'Boom'))
  assert.match(failed, /role="alert"[^>]*>Boom/)
  const now = Date.now()
  assert.match(frame(entry('google.email', 'active', undefined, now - 25 * 3600_000), now), /as of/)
  assert.doesNotMatch(frame(entry('google.email', 'active', undefined, now - 3600_000), now), /as of/)
})

test('widget links: only https on the four Google web apps', () => {
  for (const ok of ['https://mail.google.com/mail/u/0/#all/x', 'https://calendar.google.com/calendar/event?eid=1', 'https://docs.google.com/d/1', 'https://drive.google.com/f']) assert.equal(isWidgetUrl(ok), true, ok)
  for (const bad of ['http://mail.google.com/', 'javascript:alert(1)', 'https://evil.com/', 'https://mail.google.com.evil.com/', 'https://u:p@mail.google.com/', 'file:///etc/passwd', 'mailto:a@b.c', '', 42, undefined]) assert.equal(isWidgetUrl(bad), false, String(bad))
})

test('widgets use theme tokens only: no hard-coded hex colours', () => {
  const root = path.join(import.meta.dirname, '../renderer/src/widgets')
  const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]))
  const files = walk(root)
  assert.ok(files.length >= 5)
  for (const f of files) assert.doesNotMatch(fs.readFileSync(f, 'utf8'), /#[0-9a-fA-F]{3,8}\b/, f)
})

test('registry glob loads every plugins/<id>/widgets file, tsx included (core renders JSX)', () => {
  const R = path.join(import.meta.dirname, '../renderer/src')
  const glob = /import\.meta\.glob<[^>]*>\('\.\.\/plugins\/\*\/widgets\.\{([^}]*)\}'/.exec(fs.readFileSync(path.join(R, 'widgets/registry.ts'), 'utf8'))
  assert.ok(glob, 'registry uses a ../plugins/*/widgets.{...} glob')
  const exts = glob![1]!.split(',')
  assert.ok(!fs.existsSync(path.join(R, 'widgets/core')), 'old widgets/<id>/index shims are gone')
  for (const d of fs.readdirSync(path.join(R, 'plugins'), { withFileTypes: true }).filter((e) => e.isDirectory())) {
    const w = fs.readdirSync(path.join(R, 'plugins', d.name)).filter((f) => /^widgets\./.test(f))
    assert.ok(w.length <= 1, d.name)
    if (w[0]) assert.ok(exts.includes(w[0].split('.')[1]!), `${d.name}/${w[0]} is picked up by the glob`)
  }
})

test('tasks rows opt out of the global stacked-label rule (check class)', () => {
  const src = fs.readFileSync(path.join(import.meta.dirname, '../renderer/src/plugins/google/cal.tsx'), 'utf8')
  assert.match(src, /className=\{`check wg-task/)
})

// ---- calendar grid and the editable event preview ----
import { reviews } from '../renderer/src/plugins/google/widgets'
const NY = 'America/New_York'
const ge = (id: string, title: string, start: string, end: string, o: object = {}) => ({ id, title, start, end, allDay: false, ...o })
const day = [ge('a', 'Standup', '2026-10-21T10:00:00-04:00', '2026-10-21T10:30:00-04:00', { color: '#fa573c', calendar: 'Work' }), ge('b', 'Holiday', '2026-10-21', '2026-10-22', { allDay: true })]
import { EventEditor } from '../renderer/src/plugins/google/review'
import { eventLine, shortList } from '../renderer/src/plugins/google/calgrid'
const review = (mode = 'create', pending = true) => renderToStaticMarkup(createElement(EventEditor, {
  pending, onEdits() {},
  data: { mode, tz: NY, date: '2026-10-21', proposed: { title: 'Sync', start: '2026-10-21T10:15:00-04:00', end: '2026-10-21T11:00:00-04:00', allDay: false, attendees: ['a@b.co'], calendarId: 'primary', meet: false }, events: day, calendars: [{ id: 'primary', name: 'Me' }, { id: 'w', name: 'Work' }], locked: {} },
}))

test('agenda: day grid has an all-day strip, labelled events with times, a free-time band and the Day/Week toggle', () => {
  const out = html('google.agenda', { date: '2026-10-21', tz: NY, events: day })
  assert.match(out, /aria-label="Standup, 10 AM to 10:30 AM, Wednesday, Oct 21, Work calendar"/)
  assert.match(out, /cg-allday/); assert.match(out, /Holiday/); assert.match(out, /cg-free/)
  assert.match(out, /aria-checked="true"[^>]*>Day</); assert.match(out, />Week</); assert.match(out, /Show 24 h/)
  assert.match(out, /data-slot="account"/)
  assert.match(out, /--c:#fa573c/)
})
test('agenda: a week card gets seven columns and day buttons', () => {
  const days = ['2026-10-19', '2026-10-20', '2026-10-21', '2026-10-22', '2026-10-23', '2026-10-24', '2026-10-25']
  const out = html('google.agenda', { date: '2026-10-19', tz: NY, view: 'week', days, events: day })
  assert.equal(out.match(/class="cg-col"/g)?.length, 7)
  assert.equal(out.match(/class="cg-day"/g)?.length, 7)
  assert.match(out, /aria-checked="true"[^>]*>Week</)
})
test('agenda: bad zone, bad dates and no events never throw', () => {
  for (const d of [{ date: 'x', events: [] }, { date: '2026-10-21', tz: 'Mars/Base', events: [ge('z', 'x', 'nope', 'nope')] }]) assert.doesNotThrow(() => html('google.agenda', d))
})
test('event card with a grid highlights itself among the day', () => {
  const out = html('google.event', { id: 'a', calendarId: 'primary', title: 'Standup', start: '2026-10-21T10:00:00-04:00', end: '2026-10-21T10:30:00-04:00', allDay: false, attendees: [], organizerIsMe: true, grid: { date: '2026-10-21', tz: NY, events: day } })
  assert.match(out, /cg-ev hi/)
})
test('review: proposed event is dashed and badged New, the overlap is named, the editor offers selects and a Meet toggle', () => {
  const out = review()
  assert.match(out, /cg-ev new bad/); assert.match(out, />New</)
  assert.match(out, /Overlaps Standup 10 AM – 10:30 AM/)
  assert.match(out, /role="combobox"[^>]*aria-label="Calendar"/); assert.match(out, /role="combobox"[^>]*aria-label="Length"/); assert.match(out, /Google Meet link/); assert.match(out, /aria-label="Remove a@b.co"/)
  assert.match(out, /movable event/)
  assert.match(out, /value="2026-10-21T10:15"/)
})
test('review: default is a compact summary with an Edit button; resolved has none', () => {
  const lite = renderToStaticMarkup(createElement(reviews['google.eventReview']!, { pending: true, onEdits() {}, data: { mode: 'create', tz: NY, proposed: { title: 'Sync', start: '2026-10-21T10:15:00-04:00', end: '2026-10-21T11:00:00-04:00', allDay: false, attendees: ['a@b.co'], calendarId: 'primary' } } }))
  assert.match(lite, /Sync/); assert.match(lite, /Wed Oct 21 · 10:15–11 AM/); assert.match(lite, />Edit</); assert.doesNotMatch(lite, /<input|<select/)
})
test('eventLine and shortList', () => {
  assert.equal(eventLine('2026-10-28T15:00', '2026-10-28T16:00', false), 'Wed Oct 28 · 3–4 PM')
  assert.equal(eventLine('2026-10-28T11:30', '2026-10-28T13:00', false), 'Wed Oct 28 · 11:30 AM–1 PM')
  assert.equal(eventLine('2026-10-28', '2026-10-29', true), 'Wed Oct 28 · All day')
  assert.equal(shortList(['a', 'b', 'c', 'd', 'e']), 'a, b +3')
})
test('review: not pending means read only (no drag, no remove buttons, inputs disabled)', () => {
  const out = review('create', false)
  assert.doesNotMatch(out, /movable event/); assert.doesNotMatch(out, /Remove a@b.co/); assert.match(out, /disabled/)
})
test('review: hostile title is text', () => {
  const out = renderToStaticMarkup(createElement(EventEditor, { pending: true, onEdits() {}, data: { mode: 'create', tz: NY, date: '2026-10-21', proposed: { title: evil, start: '2026-10-21T10:00:00-04:00', end: '2026-10-21T11:00:00-04:00', allDay: false, attendees: [], calendarId: 'primary', meet: false }, events: [ge('x', evil, '2026-10-21T10:00:00-04:00', '2026-10-21T11:00:00-04:00')] } }))
  assert.ok(!out.includes('<script'))
  assert.doesNotThrow(() => renderToStaticMarkup(createElement(reviews['google.eventReview']!, { pending: true, onEdits() {}, data: {} })))
})

test('imessage thread: bubbles, group sender, attachment chip, 600-char cut, collapse to last 5, stale line', () => {
  const group = { thread: thr({ isGroup: true, title: 'Crew', handles: ['a', 'b', 'c'] }), messages: Array.from({ length: 8 }, (_, i) => msg(i, i === 7 ? { text: long, attachments: 1, fromMe: false, sender: 'Ann' } : {})) }
  const out = html('imessage.thread', group)
  assert.match(out, /Crew/); assert.match(out, /3 people/); assert.match(out, /last text/)
  assert.match(out, /Open thread/); assert.match(out, /m3/); assert.doesNotMatch(out, />m2</)
  assert.match(out, /wg-bubble me/); assert.match(out, /wg-bubble them/)
  assert.match(out, /wg-sender[^>]*>Ann/); assert.match(out, /\[attachment\]/)
  assert.match(out, /Show more/); assert.ok(!out.includes('x'.repeat(601)))
  assert.doesNotMatch(out, /may be a few seconds behind/); assert.match(html('imessage.thread', { ...group, stale: true }), /may be a few seconds behind/)
  const one = html('imessage.thread', { thread: thr(), messages: [msg(1), msg(2)] })
  assert.doesNotMatch(one, /Open thread/); assert.doesNotMatch(one, /wg-sender/)
})

test('imessage threads: one row per thread with snippet and unread dot', () => {
  const out = html('imessage.threads', { threads: [thr(), thr({ id: 'c2', title: 'Ann', unread: 0 })] })
  assert.match(out, /Sam/); assert.match(out, /see you at 5/); assert.equal(out.match(/unread-dot/g)?.length, 1)
})

// Session status and settled questions are one muted line, not a card; the note is not drawn twice.
const rowEntry = (type: string, data: unknown, state: 'active' | 'done', note?: string) => ({ entryId: 'e1', createdAt: Date.now(), body: { type, data, fallback: 'x', state, note } })
const GO = [{ id: 'go', label: 'Open', style: 'primary' }]
test('a notice with a row tone and a button is one details line (icon, title, summary), the rest behind a click', () => {
  const out = frame(rowEntry('core.notice', { id: 'code:s1', title: 'Failed: hi', summary: 'boathouse. Stalled: No activity for 5 min', row: 'bad', actions: GO }, 'active') as never)
  assert.match(out, /<details class="wg-srow bad"/)
  assert.match(out, /Failed: hi/)
  assert.match(out, /Stalled: No activity for 5 min/)
  assert.doesNotMatch(out, /wg-card/)
})
test('a notice without buttons draws nothing (old status rows and item lists); with buttons it stays a card', () => {
  assert.equal(frame(rowEntry('core.notice', { id: 'code:s1', title: 'Failed: hi', summary: 's', row: 'bad' }, 'active') as never), '')
  assert.equal(frame(rowEntry('core.notice', { id: 'h', title: '2 things need a look', items: [{ text: 'Calendar is off' }] }, 'done') as never), '')
  assert.match(frame(rowEntry('core.notice', { id: 'x', title: 'Hello', summary: 's', actions: GO }, 'active') as never), /wg-card/)
})
test('a settled row carries its note inline and the frame adds no second foot', () => {
  const out = frame(rowEntry('core.notice', { id: 'code:s1', title: 'Ready for review: t', summary: 'a', row: 'ok', actions: GO }, 'done', 'Resumed') as never)
  assert.match(out, /a · Resumed/)
  assert.doesNotMatch(out, /wg-foot/)
})
const Q = { title: 'Claude Code: Skip floors', questions: [{ id: 'q', header: 'Skip floors', question: 'Should the last three checks also go?', options: [], multi: false }] }
test('an answered question collapses to "Asked: <header> → <answer>" with the question behind a click; an unanswered one stays a card', () => {
  const done = frame(rowEntry('core.questions', Q, 'done', 'Keep those 3 (Recommended)') as never)
  assert.match(done, /<details class="wg-srow"><summary><span class="wg-srow-sum">Asked: Skip floors → Keep those 3 \(Recommended\)/)
  assert.match(done, /Should the last three checks also go\?/)
  assert.doesNotMatch(done, /wg-foot/)
  assert.doesNotMatch(frame(rowEntry('core.questions', Q, 'active') as never), /<details/)
})
