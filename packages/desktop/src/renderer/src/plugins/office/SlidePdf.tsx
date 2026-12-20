import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { openPdf, type PDFDocumentProxy } from '../docs/pdfjsLib'
import { cachedPdf, hasCachedPdf } from './pdfCache'
import { t } from '../../../../shared/i18n'

export type SlidePdfState = { doc: PDFDocumentProxy | null; status: 'off' | 'loading' | 'ready' | 'failed'; aspect: number | null }

/**
 * The server's PDF of a presentation as a pdf.js document. `load` is only called when `enabled`; a fresh (not in-session cached) request
 * waits `debounceMs` first so a burst of saves converts once. The document is destroyed on change or unmount.
 */
export function useSlidePdf(enabled: boolean, key: string | undefined, load: (() => Promise<ArrayBuffer>) | undefined, debounceMs = 300): SlidePdfState {
  const [s, setS] = useState<SlidePdfState>({ doc: null, status: 'off', aspect: null })
  const loadRef = useRef(load); loadRef.current = load // callers pass a fresh closure every render
  const has = !!load
  useEffect(() => {
    if (!enabled || !has) { setS({ doc: null, status: 'off', aspect: null }); return }
    let dead = false
    let d: PDFDocumentProxy | undefined
    setS({ doc: null, status: 'loading', aspect: null })
    const t = setTimeout(() => {
      cachedPdf(key, () => loadRef.current!()).then(async (buf) => {
        d = await openPdf(buf)
        if (dead) return void d.destroy()
        const vp = (await d.getPage(1)).getViewport({ scale: 1 })
        if (dead) return void d.destroy()
        setS({ doc: d, status: 'ready', aspect: vp.width / vp.height })
      }).catch(() => { if (!dead) setS({ doc: null, status: 'failed', aspect: null }) })
    }, hasCachedPdf(key) ? 0 : debounceMs)
    return () => { dead = true; clearTimeout(t); void d?.destroy() }
  }, [enabled, key, has, debounceMs])
  return s
}

/**
 * One PDF page drawn at `w` x `h` CSS pixels, crisp at the device pixel ratio. A new page is rendered off screen and swapped in when done,
 * so changing slides never flashes an empty canvas. `paused` (a strip thumbnail not yet scrolled into view) renders nothing.
 */
export function PageCanvas({ doc, n, w, h, paused, className, style, onPainted }: { doc: PDFDocumentProxy; n: number; w: number; h: number; paused?: boolean; className?: string; style?: React.CSSProperties; onPainted?(): void }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const cb = useRef(onPainted); cb.current = onPainted
  useEffect(() => {
    if (paused || w < 1) return
    let dead = false
    let task: { cancel(): void; promise: Promise<unknown> } | undefined
    // Via then(): a destroyed document throws synchronously from getPage.
    Promise.resolve().then(() => doc.getPage(n)).then((page) => {
      if (dead) return
      const dpr = window.devicePixelRatio || 1
      const vp = page.getViewport({ scale: (w * dpr) / page.getViewport({ scale: 1 }).width })
      const off = document.createElement('canvas')
      off.width = Math.max(1, Math.round(vp.width)); off.height = Math.max(1, Math.round(vp.height))
      task = page.render({ canvasContext: off.getContext('2d')!, viewport: vp })
      task.promise.then(() => {
        const c = ref.current
        if (dead || !c) return
        c.width = off.width; c.height = off.height
        c.getContext('2d')!.drawImage(off, 0, 0)
        cb.current?.()
      }).catch(() => {}) // a cancelled render rejects
    }).catch(() => {})
    return () => { dead = true; task?.cancel() }
  }, [doc, n, w, h, paused])
  return <canvas ref={ref} className={className} style={{ width: w, height: h, ...style }} aria-hidden="true" />
}

