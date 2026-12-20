import { useEffect, useMemo, useRef, useState, type FC } from 'react'
import { formatRelative } from '../../lib/format'
import { ActionButton, Actions, Avatar, Card, Meta, OpenButton, Row, type WidgetProps } from '../../widgets/kit'
import { useBlocked } from '../../widgets/useBlocked'
import { rememberContacts } from '../../components/composer/contacts'
import { EmailComposer } from '../../components/composer/EmailComposer'
import { fromDraft, toSaveInput, type ComposerState } from '../../lib/composer'
import { CardAccount as Acct } from './accounts'
import { t } from '../../../../shared/i18n'

const who = (p: { name?: string; email?: string } | undefined) => String(p?.name || p?.email || 'Unknown')

/** Reply needs the owner's words: the button opens a small box, then drafts through the server. */
function Reply({ act }: Pick<WidgetProps, 'act'>) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  if (!open) return <ActionButton label={t('Reply')} onClick={() => setOpen(true)} />
  return (
    <div className="wg-compose">
      <textarea className="textarea" rows={3} maxLength={20000} aria-label={t('Your reply')} autoFocus value={text} onChange={(e) => setText(e.target.value)} />
      <Actions>
        <ActionButton primary label={t('Draft reply')} disabled={!text.trim()} onClick={() => void act('reply', { body: text }).then((ok) => ok && (setOpen(false), setText('')))} />
        <ActionButton label={t('Cancel')} onClick={() => setOpen(false)} />
      </Actions>
    </div>
  )
}

const Email: FC<WidgetProps> = ({ data: d, state, act }) => {
  useEffect(() => rememberContacts([d]), [d])
  return (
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
        <ActionButton label={t('Archive')} onClick={() => void act('archive')} />
        <OpenButton url={d?.url} />
      </Actions>
    )}
  </Card>
  )
}

const Thread: FC<WidgetProps> = ({ data: d, state, act }) => (
  <Card>
    <Row><strong className="wg-title truncate">{String(d?.subject ?? '')}</strong><Meta>{t('{v0} messages', { v0: Number(d?.count ?? 0) })}</Meta></Row>
    <details className="wg-more">
      <summary>{t('Last {v0}', { v0: Array.isArray(d?.messages) ? d.messages.length : 0 })}</summary>
      {(Array.isArray(d?.messages) ? d.messages : []).map((m: any) => (
        <Row key={String(m.id)}><Avatar name={who(m.from)} /><span className="wg-snippet one">{who(m.from)}: {String(m.snippet ?? '')}</span></Row>
      ))}
    </details>
    <Acct d={d} />
    {state === 'active' && (
      <Actions>
        <Reply act={act} />
        <ActionButton label={t('Archive')} onClick={() => void act('archive')} />
        <OpenButton url={d?.url} />
      </Actions>
    )}
  </Card>
)

const Draft: FC<WidgetProps> = ({ data: d, state, act }) => {
  const blocked = useBlocked('gmail_send')
  const more = typeof d?.more === 'number' ? d.more : 0
  const initial = useMemo(() => fromDraft(d), [more]) // eslint-disable-line react-hooks/exhaustive-deps
  const base = useRef(initial) // what the server has (so a From change is only sent when it changed)
  if (state !== 'active') {
    return (
      <Card>
        <Row><Meta>{t('To')}</Meta><strong className="wg-title truncate">{(Array.isArray(d?.to) ? d.to : []).join(', ')}</strong></Row>
        <Row><span className="wg-subject truncate">{String(d?.subject ?? '')}</span></Row>
        <Acct d={d} />
        <p className="wg-snippet">{String(d?.body ?? '').slice(0, 300)}</p>
      </Card>
    )
  }
  const save = async (s: ComposerState): Promise<boolean> => {
    let msg = ''
    const ok = await act('save', toSaveInput(s, base.current), { quiet: true, onError: (m) => { msg = m } })
    if (!ok && msg) throw new Error(msg)
    if (ok) base.current = s
    return ok
  }
  return (
    <Card>
      {blocked && <Row><Meta>{t('Sending is turned off in Apps')}</Meta></Row>}
      {more > 0 && <Row><Meta>{t('+{more} more characters not shown', { more })}</Meta><ActionButton label={t('Show full text')} onClick={() => void act('expand')} /></Row>}
      <EmailComposer
        key={more}
        initial={initial} quoted={typeof d?.quoted === 'string' ? d.quoted : undefined} attachments={Array.isArray(d?.attachments) ? d.attachments : undefined}
        autosave={save} onDiscard={() => void act('discard')} autoFocusTo={!initial.to.length}
        primary={{ label: t('Send'), confirm: true, onClick: (_s, ctx) => (blocked || more > 0 ? undefined : ctx.flush().then((ok) => ok && act('send'))) }}
      />
    </Card>
  )
}

export const mailRenderers: Record<string, FC<WidgetProps>> = { 'google.email': Email, 'google.thread': Thread, 'google.draft': Draft }
