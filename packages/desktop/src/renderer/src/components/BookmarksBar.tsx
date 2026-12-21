import { useLayoutEffect, useRef, useState, type DragEvent, type MouseEvent } from 'react'
import type { Bookmark } from '@boathouse/protocol'
import { notifyError } from '../context'
import { addBookmark, moveBookmark, removeBookmark, useBookmarks } from '../lib/bookmarks'
import { emit } from '../lib/bus'
import { BAR, fitBar, kids } from '../../../shared/bookmarks'
import { Button, Menu, MenuTrigger, type MenuEntry } from '../ui'
import { Favicon } from './Favicon'
import { Icon } from './icons'
import { t } from '../../../shared/i18n'
import './bookmarksbar.css'

export type BookmarkOpen = 'same' | 'tab' | 'background'
const DRAG = 'application/x-tabs-bookmark'

/** A folder's contents as menu rows (folders nest as groups). Bounded: a 6-deep tree of 60 a level is already a long menu. */
export function entriesOf(items: Bookmark[], parent: string, open: (url: string, how: BookmarkOpen) => void, depth = 0): MenuEntry[] {
  const rows = kids(items, parent).slice(0, 60).map((b): MenuEntry => b.kind === 'folder'
    ? { label: b.title || 'Folder', icon: 'folder', sub: depth < 6 ? entriesOf(items, b.id, open, depth + 1) : [] }
    : { label: b.title || b.url || 'Untitled', icon: 'globe', onSelect: () => open(b.url!, 'same') })
  return rows.length ? rows : [{ label: t('(empty)'), disabled: true, onSelect: () => {} }]
}

/**
 * Chrome's bookmarks bar: 34px under the toolbar, 28px buttons (favicon, 12px label, at most 150 wide), 4px apart, what does not fit behind a chevron, and Other bookmarks at the far right after a separator.
 * A click opens the page (⌘-click or middle-click a tab behind), a folder opens its menu, right-click edits or deletes, and buttons drag to reorder, into a folder, or in from the address bar's lock.
 */
