import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { errText } from '../../api'
import { Icon } from '../../components/icons'
import { Button, SegmentedControl, Skeleton } from '../../ui'
import { blockExternalRels, pptxPlainSlides, safeLink, sanitizeTree, type PlainSlide } from './officeSandbox'
import type { OfficeProps } from './types'

const PdfView = lazy(() => import('../docs/PdfView'))
const W = 960 // the width slides are laid out at; the stage scales it to fit
const THUMB_W = 148
const MODE_KEY = 'boathouse.office.pptxFidelity'
const BIG = 60 * 1024 * 1024
type Mode = 'fast' | 'hifi'

const PRIVATE_CSS = `
:host { display: block; }
.pptx-preview-wrapper { background: transparent !important; width: ${W}px !important; height: auto !important; overflow: visible !important; }
.pptx-preview-slide-wrapper { margin: 0 !important; box-shadow: 0 0 0 1px rgba(0,0,0,.14), 0 6px 24px rgba(0,0,0,.2); }
.office-blocked { display: inline-block; padding: 2px 8px; border: 1px dashed #888; background: #f3f3f3; color: #555; font: 12px/1.4 system-ui, sans-serif; }
`

/** One slide picture: a scaled copy of the rendered slide (the renderer draws each slide once; the strip shows copies). */
function Thumb({ el, n, on, onPick }: { el: HTMLElement; n: number; on: boolean; onPick(): void }) {
  const box = useRef<HTMLDivElement>(null)
  const h = Math.round((el.offsetHeight || (W * 9) / 16) * (THUMB_W / W))
  useEffect(() => {
    const b = box.current
    if (!b) return
    const c = el.cloneNode(true) as HTMLElement
    c.style.display = 'block'
    c.style.transform = `scale(${THUMB_W / W})`
    c.style.transformOrigin = '0 0'
    c.style.boxShadow = 'none'
    b.replaceChildren(c)
  }, [el])
  return (
    <button type="button" className={`pptx-thumb${on ? ' on' : ''}`} aria-label={`Slide ${n}`} aria-current={on ? 'true' : undefined} onClick={onPick}>
      <span className="pptx-thumb-n tnum">{n}</span>
      <div ref={box} className="pptx-thumb-pic" style={{ width: THUMB_W, height: h }} aria-hidden="true" />
    </button>
  )
}

/**
 * A presentation: pptx-preview (ISC) lays slides out offline, with a slide strip, prev/next and notes. Like DocxViewer, the untrusted
 * DOM goes through blockExternalRels (no remote picture can resolve) and sanitizeTree. When LibreOffice exists on the machine, a toggle
 * switches to the server's PDF conversion for higher fidelity. If the renderer fails, slide text is read straight from the package.
 */
