import type { LibraryItem } from '@boathouse/protocol'
import { libraryCategory, type LibraryCategory } from '@boathouse/protocol'
import { useEffect, useRef, useState } from 'react'
import { FileMenu } from './FileMenu'
import { thumbUrl } from './FileThumb'
import { Icon } from './icons'
import { badgeOf, baseName, sourceLine } from '../lib/library'
import { qlKey } from '../lib/quicklook'
import { backgroundClick } from '../lib/openClick'
import { ContextMenu, Tip } from '../ui'

const key = qlKey
/** Delay (ms) of the first eight tiles on the first load: the steps shrink, so it reads as a wave and the whole entrance ends inside ~300ms. Later tiles arrive with the last. */
export const INTRO_MS = [0, 30, 56, 78, 96, 110, 120, 128]

const THUMB_CATS = new Set<LibraryCategory>(['images', 'documents', 'code', 'spreadsheets', 'media'])
/** Bars for an audio tile: a fixed shape per name, so the tile does not change between renders. */
const bars = (seed: string) => { let h = 7; for (const c of seed) h = (h * 31 + c.charCodeAt(0)) >>> 0; return Array.from({ length: 28 }, (_, k) => { h = (h * 1103515245 + 12345) >>> 0; return 14 + Math.round(Math.abs(Math.sin(k / 3 + (h % 7))) * 70) }) }

