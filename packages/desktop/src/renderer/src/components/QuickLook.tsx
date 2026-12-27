import type { LibraryItem } from '@boathouse/protocol'
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { api, errText } from '../api'
import { badgeOf, baseName } from '../lib/library'
import { fadeAway } from '../lib/motion'
import { counter, excerpt, mediaType, previewMode, qlKey, when } from '../lib/quicklook'
import { Avatar, modalOpen, Button } from '../ui'
import { Markdown } from './Markdown'
import { saveFile, TrashDialog } from './FileMenu'
import { thumbUrl } from './FileThumb'
import { Icon } from './icons'
import { t } from '../../../shared/i18n'
import './quicklook.css'

const OfficeQuick = lazy(() => import('../plugins/office/QuickPreview').then((m) => ({ default: m.OfficeQuick })))
const LegacyQuick = lazy(() => import('../plugins/office/QuickPreview').then((m) => ({ default: m.LegacyQuick })))
const PdfQuick = lazy(() => import('../plugins/office/QuickPreview').then((m) => ({ default: m.PdfQuick })))
const VIEWERS = { office: OfficeQuick, legacy: LegacyQuick, pdf: PdfQuick }

type Bot = Parameters<typeof Avatar>[0]['agent'] & { name?: string }
type Shown = { url?: string; text?: string; cut?: boolean; failed?: boolean }

/** The large preview: the picture, a player, readable text, or the server's thumbnail. ponytail: media loads whole into memory, a ranged stream route if videos get big. */
function Preview({ i }: { i: LibraryItem }) {
  const o = i.open!
  const mode = previewMode(i)
  const Viewer = mode === 'office' || mode === 'legacy' || mode === 'pdf' ? VIEWERS[mode] : undefined
  const [s, setS] = useState<Shown | null>(null)
  useEffect(() => {
    if (Viewer) return
    let dead = false
    let obj: string | undefined
    const done = (v: Shown) => { if (!dead) setS(v) }
    const thumb = () => void thumbUrl(o.type, o.id, o.version).then((u) => done(u ? { url: u } : { failed: true }))
    setS(null)
    if (mode === 'image' || mode === 'audio' || mode === 'video') {
      api.bytes(`/api/files/${o.id}/blob`).then((b) => { obj = URL.createObjectURL(new Blob([b], { type: mediaType(i.title) })); if (dead) URL.revokeObjectURL(obj); else setS({ url: obj }) })
        .catch(() => (mode === 'image' ? thumb() : done({ failed: true })))
    } else if (mode === 'md' || mode === 'text') {
      (o.type === 'doc' ? api.document(o.id).then((d) => d.content) : o.type === 'ui' ? api.genui(o.id).then((u) => u.fallback) : api.file(o.id).then((f) => f.text))
        .then((t) => (t ? done(excerpt(t)) : thumb())).catch(() => done({ failed: true }))
    } else thumb()
    return () => { dead = true; if (obj) URL.revokeObjectURL(obj) }
  }, [Viewer, mode, o.type, o.id, o.version, i.title])
  if (Viewer) return <Suspense fallback={<span className="skeleton ql-wait" aria-label={t('Loading preview')} />}><Viewer id={o.id} name={baseName(i.title)} /></Suspense>
  if (!s) return <span className="skeleton ql-wait" aria-label={t('Loading preview')} />
  if (s.failed) { const b = badgeOf(i); return <span className="ql-none"><span className={`lib-badge t-${b.tint}`}>{b.label}</span>{t('No preview. Open it in a new tab to read it.')}</span> }
  if (s.text !== undefined) return (
    <div className="ql-paper" tabIndex={0} aria-label={`Preview of ${baseName(i.title)}`}>
      {mode === 'md' ? <Markdown text={s.text} /> : <pre className="ql-code">{s.text}</pre>}
      {s.cut && <p className="ql-cut">{t('Showing the start. Open it in a new tab for the whole file.')}</p>}
    </div>
  )
  if (mode === 'audio') return <audio className="ql-audio" src={s.url} controls autoPlay={false} />
  if (mode === 'video') return <video className="ql-media" src={s.url} controls />
  return <img className={mode === 'image' ? 'ql-img' : 'ql-img ql-page'} src={s.url} alt={baseName(i.title)} draggable={false} />
}

const FOCUSABLE = 'button:not(:disabled),input:not(:disabled),[tabindex]:not([tabindex="-1"]),audio[controls],video[controls]'

