import type { LibraryItem } from '@boathouse/protocol'
import { libraryCategory, type LibraryCategory } from '@boathouse/protocol'
import { useEffect, useRef, useState } from 'react'
import { FileMenu } from './FileMenu'
import { InlineName } from './InlineName'
import { thumbUrl } from './FileThumb'
import { Icon } from './icons'
import { fileIconOf } from '../lib/downloads'
import { badgeOf, baseName, sourceLine } from '../lib/library'
import { CROP_EXT, cropThumb } from '../lib/thumbCrop'
import { qlKey } from '../lib/quicklook'
import { backgroundClick } from '../lib/openClick'
import { ContextMenu, Tip } from '../ui'
import { t } from '../../../shared/i18n'

const key = qlKey
/** Width over height of every card's picture area (CSS `.lib-thumb` says the same). */
const THUMB_ASPECT = 4 / 3
/** Pictures of pages, slides, frames and photos fill the area (top-aligned); the small text-sheet SVGs of md, csv and code fit its width instead, or they would blow up. */
const FILLS = /\.(pdf|pptx?|key|odp|png|jpe?g|gif|webp|avif|bmp|heic|svg|html?|mp4|mov|m4v|webm)$/i
/** Delay (ms) of the first eight tiles on the first load: the steps shrink, so it reads as a wave and the whole entrance ends inside ~300ms. Later tiles arrive with the last. */
export const INTRO_MS = [0, 30, 56, 78, 96, 110, 120, 128]

const THUMB_CATS = new Set<LibraryCategory>(['images', 'documents', 'code', 'spreadsheets', 'media'])
const AUDIO = /\.(mp3|m4a|wav|aac|flac|ogg|opus|aiff)$/i
/** Bars for an audio tile: a fixed shape per name, so the tile does not change between renders. */
const bars = (seed: string) => { let h = 7; for (const c of seed) h = (h * 31 + c.charCodeAt(0)) >>> 0; return Array.from({ length: 28 }, (_, k) => { h = (h * 1103515245 + 12345) >>> 0; return 14 + Math.round(Math.abs(Math.sin(k / 3 + (h % 7))) * 70) }) }