/** One file: its real first page, picture or text snippet (masonry tiles take the preview's own shape), else an extension badge; the name and source sit under it. */
export function LibraryCard({ i, bot, delay, fresh, onQuick, onBeside, onChanged, onTrash, onTrashing }: { /** A Move to Trash from the menu has started: hide the tile now, restore it if the promise rejects. */ onTrashing?(i: LibraryItem, p: Promise<void>): void; /** Delete / Backspace on the focused tile (files and canvases). */ onTrash?(i: LibraryItem, el: HTMLElement): void; i: LibraryItem; bot?: string; /** Just uploaded: outlined for a moment. */ fresh?: boolean; /** Set only while the grid plays its first-load entrance. */ delay?: number; /** Single click or Space: Quick Look. `from` is the tile's centre for a pointer, null for the keyboard. */ onQuick(i: LibraryItem, from: { x: number; y: number } | null): void; /** Double-click or Enter: straight to the file in a new tab (⌘/Ctrl-click or middle-click: a background tab). */ onBeside(i: LibraryItem, background?: boolean): void; onChanged(): void }) {
  const name = baseName(i.title)
  const cat = libraryCategory(i)
  const wantsThumb = !!i.open && THUMB_CATS.has(cat) && !/\.(mp3|m4a|wav|aac|flac|ogg|opus|aiff)$/i.test(i.title) // audio has no picture: it gets the waveform tile
  const ref = useRef<HTMLLIElement>(null)
  const [seen, setSeen] = useState(false)
  const [url, setUrl] = useState<string | null | undefined>(wantsThumb ? undefined : null) // undefined = loading, null = none
  const [painted, setPainted] = useState(false) // the picture has decoded: it fades in over the skeleton's paper
  useEffect(() => { // fetch only once the tile nears the viewport
    const el = ref.current
    if (!wantsThumb || !el) return
    if (typeof IntersectionObserver === 'undefined') { setSeen(true); return }
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { setSeen(true); io.disconnect() } }, { rootMargin: '300px' })
    io.observe(el)
    return () => io.disconnect()
  }, [wantsThumb])
  useEffect(() => {
    if (!wantsThumb || !seen || !i.open) return
    let dead = false
    thumbUrl(i.open.type, i.open.id, i.open.version).then((u) => { if (!dead) setUrl(u) })
    return () => { dead = true }
  }, [wantsThumb, seen, i.open?.type, i.open?.id, i.open?.version]) // eslint-disable-line react-hooks/exhaustive-deps
  const b = badgeOf(i)
  const tile = {
    'data-lib-key': key(i),
    onClick: (e: React.MouseEvent<HTMLElement>) => {
      if (backgroundClick(e)) return onBeside(i, true)
      if (e.detail === 0 || e.detail >= 2) return onBeside(i) // Enter on the focused tile (or the second click of a double-click)
      const r = e.currentTarget.getBoundingClientRect()
      onQuick(i, { x: r.left + r.width / 2, y: r.top + r.height / 2 })
    },
    onAuxClick: (e: React.MouseEvent<HTMLElement>) => { if (e.button === 1) { e.preventDefault(); onBeside(i, true) } },
    onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => {
      if (e.key === ' ') { e.preventDefault(); onQuick(i, null) }
      else if ((e.key === 'Delete' || e.key === 'Backspace') && (i.open?.type === 'file' || i.open?.type === 'canvas') && onTrash) { e.preventDefault(); onTrash(i, e.currentTarget) }
    },
    onKeyUp: (e: React.KeyboardEvent) => { if (e.key === ' ') e.preventDefault() },
  }
  const src = sourceLine(i, bot)
  const open = i.external ? `Opens in your browser${i.external.account ? ` (${i.external.account})` : ''}` : undefined
  const caption = <span className="lib-card-cap"><span className="lib-card-name">{name}</span>{src && <span className="lib-card-src">{src}</span>}{i.match && <span className="lib-card-src lib-match">{i.match}</span>}</span>
  const wave = url === null && cat === 'media'
  const card = url !== null || wave ? (
    <Tip label={name}><button type="button" className="lib-card-main lib-card-img" data-nav-item="" aria-label={name}  {...tile}>
      {wave ? <span className={`lib-wave t-${b.tint}`} aria-hidden="true">{bars(i.title).map((h, k) => <i key={k} style={{ height: `${h}%` }} />)}<b>{b.label}</b></span>
        : url ? <img className={painted ? 'lib-img on' : 'lib-img'} src={url} alt="" ref={(el) => { if (el?.complete && el.naturalWidth) setPainted(true) }} onLoad={() => setPainted(true)} onError={() => setUrl(null)} /> : <span className="skeleton lib-card-wait" />}
      {caption}
      {i.pinned && <span className="pin-badge lib-pin" title="Pinned" role="img" aria-label="Pinned"><Icon name="pin" size={12} /></span>}
    </button></Tip>
  ) : (
    <Tip label={open}><button type="button" className="lib-card-main" data-nav-item=""  {...tile}>
      <span className="lib-card-head"><span className={`lib-badge t-${b.tint}`} aria-hidden="true">{b.label}</span><span className="lib-card-name">{name}</span>{i.pinned && <span className="pin-badge" title="Pinned" role="img" aria-label="Pinned"><Icon name="pin" size={12} /></span>}</span>
      {src && <span className="lib-card-src">{src}</span>}
      {i.match && <span className="lib-card-src lib-match">{i.match}</span>}
    </button></Tip>
  )
  return (
    <li className="lib-card" ref={ref} data-fresh={fresh || undefined} style={delay === undefined ? undefined : { '--d': `${delay}ms` } as React.CSSProperties}>
      {i.open ? <FileMenu f={{ type: i.open.type, id: i.open.id, name: i.title, version: i.open.version, agentId: i.agentId, kind: i.open.fileKind, pinned: i.pinned }} onChanged={onChanged} onTrashing={onTrashing && ((p) => onTrashing(i, p))}>{card}</FileMenu> : i.external ? <ExternalMenu url={i.external.url}>{card}</ExternalMenu> : card}
    </li>
  )
}

/** A Google item is not ours to delete, but right-click (or the context-menu key) still opens it in the browser or copies its link. */
function ExternalMenu({ url, children }: { url: string; children: React.ReactNode }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null)
  return (
    <span style={{ display: 'contents' }} onContextMenu={(e) => {
      e.preventDefault(); e.stopPropagation()
      const r = e.clientX === 0 && e.clientY === 0 && e.target instanceof Element ? e.target.getBoundingClientRect() : null
      setAt(r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : { x: e.clientX, y: e.clientY })
    }}>
      {children}
      {at && <ContextMenu x={at.x} y={at.y} onClose={() => setAt(null)} items={[
        { label: 'Open in browser', icon: 'panel', onSelect: () => void window.desktop.openWidgetUrl(url).catch(() => {}) },
        { label: 'Copy link', icon: 'copy', onSelect: () => void navigator.clipboard.writeText(url).catch(() => {}) },
      ]} />}
    </span>
  )
}