/** Library Quick Look: a blocking dialog over the grid. ←/→ move through `list` (the filtered grid), Esc and Space close, double-click opens it in a new tab. `at` is where a pointer opened it (the tile's centre: the panel grows from there); null = keyboard, no motion. */
export function QuickLook({ list, index, bots, at, onStep, onClose, onBeside, onAsk, onChanged }: {
  list: LibraryItem[]; index: number; bots: Bot[]; at: { x: number; y: number } | null
  onStep(d: 1 | -1): void; onClose(): void; onBeside(i: LibraryItem): void; onAsk(i: LibraryItem): void; onChanged(): void
}) {
  const i = list[index]
  const panel = useRef<HTMLDivElement>(null), scrim = useRef<HTMLDivElement>(null)
  const born = useRef(performance.now())
  const [trash, setTrash] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const fn = useRef({ onStep, onClose })
  fn.current = { onStep, onClose }
  useLayoutEffect(() => { // grow from the tile: origin in the panel's own coordinates
    const el = panel.current
    if (!el) return
    el.focus()
    if (at) { const r = el.getBoundingClientRect(); el.style.transformOrigin = `${at.x - r.left}px ${at.y - r.top}px` }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => { const s = scrim.current, p = panel.current; return () => { if (s && p) fadeAway(s, p) } }, []) // closed by the mouse: fades like every dialog (ui/Dialog.tsx)
  useEffect(() => setErr(null), [i && qlKey(i)])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (modalOpen()) return // the delete confirm owns the keys
      const el = panel.current
      const t = e.target as HTMLElement | null
      const own = (k: string) => { e.preventDefault(); e.stopPropagation(); if (k === 'x') fn.current.onClose(); else fn.current.onStep(k === 'l' ? -1 : 1) }
      if (e.key === 'Escape') return own('x')
      if (e.key === ' ' && (t === el || t === document.body)) return own('x')
      if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !t?.closest('input, textarea, audio, video')) return own(e.key === 'ArrowLeft' ? 'l' : 'r')
      if (e.key !== 'Tab' || !el) return
      const items = [...el.querySelectorAll<HTMLElement>(FOCUSABLE)]
      if (!items.length) { e.preventDefault(); return }
      const a = items[0]!, z = items[items.length - 1]!
      if (e.shiftKey && (document.activeElement === a || document.activeElement === el)) { e.preventDefault(); z.focus() }
      else if (!e.shiftKey && (document.activeElement === z || !el.contains(document.activeElement))) { e.preventDefault(); a.focus() }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])
  if (!i?.open) return null
  const o = i.open
  const bot = bots.find((b) => b.id === i.agentId)
  const name = baseName(i.title)
  const isFile = o.type === 'file'
  const ref = { type: o.type, id: o.id, name: i.title }
  return (
    <div className="ql" onMouseDown={(e) => { if (e.detail > 1 && at && performance.now() - born.current < 600) e.preventDefault() }} /* that same second press must not select the text it lands on */ onClickCapture={(e) => {
      if (e.detail >= 2 && at && performance.now() - born.current < 600) { e.stopPropagation(); onBeside(i) } // the second click of a double-click landed on the overlay or a button in the panel (a short preview puts Download under the pointer): it opens in a new tab, nothing else fires
    }} onClick={(e) => {
      if (e.target === e.currentTarget || (e.target as HTMLElement).classList.contains('ql-scrim')) onClose()
    }}>
      <div ref={scrim} className="ql-scrim" aria-hidden="true" />
      <div ref={panel} className="ql-panel" role="dialog" aria-modal="true" aria-label={`Quick Look: ${name}`} tabIndex={-1} data-at={at ? '' : undefined}>
        <header className="ql-head">
          <div className="ql-who">
            <span className="ql-name truncate" title={i.title}>{name}</span>
            <span className="ql-meta">{bot && <Avatar agent={bot} size={20} />}<span className="truncate">{[bot?.name, when(i.updatedAt)].filter(Boolean).join(' · ')}</span></span>
          </div>
          <span className="ql-count tnum" aria-live="polite">{counter(index, list.length)}</span>
          <Button type="button" aria-label={t('Close')} tip="Close (Esc)" onClick={onClose} variant="ghost" size="sm" className="icon"><Icon name="x" size={16} /></Button>
        </header>
        <div className="ql-body">
          <button type="button" className="ql-nav prev" aria-label={t('Previous file')} disabled={index <= 0} onClick={() => onStep(-1)}><span className="chev-back"><Icon name="chevron" size={16} /></span></button>
          <div className="ql-stage" key={qlKey(i) + (o.version ?? '')}><Preview i={i} /></div>
          <button type="button" className="ql-nav next" aria-label={t('Next file')} disabled={index >= list.length - 1} onClick={() => onStep(1)}><Icon name="chevron" size={16} /></button>
        </div>
        <footer className="ql-actions">
          <Button type="button" onClick={() => onBeside(i)}><Icon name="panel" size={14} />{previewMode(i) === 'office' ? t('Open to edit') : t('Open in new tab')}</Button>
          <Button type="button" disabled={!bot || !isFile} tip={!isFile ? 'Only files can be attached' : undefined} onClick={() => onAsk(i)}><Icon name="chat" size={14} />{bot ? `Ask ${bot.name} about this` : t('Ask about this')}</Button>
          <span className="grow" />
          {err && <span className="error-text ql-err" role="alert">{err}</span>}
          {(isFile || o.type === 'canvas') && <Button type="button" onClick={() => void saveFile(ref).catch((e) => setErr(errText(e)))} variant="ghost"><Icon name="arrowIn" size={14} />{t('Download')}</Button>}
          <Button type="button" onClick={() => setTrash(true)} variant="ghost"><Icon name="trash" size={14} />{o.type === 'ui' ? t('Delete') : t('Move to Trash')}</Button>
        </footer>
      </div>
      {trash && <TrashDialog f={ref} onClose={() => setTrash(false)} done={(p) => void p.then(onChanged).catch((e) => setErr(errText(e)))} />}
    </div>
  )
}
