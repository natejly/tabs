import { useState, type FC } from 'react'
import { formatRelative } from '../../lib/format'
import { ActionButton, Avatar, Card, Meta, Row, type WidgetProps } from '../../widgets/kit'
import { t, localeTag, t as tl } from '../../../../shared/i18n'
import { clock, dayText } from '../../lib/timeFormat'

const MAX_TEXT = 600
const COLLAPSED = 5
const arr = (v: unknown): any[] => (Array.isArray(v) ? v : [])
const str = (v: unknown): string => (typeof v === 'string' ? v : v == null || typeof v === 'object' ? '' : String(v))
const when = (v: unknown): Date | null => { const d = new Date(Number(v)); return typeof v === 'number' && !Number.isNaN(d.getTime()) ? d : null }
const dayOf = (d: Date) => dayText(d, { weekday: 'long', month: 'short', day: 'numeric' })

export const Threads: FC<WidgetProps> = ({ data: d }) => {
  const threads = arr(d?.threads).slice(0, 50)
  const now = Date.now()
  return (
    <Card>
      {threads.length === 0 && <Meta>{t('No conversations')}</Meta>}
      {threads.map((t, i) => {
        const title = str(t?.title) || str(t?.handles?.[0]) || 'Unknown'
        const at = when(t?.lastAt)
        const unread = Number(t?.unread) > 0
        return (
          <Row key={str(t?.id) || i}>
            <Avatar name={title} />
            <span className="grow wg-stack">
              <span className={unread ? 'wg-subject unread truncate' : 'wg-subject truncate'} dir="auto">{title}</span>
              <span className="wg-snippet one" dir="auto">{str(t?.last)}</span>
            </span>
            {at && <Meta>{formatRelative(at.getTime(), now)}</Meta>}
            {unread && <span className="unread-dot" role="img" aria-label={tl('Unread')} />}
          </Row>
        )
      })}
      {d?.stale === true && <Meta>{t('may be a few seconds behind')}</Meta>}
    </Card>
  )
}

function Bubble({ m, group }: { m: any; group: boolean }) {
  const [full, setFull] = useState(false)
  const text = str(m?.text)
  const cut = !full && text.length > MAX_TEXT
  const me = m?.fromMe === true
  const files = Number(m?.attachments) > 0
  return (
    <div className={`wg-bubble-row ${me ? 'me' : 'them'}`}>
      {group && !me && <span className="wg-sender truncate" dir="auto">{str(m?.sender) || t('Unknown')}</span>}
      <div className={`wg-bubble ${me ? 'me' : 'them'}`}>
        {text && <span className="wg-bubble-text" dir="auto">{cut ? `${text.slice(0, MAX_TEXT)}…` : text}</span>}
        {files && <span className="wg-attach">{t('[attachment]')}</span>}
        {cut && <button type="button" className="wg-link-btn" onClick={() => setFull(true)}>{t('Show more')}</button>}
      </div>
    </div>
  )
}

export const Thread: FC<WidgetProps> = ({ data: d }) => {
  const [open, setOpen] = useState(false)
  const t = d?.thread
  const all = arr(d?.messages)
  const shown = open ? all : all.slice(-COLLAPSED)
  const title = str(t?.title) || str(t?.handles?.[0]) || 'Messages'
  const handle = t?.isGroup === true ? `${arr(t?.handles).length} people` : str(t?.handles?.[0])
  const last = when(t?.lastAt)
  let prev = ''
  return (
    <Card>
      <Row>
        <Avatar name={title} />
        <span className="grow wg-stack">
          <strong className="wg-title truncate" dir="auto">{title}</strong>
          <Meta>{[handle, last && `last text ${clock(last, { hour: 'numeric', minute: '2-digit' })}`].filter(Boolean).join(' · ')}</Meta>
        </span>
      </Row>
      {all.length === 0 && <Meta>{tl('No messages')}</Meta>}
      {!open && all.length > COLLAPSED && <ActionButton label={`Open thread (${all.length} messages)`} onClick={() => setOpen(true)} />}
      <div className="wg-bubbles">
        {shown.map((m, i) => {
          const at = when(m?.at)
          const day = at ? dayOf(at) : ''
          const divider = day && day !== prev ? day : ''
          if (day) prev = day
          return (
            <div key={str(m?.id) || i} className="wg-bubble-wrap">
              {divider && <div className="wg-day">{divider}</div>}
              <Bubble m={m} group={t?.isGroup === true} />
            </div>
          )
        })}
      </div>
      {d?.stale === true && <Meta>{tl('may be a few seconds behind')}</Meta>}
    </Card>
  )
}
