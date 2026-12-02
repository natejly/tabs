import { useCallback, useEffect, useRef, useState } from 'react'
import { errText } from '../../api'
import { Icon } from '../../components/icons'
import { askConfirm, Button, SegmentedControl, Skeleton, Spinner } from '../../ui'
import { PptxDoc, type SlideInfo } from './pptxEdit'
import { blockExternalRels, pptxPlainSlides, safeLink, sanitizeTree, type PlainSlide } from './officeSandbox'
import type { OfficeProps } from './types'
import { OfficeToolbar } from './OfficeToolbar'
import { PageCanvas, PdfThumb, PresentMode, useSlidePdf } from './SlidePdf'

const W = 960 // the width slides are laid out at; the stage scales it to fit
const THUMB_W = 148
const MODE_KEY = 'boathouse.office.pptxView'
const HINT_KEY = 'boathouse.office.libreOfficeHintDismissed'
const BIG = 60 * 1024 * 1024
type Mode = 'exact' | 'quick'
const storedMode = (): Mode => { try { return localStorage.getItem(MODE_KEY) === 'quick' ? 'quick' : 'exact' } catch { return 'exact' } }
const hintDismissed = (): boolean => { try { return localStorage.getItem(HINT_KEY) === '1' } catch { return false } }

const PRIVATE_CSS = `
:host { display: block; }
.pptx-preview-wrapper { background: transparent !important; width: ${W}px !important; height: auto !important; overflow: visible !important; }
.pptx-preview-slide-wrapper { margin: 0 !important; box-shadow: 0 0 0 1px rgba(0,0,0,.14), 0 6px 24px rgba(0,0,0,.2); }
.office-blocked { display: inline-block; padding: 2px 8px; border: 1px dashed #888; background: #f3f3f3; color: #555; font: 12px/1.4 system-ui, sans-serif; }
`