/** One file: its real first page, picture or text snippet (masonry tiles take the preview's own shape), else an extension badge; the name and source sit under it. */
export function LibraryCard({ i, bot, delay, fresh, naming, onNameCommit, onNameCancel, onStartRename, onQuick, onBeside, onChanged, onTrash, onTrashing }: { /** This card's name is being edited in place (Enter confirms, Esc cancels). */ naming?: boolean; onNameCommit?(typed: string): boolean | Promise<boolean>; onNameCancel?(): void; /** F2 on the focused tile. */ onStartRename?(key: string): void; /** A Move to Trash from the menu has started: hide the tile now, restore it if the promise rejects. */ onTrashing?(i: LibraryItem, p: Promise<void>): void; /** Delete / Backspace on the focused tile (files and canvases). */ onTrash?(i: LibraryItem, el: HTMLElement): void; i: LibraryItem; bot?: string; /** Just uploaded: outlined for a moment. */ fresh?: boolean; /** Set only while the grid plays its first-load entrance. */ delay?: number; /** Single click or Space: Quick Look. `from` is the tile's centre for a pointer, null for the keyboard. */ onQuick(i: LibraryItem, from: { x: number; y: number } | null): void; /** Double-click or Enter: straight to the file beside chat. */ onBeside(i: LibraryItem, background?: boolean): void; onChanged(): void }) {
  const name = baseName(i.title)
  const cat = libraryCategory(i)
  const widget = i.open?.type === 'ui' // no picture of it: the tile shows what it says
  const wantsThumb = !!i.open && !widget && THUMB_CATS.has(cat) && !AUDIO.test(i.title) // audio has no picture: it gets the waveform tile
  const ref = useRef<HTMLLIElement>(null)
  const [seen, setSeen] = useState(false)
  const [url, setUrl] = useState<string | null | undefined>(wantsThumb ? undefined : null) // undefined = loading, null = none
  const [painted, setPainted] = useState(false) // the picture has decoded: it fades in over the skeleton's paper
  const [failed, setFailed] = useState(false) // the <img> could not decode: the type icon takes over
  const crop = CROP_EXT.test(i.title)
  const [cropped, setCropped] = useState<string | null | undefined>(undefined) // Word and Excel: the top of the content, zoomed; null = could not crop, show the page
  useEffect(() => {
    if (!crop || !url) return
    let dead = false
    void cropThumb(url, THUMB_ASPECT).then((c) => { if (!dead) setCropped(c) })
    return () => { dead = true }
  }, [crop, url])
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
    onMouseDown: (e: React.MouseEvent) => { if (e.detail > 1) e.preventDefault() }, // the second press of a double-click must not select the text of the page it opens
    onClick: (e: React.MouseEvent<HTMLElement>) => {
      if (backgroundClick(e)) return onBeside(i, true)
      if (e.detail === 0 || e.detail >= 2) return onBeside(i) // Enter on the focused tile (or the second click of a double-click)
      const r = e.currentTarget.getBoundingClientRect()
      onQuick(i, { x: r.left + r.width / 2, y: r.top + r.height / 2 })
    },
    onAuxClick: (e: React.MouseEvent<HTMLElement>) => { if (e.button === 1) { e.preventDefault(); onBeside(i, true) } },
    onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => {
      if (e.key === ' ') { e.preventDefault(); onQuick(i, null) }
      else if (e.key === 'F2' && (i.open?.type === 'file' || i.open?.type === 'canvas') && onStartRename) { e.preventDefault(); onStartRename(i.open.id) }
      else if ((e.key === 'Delete' || e.key === 'Backspace') && (i.open?.type === 'file' || i.open?.type === 'canvas') && onTrash) { e.preventDefault(); onTrash(i, e.currentTarget) }
    },
    onKeyUp: (e: React.KeyboardEvent) => { if (e.key === ' ') e.preventDefault() },
  }
  const src = sourceLine(i, bot)
  const open = i.external ? `Opens in your browser${i.external.account ? ` (${i.external.account})` : ''}` : undefined
  const caption = <span className="lib-card-cap"><span className="lib-card-name">{name}</span><span className="lib-card-src">{i.match ?? src}</span></span>
  const wave = url === null && AUDIO.test(i.title)
  const pic = cropped ?? url
  const thumb = widget && i.preview ? <span className="lib-widget" aria-hidden="true">{i.preview}</span>
    : wave ? <span className={`lib-wave t-${b.tint}`} aria-hidden="true">{bars(i.title).map((h, k) => <i key={k} style={{ height: `${h}%` }} />)}<b>{b.label}</b></span>
    : url === undefined || (crop && url && cropped === undefined) ? <span className="skeleton lib-card-wait" />
    : url === null || failed ? <span className={`lib-fallback t-${b.tint}`} aria-hidden="true"><Icon name={i.kind === 'canvas' ? 'canvas' : fileIconOf(i.title)} size={30} /><b>{b.label}</b></span>
    : <img className={`${painted ? 'lib-img on' : 'lib-img'}${cat === 'images' ? ' photo' : ''}${cropped || i.kind === 'canvas' || FILLS.test(i.title) ? '' : ' fit'}`} src={pic!} alt="" ref={(el) => { if (el?.complete && el.naturalWidth) setPainted(true) }} onLoad={() => setPainted(true)} onError={() => { if (cropped) setCropped(null); else setFailed(true) }} />
  // Every card is one shape: a fixed-ratio picture area over a two-line caption, so a row of cards lines up whatever the files are.
  const card = naming && onNameCommit && onNameCancel ? (
    <div className="lib-card-main">
      <span className="lib-thumb">{thumb}</span>
      <span className="lib-card-cap"><InlineName value={name} label={`Rename ${name}`} onCommit={onNameCommit} onCancel={onNameCancel} /></span>
    </div>
  ) : (
    <Tip label={i.external ? open : name} whenCut={!i.external}><button type="button" className="lib-card-main" data-nav-item="" aria-label={name} {...tile}>
      <span className="lib-thumb">{thumb}{i.pinned && <span className="pin-badge lib-pin" title={t('Pinned')} role="img" aria-label={t('Pinned')}><Icon name="pin" size={12} /></span>}</span>
      {caption}
    </button></Tip>
  )
  return (
    <li className="lib-card" ref={ref} data-fresh={fresh || undefined} style={delay === undefined ? undefined : { '--d': `${delay}ms` } as React.CSSProperties}>
      {i.open ? <FileMenu f={{ type: i.open.type, id: i.open.id, name: i.title, version: i.open.version, agentId: i.agentId, kind: i.open.fileKind, pinned: i.pinned }} onChanged={onChanged} onTrashing={onTrashing && ((p) => onTrashing(i, p))}>{card}</FileMenu> : i.external ? <ExternalMenu url={i.external.url}>{card}</ExternalMenu> : card}
    </li>
  )
}

/** A Google item is not ours to delete, but right-click (or the context-menu key) still opens it in the browser or copies its link. */
export function ExternalMenu({ url, children }: { url: string; children: React.ReactNode }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null)
  return (
    <span style={{ display: 'contents' }} onContextMenu={(e) => {
      e.preventDefault(); e.stopPropagation()
      const r = e.clientX === 0 && e.clientY === 0 && e.target instanceof Element ? e.target.getBoundingClientRect() : null
      setAt(r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : { x: e.clientX, y: e.clientY })
    }}>
      {children}
      {at && <ContextMenu x={at.x} y={at.y} onClose={() => setAt(null)} items={[
        { label: t('Open in browser'), icon: 'panel', onSelect: () => void window.desktop.openWidgetUrl(url).catch(() => {}) },
        { label: t('Copy link'), icon: 'copy', onSelect: () => void navigator.clipboard.writeText(url).catch(() => {}) },
      ]} />}
    </span>
  )
}
