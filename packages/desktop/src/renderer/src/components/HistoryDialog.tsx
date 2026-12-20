import { dateClock } from '../lib/timeFormat'
import { useEffect, useState } from 'react'
import type { OwnerSite } from '@boathouse/protocol'
import { Button, Modal } from '../ui'
import { openWebTab } from '../lib/webTab'
import { on } from '../lib/bus'

const when = (at: number): string => (at ? dateClock(at, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '')

/** The History page (⌘Y, History > Show Full History): every page the owner visited here, newest first, with search, delete and Clear. A row opens as a new Browser tab for `botId`. */
export function HistoryDialog({ botId }: { botId?: string }) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [rows, setRows] = useState<OwnerSite[]>([])
  const [sure, setSure] = useState(false)
  useEffect(() => on('open-history', () => { setQ(''); setSure(false); setOpen(true) }), [])
  useEffect(() => {
    if (!open) return
    let dead = false
    void window.desktop.chromeOwner?.history(q).then((r) => { if (!dead) setRows(r) }).catch(() => {})
    return () => { dead = true }
  }, [open, q])
  if (!open) return null
  const o = window.desktop.chromeOwner
  const close = () => setOpen(false)
  return (
    <Modal title="History" size="lg" onClose={close} footer={
      <>
        <span className="hint">{rows.length ? `${rows.length} page${rows.length === 1 ? '' : 's'}` : 'No pages'}</span>
        <span className="spacer" />
        <Button type="button" disabled={!rows.length && !q && !sure} onClick={() => { if (!sure) { setSure(true); return } void o?.clearHistory().then(() => { setRows([]); setSure(false) }) }}>{sure ? 'Click again to clear all history' : 'Clear history'}</Button>
      </>
    }>
      <input className="ui-field ui-input" type="search" aria-label="Search history" placeholder="Search history" value={q} autoFocus onChange={(e) => setQ(e.target.value)} />
      <ul className="history-list" aria-label="Visited pages" style={{ listStyle: 'none', margin: '12px 0 0', padding: 0, maxHeight: '55vh', overflow: 'auto' }}>
        {rows.map((r) => (
          <li key={r.url} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Button type="button" variant="ghost" style={{ flex: 1, minWidth: 0, justifyContent: 'flex-start' }} onClick={() => { if (botId) openWebTab(botId, r.url); close() }}>
              <span className="truncate">{r.title || r.url}</span><span className="hint truncate" style={{ marginLeft: 8 }}>{r.url.replace(/^https?:\/\//, '')}</span>
            </Button>
            <span className="hint">{when(r.at)}</span>
            <Button type="button" variant="ghost" size="sm" icon="x" aria-label={`Remove ${r.title || r.url} from history`} onClick={() => void o?.forget(r.url).then(() => setRows((x) => x.filter((y) => y.url !== r.url)))} />
          </li>
        ))}
      </ul>
    </Modal>
  )
}