export default function PptxViewer({ load, pdf }: OfficeProps) {
  const host = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const root = useRef<HTMLDivElement>(null)
  const [mode, setModeState] = useState<Mode>(() => (localStorage.getItem(MODE_KEY) === 'hifi' ? 'hifi' : 'fast'))
  const [state, setState] = useState<'loading' | 'ok' | 'text'>('loading')
  const [notice, setNotice] = useState<string[]>([])
  const [slides, setSlides] = useState<HTMLElement[]>([])
  const [plain, setPlain] = useState<PlainSlide[]>([])
  const [cur, setCur] = useState(0)
  const [blocked, setBlocked] = useState(0)
  const [scale, setScale] = useState(1)
  const setMode = (m: Mode) => { setModeState(m); try { localStorage.setItem(MODE_KEY, m) } catch { /* private mode */ } }
  const hifi = mode === 'hifi' && !!pdf

  useEffect(() => {
    let dead = false
    setState('loading'); setNotice([]); setSlides([]); setCur(0); setBlocked(0)
    ;(async () => {
      const buf = await load()
      if (dead) return
      const text = await pptxPlainSlides(buf).catch(() => [] as PlainSlide[])
      if (dead) return
      setPlain(text)
      const fall = (why: string) => { setNotice([why]); setState('text') }
      if (hifi) return setState('ok') // the PDF view takes over; the plain read above still gives the count and notes
      if (buf.byteLength > BIG) return fall('This presentation is too large to lay out; showing slide text')
      try {
        const safe = await blockExternalRels(buf)
        const { init } = await import('pptx-preview')
        if (dead || !host.current) return
        const sr = host.current.shadowRoot ?? host.current.attachShadow({ mode: 'open' })
        sr.replaceChildren()
        const css = document.createElement('style'); css.textContent = PRIVATE_CSS
        const mount = document.createElement('div')
        sr.append(css, mount)
        const prev = init(mount, { width: W, mode: 'list' })
        const ab = safe.bytes.buffer.slice(safe.bytes.byteOffset, safe.bytes.byteOffset + safe.bytes.byteLength) as ArrayBuffer
        await prev.preview(ab)
        if (dead) return
        const res = sanitizeTree(prev.wrapper as never)
        const els = Array.from(prev.wrapper.querySelectorAll<HTMLElement>(':scope > .pptx-preview-slide-wrapper'))
        if (!els.length) return fall('Could not lay out these slides; showing slide text')
        sr.addEventListener('click', (e) => {
          const link = (e.target as Element).closest?.('a')
          if (!link) return
          e.preventDefault()
          const href = safeLink(link.getAttribute('href'))
          if (href) void window.desktop.openExternal(href).catch(() => {})
        })
        const n = Math.max(safe.images, res.blockedImages)
        setBlocked(n)
        setNotice(n ? [`${n} external image${n === 1 ? '' : 's'} blocked`] : [])
        setSlides(els)
        setState('ok')
      } catch (e) { fall(`Showing slide text (${errText(e)})`) }
    })().catch((e) => { if (!dead) { setNotice([errText(e)]); setState('text') } })
    return () => { dead = true }
  }, [load, hifi])

  // Only the current slide shows; the stage scales it to the room it has.
  useEffect(() => { slides.forEach((s, i) => { s.style.display = i === cur ? 'block' : 'none' }) }, [slides, cur])
  useEffect(() => {
    const b = box.current
    if (!b || !slides.length) return
    const fit = () => {
      const h = slides[0]!.offsetHeight || (W * 9) / 16
      setScale(Math.max(0.2, Math.min(1.6, (b.clientWidth - 32) / W, (b.clientHeight - 24) / h)))
    }
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(b)
    return () => ro.disconnect()
  }, [slides])

  const count = slides.length || plain.length
  const go = useCallback((n: number) => setCur(Math.max(0, Math.min(count - 1, n))), [count])
  const onKey = (e: React.KeyboardEvent) => {
    if ((e.target as Element).closest('input, textarea, select')) return
    const k = e.key
    if (k === 'ArrowRight' || k === 'ArrowDown' || k === 'PageDown' || (k === ' ' && !(e.target as Element).closest('button'))) go(cur + 1)
    else if (k === 'ArrowLeft' || k === 'ArrowUp' || k === 'PageUp') go(cur - 1)
    else if (k === 'Home') go(0)
    else if (k === 'End') go(count - 1)
    else return
    e.preventDefault()
  }
  const h0 = slides[0]?.offsetHeight || (W * 9) / 16
  const notes = plain[cur]?.notes

  return (
    <div className="office-pptx" ref={root} tabIndex={0} onKeyDown={onKey} data-office="pptx" data-slide-count={count || undefined} data-blocked-external={blocked} aria-label="Presentation">
      {notice.map((n) => <div key={n} className="sheet-banner hint" role="status">{n[0]!.toUpperCase() + n.slice(1)}</div>)}
      <div className="office-bar">
        {pdf && <SegmentedControl label="Preview quality" value={mode} options={[{ value: 'fast', label: 'Fast preview' }, { value: 'hifi', label: 'High fidelity (LibreOffice)' }]} onChange={setMode} />}
        <span className="grow" />
        {!hifi && count > 0 && <>
          <Button type="button" variant="ghost" size="sm" className="icon" aria-label="Previous slide" disabled={cur === 0} onClick={() => go(cur - 1)}><Icon name="chevronUp" size={14} /></Button>
          <span className="hint tnum" role="status" aria-live="polite">{cur + 1} / {count}</span>
          <Button type="button" variant="ghost" size="sm" className="icon" aria-label="Next slide" disabled={cur >= count - 1} onClick={() => go(cur + 1)}><Icon name="chevron" size={14} /></Button>
        </>}
      </div>
      {state === 'loading' && <Skeleton lines={6} />}
      {state === 'ok' && hifi && <Suspense fallback={<Skeleton lines={6} />}><PdfView load={pdf!} text="" /></Suspense>}
      {state === 'text' && (
        <div className="slides-list">
          {plain.length === 0 && <p className="hint pad">This presentation has no readable slides.</p>}
          {plain.map((s, i) => (
            <article key={i} className="slide-card" aria-label={`Slide ${i + 1}`}>
              <span className="slide-num tnum">{i + 1}</span>
              <h3 className="slide-title">{s.title || <span className="hint">Untitled slide</span>}</h3>
              {s.text.map((t, j) => <p key={j}>{t}</p>)}
              {s.notes && <details className="slide-notes"><summary>Notes</summary><p className="pre-wrap">{s.notes}</p></details>}
            </article>
          ))}
        </div>
      )}
      <div className="pptx-body" hidden={state !== 'ok' || hifi}>
        <div className="pptx-strip" role="list" aria-label="Slides">{slides.map((el, i) => <Thumb key={i} el={el} n={i + 1} on={i === cur} onPick={() => { setCur(i); root.current?.focus() }} />)}</div>
        <div className="pptx-main" ref={box}>
          <div className="pptx-fit" style={{ width: W * scale, height: h0 * scale }}>
            <div style={{ width: W, transform: `scale(${scale})`, transformOrigin: '0 0' }}><div ref={host} /></div>
          </div>
        </div>
      </div>
      {state === 'ok' && !hifi && notes && <div className="pptx-notes hint" aria-label="Speaker notes"><strong>Notes</strong> <span className="pre-wrap">{notes}</span></div>}
    </div>
  )
}
