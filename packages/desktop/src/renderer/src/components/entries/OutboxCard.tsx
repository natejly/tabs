import type { EntryBody } from '@grokbot/protocol'
import { useState } from 'react'
import { api, errText } from '../../api'
import { outboxLabel } from '../../lib/apps'
import { useNow } from '../../ui'
import { Icon } from '../icons'

type Outbox = Extract<EntryBody, { kind: 'outbox' }>

/** Something an app will send later (a held email): compact, with a countdown and Cancel. Generic for any outbound plugin. */
export function OutboxCard({ o }: { o: Outbox }) {
  const held = o.status === 'held'
  const now = useNow(1000, held)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const cancel = async () => {
    setBusy(true); setErr(null)
    try { await api.cancelOutbox(o.pluginId, o.id) } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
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