/** A real, lazily rendered slide picture for the strip. */
export function PdfThumb({ doc, n, w, h, on, onPick, root }: { doc: PDFDocumentProxy; n: number; w: number; h: number; on: boolean; onPick(): void; root: React.RefObject<HTMLElement> }) {
  const box = useRef<HTMLButtonElement>(null)
  const [seen, setSeen] = useState(false) // once drawn it stays drawn: scrolling back is free
  useEffect(() => {
    const el = box.current
    if (!el || seen) return
    const io = new IntersectionObserver(([e]) => { if (e?.isIntersecting) setSeen(true) }, { root: root.current, rootMargin: '200px 0px' })
    io.observe(el)
    return () => io.disconnect()
  }, [seen, root])
  return (
    <button ref={box} type="button" className={`pptx-thumb${on ? ' on' : ''}`} aria-label={`Slide ${n}`} aria-current={on ? 'true' : undefined} onClick={onPick} data-thumb="pdf">
      <span className="pptx-thumb-n tnum">{n}</span>
      <div className="pptx-thumb-pic" style={{ width: w, height: h }} aria-hidden="true">
        <PageCanvas doc={doc} n={n} w={w} h={h} paused={!seen} />
      </div>
    </button>
  )
}

/**
 * Presenter-style full screen: black, the slide letterboxed, click or Right/Down/PageDown/Space to advance, shift+click or Left/Up/PageUp to go back,
 * Home/End, Esc to leave. Uses the element's Fullscreen API when the window allows it; otherwise (or on top of it) the overlay is a fixed layer.
 */
export function PresentMode({ doc, count, cur, aspect, go, onExit }: { doc: PDFDocumentProxy; count: number; cur: number; aspect: number; go(n: number): void; onExit(): void }) {
  const el = useRef<HTMLDivElement>(null)
  const [vp, setVp] = useState({ w: window.innerWidth, h: window.innerHeight })
  const live = useRef({ cur, count, go, onExit }); live.current = { cur, count, go, onExit }
  useEffect(() => {
    const node = el.current
    let entered = false
    const size = () => setVp({ w: window.innerWidth, h: window.innerHeight })
    const fs = () => { if (document.fullscreenElement === node) { entered = true; size() } else if (entered) live.current.onExit() }
    document.addEventListener('fullscreenchange', fs)
    window.addEventListener('resize', size)
    void Promise.resolve(node?.requestFullscreen?.()).catch(() => { /* the fixed overlay is the fallback */ })
    const key = (e: KeyboardEvent) => {
      const { cur: c, count: n, go: g, onExit: x } = live.current
      const k = e.key
      if (k === 'Escape') x()
      else if (k === 'ArrowRight' || k === 'ArrowDown' || k === 'PageDown' || k === ' ' || k === 'Enter') g(Math.min(n - 1, c + 1))
      else if (k === 'ArrowLeft' || k === 'ArrowUp' || k === 'PageUp' || k === 'Backspace') g(Math.max(0, c - 1))
      else if (k === 'Home') g(0)
      else if (k === 'End') g(n - 1)
      else return
      e.preventDefault(); e.stopPropagation()
    }
    window.addEventListener('keydown', key, true)
    return () => {
      document.removeEventListener('fullscreenchange', fs)
      window.removeEventListener('resize', size)
      window.removeEventListener('keydown', key, true)
      if (document.fullscreenElement === node) void document.exitFullscreen().catch(() => {})
    }
  }, [])
  const w = Math.floor(Math.min(vp.w, vp.h * aspect)), h = Math.floor(w / aspect)
  return createPortal(
    <div ref={el} className="pptx-present" role="dialog" aria-label={t('Presentation')} aria-modal="true" data-present="1"
      onClick={(e) => go(e.shiftKey ? Math.max(0, cur - 1) : Math.min(count - 1, cur + 1))}>
      <PageCanvas doc={doc} n={cur + 1} w={w} h={h} className="pptx-present-slide" />
      <span className="pptx-present-n tnum" role="status" aria-live="polite">{cur + 1} / {count}</span>
    </div>,
    document.body,
  )
}
