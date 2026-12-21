import { useEffect, useState } from 'react'
import type { Bookmark } from '@boathouse/protocol'
import { notifyError } from '../context'
import { addBookmark, editBookmark, moveBookmark, removeBookmark, useBookmarks } from '../lib/bookmarks'
import { on } from '../lib/bus'
import { folderChoices, folderChoicesFor, kids } from '../../../shared/bookmarks'
import { Button, Modal, Select } from '../ui'
import { Favicon } from './Favicon'
import { Icon } from './icons'
import { t } from '../../../shared/i18n'
import './bookmarksbar.css'

/** Name, address (a bookmark, not a folder) and folder of one bookmark. */
export function EditBookmark({ id, onClose }: { id: string; onClose: () => void }) {
  const { items } = useBookmarks()
  const b = items.find((x) => x.id === id)
  const [name, setName] = useState(b?.title ?? '')
  const [url, setUrl] = useState(b?.url ?? '')
  const [parent, setParent] = useState(b?.parent ?? 'bar')
  if (!b) return null
  const save = () => void editBookmark(b.id, { title: name, ...(b.kind === 'url' ? { url } : {}), parent }).then(onClose).catch(notifyError)
  return (
    <Modal title={b.kind === 'folder' ? t('Edit folder') : t('Edit bookmark')} size="sm" onClose={onClose} footer={<><span className="spacer" /><Button onClick={onClose}>{t('Cancel')}</Button><Button variant="primary" onClick={save}>{t('Save')}</Button></>}>
      <form className="bm-edit" onSubmit={(e) => { e.preventDefault(); save() }}>
        <label className="bm-bubble-f"><span>{t('Name')}</span><input className="ui-field ui-input" autoFocus value={name} onChange={(e) => setName(e.target.value)} aria-label={t('Name')} /></label>
        {b.kind === 'url' && <label className="bm-bubble-f"><span>{t('URL')}</span><input className="ui-field ui-input" value={url} onChange={(e) => setUrl(e.target.value)} aria-label={t('URL')} spellCheck={false} /></label>}
        <div className="bm-bubble-f"><span>{t('Folder')}</span><Select label={t('Folder')} value={parent} options={folderChoicesFor(items, b.id)} onChange={setParent} /></div>
      </form>
    </Modal>
  )
}

/**
 * The Bookmark manager (⌘⌥B, Bookmarks > Bookmark Manager): pick a folder, search every bookmark, open, edit, delete, reorder (up and down) and add a folder.
 * `open` opens a page as a new tab.
 */
export function BookmarkManager({ open: openUrl }: { open(url: string): void }) {
  const [shown, setShown] = useState(false)
  const [q, setQ] = useState('')
  const [folder, setFolder] = useState('bar')
  const [edit, setEdit] = useState<string | null>(null)
  const { items } = useBookmarks()
  useEffect(() => on('bookmarks', (d) => { const e = d as { act: string; id?: string }; if (e.act === 'manager') { setQ(''); setShown(true) } else if (e.act === 'edit' && e.id) setEdit(e.id) }), [])
  const words = q.toLowerCase().split(/\s+/).filter(Boolean)
  const rows: Bookmark[] = words.length ? items.filter((b) => words.every((w) => b.title.toLowerCase().includes(w) || (b.url ?? '').toLowerCase().includes(w))).slice(0, 200) : kids(items, folder)
  const choices = folderChoices(items)
  const swap = (b: Bookmark, dir: -1 | 1) => { const sib = kids(items, b.parent), i = sib.findIndex((x) => x.id === b.id); const to = dir < 0 ? sib[i - 1]?.id : sib[i + 2]?.id; if ((dir < 0 && i > 0) || (dir > 0 && i < sib.length - 1)) void moveBookmark(b.id, b.parent, to).catch(notifyError) }
  return (
    <>
      {shown && (
        <Modal title={t('Bookmarks')} size="lg" onClose={() => setShown(false)} footer={<><span className="hint">{rows.length} {rows.length === 1 ? 'item' : 'items'}</span><span className="spacer" /><Button onClick={() => void addBookmark({ kind: 'folder', title: t('New folder'), parent: choices.some((c) => c.value === folder) ? folder : 'bar' }).then((f) => setEdit(f.id)).catch(notifyError)}>{t('New folder')}</Button></>}>
          <div className="bm-tools">
            <input className="ui-field ui-input" type="search" aria-label={t('Search bookmarks')} placeholder={t('Search bookmarks')} value={q} autoFocus onChange={(e) => setQ(e.target.value)} />
            {!words.length && <Select label={t('Folder')} value={folder} options={choices} onChange={setFolder} />}
          </div>
          <ul className="bm-list" aria-label={t('Bookmarks')}>
            {rows.map((b) => (
              <li key={b.id} className="bm-row">
                <span className="bmbar-ico">{b.kind === 'folder' ? <Icon name="folder" size={16} /> : <Favicon url={b.url} size={16} />}</span>
                {b.kind === 'folder'
                  ? <Button variant="ghost" className="bm-row-t" onClick={() => { setQ(''); setFolder(b.id) }}><span className="truncate">{b.title}</span></Button>
                  : <Button variant="ghost" className="bm-row-t" onClick={() => { openUrl(b.url!); setShown(false) }}><span className="truncate">{b.title}</span><span className="bm-row-sub truncate">{b.url!.replace(/^https?:\/\//, '')}</span></Button>}
                {!words.length && <><Button variant="ghost" size="sm" icon="chevronUp" aria-label={`Move ${b.title} up`} onClick={() => swap(b, -1)} /><Button variant="ghost" size="sm" icon="chevronDown" aria-label={`Move ${b.title} down`} onClick={() => swap(b, 1)} /></>}
                <Button variant="ghost" size="sm" icon="edit" aria-label={`Edit ${b.title}`} onClick={() => setEdit(b.id)} />
                <Button variant="ghost" size="sm" icon="trash" aria-label={`Delete ${b.title}`} onClick={() => void removeBookmark(b.id).catch(notifyError)} />
              </li>
            ))}
          </ul>
          {!rows.length && <p className="hint">{words.length ? t('No bookmarks match.') : t('Nothing in this folder.')}</p>}
        </Modal>
      )}
      {edit && <EditBookmark id={edit} onClose={() => setEdit(null)} />}
    </>
  )
}
