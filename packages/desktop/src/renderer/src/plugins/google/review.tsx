import { useEffect, useMemo, useRef, useState, type FC, type KeyboardEvent } from 'react'
import { Chip, Meta, Row, type ReviewProps } from '../../widgets/kit'
import { clockLabel, conflicts, dayEvents, DAY_MIN, eventLine, instantOf, localOf, shortList, STEP, toLocal, wall, type GEvent } from './calgrid'
import { AccountChip } from './accounts'
import { ComposeReview } from './composeReview'
import { CalGrid, type Proposed } from './calview'
import { zoneOf } from './cal'
import { Button, Checkbox, Select } from '../../ui'
import { t } from '../../../../shared/i18n'

const DURATIONS = [15, 30, 45, 60, 90, 120, 180, 240, 480]
const durLabel = (m: number) => (m < 60 ? `${m} min` : `${m / 60 === Math.floor(m / 60) ? m / 60 : (m / 60).toFixed(1)} h`)
const EMAIL = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/
const MS = 60_000

/** An RFC 3339 time (or a plain date) as `YYYY-MM-DDTHH:mm` in the owner's zone. */
const local = (iso: string, tz: string): string => {
  const ms = Date.parse(iso)
  if (Number.isNaN(ms)) return iso.slice(0, 16)
  const w = wall(ms, tz)
  return toLocal(w.date, w.min)
}
const minutesOf = (l: string): number => Number(l.slice(11, 13)) * 60 + Number(l.slice(14, 16))
/** Real minutes between two local strings in the owner's zone (a spring-forward day has an hour less). */
const diff = (a: string, b: string, tz: string): number => Math.round((instantOf(b, tz) - instantOf(a, tz)) / MS)
const shift = (l: string, min: number, tz: string): string => localOf(instantOf(l, tz) + min * MS, tz)

