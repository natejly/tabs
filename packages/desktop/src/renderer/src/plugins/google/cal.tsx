import { useState, type FC } from 'react'
import { CalGrid, Seg } from './calview'
import { wall, type GEvent } from './calgrid'
import { ActionButton, Actions, Avatar, Card, Chip, dayLabel, Meta, OpenButton, Row, timeRange, openUrl, type WidgetProps } from '../../widgets/kit'

import { AccountChip, CardAccount as Acct } from './accounts'
import { t } from '../../../../shared/i18n'
import { localZone } from '../../lib/timeFormat'
const MORE = 3
const status = (s?: string) => ({ accepted: 'Going', declined: 'Declined', tentative: 'Maybe' } as Record<string, string>)[s ?? ''] ?? 'No reply'

const Event: FC<WidgetProps> = ({ data: d, state, act }) => {
  const att: any[] = Array.isArray(d?.attendees) ? d.attendees : []
  const canRsvp = state === 'active' && d?.myResponse !== undefined && !d?.organizerIsMe
  return (
    <Card>
      <Row className="wg-head"><Meta>{timeRange(String(d?.start ?? ''), String(d?.end ?? ''), !!d?.allDay)}</Meta><span className="wg-slot" data-slot="account"><AccountChip account={d?.account} /></span>{d?.myResponse !== undefined && <Chip>{status(d.myResponse)}</Chip>}</Row>
      <Row><strong className="wg-title truncate">{String(d?.title ?? '')}</strong></Row>
      {d?.location ? <Row><Meta>{String(d.location)}</Meta></Row> : null}
      {att.length > 0 && (
        <Row className="wg-people">
          {att.slice(0, MORE).map((a) => <span key={String(a.email)} title={String(a.name ?? a.email)}><Avatar name={String(a.name ?? a.email)} /></span>)}
          {att.length > MORE && <Meta>+{att.length - MORE}</Meta>}
        </Row>
      )}
      {d?.grid && DATE.test(String(d.grid.date)) && Array.isArray(d.grid.events) && <CalGrid tz={zoneOf(d.grid.tz)} days={[String(d.grid.date)]} events={d.grid.events} highlightId={String(d.id)} label={`Schedule for ${dayLabel(String(d.grid.date))}`} />}
      {state === 'active' && (
        <Actions>
          {canRsvp && (['yes', 'maybe', 'no'] as const).map((r) => <ActionButton key={r} confirm label={r === 'yes' ? t('Yes') : r === 'no' ? t('No') : t('Maybe')} onClick={() => void act('rsvp', { response: r })} />)}
          <OpenButton url={d?.url} />
        </Actions>
      )}
    </Card>
  )
}

const DATE = /^\d{4}-\d\d-\d\d$/
const sysTz = localZone
/** The owner's zone from the card, or the system zone when it is missing or not a real zone. */
export const zoneOf = (tz: unknown): string => {
  try { if (typeof tz === 'string' && tz) { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return tz } } catch { /* fall through */ } // nm-time-ok: a zone check
  return sysTz()
}
const rangeLabel = (days: string[]) => `${dayLabel(days[0]!).replace(/^\w+, /, '')} – ${dayLabel(days.at(-1)!).replace(/^\w+, /, '')}`

const Agenda: FC<WidgetProps> = ({ data: d, act }) => {
  const evs: GEvent[] = Array.isArray(d?.events) ? d.events : []
  const tz = zoneOf(d?.tz)
  const date = String(d?.date ?? '').slice(0, 10)
  const days: string[] = Array.isArray(d?.days) && d.days.length > 1 ? d.days.map(String).filter((x: string) => DATE.test(x)) : DATE.test(date) ? [date] : []
  const [want, setWant] = useState<'day' | 'week'>(d?.view === 'week' ? 'week' : 'day')
  const [focus, setFocus] = useState<string>()
  if (!days.length) return <Card><Row><Meta>{t('Nothing scheduled')}</Meta></Row></Card>
  const weekData = days.length > 1
  const week = want === 'week' && weekData
  const today = wall(Date.now(), tz).date
  const one = focus && days.includes(focus) ? focus : days.includes(today) ? today : days[0]!
  const shown = week ? days : [one]
  const pick = (v: 'day' | 'week') => { setWant(v); if (v === 'week' && !weekData) void act('week') }
  return (
    <Card>
      <Row className="wg-head">
        <strong className="wg-title">{week ? rangeLabel(days) : dayLabel(one)}</strong>
        <span className="wg-slot" data-slot="account"><AccountChip account={d?.account} /></span>
        <Seg label={t('View')} value={week ? 'week' : 'day'} onChange={pick} options={[{ id: 'day', label: t('Day') }, { id: 'week', label: t('Week') }]} />
      </Row>
      {evs.length === 0 && <Row><Meta>{t('Nothing scheduled')}</Meta></Row>}
      <CalGrid tz={tz} days={shown} events={evs} label={week ? `Week of ${rangeLabel(days)}` : `Schedule for ${dayLabel(one)}`} onPickDay={(x) => { setFocus(x); setWant('day') }} />
    </Card>
  )
}

const Tasks: FC<WidgetProps> = ({ data: d, state, act }) => {
  const tasks: any[] = Array.isArray(d?.tasks) ? d.tasks : []
  return (
    <Card>
      <Row><strong className="wg-title">{String(d?.title ?? 'Tasks')}</strong></Row>
      <Acct d={d} />
      {tasks.length === 0 && <Row><Meta>{t('No tasks')}</Meta></Row>}
      {tasks.map((k) => (
        <label key={String(k.id)} className={`check wg-task${k.done ? ' done' : ''}`}>
          <input type="checkbox" checked={!!k.done} disabled={state !== 'active'} onChange={() => void act('toggle', { taskId: k.id, done: !k.done })} />
          <span className="truncate">{String(k.title ?? '')}</span>
          {k.due ? <Chip>{String(k.due)}</Chip> : null}
        </label>
      ))}
    </Card>
  )
}

export const calRenderers: Record<string, FC<WidgetProps>> = { 'google.event': Event, 'google.agenda': Agenda, 'google.tasks': Tasks }
