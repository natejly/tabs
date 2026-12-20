import { useEffect, useMemo, useState } from 'react'
import type { TabViewProps } from '../lib/tabKinds'
import { useApp } from '../context'
import { groupByDay, matchesQuery, useDownloads } from '../lib/downloads'
import { Button } from '../ui'
import { DownloadRowView } from './DownloadRowView'
import './downloads.css'

/**
 * The `downloads` tab, Chrome's chrome://downloads (⌘⇧J): every download newest first, grouped by day, with a search box, Clear all, and the same rows as the bubble.
 * The list is main's (main/downloads.ts); a row only ever names an id.
 */
export function DownloadsPage({ tab, setTitle }: TabViewProps) {
  const { toast } = useApp()
  const rows = useDownloads()
  const [q, setQ] = useState('')
  const d = window.desktop.downloads
  useEffect(() => { if (tab.title !== 'Downloads') setTitle('Downloads') }, []) // eslint-disable-line react-hooks/exhaustive-deps -- once
  const now = Date.now()
  const shown = useMemo(() => rows.filter((r) => matchesQuery(r, q)), [rows, q])
  const groups = useMemo(() => groupByDay(shown, Date.now()), [shown])
  if (!d) return <div className="wb-item"><p className="dl-empty hint">Downloads are listed in the desktop app.</p></div>
  return (
    <div className="wb-item dl-page">
      <div className="dl-page-head">
        <h1 className="dl-page-title">Downloads</h1>
        <input className="ui-field ui-input dl-search" type="search" aria-label="Search downloads" placeholder="Search downloads" value={q} onChange={(e) => setQ(e.target.value)} />
        <Button size="sm" variant="ghost" icon="folder" onClick={() => void d.folder().catch(() => toast('Could not open the Downloads folder'))}>Open folder</Button>
        <Button size="sm" variant="secondary" disabled={!rows.some((r) => r.state !== 'progress')} onClick={() => void d.clear().catch(() => toast('Could not clear the list'))}>Clear all</Button>
      </div>
      {groups.length === 0
        ? <p className="dl-empty hint">{q ? 'No matching downloads' : 'Files you download appear here.'}</p>
        : <div className="dl-page-list">{groups.map((g) => (
            <section key={g.label} className="dl-day">
              <h2 className="dl-day-label">{g.label}</h2>
              <ul className="dl-list">{g.rows.map((r) => <DownloadRowView key={r.id} r={r} now={now} botId={tab.botId} />)}</ul>
            </section>))}</div>}
    </div>
  )
}
