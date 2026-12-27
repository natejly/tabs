import type { Agent, Presentation } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { lookupTimeout } from '../../present.js'
import type { ToolDef } from '../../tools/types.js'
import { g, type Account } from './client.js'
import { fmtRange, fmtWhen } from './fmt.js'

/** `a`: the Google account the call will use (the same one `pick` gives the tool). */
type P = (ctx: Ctx, input: Record<string, unknown>, o: { agent: Agent }, a: Account) => Promise<Presentation>
type Input = Record<string, unknown>
const GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me'
const CAL = 'https://www.googleapis.com/calendar/v3'
const TASKS = 'https://tasks.googleapis.com/tasks/v1'
const DRIVE = 'https://www.googleapis.com/drive/v3'
const enc = encodeURIComponent
const tz = (ctx: Ctx) => ctx.settings.timezone()
const opt = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v : undefined)
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!x.trim()) : [])
/** The first lines of a message body, enough for the card's inline preview. */
const bodyLines = (s: unknown) => String(s ?? '').split('\n').map((l) => l.trimEnd()).filter((l) => l.trim()).slice(0, 6).join('\n')
const firstLine = (s: unknown) => String(s ?? '').split('\n').map((l) => l.trim()).find(Boolean) ?? ''
const plural = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`
const field = (label: string, value: string | undefined) => (value ? [{ label, value }] : [])

/** Test hook: lookups give up after this many ms (the core also times the whole present out). */
export const lookup = { ms: 2500 }
const look = <T>(p: Promise<T>) => lookupTimeout(p, lookup.ms)

/** Nothing could be resolved: say how many things, and keep every requested id visible under "Details". */
const unloaded = (noun: string, ids: string[], action: string, why?: string): Presentation => ({
  title: `Details unavailable for ${plural(ids.length, noun)}?`,
  summary: `Requested: ${action}`,
  warning: "Couldn't confirm what this will change. Check the ids in Details before you approve.",
  fields: [{ label: 'Details', value: ids.join(', ') + (why ? ` (${why})` : '') }],
})

// ---- Gmail ----
type Msg = { id?: string; payload?: { headers?: { name: string; value: string }[] } }
const hdr = (m: Msg, n: string) => m.payload?.headers?.find((h) => h.name.toLowerCase() === n)?.value ?? ''

const gmailModify: P = async (ctx, i, _o, a) => {
  const ids = strs(i.ids).slice(0, 50)
  const add = strs(i.add), remove = strs(i.remove)
  const custom = [...add, ...remove].some((l) => !/^[A-Z_]+$/.test(l))
  const names = new Map<string, string>()
  if (custom) {
    try { for (const l of (await look(g(ctx, `${GMAIL}/labels`, {}, a.id))).labels ?? []) names.set(l.id, l.name) } catch { /* ids are shown instead */ }
  }
  const lab = (l: string[]) => l.map((x) => names.get(x) ?? x).join(', ')
  const acts: string[] = []
  if (i.archive) acts.push('archive')
  if (i.markRead) acts.push('mark as read')
  if (add.length) acts.push(`add label ${lab(add)}`)
  if (remove.length) acts.push(`remove label ${lab(remove)}`)
  const n = plural(ids.length, 'email')
  const title = acts.length !== 1 ? `Change ${n}?`
    : i.archive ? `Archive ${n}?`
    : i.markRead ? `Mark ${n} as read?`
    : add.length ? `Add label ${lab(add)} to ${n}?` : `Remove label ${lab(remove)} from ${n}?`
  const got = await Promise.allSettled(ids.map((id) => look(g(ctx, `${GMAIL}/messages/${enc(id)}`, { query: { format: 'metadata' } }, a.id)) as Promise<Msg>))
  const items: NonNullable<Presentation['items']> = []
  const bad: string[] = []
  got.forEach((r, k) => {
    if (r.status === 'fulfilled' && r.value.id === ids[k]) items.push({ icon: 'mail', primary: hdr(r.value, 'subject') || '(no subject)', secondary: hdr(r.value, 'from'), meta: fmtWhen(hdr(r.value, 'date'), tz(ctx)) })
    else bad.push(ids[k]!)
  })
  if (!items.length) return unloaded('email', ids, acts.join(', ') || 'change')
  return { title, ...(acts.length > 1 ? { summary: acts.join(', ') } : {}), items, ...(bad.length ? { fields: [{ label: 'Details', value: `Couldn't load: ${bad.join(', ')}` }] } : {}) }
}

