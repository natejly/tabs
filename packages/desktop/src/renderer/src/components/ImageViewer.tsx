import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Button, ContextMenu } from '../ui'
import { clampZoom, zoomAt, type View } from '../lib/zoomMath'
import { t } from '../../../shared/i18n'

/** An image's pixels as a PNG blob, through a canvas (fetch() of a blob: or data: url is blocked by the renderer CSP). */
export function srcBlob(src: string): Promise<Blob> {
  return new Promise((res, rej) => {
    const im = new Image()
    im.onload = () => {
      const c = document.createElement('canvas')
      c.width = im.naturalWidth; c.height = im.naturalHeight
      c.getContext('2d')?.drawImage(im, 0, 0)
      c.toBlob((b) => (b ? res(b) : rej(new Error('Could not read the image'))), 'image/png')
    }
    im.onerror = () => rej(new Error('Could not read the image'))
    im.src = src
  })
}

const saveAs = (src: string, name: string) => {
  const a = document.createElement('a')
  a.href = src; a.download = /\.\w{2,5}$/.test(name) ? name : `${name || 'image'}.png`
  document.body.appendChild(a); a.click(); a.remove()
}

/** The picture with zoom and pan: click toggles 1x/2.5x, Ctrl+scroll or pinch zooms at the pointer, drag pans, `+` `-` `0` and the arrow keys (while zoomed) from the keyboard. */
export function ZoomableImage({ src, alt, testid }: { src: string; alt: string; testid?: string }) {
  const [v, setV] = useState<View>({ s: 1, x: 0, y: 0 })
  const box = useRef<HTMLDivElement>(null)
  const drag = useRef<{ x: number; y: number; vx: number; vy: number; moved: boolean } | null>(null)
  useEffect(() => setV({ s: 1, x: 0, y: 0 }), [src])
  const rect = () => box.current!.getBoundingClientRect()
  const at = (cx: number, cy: number, next: number) => { const r = rect(); setV((cur) => zoomAt(cur, next, cx - (r.left + r.width / 2), cy - (r.top + r.height / 2))) }
  useEffect(() => {
    const el = box.current
    if (!el) return
    const wheel = (e: WheelEvent) => { if (!e.ctrlKey && !e.metaKey) return; e.preventDefault(); at(e.clientX, e.clientY, v.s * Math.exp(-e.deltaY * 0.01)) } // a trackpad pinch arrives as ctrl+wheel
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  })
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (t && /input|textarea/i.test(t.tagName)) return
      const r = rect()
      if (e.key === '+' || e.key === '=') at(r.left + r.width / 2, r.top + r.height / 2, v.s * 1.25)
      else if (e.key === '-') at(r.left + r.width / 2, r.top + r.height / 2, v.s / 1.25)
      else if (e.key === '0') setV({ s: 1, x: 0, y: 0 })
      else if (v.s > 1 && e.key.startsWith('Arrow')) setV((c) => ({ ...c, x: c.x + (e.key === 'ArrowLeft' ? 60 : e.key === 'ArrowRight' ? -60 : 0), y: c.y + (e.key === 'ArrowUp' ? 60 : e.key === 'ArrowDown' ? -60 : 0) }))
      else return
      e.preventDefault(); e.stopPropagation()
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  })
  return (
    <div ref={box} className={`iv-stage${v.s > 1 ? ' zoomed' : ''}`}
      onPointerDown={(e) => { if (e.button !== 0) return; drag.current = { x: e.clientX, y: e.clientY, vx: v.x, vy: v.y, moved: false }; e.currentTarget.setPointerCapture(e.pointerId) }}
      onPointerMove={(e) => { const d = drag.current; if (!d) return; if (Math.abs(e.clientX - d.x) + Math.abs(e.clientY - d.y) > 3) d.moved = true; if (d.moved && v.s > 1) setV((c) => ({ ...c, x: d.vx + e.clientX - d.x, y: d.vy + e.clientY - d.y })) }}
      onPointerUp={(e) => { const d = drag.current; drag.current = null; if (d && !d.moved) at(e.clientX, e.clientY, v.s > 1 ? 1 : 2.5) }}>
      <img className="iv-img" src={src} alt={alt} data-testid={testid} draggable={false} style={{ transform: `translate(${v.x}px, ${v.y}px) scale(${clampZoom(v.s)})` }} />
    </div>
  )
}

