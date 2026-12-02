import type { CardAction, CardModel, CardSpec } from '@boathouse/protocol'

// Server-built CardModels for the Google widgets: the same title/chip/lines/rows/actions iOS WidgetCards.swift derives today, as pure functions of (data, state).
// Actions use the names and input shapes the widgets' `actions` accept; a non-active card carries none. Malformed data gives undefined (never throws).

const obj = (v: unknown): Record<string, unknown> | undefined => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined)
const s = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined)
const who = (v: unknown) => s(obj(v)?.name) ?? s(obj(v)?.email) ?? 'Unknown'
const open = (v: unknown): CardAction[] => { const u = s(v); return u && /^https?:\/\//.test(u) ? [{ label: 'Open', action: '', url: u }] : [] }
const isActive = (state?: string) => state === undefined || state === 'active'
const RSVP: Record<string, string> = { accepted: 'Going', declined: 'Declined', tentative: 'Maybe' }

const DAY: Intl.DateTimeFormatOptions = { weekday: 'short', month: 'short', day: 'numeric' }
const CLOCK: Intl.DateTimeFormatOptions = { hour: 'numeric', minute: '2-digit' }
/** "Mon, Jan 5 · 9:00 AM – 10:00 AM" / "Mon, Jan 5 · All day". Timed values show in `tz` (the card's own zone; the device zone is not known here). */
function when(start: string, end: string, allDay: boolean, tz = 'UTC'): string {
  const f = (d: Date, o: Intl.DateTimeFormatOptions, zone: string) => new Intl.DateTimeFormat('en-US', { ...o, timeZone: zone }).format(d)
  if (allDay || /^\d{4}-\d{2}-\d{2}$/.test(start)) {
    const d = new Date(`${start.slice(0, 10)}T12:00:00Z`)
    return Number.isNaN(+d) ? `${start} · All day` : `${f(d, DAY, 'UTC')} · All day`
  }
  const a = new Date(start)
  if (Number.isNaN(+a)) return start
  const z = (() => { try { f(a, DAY, tz); return tz } catch { return 'UTC' } })()
  const e = end ? new Date(end) : undefined
  if (!e || Number.isNaN(+e)) return `${f(a, DAY, z)} · ${f(a, CLOCK, z)}`
  return f(a, { year: 'numeric', month: '2-digit', day: '2-digit' }, z) === f(e, { year: 'numeric', month: '2-digit', day: '2-digit' }, z)
    ? `${f(a, DAY, z)} · ${f(a, CLOCK, z)} – ${f(e, CLOCK, z)}`
    : `${f(a, DAY, z)}, ${f(a, CLOCK, z)} – ${f(e, DAY, z)}, ${f(e, CLOCK, z)}`
}

const guard = (f: (d: Record<string, unknown>, state?: string) => CardModel | undefined): CardSpec => ({
  model(data, state) {
    try { const d = obj(data); return d ? f(d, state) : undefined } catch { return undefined }
  },
})
const arr = (v: unknown): unknown[] | undefined => (Array.isArray(v) ? v : undefined)
const tzOf = (d: Record<string, unknown>) => s(d.tz) ?? s(obj(d.grid)?.tz)

const mail = (thread: boolean) => guard((d, state) => {
  const m: CardModel = { title: s(d.subject) ?? '(No subject)', lines: [], rows: [], actions: [] }
  if (thread) {
    const msgs = arr(d.messages)
    if (!msgs) return undefined
    if (typeof d.count === 'number') m.chip = `${d.count} messages`
    m.rows = msgs.map((x, i) => ({ id: s(obj(x)?.id) ?? String(i), title: who(obj(x)?.from), detail: s(obj(x)?.snippet) }))
  } else {
    if (!obj(d.from)) return undefined
    if (d.unread === true) m.chip = 'Unread'
    m.lines = [`From ${who(d.from)}`, s(d.snippet)].filter((x): x is string => !!x)
  }
  if (isActive(state)) m.actions = [{ label: 'Reply', action: 'reply', textKey: 'body' }, { label: 'Archive', action: 'archive' }, ...open(d.url)]
  return m
})

export const googleCards: Record<string, CardSpec> = {
  'google.email': mail(false),
  'google.thread': mail(true),
  'google.draft': guard((d, state) => {
    const to = arr(d.to)
    if (!to) return undefined
    const toLine = to.filter((x): x is string => typeof x === 'string').join(', ')
    const active = isActive(state)
    return {
      title: s(d.subject) ?? 'Draft', ...(active ? { chip: 'Draft' } : {}),
      lines: [toLine ? `To ${toLine}` : undefined, s(d.body)?.slice(0, 600)].filter((x): x is string => !!x), rows: [],
      actions: active ? [{ label: 'Send', action: 'send', primary: true, confirm: true }, { label: 'Discard', action: 'discard' }] : [], // send is `confirm: true` in widgets.ts
    }
  }),
  'google.event': guard((d, state) => {
    const start = s(d.start)
    if (!start) return undefined
    const response = s(d.myResponse)
    const m: CardModel = { title: s(d.title) ?? 'Event', lines: [when(start, s(d.end) ?? '', d.allDay === true, tzOf(d)), s(d.location)].filter((x): x is string => !!x), rows: [], actions: [] }
    if (response) m.chip = RSVP[response] ?? 'No reply'
    if (isActive(state)) {
      if (response && d.organizerIsMe !== true) m.actions = [['yes', 'Yes'], ['maybe', 'Maybe'], ['no', 'No']].map(([r, label]) => ({ label: label!, action: 'rsvp', input: { response: r }, primary: r === 'yes', confirm: true })) // rsvp is `confirm: true`
      m.actions.push(...open(d.url))
    }
    return m
  }),
  'google.agenda': guard((d) => {
    const evs = arr(d.events)
    if (!evs) return undefined
    const date = s(d.date)
    return {
      title: date ? when(date.slice(0, 10), '', true).replace(' · All day', '') : 'Agenda',
      lines: evs.length ? [] : ['Nothing scheduled'],
      rows: evs.map((e, i) => { const x = obj(e); const st = s(x?.start); return { id: s(x?.id) ?? String(i), title: s(x?.title) ?? '(No title)', detail: st ? when(st, s(x?.end) ?? '', x?.allDay === true, tzOf(d)) : undefined } }),
      actions: [], // the card's `week` action is a view switch iOS never offered
    }
  }),
  'google.tasks': guard((d, state) => {
    const tasks = arr(d.tasks)
    if (!tasks) return undefined
    const active = isActive(state)
    return {
      title: s(d.title) ?? 'Tasks', lines: tasks.length ? [] : ['No tasks'], actions: [],
      rows: tasks.map((k, i) => {
        const x = obj(k); const id = s(x?.id) ?? String(i); const done = x?.done === true
        return { id, title: s(x?.title) ?? '', detail: s(x?.due), done, ...(active && s(x?.id) ? { toggle: { label: done ? 'Mark not done' : 'Mark done', action: 'toggle', input: { taskId: id, done: !done } } } : {}) }
      }),
    }
  }),
}