/** One slide picture: a scaled copy of the rendered slide (the renderer draws each slide once; the strip shows copies). */
function Thumb({ el, n, on, aspect, onPick }: { el: HTMLElement; n: number; on: boolean; aspect: number; onPick(): void }) {
  const box = useRef<HTMLDivElement>(null)
  const h = Math.round(THUMB_W / aspect)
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

/** One text box of the current slide: a field that commits on blur. */
function ShapeField({ label, text, onCommit }: { label: string; text: string; onCommit(t: string): void }) {
  const [v, setV] = useState(text)
  return (
    <label className="pptx-field">
      <span className="hint">{label}</span>
      <textarea aria-label={label} rows={Math.max(2, Math.min(8, v.split('\n').length + 1))} value={v} spellCheck onChange={(e) => setV(e.target.value)} onBlur={() => { if (v !== text) onCommit(v) }} />
    </label>
  )
}

/**
 * A presentation. When the machine has LibreOffice (the server converts to PDF, sandboxed and cached), the slides on screen are that
 * render: the real fonts, bullets, charts and pictures, drawn by pdf.js at the device pixel ratio. While the conversion runs (and for
 * unsaved text edits) pptx-preview lays slides out offline from the package, in the same stage, and the exact render cross-fades in over it.
 * Like DocxViewer, the untrusted DOM goes through blockExternalRels (no remote picture can resolve) and sanitizeTree.
 * Without LibreOffice the approximate view stays, with a dismissible hint. If the renderer fails, slide text is read straight from the package.
 */
export default function PptxViewer({ load, pdf, exact, fileId, editable, session, version }: OfficeProps) {
  const curBytes = useRef<Uint8Array | null>(null) // the package with our edits; the original from load() until the first one
  const [rev, setRev] = useState(0)
  const [edit, setEdit] = useState(false)
  const [edited, setEdited] = useState(false) // unsaved edits exist: the PDF shows the saved file, so the preview takes over (a save remounts this viewer)
  const [info, setInfo] = useState<SlideInfo[]>([])
  const [editErr, setEditErr] = useState<string | null>(null)
  const chain = useRef<Promise<void>>(Promise.resolve())
  const host = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const strip = useRef<HTMLDivElement>(null)
  const root = useRef<HTMLDivElement>(null)
  const [mode, setModeState] = useState<Mode>(storedMode)
  const [state, setState] = useState<'loading' | 'ok' | 'text'>('loading')
  const [notice, setNotice] = useState<string[]>([])
  const [slides, setSlides] = useState<HTMLElement[]>([])
  const [plain, setPlain] = useState<PlainSlide[]>([])
  const [cur, setCur] = useState(0)
  const [blocked, setBlocked] = useState(0)
  const [approxAspect, setApproxAspect] = useState(16 / 9)
  const [room, setRoom] = useState({ w: 0, h: 0 })
  const [painted, setPainted] = useState(false)
  const [present, setPresent] = useState(false)
  const [hint, setHint] = useState(() => !hintDismissed())
  const [howTo, setHowTo] = useState(false)
  const setMode = (m: Mode) => { setModeState(m); try { localStorage.setItem(MODE_KEY, m) } catch { /* private mode */ } }

  const wantExact = !!pdf && mode === 'exact'
  const pdfKey = fileId && version !== undefined ? `${fileId}:${version}` : undefined
  const sp = useSlidePdf(wantExact, pdfKey, pdf)
  const exactOn = sp.status === 'ready' && !edited && wantExact // the real render is the one on screen
  const showExact = exactOn && painted
  const rendering = wantExact && sp.status === 'loading' && !edited
  useEffect(() => { setPainted(false) }, [sp.doc])

  useEffect(() => {
    let dead = false
    setState('loading'); setNotice([]); setSlides([]); setBlocked(0)
    ;(async () => {
      const buf = curBytes.current ?? (await load())
      if (dead) return
      const text = await pptxPlainSlides(buf).catch(() => [] as PlainSlide[])
      if (dead) return
      setPlain(text)
      const fall = (why: string) => { setNotice([why]); setState('text') }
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
        const h = els[0]!.offsetHeight
        if (h > 0) setApproxAspect(W / h)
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
  }, [load, rev])

  useEffect(() => {
    if (!edit) return
    let dead = false
    void (async () => { try { const d = await PptxDoc.open(curBytes.current ?? (await load())); const s = await d.slides(); if (!dead) setInfo(s) } catch (e) { if (!dead) setEditErr(errText(e)) } })()
    return () => { dead = true }
  }, [edit, rev, load])

  // Edits run one at a time, each on the bytes the last one produced; the preview and the text boxes follow the new package.
  const apply = (fn: (d: PptxDoc) => Promise<void>, then?: () => void) => {
    chain.current = chain.current.then(async () => {
      try {
        const d = await PptxDoc.open(curBytes.current ?? (await load()))
        await fn(d)
        curBytes.current = await d.toBytes()
        setEditErr(null)
        session.markDirty(async () => curBytes.current!)
        setEdited(true)
        then?.()
        setRev((n) => n + 1)
      } catch (e) { setEditErr(errText(e)) }
    })
  }

  // Only the current slide shows (approximate layer); the stage fits it into the room it has, at the real slide ratio.
  useEffect(() => { slides.forEach((s, i) => { s.style.display = i === cur ? 'block' : 'none' }) }, [slides, cur])
  useEffect(() => {
    const b = box.current
    if (!b) return
    const fit = () => setRoom({ w: b.clientWidth, h: b.clientHeight })
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(b)
    return () => ro.disconnect()
  }, [])

  const aspect = sp.aspect ?? approxAspect // the PDF page and the pptx-preview slide are the same presentation size
  const stageW = Math.max(160, Math.floor(Math.min(2000, room.w - 32, (room.h - 24) * aspect)))
  const stageH = Math.round(stageW / aspect)
  const scale = stageW / W
  const thumbH = Math.round(THUMB_W / aspect)

  const count = exactOn && sp.doc ? sp.doc.numPages : slides.length || plain.length
  useEffect(() => { if (count && cur > count - 1) setCur(count - 1) }, [count, cur])
  const go = useCallback((n: number) => setCur(Math.max(0, Math.min(count - 1, n))), [count])
  const canPresent = exactOn && !!sp.doc && painted
  const startPresent = () => { if (canPresent) setPresent(true) }
  const onKey = (e: React.KeyboardEvent) => {
    if ((e.target as Element).closest('input, textarea, select')) return
    const k = e.key
    if (k === 'F5' || ((e.metaKey || e.ctrlKey) && k === 'Enter')) { startPresent(); e.preventDefault(); return }
    if (e.metaKey || e.ctrlKey || e.altKey) return
    if (k === 'ArrowRight' || k === 'ArrowDown' || k === 'PageDown' || (k === ' ' && !(e.target as Element).closest('button'))) go(cur + 1)
    else if (k === 'ArrowLeft' || k === 'ArrowUp' || k === 'PageUp') go(cur - 1)
    else if (k === 'Home') go(0)
    else if (k === 'End') go(count - 1)
    else return
    e.preventDefault()
  }
  const notes = plain[cur]?.notes
  const showStage = state === 'ok' || exactOn
  const noRenderer = exact === 'none'

  const left = <>
    {pdf && <SegmentedControl label="Slide rendering" value={mode} options={[{ value: 'exact', label: 'Exact' }, { value: 'quick', label: 'Quick' }]} onChange={setMode} />}
    {rendering && <span className="hint office-rendering" role="status"><Spinner label="Rendering exact slides" /> Rendering exact slides…</span>}
    {wantExact && sp.status === 'failed' && !edited && <span className="hint" role="status">Exact slides unavailable; showing a preview</span>}
    {edit && showStage && <>
      <Button type="button" size="sm" variant="ghost" aria-label="Move slide up" disabled={cur === 0} onClick={() => apply((d) => d.move(cur, cur - 1), () => setCur(cur - 1))}>Move up</Button>
      <Button type="button" size="sm" variant="ghost" aria-label="Move slide down" disabled={cur >= count - 1} onClick={() => apply((d) => d.move(cur, cur + 1), () => setCur(cur + 1))}>Move down</Button>
      <Button type="button" size="sm" variant="ghost" aria-label="Duplicate slide" onClick={() => apply((d) => d.duplicate(cur), () => setCur(cur + 1))}>Duplicate</Button>
      <Button type="button" size="sm" variant="ghost" aria-label="Delete slide" disabled={count < 2} onClick={() => void askConfirm({ title: `Delete slide ${cur + 1}?`, body: 'The slide is removed from this version. You can restore the earlier version from History.', confirmLabel: 'Delete slide', danger: true }).then((ok) => { if (ok) apply((d) => d.remove(cur), () => setCur(Math.max(0, Math.min(cur, count - 2)))) })}>Delete</Button>
    </>}
  </>
  const indicator = count > 0 && <>
    <Button type="button" variant="ghost" size="sm" className="icon" aria-label="Previous slide" tip="Previous slide" disabled={cur === 0} onClick={() => go(cur - 1)}><Icon name="chevronUp" size={14} /></Button>
    <span className="hint tnum" role="status" aria-live="polite" aria-label={`Slide ${cur + 1} of ${count}`}>{cur + 1} / {count}</span>
    <Button type="button" variant="ghost" size="sm" className="icon" aria-label="Next slide" tip="Next slide" disabled={cur >= count - 1} onClick={() => go(cur + 1)}><Icon name="chevron" size={14} /></Button>
  </>
  const editSlot = <>
    {pdf && <Button type="button" size="sm" variant="ghost" icon="play" aria-label="Present" tip="Present" shortcut="F5" disabled={!canPresent} onClick={startPresent}>Present</Button>}
    {editable && showStage && <Button type="button" size="sm" variant={edit ? 'primary' : 'secondary'} aria-pressed={edit} onClick={() => setEdit(!edit)}>{edit ? 'Done editing' : 'Edit slides'}</Button>}
  </>

  return (
    <div className="office-pptx" ref={root} tabIndex={0} onKeyDown={onKey} data-office="pptx" data-slide-count={count || undefined} data-blocked-external={blocked} data-render={showExact ? 'exact' : 'approx'} data-state={state} aria-label="Presentation">
      <OfficeToolbar label="Slide tools" left={left} indicator={indicator} edit={editSlot} />
      {noRenderer && hint && (
        <div className="sheet-banner hint office-hint" role="note">
          <span className="grow">Install LibreOffice for exact slides.{' '}
            <Button type="button" size="sm" variant="ghost" aria-expanded={howTo} onClick={() => setHowTo(!howTo)}>{howTo ? 'Hide steps' : 'How'}</Button></span>
          <Button type="button" size="sm" variant="ghost" aria-label="Dismiss" tip="Dismiss" icon="x" onClick={() => { setHint(false); try { localStorage.setItem(HINT_KEY, '1') } catch { /* private mode */ } }} />
          {howTo && <span className="office-howto">macOS: <code>brew install --cask libreoffice</code> or download it from libreoffice.org. Linux: <code>sudo apt install libreoffice-impress</code>. Then reopen this file.</span>}
        </div>
      )}
      {notice.map((n) => <div key={n} className="sheet-banner hint" role="status">{n[0]!.toUpperCase() + n.slice(1)}</div>)}
      {edited && wantExact && <div className="sheet-banner hint" role="status">Showing a preview of your unsaved edits. Save to see the exact slides.</div>}
      {edit && <div className="sheet-banner hint" role="note">Text in the boxes below and slide order can be changed here; layout, images and charts are view-only here, use Open in default app for full editing. Every save is a new version.</div>}
      {editErr && <div className="viewer-err error-text" role="alert">{editErr}</div>}
      {state === 'text' && !exactOn && (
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
      <div className="pptx-body" hidden={state === 'text' && !exactOn}>
        <div className="pptx-strip" ref={strip} role="list" aria-label="Slides">
          {state === 'loading' && !exactOn && Array.from({ length: 4 }, (_, i) => <div key={i} className="skeleton pptx-thumb-skel" style={{ width: THUMB_W, height: thumbH }} aria-hidden="true" />)}
          {exactOn && sp.doc
            ? Array.from({ length: sp.doc.numPages }, (_, i) => <PdfThumb key={i} doc={sp.doc!} n={i + 1} w={THUMB_W} h={thumbH} on={i === cur} root={strip} onPick={() => { setCur(i); root.current?.focus() }} />)
            : slides.map((el, i) => <Thumb key={i} el={el} n={i + 1} on={i === cur} aspect={aspect} onPick={() => { setCur(i); root.current?.focus() }} />)}
        </div>
        <div className="pptx-main" ref={box}>
          <div className="pptx-fit" style={{ width: stageW, height: stageH }}>
            {state === 'loading' && !exactOn && <Skeleton height={stageH} />}
            <div className="pptx-approx" style={{ width: W, transform: `scale(${scale})`, transformOrigin: '0 0' }}><div ref={host} /></div>
            {exactOn && sp.doc && <PageCanvas doc={sp.doc} n={cur + 1} w={stageW} h={stageH} className="pptx-exact" style={{ opacity: painted ? 1 : 0 }} onPainted={() => setPainted(true)} />}
          </div>
        </div>
        {edit && (
          <aside className="pptx-edit-panel" aria-label={`Text on slide ${cur + 1}`}>
            {(info[cur]?.shapes ?? []).length === 0 && <p className="hint">This slide has no text boxes.</p>}
            {(info[cur]?.shapes ?? []).map((sh) => <ShapeField key={`${cur}:${sh.index}:${sh.text}`} label={sh.name} text={sh.text} onCommit={(t) => apply((d) => d.setShapeText(cur, sh.index, t))} />)}
          </aside>
        )}
      </div>
      {showStage && notes && <div className="pptx-notes hint" aria-label="Speaker notes"><strong>Notes</strong> <span className="pre-wrap">{notes}</span></div>}
      {present && sp.doc && <PresentMode doc={sp.doc} count={count} cur={cur} aspect={aspect} go={go} onExit={() => setPresent(false)} />}
    </div>
  )
}