const gmailSend = (verb: string): P => async (_ctx, i) => ({
  title: `${verb} to ${opt(i.to) ?? "(nobody)"}?`,
  fields: [...field('To', opt(i.to)), ...field('Subject', opt(i.subject)), ...field('Body', bodyLines(i.body)), ...field('Thread', opt(i.threadId))],
})

// ---- Calendar ----
type Ev = { id?: string; summary?: string; start?: { dateTime?: string; date?: string }; end?: { dateTime?: string; date?: string }; location?: string; attendees?: { email: string }[] }
const evUrl = (i: Input) => `${CAL}/calendars/${enc(opt(i.calendarId) ?? 'primary')}/events/${enc(String(i.id ?? ''))}`
const evRange = (ctx: Ctx, e: Ev) => fmtRange(e.start?.dateTime ?? e.start?.date, e.end?.dateTime ?? e.end?.date, tz(ctx))
const evItem = (ctx: Ctx, e: Ev) => ({ icon: 'calendar', primary: e.summary || '(no title)', secondary: evRange(ctx, e), ...(e.location ? { meta: e.location } : {}) })

async function event(ctx: Ctx, a: Account, i: Input, action: string): Promise<{ e: Ev } | { p: Presentation }> {
  const id = String(i.id ?? '')
  try {
    const e = (await look(g(ctx, evUrl(i), {}, a.id))) as Ev
    return e.id === id ? { e } : { p: unloaded('event', [id], action, `Google returned ${e.id ?? 'another event'}`) }
  } catch { return { p: unloaded('event', [id], action) } }
}

const calendarCreate: P = async (ctx, i) => {
  const at = strs(i.attendees)
  return {
    title: 'Create event?',
    ...(at.length ? { summary: 'Invitations will be emailed to the attendees.' } : {}),
    items: [evItem(ctx, { summary: opt(i.title), start: { dateTime: opt(i.start) }, end: { dateTime: opt(i.end) }, location: opt(i.location) })],
    fields: field('Attendees', at.join(', ')),
  }
}
const calendarUpdate: P = async (ctx, i, _o, a) => {
  const r = await event(ctx, a, i, 'update event')
  if ('p' in r) return r.p
  const range = opt(i.start) || opt(i.end) ? fmtRange(opt(i.start) ?? r.e.start?.dateTime ?? r.e.start?.date, opt(i.end) ?? r.e.end?.dateTime ?? r.e.end?.date, tz(ctx)) : undefined
  return {
    title: 'Update event?',
    items: [evItem(ctx, r.e)],
    fields: [...field('New title', opt(i.title)), ...field('New time', range), ...field('Attendees', Array.isArray(i.attendees) ? strs(i.attendees).join(', ') || '(none)' : undefined), ...field('New location', opt(i.location))],
  }
}
const calendarDelete: P = async (ctx, i, _o, a) => {
  const r = await event(ctx, a, i, 'delete event')
  if ('p' in r) return r.p
  return { title: 'Delete event?', items: [evItem(ctx, r.e)], fields: field('Attendees', r.e.attendees?.map((x) => x.email).join(', ')) }
}
const calendarRsvp: P = async (ctx, i, _o, a) => {
  const r = await event(ctx, a, i, `answer ${i.response}`)
  if ('p' in r) return r.p
  return { title: `Answer ${String(i.response)} to this invitation?`, summary: 'This emails the organizer.', items: [evItem(ctx, r.e)] }
}