/** The picture full size over the app: Esc or a click outside closes; arrows move through `count` pictures; Save, Copy image, Add to chat and a right-click menu. */
export function ImageViewer({ src, name, path, url, count = 1, index = 0, onIndex, onClose, opener, onAdd, extra, label = 'picture', paused }: {
  src?: string; name: string; /** A file path or web address the Copy item offers. */ path?: string; url?: string
  count?: number; index?: number; onIndex?(i: number): void; onClose(): void; opener?: HTMLElement
  /** Puts the picture in the composer; absent = no button. */ onAdd?(file: File): void; /** More buttons in the bar. */ extra?: ReactNode; label?: string; /** Another layer (the annotator) owns the keys. */ paused?: boolean
}) {
  const dlg = useRef<HTMLDivElement>(null)
  const [note, setNote] = useState('')
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  useEffect(() => { dlg.current?.focus(); return () => opener?.focus?.() }, [opener])
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (paused) return
      if (e.key === 'Escape') onClose()
      else if (e.key === 'ArrowLeft' && index > 0 && onIndex && !dlg.current?.querySelector('.iv-stage.zoomed')) onIndex(index - 1)
      else if (e.key === 'ArrowRight' && index < count - 1 && onIndex && !dlg.current?.querySelector('.iv-stage.zoomed')) onIndex(index + 1)
      else return
      e.preventDefault(); e.stopPropagation()
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [index, count, onClose, onIndex, paused])
  const say = (t: string) => { setNote(t); setTimeout(() => setNote(''), 2500) }
  const copyImage = () => { if (src) void srcBlob(src).then((b) => navigator.clipboard.write([new ClipboardItem({ 'image/png': b })])).then(() => say('Copied'), () => say('Could not copy the image')) }
  const add = () => { if (src && onAdd) void srcBlob(src).then((b) => { onAdd(new File([b], /\.png$/i.test(name) ? name : `${name || 'image'}.png`, { type: 'image/png' })); say('Added to chat') }, () => say('Could not read the image')) }
  const where = path ?? url
  return createPortal(
    <div className="ui-scrim cc-lb" role="dialog" aria-modal="true" aria-label={`Preview ${name}`} data-testid="cc-lightbox" ref={dlg} tabIndex={-1}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }} onContextMenu={(e) => { if (src) { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY }) } }}>
      <div className="cc-lb-bar">
        <span className="cc-lb-name truncate" title={where ?? name}>{name}{count > 1 ? ` (${index + 1} of ${count})` : ''}</span>
        {note && <span className="hint" role="status">{note}</span>}
        {extra}
        {src && <Button size="sm" variant="ghost" icon="download" onClick={() => saveAs(src, name)}>{t('Save')}</Button>}
        {src && <Button size="sm" variant="ghost" icon="copy" onClick={copyImage}>{t('Copy image')}</Button>}
        {where && <Button size="sm" variant="ghost" icon="copy" onClick={() => void navigator.clipboard?.writeText(where).catch(() => {})}>{path ? t('Copy path') : t('Copy link')}</Button>}
        {onAdd && src && <Button size="sm" variant="ghost" icon="chat" onClick={add}>{t('Add to chat')}</Button>}
        <Button size="sm" variant="ghost" icon="x" aria-label={t('Close preview')} onClick={onClose} />
      </div>
      {index > 0 && onIndex && <Button variant="ghost" icon="chevronLeft" className="cc-lb-nav prev" aria-label={`Previous ${label}`} onClick={() => onIndex(index - 1)} />}
      {src ? <ZoomableImage src={src} alt={name} testid="cc-lightbox-img" /> : <span className="hint">{t('Loading…')}</span>}
      {index < count - 1 && onIndex && <Button variant="ghost" icon="chevron" className="cc-lb-nav next" aria-label={`Next ${label}`} onClick={() => onIndex(index + 1)} />}
      {menu && src && <ContextMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)} items={[
        { label: t('Save image'), icon: 'download', onSelect: () => saveAs(src, name) },
        { label: t('Copy image'), icon: 'copy', onSelect: copyImage },
        ...(where ? [{ label: path ? 'Copy path' : 'Copy link', icon: 'copy' as const, onSelect: () => void navigator.clipboard?.writeText(where).catch(() => {}) }] : []),
        ...(onAdd ? [{ label: t('Add to chat'), icon: 'chat' as const, onSelect: add }] : []),
      ]} />}
    </div>,
    document.body,
  )
}
