import { useCallback, useEffect, useRef, useState } from 'react'
import { useApp } from '../context'
import { AUTO_CLOSE_MS, activeOf, buttonShown, freshStarts, hideIn, markSeen, progressOf, readSeen, unseenOf, useDownloads } from '../lib/downloads'
import { openDownloadsPage } from '../lib/downloadsPage'
import { Button, Popover } from '../ui'
import { DownloadRowView } from './DownloadRowView'
import { Icon } from './icons'
import { t } from '../../../shared/i18n'
import './downloads.css'

const BUBBLE_ROWS = 10

/**
 * The Browser toolbar's Downloads button, as Chrome's: it appears when a download starts and goes after an hour of nothing (the full list stays on ⌘⇧J). A ring while something downloads, a dot for files finished
 * since the list was last opened. A new download opens the bubble for 5 seconds (it stays while the pointer is on it); "Show all" opens the Downloads page.
 * Everything goes through main by id (main/downloads.ts); this file never sees a path.
 */
export function DownloadsButton({ botId }: { botId: string }) {
  const { toast } = useApp()
  const rows = useDownloads()
  const [open, setOpen] = useState(false)
  const [seen, setSeen] = useState(readSeen)
  const [now, setNow] = useState(Date.now)
  const [pop, setPop] = useState(false)
  const anchor = useRef<HTMLButtonElement>(null)
  const auto = useRef<ReturnType<typeof setTimeout>>()
  const known = useRef(new Set<string>())
  const autoOpen = useRef(false)
  const born = useRef(Date.now())
  const d = window.desktop.downloads
  const active = activeOf(rows), p = progressOf(rows), fresh = unseenOf(rows, seen)
  const close = useCallback(() => { clearTimeout(auto.current); autoOpen.current = false; engaged.current = false; setOpen(false); markSeen(); setSeen(Date.now()) }, [])
  const engaged = useRef(false) // something in the bubble was pressed or focused: it stays until closed
  const hold = (press: boolean) => () => { clearTimeout(auto.current); if (press) engaged.current = true } // the pointer is on the bubble: it stays while it is there
  const leave = () => { if (autoOpen.current && !engaged.current) { clearTimeout(auto.current); auto.current = setTimeout(close, AUTO_CLOSE_MS) } }
  useEffect(() => { // the page (a webview) takes the keyboard and pointer without a DOM press in this document: the window blurs, so the list closes
    if (!open) return
    const f = () => close()
    window.addEventListener('blur', f)
    return () => window.removeEventListener('blur', f)
  }, [open, close])
  useEffect(() => { // a download that began while this toolbar is on screen: the icon pops and the bubble opens for a moment
    const starts = freshStarts(rows, known.current, born.current - 1000)
    rows.forEach((r) => known.current.add(r.id))
    if (!starts.length || !anchor.current?.offsetParent) return
    setPop(true); setNow(Date.now()); setOpen(true); autoOpen.current = true; engaged.current = false
    clearTimeout(auto.current); auto.current = setTimeout(close, AUTO_CLOSE_MS)
    setTimeout(() => setPop(false), 500)
  }, [rows, close])
  useEffect(() => () => clearTimeout(auto.current), [])
  useEffect(() => { // the button leaves by itself once the last download is an hour old
    const ms = hideIn(rows, Date.now())
    if (ms === null) return
    const t = setTimeout(() => setNow(Date.now()), ms + 50)
    return () => clearTimeout(t)
  }, [rows, now])
  if (!d || (!open && !buttonShown(rows, seen, Date.now()))) return null
  return (
    <>
      <Button ref={anchor} variant="ghost" className={`wtb-dl${pop ? ' pop' : ''}`} aria-label={active.length ? `Downloads, ${active.length} in progress` : fresh ? `Downloads, ${fresh} new` : t('Downloads')} aria-haspopup="dialog" aria-expanded={open}
        tip="Downloads" onClick={() => { if (open) close(); else { setNow(Date.now()); autoOpen.current = false; setOpen(true) } }}>
        <span className="dl-glyph">
          <Icon name="download" size={16} />
          {active.length > 0 && <svg className={`dl-ring${p === null ? ' spin' : ''}`} viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10" pathLength="100" strokeDasharray={`${p === null ? 25 : Math.max(4, p * 100)} 100`} /></svg>}
          {active.length === 0 && fresh > 0 && <span className="dl-dot" aria-hidden="true" />}
        </span>
      </Button>
      {open && (
        <Popover anchor={anchor} onClose={close} side="bottom" align="end" role="dialog" label={t('Downloads')} className="dl-panel">
          <div className="dl-bubble" onPointerEnter={hold(false)} onPointerLeave={leave} onPointerDown={hold(true)} onFocusCapture={hold(true)}>
            <div className="dl-head">
              <span className="dl-title">{t('Recent downloads')}</span>
              <Button size="sm" variant="ghost" onClick={() => { openDownloadsPage(botId); close() }}>{t('Show all')}</Button>
            </div>
            {rows.length === 0
              ? <p className="dl-empty hint">{t('Files you download appear here.')}</p>
              : <ul className="dl-list">{rows.slice(0, BUBBLE_ROWS).map((r) => <DownloadRowView key={r.id} r={r} now={now} botId={botId} onShown={close} />)}</ul>}
            <div className="dl-foot">
              <Button size="sm" variant="ghost" icon="folder" onClick={() => void d.folder().catch(() => toast(t('Could not open the Downloads folder')))}>{t('Open folder')}</Button>
            </div>
          </div>
        </Popover>
      )}
    </>
  )
}
