import { dateClock } from '../lib/timeFormat'
import { useEffect, useState } from 'react'
import type { OwnerSite } from '@boathouse/protocol'
import { Button, Modal, SegmentedControl } from '../ui'
import { Favicon } from './Favicon'
import { openWebTab } from '../lib/webTab'
import { on } from '../lib/bus'
import { t } from '../../../shared/i18n'

const when = (at: number): string => (at ? dateClock(at, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '')

/** The History page (⌘Y, History > Show Full History): pages the owner visited here, newest first, with search, delete and Clear. "This Bot" narrows it to what that Bot's tabs visited (the per-project history); "Everything" is all of it. A row opens as a new Browser tab for `botId`. */
export function HistoryDialog({ botId }: { botId?: string }) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [rows, setRows] = useState<OwnerSite[]>([])
  const [sure, setSure] = useState(false)
  const [scope, setScope] = useState<'bot' | 'all'>('all')
  useEffect(() => on('open-history', () => { setQ(''); setSure(false); setOpen(true) }), [])
  useEffect(() => {
    if (!open) return
    let dead = false
    void window.desktop.chromeOwner?.history(q, scope === 'bot' ? botId : undefined).then((r) => { if (!dead) setRows(r) }).catch(() => {})
    return () => { dead = true }
  }, [open, q, scope, botId])
  if (!open) return null
  const o = window.desktop.chromeOwner
  const close = () => setOpen(false)
  return (
    <Modal title={t('History')} size="lg" onClose={close} footer={
      <>
        <span className="hint">{rows.length ? `${rows.length} page${rows.length === 1 ? '' : 's'}` : t('No pages')}</span>
        <span className="spacer" />
        <Button type="button" disabled={!rows.length && !q && !sure} onClick={() => { if (!sure) { setSure(true); return } void o?.clearHistory().then(() => { setRows([]); setSure(false) }) }}>{sure ? t('Click again to clear all history') : t('Clear history')}</Button>
      </>
    }>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <input className="ui-field ui-input" style={{ flex: 1 }} type="search" aria-label={t('Search history')} placeholder={t('Search history')} value={q} autoFocus onChange={(e) => setQ(e.target.value)} />
        {botId && <SegmentedControl label={t('History scope')} value={scope} options={[{ value: 'bot', label: t('This Bot') }, { value: 'all', label: t('Everything') }]} onChange={setScope} />}
      </div>
      <ul className="history-list" aria-label={t('Visited pages')} style={{ listStyle: 'none', margin: '12px 0 0', padding: 0, maxHeight: '55vh', overflow: 'auto' }}>
        {rows.map((r) => (
          <li key={r.url} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Button type="button" variant="ghost" style={{ flex: 1, minWidth: 0, justifyContent: 'flex-start' }} onClick={() => { if (botId) openWebTab(botId, r.url); close() }}>
              <Favicon url={r.url} size={16} /><span className="truncate" style={{ marginLeft: 8 }}>{r.title || r.url}</span><span className="hint truncate" style={{ marginLeft: 8 }}>{r.url.replace(/^https?:\/\//, '')}</span>
            </Button>
            <span className="hint">{when(r.at)}</span>
            <Button type="button" variant="ghost" size="sm" icon="x" aria-label={`Remove ${r.title || r.url} from history`} onClick={() => void o?.forget(r.url).then(() => setRows((x) => x.filter((y) => y.url !== r.url)))} />
          </li>
        ))}
      </ul>
    </Modal>
  )
}