/** The full editor: fields, schedule grid, attendees. */
export const EventEditor: FC<ReviewProps> = ({ data: d, pending, onEdits }) => {
  const p = d?.proposed
  const tz = zoneOf(d?.tz)
  const init = useMemo(() => {
    const allDay = !!p?.allDay
    return {
      title: String(p?.title ?? ''), allDay, location: String(p?.location ?? ''), attendees: (Array.isArray(p?.attendees) ? p.attendees : []).map(String) as string[],
      calendarId: String(p?.calendarId ?? 'primary'), meet: !!p?.meet,
      start: allDay ? String(p?.start ?? '').slice(0, 10) : local(String(p?.start ?? ''), tz), end: allDay ? String(p?.end ?? '').slice(0, 10) : local(String(p?.end ?? ''), tz),
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const [f, setF] = useState(init)
  const [typed, setTyped] = useState('')
  const [attErr, setAttErr] = useState(false)
  const set = (patch: Partial<typeof init>) => setF((x) => ({ ...x, ...patch }))
  const cals: { id: string; name: string }[] = Array.isArray(d?.calendars) ? d.calendars : []
  const locked = (d?.locked ?? {}) as { calendar?: boolean; meet?: boolean }
  const editable = pending && !!p

  // tell the approval card what changed
  const sent = useRef('')
  useEffect(() => {
    const e: Record<string, unknown> = {}
    if (f.title !== init.title) e.title = f.title
    if (f.start !== init.start) e.start = f.start
    if (f.end !== init.end) e.end = f.end
    if (f.location !== init.location) e.location = f.location
    if (JSON.stringify(f.attendees) !== JSON.stringify(init.attendees)) e.attendees = f.attendees
    if (f.calendarId !== init.calendarId) e.calendarId = f.calendarId
    if (f.meet !== init.meet) e.meet = f.meet
    const j = JSON.stringify(e)
    if (j !== sent.current) { sent.current = j; onEdits(e) }
  }, [f, init, onEdits])

  if (!p) return null
  const date = f.start.slice(0, 10)
  const startMin = f.allDay ? 0 : minutesOf(f.start)
  const sameDay = f.end.slice(0, 10) === date
  const endMin = f.allDay ? DAY_MIN : sameDay ? minutesOf(f.end) : DAY_MIN
  const events: GEvent[] = Array.isArray(d?.events) ? d.events : []
  const hits = f.allDay ? [] : conflicts({ id: p.id, startMin, endMin }, dayEvents(events, date, tz).timed)
  const dur = f.allDay ? 0 : diff(f.start, f.end, tz)
  const durOpts = DURATIONS.includes(dur) ? DURATIONS : [...DURATIONS, dur].filter((x) => x > 0).sort((a, b) => a - b)
  const proposed: Proposed = { id: p.id, title: f.title, date, startMin, endMin: Math.max(endMin, startMin + STEP), allDay: f.allDay }
  const bad = !f.allDay && dur <= 0

  const move = (m: { date: string; startMin: number; endMin: number }) => set({ start: toLocal(m.date, m.startMin), end: toLocal(m.date, m.endMin) })
  const addAtt = (raw: string) => {
    const parts = raw.split(/[\s,;]+/).filter(Boolean)
    const ok = parts.filter((x) => EMAIL.test(x) && !f.attendees.includes(x))
    setAttErr(parts.some((x) => !EMAIL.test(x)))
    if (ok.length) set({ attendees: [...f.attendees, ...ok].slice(0, 20) })
    if (parts.every((x) => EMAIL.test(x))) setTyped('')
  }
  const attKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); e.stopPropagation(); addAtt(typed) }
    else if (e.key === 'Backspace' && !typed && f.attendees.length) set({ attendees: f.attendees.slice(0, -1) })
  }

  return (
    <div className="cr" onKeyDown={(e) => { if (!(e.key === 'Enter' && (e.metaKey || e.ctrlKey))) e.stopPropagation() }}>
      <Row className="wg-head"><strong className="wg-title">{d.mode === 'update' ? t('Change event') : t('New event')}</strong><span className="wg-slot" data-slot="account"><AccountChip account={d?.account} /></span>{f.allDay && <Chip>{t('All day')}</Chip>}</Row>
      <label className="cr-f cr-wide"><span>{t('Title')}</span><input className="input" value={f.title} disabled={!editable} maxLength={300} onChange={(e) => set({ title: e.target.value })} /></label>
      <div className="cr-time">
        <label className="cr-f"><span>{t('Starts')}</span><input className="input" type={f.allDay ? 'date' : 'datetime-local'} step={STEP * 60} value={f.start} disabled={!editable}
          onChange={(e) => { if (!e.target.value) return; const k = f.allDay ? 0 : dur; set({ start: e.target.value, ...(f.allDay ? {} : { end: shift(e.target.value, k > 0 ? k : 60, tz) }) }) }} /></label>
        <label className="cr-f"><span>{t('Ends')}</span><input className="input" type={f.allDay ? 'date' : 'datetime-local'} step={STEP * 60} value={f.end} disabled={!editable} aria-invalid={bad}
          onChange={(e) => e.target.value && set({ end: e.target.value })} /></label>
        {!f.allDay && (
          <label className="cr-f"><span>{t('Length')}</span>
            <Select label={t('Length')} value={String(dur)} disabled={!editable} onChange={(v) => set({ end: shift(f.start, Number(v), tz) })} options={durOpts.map((m) => ({ value: String(m), label: DURATIONS.includes(m) ? durLabel(m) : `Custom (${durLabel(m)})` }))} />
          </label>
        )}
      </div>
      {bad && <div className="error-text" role="alert">{t('The end has to be after the start.')}</div>}
      <CalGrid tz={tz} days={[date]} events={events} proposed={proposed} onMove={editable && !f.allDay ? move : undefined} label={`Schedule for ${date} with the new event`} />
      <div className={`cr-conf${hits.length ? ' bad' : ''}`} role="status" aria-live="polite">
        {hits.length ? hits.map((h) => <div key={h.id}>{t('Overlaps {title} {v1} – {v2}', { title: h.title, v1: clockLabel(h.startMin), v2: clockLabel(h.endMin) })}</div>) : <Meta>{f.allDay ? t('All-day events do not block time.') : t('No conflicts.')}</Meta>}
      </div>
      <label className="cr-f cr-wide"><span>{t('Location')}</span><input className="input" value={f.location} disabled={!editable} maxLength={200} onChange={(e) => set({ location: e.target.value })} /></label>
      <div className="cr-f cr-wide">
        <span id="cr-att">{t('Attendees')} {f.attendees.length > 0 && <Meta>{t('(they get an invitation by email)')}</Meta>}</span>
        <div className="cr-chips" aria-labelledby="cr-att">
          {f.attendees.map((a) => (
            <span key={a} className="wg-chip cr-chip">{a}{editable && <button type="button" aria-label={`Remove ${a}`} onClick={() => set({ attendees: f.attendees.filter((x) => x !== a) })}>×</button>}</span>
          ))}
          {editable && <input className="cr-add" value={typed} placeholder={t('Add email')} aria-label={t('Add attendee email')} aria-invalid={attErr} autoComplete="off" spellCheck={false} onChange={(e) => setTyped(e.target.value)} onKeyDown={attKey} onBlur={() => typed && addAtt(typed)} />}
        </div>
        {attErr && <div className="error-text" role="alert">{t('That is not an email address.')}</div>}
      </div>
      <div className="cr-time">
        <label className="cr-f"><span>{t('Calendar')}</span>
          <Select label={t('Calendar')} value={f.calendarId} disabled={!editable || locked.calendar || cals.length < 2} onChange={(v) => set({ calendarId: v })} options={[...(cals.some((c) => c.id === f.calendarId) ? [] : [{ value: f.calendarId, label: f.calendarId === 'primary' ? 'Main calendar' : f.calendarId }]), ...cals.map((c) => ({ value: c.id, label: c.name }))]} />
        </label>
        <Checkbox disabled={!editable || locked.meet} className="cr-meet" checked={f.meet} onChange={(v) => set({ meet: v })} label={<><span>{t('Google Meet link')}</span></>} />
      </div>
    </div>
  )
}

/** Compact by default: title, one time line, one muted line. The full editor opens on Edit (and stays open). */
export const EventReview: FC<ReviewProps> = (props) => {
  const [editing, setEditing] = useState(false)
  const { data: d, pending } = props
  const p = d?.proposed
  if (editing) return <EventEditor {...props} />
  if (!p) return null
  const allDay = !!p.allDay
  const tz = zoneOf(d?.tz)
  const when = eventLine(allDay ? String(p.start).slice(0, 10) : local(String(p.start), tz), allDay ? String(p.end).slice(0, 10) : local(String(p.end), tz), allDay)
  const at = (Array.isArray(p.attendees) ? p.attendees : []).map(String)
  const more = [p.location ? String(p.location) : '', shortList(at)].filter(Boolean).join(' \u00b7 ')
  return (
    <div className="cr-lite">
      <Row className="wg-head"><strong className="wg-title">{String(p.title || '(no title)')}</strong><span className="wg-slot" data-slot="account"><AccountChip account={d?.account} /></span>{pending && <Button type="button" onClick={() => setEditing(true)} variant="ghost" size="sm">{t('Edit')}</Button>}</Row>
      <div className="cr-when">{when}</div>
      {more && <Meta>{more}</Meta>}
    </div>
  )
}

export const reviews: Record<string, FC<ReviewProps>> = { 'google.eventReview': EventReview, 'google.compose': ComposeReview }
