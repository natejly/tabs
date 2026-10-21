import type { EntryBody } from '@grokbot/protocol'
import { isWidgetUrl } from '@grokbot/protocol'
import { useState } from 'react'
import { api, errText } from '../../api'
import { heldView } from '../../lib/composer'
import { outboxLabel } from '../../lib/apps'
import { colorVar } from '../../lib/googleAccounts'
import { useNow } from '../../ui'
import { Icon } from '../icons'

type Outbox = Extract<EntryBody, { kind: 'outbox' }>

/** Something an app will send later (a held email). Generic for any outbound plugin; a message with recipients shows as a mail. */
export function OutboxCard({ o }: { o: Outbox }) {
  const held = o.status === 'held'
  const now = useNow(1000, held)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [pulled, setPulled] = useState(false)
  const v = heldView(o, now)
  const run = async (f: () => Promise<unknown>) => {
    setBusy(true); setErr(null)
    try { await f() } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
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

  if (!o.to?.length) {
    return (
      <div className={`quiet-card outbox ${o.status}`}>
        <span className="quiet-label"><Icon name="send" size={13} /> Outgoing</span>
        <strong className="truncate">{o.summary}</strong>
        <span className="hint" role={held ? 'timer' : 'status'}>{outboxLabel(o, now)}</span>
        <span className="spacer" />
        {held && <button className="btn sm" disabled={busy} onClick={() => void cancel()}>Cancel</button>}
        {err && <span className="error-text" role="alert">{err}</span>}
      </div>
    )
  }

  const secs = Math.max(0, Math.ceil((o.dueAt - now) / 1000))
  const status = pulled || v.pulledBack
    ? (pulled ? 'Pulled back for editing' : 'Cancelled')
    : v.countdown ? `Sends in ${secs} s` : held ? 'Sending...' : o.status === 'sent' ? 'Sent' : o.status === 'failed' ? 'Not sent' : 'Not sent (the server was offline)'
  const tone = pulled || v.pulledBack ? 'muted' : o.status
  return (
    <div className={`outbox-mail ${tone}`} role="group" aria-label={`Outgoing email: ${o.subject ?? o.summary}`}>
      <div className="om-head">
        <span className="quiet-label"><Icon name="send" size={13} /> Outgoing</span>
        <span className={`om-status ${tone}`} role={v.countdown ? 'timer' : 'status'}>{status}</span>
      </div>
      {o.from?.email && (
        <div className="cmp-row ro"><span className="cmp-label">From</span><span className="acc-dot" style={{ background: colorVar(o.from.color) }} aria-hidden="true" /><span className="om-val truncate">{o.from.email}{o.from.label ? ` (${o.from.label})` : ''}</span></div>
      )}
      <div className="cmp-row ro"><span className="cmp-label">To</span><span className="om-val">{o.to.join(', ')}</span></div>
      {o.cc && o.cc.length > 0 && <div className="cmp-row ro"><span className="cmp-label">Cc</span><span className="om-val">{o.cc.join(', ')}</span></div>}
      {o.bcc && o.bcc.length > 0 && <div className="cmp-row ro"><span className="cmp-label">Bcc</span><span className="om-val">{o.bcc.join(', ')}</span></div>}
      <div className="cmp-row ro"><span className="cmp-label">Subject</span><strong className="om-val">{o.subject || '(no subject)'}</strong></div>
      {o.preview && <p className="om-preview">{o.preview}</p>}
      <div className="cmp-foot">
        {v.sendNow && <button type="button" className="btn primary sm" disabled={busy} onClick={() => void sendNow()}>Send now</button>}
        {v.undo && <button type="button" className="btn sm" disabled={busy} onClick={() => void cancel()}>Undo</button>}
        {v.edit && <button type="button" className="btn sm" disabled={busy} onClick={() => void edit()}>Edit</button>}
        {v.sentLink && isWidgetUrl(o.url) && <button type="button" className="btn sm" onClick={() => void window.desktop.openWidgetUrl(o.url!)}>Open in Gmail</button>}
      </div>
      {(v.failed || err) && <div className="error-text" role="alert">{err ?? `Could not send${o.error ? `: ${o.error}` : ''}`}</div>}
    </div>
  )
}
