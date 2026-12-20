import type { EntryBody } from '@boathouse/protocol'
import { isWidgetUrl } from '@boathouse/protocol'
import { useRef, useState } from 'react'
import { api, ApiError, errText } from '../../api'
import { heldView, sentView } from '../../lib/composer'
import { outboxLabel, sentRecord } from '../../lib/apps'
import { colorVar } from '../../plugins/google/accountsLib'
import { useNow, Button } from '../../ui'
import { Icon } from '../icons'
import { t } from '../../../../shared/i18n'

type Outbox = Extract<EntryBody, { kind: 'outbox' }>

/** Something an app will send later (a held email). Generic for any outbound plugin; a message with recipients shows as a mail. */
export function OutboxCard({ o }: { o: Outbox }) {
  const held = o.status === 'held'
  const now = useNow(1000, held)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [pulled, setPulled] = useState(false)
  const [late, setLate] = useState<string | null>(null) // the server said it is too late (409): a calm note, and no more buttons
  const inflight = useRef(false)
  const v = { ...heldView(o, now) }
  if (late) { v.sendNow = false; v.undo = false; v.edit = false }
  const sent = o.status === 'sent' ? sentView(o.verify) : null
  const run = async (f: () => Promise<unknown>) => {
    if (inflight.current) return // a double click is one request
    inflight.current = true
    setBusy(true); setErr(null)
    try { await f() } catch (e) { if (e instanceof ApiError && e.status === 409) setLate(e.message || 'Too late: it was already sent or changed.'); else setErr(errText(e)) } finally { inflight.current = false; setBusy(false) }
  }
  const cancel = () => run(() => api.cancelOutbox(o.pluginId, o.id))
  const sendNow = () => run(async () => {
    const r = await api.sendNowOutbox(o.pluginId, o.id)
    if (r.status === 'failed') throw new Error(r.error || 'Could not send')
  })
  const edit = () => run(async () => {
    const r = await api.editOutbox(o.pluginId, o.id)
    setPulled(true)
    if (!r.entryId) throw new Error('Pulled back, but the draft could not be opened. Ask the Bot to draft it again.')
  })

  if (o.status === 'sent' && !late) return <div className="meta-row hint sent-record" role="status" data-testid="sent-record">{sentRecord(o)}</div>

  if (!o.to?.length) {
    return (
      <div className={`quiet-card outbox ${o.status}`}>
        <span className="quiet-label"><Icon name="send" size={13} /> {t('Outgoing')}</span>
        <strong className="truncate">{o.summary}</strong>
        <span className="hint" role={held ? 'timer' : 'status'}>{outboxLabel(o, now)}</span>
        <span className="spacer" />
        {held && <Button disabled={busy} onClick={() => void cancel()} size="sm">{t('Cancel')}</Button>}
        {err && <span className="error-text" role="alert">{err}</span>}
      </div>
    )
  }

  const secs = Math.max(0, Math.ceil((o.dueAt - now) / 1000))
  const status = pulled || v.pulledBack
    ? (pulled ? 'Pulled back for editing' : 'Cancelled')
    : v.countdown ? `Sends in ${secs} s` : held ? 'Sending...' : sent ? sent.label : o.status === 'failed' ? 'Not sent' : 'Not sent (the server was offline)'
  const tone = pulled || v.pulledBack ? 'muted' : sent?.tone === 'warning' ? 'warning' : o.status
  return (
    <div className={`outbox-mail ${tone}`} role="group" aria-label={`Outgoing email: ${o.subject ?? o.summary}`}>
      <div className="om-head">
        <span className="quiet-label"><Icon name="send" size={13} /> {t('Outgoing')}</span>
        <span className={`om-status ${tone}`} role={v.countdown ? 'timer' : 'status'}>{status}</span>
      </div>
      {o.from?.email && (
        <div className="cmp-row ro"><span className="cmp-label">{t('From')}</span><span className="acc-dot" style={{ background: colorVar(o.from.color) }} aria-hidden="true" /><span className="om-val truncate">{o.from.email}{o.from.label ? ` (${o.from.label})` : ''}</span></div>
      )}
      <div className="cmp-row ro"><span className="cmp-label">{t('To')}</span><span className="om-val">{o.to.join(', ')}</span></div>
      {o.cc && o.cc.length > 0 && <div className="cmp-row ro"><span className="cmp-label">{t('Cc')}</span><span className="om-val">{o.cc.join(', ')}</span></div>}
      {o.bcc && o.bcc.length > 0 && <div className="cmp-row ro"><span className="cmp-label">{t('Bcc')}</span><span className="om-val">{o.bcc.join(', ')}</span></div>}
      <div className="cmp-row ro"><span className="cmp-label">{t('Subject')}</span><strong className="om-val">{o.subject || t('(no subject)')}</strong></div>
      {o.preview && <p className="om-preview">{o.preview}</p>}
      <div className="cmp-foot">
        {v.sendNow && <Button type="button" disabled={busy} onClick={() => void sendNow()} variant="primary" size="sm">{t('Send now')}</Button>}
        {v.undo && <Button type="button" disabled={busy} onClick={() => void cancel()} size="sm">{t('Undo')}</Button>}
        {v.edit && <Button type="button" disabled={busy} onClick={() => void edit()} size="sm">{t('Edit')}</Button>}
        {v.sentLink && isWidgetUrl(o.url) && <Button type="button" tip={o.url} onClick={() => void window.desktop.openWidgetUrl(o.url!)} size="sm">{t('Open in Gmail')}</Button>}
      </div>
      {sent && sent.diffs.length > 0 && (
        <details className="om-notes-wrap"><summary className="om-note">{t('What differs')}</summary><ul className="om-notes">{sent.diffs.map((d, i) => <li key={i}>{d}</li>)}</ul></details>
      )}
      {late && <div className="om-note" role="status">{late}</div>}
      {(v.failed || err) && <div className="error-text" role="alert">{err ?? `Could not send${o.error ? `: ${errText(o.error)}` : ''}`}</div>}
    </div>
  )
}