// ---- Tasks ----
type Task = { id?: string; title?: string; notes?: string; due?: string }
const taskItem = (ctx: Ctx, t: Task) => ({ icon: 'task', primary: t.title || '(no title)', ...(firstLine(t.notes) ? { secondary: firstLine(t.notes) } : {}), ...(t.due ? { meta: `Due ${fmtWhen(t.due.slice(0, 10), tz(ctx))}` } : {}) })
const taskChanges = (i: Input) => [...field('New title', opt(i.title)), ...field('New notes', firstLine(i.notes)), ...field('New due date', opt(i.due)), ...field('Status', opt(i.status))]

const tasksCreate: P = async (ctx, i) => ({ title: 'Add task?', items: [taskItem(ctx, { title: opt(i.title), notes: opt(i.notes), due: opt(i.due) })] })
const taskById = (title: string, action: string, changes: boolean): P => async (ctx, i, _o, a) => {
  const id = String(i.id ?? '')
  try {
    const t = (await look(g(ctx, `${TASKS}/lists/${enc(opt(i.list) ?? '@default')}/tasks/${enc(id)}`, {}, a.id))) as Task
    if (t.id !== id) return unloaded('task', [id], action, `Google returned ${t.id ?? 'another task'}`)
    return { title, items: [taskItem(ctx, t)], ...(changes ? { fields: taskChanges(i) } : {}) }
  } catch { return unloaded('task', [id], action) }
}

// ---- Drive / Docs / Sheets: the file's name comes from Drive metadata ----
const fileById = (title: string, action: string, extra: (i: Input) => { label: string; value: string }[] = () => []): P => async (_ctx, i, _o, a) => {
  const id = String(i.id ?? '')
  try {
    const m = await look(g(_ctx, `${DRIVE}/files/${enc(id)}`, { query: { fields: 'id,name' } }, a.id))
    if (m.id !== id) return unloaded('file', [id], action, `Google returned ${m.id ?? 'another file'}`)
    return { title, items: [{ icon: 'file', primary: m.name || '(untitled)' }], fields: extra(i) }
  } catch { return unloaded('file', [id], action) }
}
const lines = (s: unknown, n = 3) => String(s ?? '').split('\n').filter((l) => l.trim()).slice(0, n).join('\n')

const docsCreate: P = async (_c, i) => ({ title: 'Create doc?', items: [{ icon: 'file', primary: opt(i.title) ?? '(untitled)' }], fields: field('Text', lines(i.text)) })
const sheetsCreate: P = async (_c, i) => ({ title: 'Create sheet?', items: [{ icon: 'file', primary: opt(i.title) ?? '(untitled)' }] })
const sheetsWrite = fileById('Write to sheet?', 'write to sheet', (i) => {
  const rows = Array.isArray(i.values) ? (i.values as unknown[]) : []
  const first = Array.isArray(rows[0]) ? (rows[0] as unknown[]).map(String).join(' | ') : ''
  return [...field('Range', opt(i.range)), { label: 'Rows', value: `${rows.length}${first ? `; first: ${first}` : ''}` }]
})

export const presenters: Record<string, P> = {
  gmail_modify: gmailModify,
  gmail_send: gmailSend('Send email'),
  gmail_draft: gmailSend('Save draft'),
  calendar_create: calendarCreate,
  calendar_update: calendarUpdate,
  calendar_delete: calendarDelete,
  calendar_rsvp: calendarRsvp,
  tasks_create: tasksCreate,
  tasks_update: taskById('Update task?', 'update task', true),
  tasks_complete: taskById('Mark task done?', 'complete task', false),
  drive_read: fileById('Read file?', 'read file'),
  docs_read: fileById('Read doc?', 'read doc'),
  sheets_read: fileById('Read sheet?', 'read sheet', (i) => field('Range', opt(i.range))),
  docs_create: docsCreate,
  docs_append: fileById('Add text to doc?', 'add text to doc', (i) => field('Text', lines(i.text))),
  sheets_create: sheetsCreate,
  sheets_write: sheetsWrite,
}
