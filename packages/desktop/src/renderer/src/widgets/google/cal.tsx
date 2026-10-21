import type { FC } from 'react'
import { ActionButton, Actions, Avatar, Card, Chip, dayLabel, Meta, OpenButton, Row, timeRange, openUrl, type WidgetProps } from '../kit'

import { CardAccount as Acct } from './accounts'
const MORE = 3
const status = (s?: string) => ({ accepted: 'Going', declined: 'Declined', tentative: 'Maybe' } as Record<string, string>)[s ?? ''] ?? 'No reply'

const Event: FC<WidgetProps> = ({ data: d, state, act }) => {
  const att: any[] = Array.isArray(d?.attendees) ? d.attendees : []
  const canRsvp = state === 'active' && d?.myResponse !== undefined && !d?.organizerIsMe
  return (
    <Card>
      <Row><Meta>{timeRange(String(d?.start ?? ''), String(d?.end ?? ''), !!d?.allDay)}</Meta>{d?.myResponse !== undefined && <Chip>{status(d.myResponse)}</Chip>}</Row>
      <Row><strong className="wg-title truncate">{String(d?.title ?? '')}</strong></Row>
      {d?.location ? <Row><Meta>{String(d.location)}</Meta></Row> : null}
      {att.length > 0 && (
        <Row className="wg-people">
          {att.slice(0, MORE).map((a) => <span key={String(a.email)} title={String(a.name ?? a.email)}><Avatar name={String(a.name ?? a.email)} /></span>)}
          {att.length > MORE && <Meta>+{att.length - MORE}</Meta>}
        </Row>
      )}
      <Acct d={d} />
      {state === 'active' && (
        <Actions>
          {canRsvp && (['yes', 'maybe', 'no'] as const).map((r) => <ActionButton key={r} confirm label={r === 'yes' ? 'Yes' : r === 'no' ? 'No' : 'Maybe'} onClick={() => void act('rsvp', { response: r })} />)}
          <OpenButton url={d?.url} />
        </Actions>
      )}
    </Card>
  )
}

const Agenda: FC<WidgetProps> = ({ data: d }) => {
  const evs: any[] = Array.isArray(d?.events) ? d.events : []
  return (
    <Card>
      <Row><strong className="wg-title">{dayLabel(String(d?.date ?? ''))}</strong></Row>
      <Acct d={d} />
      {evs.length === 0 && <Row><Meta>Nothing scheduled</Meta></Row>}
      {evs.map((e) => (
        <button key={String(e.id)} type="button" className="wg-line" disabled={!e.url} onClick={() => openUrl(e.url)}>
          <span className="wg-time tnum">{timeRange(String(e.start), String(e.end), !!e.allDay)}</span>
          <span className="truncate">{String(e.title ?? '')}{e.location ? ` · ${String(e.location)}` : ''}</span>
        </button>
      ))}
    </Card>
  )
}

const Tasks: FC<WidgetProps> = ({ data: d, state, act }) => {
  const tasks: any[] = Array.isArray(d?.tasks) ? d.tasks : []
  return (
    <Card>
      <Row><strong className="wg-title">{String(d?.title ?? 'Tasks')}</strong></Row>
      <Acct d={d} />
      {tasks.length === 0 && <Row><Meta>No tasks</Meta></Row>}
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
