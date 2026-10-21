import { useState, type FC } from 'react'
import { formatRelative } from '../../lib/format'
import { ActionButton, Actions, Avatar, Card, Meta, OpenButton, Row, type WidgetProps } from '../kit'
import { useBlocked } from '../useBlocked'
import { AccountChip, CardAccount as Acct } from './accounts'

const who = (p: { name?: string; email?: string } | undefined) => String(p?.name || p?.email || 'Unknown')

/** Reply needs the owner's words: the button opens a small box, then drafts through the server. */
function Reply({ act }: Pick<WidgetProps, 'act'>) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  if (!open) return <ActionButton label="Reply" onClick={() => setOpen(true)} />
  return (
    <div className="wg-compose">
      <textarea className="textarea" rows={3} maxLength={20000} aria-label="Your reply" autoFocus value={text} onChange={(e) => setText(e.target.value)} />
      <Actions>
        <ActionButton primary label="Draft reply" disabled={!text.trim()} onClick={() => void act('reply', { body: text }).then((ok) => ok && (setOpen(false), setText('')))} />
        <ActionButton label="Cancel" onClick={() => setOpen(false)} />
      </Actions>
    </div>
  )
}

const Email: FC<WidgetProps> = ({ data: d, state, act }) => (
  <Card>
    <Row>
      <Avatar name={who(d?.from)} />
      <strong className="wg-title truncate">{who(d?.from)}</strong>
      <Meta>{typeof d?.date === 'number' ? formatRelative(d.date, Date.now()) : ''}</Meta>
    </Row>
    <Row><span className={d?.unread ? 'wg-subject unread truncate' : 'wg-subject truncate'}>{String(d?.subject ?? '')}</span></Row>
    {d?.snippet ? <p className="wg-snippet">{String(d.snippet)}</p> : null}
    <Acct d={d} />
    {state === 'active' && (
      <Actions>
        <Reply act={act} />
        <ActionButton label="Archive" onClick={() => void act('archive')} />
        <OpenButton url={d?.url} />
      </Actions>
    )}
  </Card>
)

const Thread: FC<WidgetProps> = ({ data: d, state, act }) => (
  <Card>
    <Row><strong className="wg-title truncate">{String(d?.subject ?? '')}</strong><Meta>{Number(d?.count ?? 0)} messages</Meta></Row>
    <details className="wg-more">
      <summary>Last {Array.isArray(d?.messages) ? d.messages.length : 0}</summary>
      {(Array.isArray(d?.messages) ? d.messages : []).map((m: any) => (
        <Row key={String(m.id)}><Avatar name={who(m.from)} /><span className="wg-snippet one">{who(m.from)}: {String(m.snippet ?? '')}</span></Row>
      ))}
    </details>
    <Acct d={d} />
    {state === 'active' && (
      <Actions>
        <Reply act={act} />
        <ActionButton label="Archive" onClick={() => void act('archive')} />
        <OpenButton url={d?.url} />
      </Actions>
    )}
  </Card>
)

const Draft: FC<WidgetProps> = ({ data: d, state, act }) => {
  const [body, setBody] = useState(String(d?.body ?? ''))
  const blocked = useBlocked('gmail_send')
  const dirty = body !== String(d?.body ?? '')
  const save = () => act('save', { body })
  return (
    <Card>
      <Row><Meta>To</Meta><strong className="wg-title truncate">{(Array.isArray(d?.to) ? d.to : []).join(', ')}</strong></Row>
      <Row><span className="wg-subject truncate">{String(d?.subject ?? '')}</span></Row>
      {d?.account?.email && <Row><Meta>From</Meta><AccountChip account={d.account} /></Row>}
      <textarea className="textarea" rows={4} maxLength={20000} aria-label="Draft body" value={body} readOnly={state !== 'active'} onChange={(e) => setBody(e.target.value)} />
      {state === 'active' && (
        blocked ? <Row><Meta>Sending is turned off in Apps</Meta></Row> : null
      )}
      {state === 'active' && (
        <Actions>
          <ActionButton label="Save" disabled={!dirty} onClick={() => void save()} />
          {!blocked && <ActionButton primary confirm label="Send" onClick={() => void (dirty ? save().then((ok) => ok && act('send')) : act('send'))} />}
          <ActionButton confirm label="Discard" onClick={() => void act('discard')} />
        </Actions>
      )}
    </Card>
  )
}

export const mailRenderers: Record<string, FC<WidgetProps>> = { 'google.email': Email, 'google.thread': Thread, 'google.draft': Draft }