export function BookmarksBar({ open, className }: { open(url: string, how: BookmarkOpen): void; className?: string }) {
  const { items, loaded } = useBookmarks()
  const bar = kids(items, 'bar')
  const wrap = useRef<HTMLDivElement>(null)
  const widths = useRef(new Map<string, number>())
  const [fit, setFit] = useState(bar.length)
  const [ctx, setCtx] = useState<{ x: number; y: number; b: Bookmark } | null>(null)
  const [drop, setDrop] = useState<{ id: string; into: boolean } | 'end' | null>(null)
  const sig = bar.map((b) => `${b.id}:${b.title}`).join('|')
  useLayoutEffect(() => {
    const el = wrap.current; if (!el) return
    const measure = () => {
      for (const n of el.querySelectorAll<HTMLElement>('[data-bm]')) { const w = n.getBoundingClientRect().width; if (w > 0) widths.current.set(n.dataset.bm!, w) }
      setFit(fitBar(bar.map((b) => widths.current.get(`${b.id}:${b.title}`) ?? BAR.maxButton), el.clientWidth))
    }
    measure()
    const ro = new ResizeObserver(measure); ro.observe(el)
    return () => ro.disconnect()
  }, [sig]) // eslint-disable-line react-hooks/exhaustive-deps -- `bar` follows `sig`

  const how = (e: MouseEvent): BookmarkOpen => (e.metaKey || e.ctrlKey ? (e.shiftKey ? 'tab' : 'background') : e.shiftKey ? 'tab' : 'same')
  const menu = (b: Bookmark): MenuEntry[] => [
    ...(b.kind === 'url' ? [{ label: t('Open in new tab'), icon: 'globe', onSelect: () => open(b.url!, 'tab') } as MenuEntry, { label: t('Open in background tab'), onSelect: () => open(b.url!, 'background') } as MenuEntry] : [{ label: t('Open all'), onSelect: () => kids(items, b.id).forEach((c) => { if (c.url) open(c.url, 'background') }) } as MenuEntry]),
    'sep', { label: t('Edit…'), icon: 'edit', onSelect: () => emit('bookmarks', { act: 'edit', id: b.id }) },
    { label: t('Delete'), icon: 'trash', danger: true, onSelect: () => void removeBookmark(b.id).catch(notifyError) },
    'sep', { label: t('Show bookmark manager'), onSelect: () => emit('bookmarks', { act: 'manager' }) },
  ]
  const onDragOver = (e: DragEvent, b?: Bookmark) => {
    if (!e.dataTransfer.types.includes(DRAG) && !e.dataTransfer.types.includes('text/uri-list')) return
    e.preventDefault(); e.stopPropagation()
    if (!b) return setDrop('end')
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    setDrop({ id: b.id, into: b.kind === 'folder' && e.clientX > r.left + r.width * 0.25 && e.clientX < r.right - r.width * 0.25 })
  }
  const onDrop = (e: DragEvent, b?: Bookmark) => {
    e.preventDefault(); e.stopPropagation()
    const d = drop; setDrop(null)
    const id = e.dataTransfer.getData(DRAG)
    if (id) { void (d && d !== 'end' && d.into && b ? moveBookmark(id, b.id) : moveBookmark(id, 'bar', b?.id)).catch(notifyError); return }
    const url = e.dataTransfer.getData('text/uri-list').split('\n')[0]?.trim() // a page's icon dragged from the address bar
    if (url) void addBookmark({ title: e.dataTransfer.getData('text/plain') || url, url, parent: 'bar' }).then((n) => b ? moveBookmark(n.id, 'bar', b.id) : n).catch(notifyError)
  }
  const btn = (b: Bookmark, hidden: boolean) => {
    const props = {
      className: 'bmbar-btn', 'data-bm': `${b.id}:${b.title}`, 'data-drop': drop && drop !== 'end' && drop.id === b.id ? (drop.into ? 'into' : 'before') : undefined, hidden,
      draggable: true, title: b.kind === 'url' ? `${b.title}\n${b.url}` : b.title,
      onDragStart: (e: DragEvent) => { e.dataTransfer.setData(DRAG, b.id); e.dataTransfer.effectAllowed = 'move' }, onDragEnd: () => setDrop(null),
      onDragOver: (e: DragEvent) => onDragOver(e, b), onDrop: (e: DragEvent) => onDrop(e, b),
      onContextMenu: (e: MouseEvent) => { e.preventDefault(); setCtx({ x: e.clientX, y: e.clientY, b }) },
    }
    const label = <><span className="bmbar-ico">{b.kind === 'folder' ? <Icon name="folder" size={16} /> : <Favicon url={b.url} size={16} />}</span><span className="bmbar-t">{b.title || b.url}</span></>
    return b.kind === 'folder'
      ? <MenuTrigger key={b.id} label={b.title} items={entriesOf(items, b.id, open)} side="bottom" align="start">{(p) => <Button variant="ghost" {...props} {...p}>{label}</Button>}</MenuTrigger>
      : <Button key={b.id} variant="ghost" {...props} onClick={(e) => open(b.url!, how(e))} onAuxClick={(e) => { if (e.button === 1) { e.preventDefault(); open(b.url!, 'background') } }}>{label}</Button>
  }
  const rest = bar.slice(fit)
  const other = kids(items, 'other')
  return (
    <div className={`bmbar${className ? ` ${className}` : ''}`} role="toolbar" aria-label={t('Bookmarks')} data-testid="bookmarks-bar" onDragOver={(e) => onDragOver(e)} onDrop={(e) => onDrop(e)} onDragLeave={() => setDrop(null)}>
      <div className="bmbar-items" ref={wrap}>
        {bar.map((b, i) => btn(b, i >= fit))}
        {!bar.length && loaded && <span className="bmbar-hint">{t('For quick access, place your bookmarks here on the bookmarks bar.')}</span>}
        {drop === 'end' && <span className="bmbar-drop" aria-hidden="true" />}
      </div>
      {rest.length > 0 && <MenuTrigger label={t('More bookmarks')} items={entriesOfList(items, rest, open)} side="bottom" align="end">{(p) => <Button variant="ghost" className="bmbar-btn bmbar-more" aria-label={t('More bookmarks')} {...p}><Icon name="chevronDown" size={16} /></Button>}</MenuTrigger>}
      <span className="bmbar-sep" role="separator" aria-hidden="true" />
      <MenuTrigger label={t('Other bookmarks')} items={entriesOf(items, 'other', open)} side="bottom" align="end">{(p) => <Button variant="ghost" className="bmbar-btn bmbar-other" {...p}><span className="bmbar-ico"><Icon name="folder" size={16} /></span><span className="bmbar-t">{t('Other bookmarks')}</span></Button>}</MenuTrigger>
      {ctx && <Menu anchor={{ x: ctx.x, y: ctx.y }} items={menu(ctx.b)} label={ctx.b.title} onClose={() => setCtx(null)} />}
    </div>
  )
}
/** Bar items that did not fit, as menu rows. */
function entriesOfList(items: Bookmark[], list: Bookmark[], open: (url: string, how: BookmarkOpen) => void): MenuEntry[] {
  return list.map((b): MenuEntry => b.kind === 'folder' ? { label: b.title || 'Folder', icon: 'folder', sub: entriesOf(items, b.id, open, 1) } : { label: b.title || b.url || 'Untitled', icon: 'globe', onSelect: () => open(b.url!, 'same') })
}
