import { useEffect, useRef, useState } from 'react'
import { notifyError } from '../context'
import { addBookmark, editBookmark, removeBookmark, useBookmarks } from '../lib/bookmarks'
import { on } from '../lib/bus'
import { bookmarkOf, folderChoices } from '../../../shared/bookmarks'
import { Button, Popover, Select } from '../ui'
import { Icon } from './icons'

const LAST = 'bookmarks.lastFolder'
const lastFolder = (): string => { try { return localStorage.getItem(LAST) || 'bar' } catch { return 'bar' } }

/**
 * The star at the right end of the address pill (Chrome's): empty for a page that is not bookmarked, filled once it is. A click (or ⌘D from this tab) bookmarks the page and opens the bubble:
 * Name, Folder, Remove and Done. Done (or Enter) keeps the edits; Esc or a click outside closes with the bookmark kept as it was saved.
 */
export function BookmarkStar({ url, title, tabId }: { url: string; title: string; tabId: string }) {
  const { items } = useBookmarks()
  const mark = bookmarkOf(items, url)
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [folder, setFolder] = useState('bar')
  const btn = useRef<HTMLButtonElement>(null)
  const show = (m: { title: string; parent: string }) => { setName(m.title); setFolder(m.parent); setOpen(true) }
  const star = async () => {
    if (!url) return
    if (mark) return show(mark)
    try { const parent = items.some((b) => b.id === lastFolder()) || lastFolder() === 'other' ? lastFolder() : 'bar'; show(await addBookmark({ title: title || url, url, parent })) } catch (e) { notifyError(e) }
  }
  const starRef = useRef(star); starRef.current = star
  useEffect(() => on('bookmarks', (d) => { const e = d as { act: string; tabId?: string }; if (e.act === 'star' && e.tabId === tabId) void starRef.current() }), [tabId]) // ⌘D and Bookmarks > Bookmark This Tab
  const done = () => {
    if (mark) {
      try { localStorage.setItem(LAST, folder) } catch { /* private mode */ }
      const t = name.trim() || mark.title
      if (t !== mark.title || folder !== mark.parent) void editBookmark(mark.id, { title: t, parent: folder }).catch(notifyError)
    }
    setOpen(false)
  }
  return (
    <>
      <button ref={btn} type="button" className="ab-star" data-on={mark ? '' : undefined} aria-label={mark ? 'Edit bookmark' : 'Bookmark this page'} aria-pressed={!!mark} title={mark ? 'Edit this bookmark' : 'Bookmark this page (⌘D)'} disabled={!url} onClick={() => void star()}>
        <Icon name="star" size={20} />
      </button>
      {open && mark && (
        <Popover anchor={btn} onClose={() => setOpen(false)} side="bottom" align="end" label="Bookmark added" className="bm-bubble" onKeyDown={(e) => { if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT') { e.preventDefault(); done() } }}>
          <h3 className="bm-bubble-h">{mark.at > Date.now() - 5000 ? 'Bookmark added' : 'Edit bookmark'}</h3>
          <label className="bm-bubble-f"><span>Name</span><input className="ui-field ui-input" data-autofocus value={name} onChange={(e) => setName(e.target.value)} aria-label="Bookmark name" /></label>
          <div className="bm-bubble-f"><span>Folder</span><Select label="Folder" value={folder} options={folderChoices(items)} onChange={setFolder} /></div>
          <div className="bm-bubble-act">
            <Button size="sm" onClick={() => void removeBookmark(mark.id).then(() => setOpen(false)).catch(notifyError)}>Remove</Button>
            <Button size="sm" variant="primary" onClick={done}>Done</Button>
          </div>
        </Popover>
      )}
    </>
  )
}
