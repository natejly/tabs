import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react'
import { useApp } from '../context'
import { activeOf, detailOf, fileIconOf, markSeen, progressOf, readSeen, unseenOf, useDownloads } from '../lib/downloads'
import { openItem } from '../lib/stage'
import { Button, MenuTrigger, Popover, type MenuEntry } from '../ui'
import { Icon } from './icons'
import './downloads.css'

/**
 * The Browser toolbar's Downloads button: a ring while something downloads, a dot for files finished since the list was last opened, and a popover with the list (newest first).
 * Everything goes through main by id (main/downloads.ts); this file never sees a path.
 */
export function DownloadsButton({ botId }: { botId: string }) {
  const { toast } = useApp()
  const rows = useDownloads()
  const [open, setOpen] = useState(false)
  const [seen, setSeen] = useState(readSeen)
  const anchor = useRef<HTMLButtonElement>(null)
  const d = window.desktop.downloads
  const active = activeOf(rows), p = progressOf(rows), fresh = unseenOf(rows, seen)
  const close = useCallback(() => { setOpen(false); markSeen(); setSeen(Date.now()) }, [])
  useEffect(() => { // the page (a webview) takes the keyboard and pointer without a DOM press in this document: the window blurs, so the list closes
    if (!open) return
    const f = () => close()
    window.addEventListener('blur', f)
    return () => window.removeEventListener('blur', f)
  }, [open, close])
  if (!d) return null
  const act = (f: () => Promise<boolean | void>, fail: string) => { void f().then((ok) => { if (ok === false) toast(fail) }).catch(() => toast(fail)) }
  const view = (id: string) => void d.view(id).then((v) => {
    if (!v) { toast('This file cannot be shown in the browser'); return }
    openItem({ kind: 'dlview', ref: id, botId, title: v.name })
    close()
  }).catch(() => toast('This file cannot be shown in the browser'))
  const now = Date.now()
  return (
    <>
      <Button ref={anchor} variant="ghost" className="wtb-dl" aria-label={active.length ? `Downloads, ${active.length} in progress` : fresh ? `Downloads, ${fresh} new` : 'Downloads'} aria-haspopup="dialog" aria-expanded={open}
        tip="Downloads" onClick={() => (open ? close() : setOpen(true))}>
        <span className="dl-glyph">
          <Icon name="download" size={16} />
          {active.length > 0 && <svg className={`dl-ring${p === null ? ' spin' : ''}`} viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10" pathLength="100" strokeDasharray={`${p === null ? 25 : Math.max(4, p * 100)} 100`} /></svg>}
          {active.length === 0 && fresh > 0 && <span className="dl-dot" aria-hidden="true" />}
        </span>
      </Button>
      {open && (
        <Popover anchor={anchor} onClose={close} side="bottom" align="end" role="dialog" label="Downloads" className="dl-panel">
          <div className="dl-head">
            <span className="dl-title">Downloads</span>
            <Button size="sm" variant="ghost" icon="folder" onClick={() => act(() => d.folder(), 'Could not open the Downloads folder')}>Open folder</Button>
            <Button size="sm" variant="ghost" disabled={!rows.some((r) => r.state !== 'progress')} onClick={() => act(() => d.clear(), 'Could not clear the list')}>Clear list</Button>
          </div>
          {rows.length === 0
            ? <p className="dl-empty hint">Files you download appear here.</p>
            : <ul className="dl-list">{rows.map((r) => (
                <li key={r.id} className={`dl-row ${r.state}`}>
                  <span className="dl-ico"><Icon name={fileIconOf(r.name)} size={18} /></span>
                  <span className="dl-main">
                    <span className="dl-name truncate" title={r.name}>{r.name}</span>
                    <span className="dl-sub hint truncate">{detailOf(r, now)}</span>
                    {r.state === 'progress' && <span className="dl-bar" role="progressbar" aria-label={`Downloading ${r.name}`} aria-valuemin={0} aria-valuemax={100} {...(r.total ? { 'aria-valuenow': Math.round((r.received / r.total) * 100) } : {})}><span style={r.total ? { '--p': Math.min(1, r.received / r.total) } as CSSProperties : undefined} className={r.total ? '' : 'spin'} /></span>}
                  </span>
                  <span className="dl-act">
                    {r.state === 'progress' && <Button size="sm" variant="ghost" icon="x" aria-label={`Cancel ${r.name}`} tip="Cancel" onClick={() => act(() => d.cancel(r.id), 'Could not cancel')} />}
                    {r.retryable && <Button size="sm" variant="ghost" icon="routines" aria-label={`Try ${r.name} again`} tip="Try again" onClick={() => act(() => d.retry(r.id), 'This download cannot be retried')} />}
                    {r.state === 'done' && <Button size="sm" variant="ghost" icon="globe" aria-label={`Open ${r.name} in browser`} tip={r.viewable ? 'Open in browser' : 'This type cannot be shown in the browser'} disabled={!r.viewable} onClick={() => view(r.id)} />}
                    {r.state !== 'progress' && <RowMenu name={r.name} done={r.state === 'done'} openable={r.openable}
                      open={() => act(() => d.open(r.id), 'Could not open the file')} reveal={() => act(() => d.reveal(r.id), 'The file is not in Downloads any more')} remove={() => act(() => d.remove(r.id), 'Could not remove it')} />}
                  </span>
                </li>))}</ul>}
        </Popover>
      )}
    </>
  )
}

function RowMenu({ name, done, openable, open, reveal, remove }: { name: string; done: boolean; openable: boolean; open(): void; reveal(): void; remove(): void }) {
  const items: MenuEntry[] = [
    ...(done ? [
      { label: 'Open with default app', icon: 'file' as const, disabled: !openable, onSelect: open },
      { label: 'Show in Finder', icon: 'folder' as const, onSelect: reveal },
      'sep' as const,
    ] : []),
    { label: 'Remove from list', icon: 'trash' as const, onSelect: remove },
  ]
  return <MenuTrigger label={`Actions for ${name}`} items={items} side="bottom" align="end">{(p) => <Button {...p} size="sm" variant="ghost" icon="moreH" aria-label={`More for ${name}`} tip="More" />}</MenuTrigger>
}
