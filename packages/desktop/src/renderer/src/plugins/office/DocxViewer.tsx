import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { errText } from '../../api'
import { Button, Skeleton, Spinner } from '../../ui'
import { DocxDoc, type DocPara, type Flag, type StyleChoice } from './docxEdit'
import { blockExternalRels, docxPlainText, safeLink, sanitizeTree } from './officeSandbox'
import type { OfficeProps } from './types'
import { OfficeToolbar } from './OfficeToolbar'
import { LibreOfficeHint } from './OfficeHint'
import { DocxPages } from './DocxPages'
import { useSlidePdf } from './SlidePdf'
import { t } from '../../../../shared/i18n'

const BIG = 40 * 1024 * 1024
const ZOOM_KEY = 'boathouse.office.docxZoom'
const ZMIN = 0.25, ZMAX = 3, FIT_MIN = 0.3, FIT_MAX = 1.5, LETTER_PX = 816 // 8.5in at 96dpi: the placeholder before any page size is known
type ZoomMode = 'fit' | number
const clampZ = (n: number) => Math.max(ZMIN, Math.min(ZMAX, Math.round(n * 100) / 100))
const storedZoom = (): ZoomMode => { try { const n = Number(localStorage.getItem(ZOOM_KEY)); return n >= ZMIN && n <= ZMAX ? n : 'fit' } catch { return 'fit' } }

/** Page cards on a quiet desk. Dark mode keeps a light paper with dark text: a Word page is white by design, and recolouring would change what the author made. */
const SHADOW_CSS = `
:host { display: block; }
.desk { padding: 16px 12px 32px; }
.docx-wrapper section.docx p, .docx-wrapper section.docx span { background: transparent; }
.stage { transform-origin: top center; }
.docx-wrapper { background: transparent !important; padding: 0 !important; display: flex; flex-flow: column; align-items: center; gap: 14px; }
.docx-wrapper > section.docx { background: #fff; color: #1a1a1a; box-shadow: 0 0 0 1px rgba(0,0,0,.12), 0 6px 24px rgba(0,0,0,.18); margin: 0 !important; flex: none; overflow-wrap: anywhere; }
.docx-wrapper img { max-width: 100%; }
.docx-wrapper a { cursor: pointer; }
.office-blocked { display: inline-block; padding: 2px 8px; border: 1px dashed #888; border-radius: 4px; background: #f3f3f3; color: #555; font: 12px/1.4 system-ui, sans-serif; }
`

/**
 * A Word document laid out by docx-preview (styles, tables, pictures, headers and footers, footnotes, page breaks), fully offline.
 *
 * Where the untrusted DOM lives: a shadow root in the app page, not a sandboxed iframe. The renderer's CSP is `frame-src canvas:`, so a
 * srcdoc/blob iframe would not load without loosening it for every window. The shadow root plus three walls does the same job:
 * (1) blockExternalRels removes every external relationship from the package before docx-preview reads it, so no picture or
 * template can name a network address; (2) sanitizeTree strips scripts, handlers, frames, forms and any non-local URL from the result
 * (a script element never runs from a DOM we build, and the page CSP `script-src 'self'` would refuse inline code anyway);
 * (3) the CSP's `img-src 'self' data: blob:` refuses http images even if one slipped through. Links open only through the OS on click.
 */
/** One paragraph in the edit list: a plain-text field (commits on blur or Enter) with its own quick formatting. Locked paragraphs say why. */
function ParaRow({ p, ids, onText, onFlag, onStyle }: { p: DocPara; ids: { h1?: string; h2?: string }; onText(i: number, t: string): void; onFlag(i: number, f: Flag, on: boolean): void; onStyle(i: number, c: StyleChoice): void }) {
  const [v, setV] = useState(p.text)
  useEffect(() => setV(p.text), [p.text])
  if (p.readOnly) return <div className="docx-prow locked" data-locked="1"><span className="hint" title={`This paragraph ${p.readOnly}`}>{t('Locked: {readOnly}', { readOnly: p.readOnly })}</span><div className="docx-prow-text pre-wrap">{p.text || ' '}</div></div>
  const commit = () => { if (v !== p.text) onText(p.index, v) }
  return (
    <div className={`docx-prow${p.heading ? ' heading' : ''}`}>
      <div className="docx-ptools" role="toolbar" aria-label={`Format paragraph ${p.index + 1}`}>
        <Button type="button" size="sm" variant={p.bold ? 'primary' : 'ghost'} aria-pressed={p.bold} aria-label={t('Bold')} onMouseDown={(e) => e.preventDefault()} onClick={() => onFlag(p.index, 'b', !p.bold)}><b>B</b></Button>
        <Button type="button" size="sm" variant={p.italic ? 'primary' : 'ghost'} aria-pressed={p.italic} aria-label={t('Italic')} onMouseDown={(e) => e.preventDefault()} onClick={() => onFlag(p.index, 'i', !p.italic)}><i>I</i></Button>
        <Button type="button" size="sm" variant={p.heading === 1 ? 'primary' : 'ghost'} disabled={!ids.h1} aria-label={t('Heading 1')} onMouseDown={(e) => e.preventDefault()} onClick={() => onStyle(p.index, p.heading === 1 ? 'normal' : 'h1')}>H1</Button>
        <Button type="button" size="sm" variant={p.heading === 2 ? 'primary' : 'ghost'} disabled={!ids.h2} aria-label={t('Heading 2')} onMouseDown={(e) => e.preventDefault()} onClick={() => onStyle(p.index, p.heading === 2 ? 'normal' : 'h2')}>H2</Button>
        <Button type="button" size="sm" variant="ghost" aria-label={t('Normal')} onMouseDown={(e) => e.preventDefault()} onClick={() => onStyle(p.index, 'normal')}>{t('Normal')}</Button>
      </div>
      <textarea className="docx-pin" aria-label={`Paragraph ${p.index + 1}`} rows={Math.max(1, Math.min(8, Math.ceil(v.length / 48) + v.split('\n').length - 1))} value={v} spellCheck onChange={(e) => setV(e.target.value)} onBlur={commit}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); commit(); e.currentTarget.blur() } }} />
    </div>
  )
}

export default function DocxViewer({ load, name, editable, session, pdf, exact, fileId, version }: OfficeProps) {
  const curBytes = useRef<Uint8Array | null>(null) // the package with our edits; the original from load() until the first one
  const [rev, setRev] = useState(0)
  const [edit, setEdit] = useState(false)
  const [edited, setEdited] = useState(false) // unsaved edits exist: the PDF shows the saved file, so the preview takes over (a save remounts this viewer)
  const [paras, setParas] = useState<DocPara[]>([])
  const [ids, setIds] = useState<{ h1?: string; h2?: string }>({})
  const [editErr, setEditErr] = useState<string | null>(null)
  const chain = useRef<Promise<void>>(Promise.resolve())
  const host = useRef<HTMLDivElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const root = useRef<HTMLDivElement>(null)
  const [state, setState] = useState<'loading' | 'ok' | 'text'>('loading')
  const [notice, setNotice] = useState<string[]>([])
  const [text, setText] = useState<string[]>([])
  const [zoomMode, setZoomMode] = useState<ZoomMode>(storedZoom)
  const [count, setCount] = useState(0)
  const [cur, setCur] = useState(0)
  const [typed, setTyped] = useState<string | null>(null)
  const [boxW, setBoxW] = useState(0)
  const [approxBase, setApproxBase] = useState(0)
  const [pdfBase, setPdfBase] = useState(0)
  const [painted, setPainted] = useState(false)
  const [live, setLive] = useState(false) // the exact pages are in flow and the preview is hidden
  const stage = useRef<HTMLElement | null>(null)
  const ratio = useRef(0) // scroll position as a fraction of the content, so a zoom or the swap to the exact pages keeps your place

  const pdfKey = fileId && version !== undefined ? `${fileId}:${version}` : undefined
  const sp = useSlidePdf(!!pdf, pdfKey, pdf)
  const exactOn = sp.status === 'ready' && !edited && !!sp.doc
  const rendering = !!pdf && sp.status === 'loading' && !edited
  useEffect(() => { setPainted(false) }, [sp.doc])
  useEffect(() => {
    if (!exactOn || !painted) return void setLive(false)
    if (state !== 'ok') return void setLive(true)
    const t = setTimeout(() => setLive(true), 260) // after the cross-fade
    return () => clearTimeout(t)
  }, [exactOn, painted, state])

  const baseW = (exactOn && pdfBase) || approxBase || LETTER_PX
  const scale = zoomMode === 'fit' ? Math.max(FIT_MIN, Math.min(FIT_MAX, boxW ? (boxW - 24) / baseW : 1)) : zoomMode
  const scaleRef = useRef(scale); scaleRef.current = scale
  const setZoom = useCallback((m: ZoomMode) => {
    const v = m === 'fit' ? m : clampZ(m)
    setZoomMode(v)
    try { localStorage.setItem(ZOOM_KEY, String(v)) } catch { /* private mode */ }
  }, [])

  useEffect(() => {
    let dead = false
    setState('loading'); setNotice([]); setCount(0)
    ;(async () => {
      const buf = curBytes.current ?? (await load())
      if (dead) return
      const fall = async (why: string) => { const t = await docxPlainText(buf).catch(() => []); if (!dead) { setText(t); setNotice([why]); setState('text') } }
      if (buf.byteLength > BIG) return fall('This document is too large to lay out; showing plain text')
      try {
        const safe = await blockExternalRels(buf)
        const { renderAsync } = await import('docx-preview')
        if (dead || !host.current) return
        const root = host.current.shadowRoot ?? host.current.attachShadow({ mode: 'open' })
        root.replaceChildren()
        const css = document.createElement('style'); css.textContent = SHADOW_CSS
        const desk = document.createElement('div'); desk.className = 'desk'
        const st = document.createElement('div'); st.className = 'stage'
        const styles = document.createElement('div'), body = document.createElement('div')
        st.append(body); desk.append(styles, st); root.append(css, desk)
        // Paper-size pages with their margins, headers, footers, footnotes and endnotes; page breaks where the author put them, and where Word last laid them out.
        await renderAsync(safe.bytes, body, styles, { className: 'docx', inWrapper: true, breakPages: true, ignoreLastRenderedPageBreak: false, ignoreWidth: false, ignoreHeight: false, renderHeaders: true, renderFooters: true, renderFootnotes: true, renderEndnotes: true, useBase64URL: false, experimental: false })
        if (dead) return
        const a = sanitizeTree(body as never), b = sanitizeTree(styles as never)
        const blocked = Math.max(safe.images, a.blockedImages) + b.blockedImages
        setNotice([...(blocked ? [`${blocked} external image${blocked === 1 ? '' : 's'} blocked`] : []), ...(safe.other ? [`${safe.other} external link${safe.other === 1 ? '' : 's'} to remote content blocked`] : [])])
        // Clicks never navigate the app: a link opens in the OS browser, and only if it is http(s) or mailto.
        root.addEventListener('click', (e) => {
          const link = (e.target as Element).closest?.('a')
          if (!link) return
          e.preventDefault()
          const href = safeLink(link.getAttribute('href'))
          if (href) void window.desktop.openExternal(href).catch(() => {})
        })
        stage.current = st
        setCount(body.querySelectorAll('section.docx').length)
        setState('ok')
      } catch (e) { await fall(`Showing plain text (${errText(e)})`) }
    })().catch((e) => { if (!dead) { setNotice([errText(e)]); setState('text') } })
    return () => { dead = true }
  }, [load, rev])

  // The paragraph list for the edit panel follows the package.
  useEffect(() => {
    if (!edit) return
    let dead = false
    void (async () => {
      try { const d = await DocxDoc.open(curBytes.current ?? (await load())); if (!dead) { setParas(d.paragraphs()); setIds(d.styleIds()) } } catch (e) { if (!dead) setEditErr(errText(e)) }
    })()
    return () => { dead = true }
  }, [edit, rev, load])

  // Edits run one at a time, each on the bytes the last one produced.
  const apply = (fn: (d: DocxDoc) => boolean | void) => {
    chain.current = chain.current.then(async () => {
      try {
        const d = await DocxDoc.open(curBytes.current ?? (await load()))
        if (fn(d) === false) return setEditErr('This document has no such style')
        if (!d.dirty) return
        curBytes.current = await d.toBytes()
        setEditErr(null)
        session.markDirty(async () => curBytes.current!)
        setEdited(true)
        setRev((n) => n + 1)
      } catch (e) { setEditErr(errText(e)) }
    })
  }

  // The room the pages sit in (Fit follows it).
  useEffect(() => {
    const box = scroll.current
    if (!box) return
    const ro = new ResizeObserver(() => setBoxW(box.clientWidth))
    ro.observe(box); setBoxW(box.clientWidth)
    return () => ro.disconnect()
  }, [])

  // Zoom the preview by scaling the page stack (CSS zoom keeps layout size honest for scrolling); the exact pages are sized in React.
  // Measured at zoom 1 first, so the paper width is the document's own.
  useLayoutEffect(() => {
    const st = stage.current
    if (state !== 'ok' || !st || live) return
    st.style.setProperty('zoom', '1')
    const w = (st.querySelector('section.docx') as HTMLElement | null)?.offsetWidth || 0
    if (w && w !== approxBase) setApproxBase(w)
    st.style.setProperty('zoom', String(scale))
  }, [state, scale, live, rev, approxBase])

  // Keep your place: after a zoom, the swap to the exact pages, or back to the preview, scroll to the same fraction of the document.
  const view = live ? 'pdf' : 'approx'
  useLayoutEffect(() => {
    const box = scroll.current
    if (box && box.scrollHeight > box.clientHeight) box.scrollTop = ratio.current * box.scrollHeight
  }, [scale, view])

  // Where you are: the last page whose top is above 35% of the window.
  const pageEls = useCallback((): HTMLElement[] => {
    const src: ParentNode | null | undefined = live ? scroll.current : host.current?.shadowRoot
    return Array.from(src?.querySelectorAll<HTMLElement>(live ? '.docx-pdf-page' : 'section.docx') ?? [])
  }, [live])
  const track = useCallback(() => {
    const box = scroll.current
    if (!box) return
    if (box.scrollHeight) ratio.current = box.scrollTop / box.scrollHeight
    const line = box.getBoundingClientRect().top + box.clientHeight * 0.35
    const els = pageEls()
    let n = 0
    for (let i = 0; i < els.length; i++) { if (els[i]!.getBoundingClientRect().top <= line) n = i; else break }
    setCur(n)
  }, [pageEls])
  useEffect(() => {
    const box = scroll.current
    if (!box) return
    let raf = 0
    const q = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; track() }) }
    box.addEventListener('scroll', q, { passive: true })
    q()
    return () => { box.removeEventListener('scroll', q); if (raf) cancelAnimationFrame(raf) }
  }, [track, state, live, scale])
  const pages = exactOn && sp.doc ? sp.doc.numPages : count
  const goTo = (n: number) => {
    const box = scroll.current, el = pageEls()[Math.max(0, Math.min(pages - 1, n - 1))]
    if (box && el) box.scrollTop += el.getBoundingClientRect().top - box.getBoundingClientRect().top - 12
  }

  // Ctrl/Cmd + wheel (and a trackpad pinch, which arrives as one) zooms the pages instead of the app.
  useEffect(() => {
    const box = scroll.current
    if (!box) return
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      setZoom(scaleRef.current * Math.exp(-e.deltaY * 0.01))
    }
    box.addEventListener('wheel', wheel, { passive: false })
    return () => box.removeEventListener('wheel', wheel)
  }, [setZoom])

  const onKey = (e: React.KeyboardEvent) => {
    if (!(e.metaKey || e.ctrlKey) || e.altKey || (e.target as Element).closest('input, textarea, select')) return
    const k = e.key
    if (k === '=' || k === '+') setZoom(scale + 0.1)
    else if (k === '-' || k === '_') setZoom(scale - 0.1)
    else if (k === '0') setZoom('fit')
    else return
    e.preventDefault(); e.stopPropagation()
  }

  const showPages = state === 'ok' || exactOn
  const left = <>
    {rendering && <span className="hint office-rendering" role="status"><Spinner label={t('Rendering exact pages')} /> {t('Rendering exact pages…')}</span>}
    {!!pdf && sp.status === 'failed' && !edited && <span className="hint" role="status">{t('Exact pages unavailable; showing a preview')}</span>}
  </>
  const indicator = pages > 0 && (
    <span className="hint tnum office-pager" role="group" aria-label={`Page ${cur + 1} of ${pages}`}>
      {t('Page')} <input className="office-page-input" type="text" inputMode="numeric" aria-label={t('Go to page')} value={typed ?? String(cur + 1)}
        onChange={(e) => setTyped(e.target.value.replace(/\D/g, ''))} onBlur={() => setTyped(null)}
        onKeyDown={(e) => { if (e.key === 'Enter') { const n = Number(typed); if (n >= 1) goTo(n); setTyped(null); e.currentTarget.blur() } else if (e.key === 'Escape') { setTyped(null); e.currentTarget.blur() } }} /> {t('of {pages}', { pages })}
    </span>
  )
  const editSlot = editable && showPages && <Button type="button" size="sm" variant={edit ? 'primary' : 'secondary'} aria-pressed={edit} onClick={() => setEdit(!edit)}>{edit ? t('Done editing') : t('Edit text')}</Button>

  return (
    <div className="office-docx" ref={root} tabIndex={-1} onKeyDown={onKey} data-office="docx" data-page-count={pages || undefined} data-page-cur={pages ? cur + 1 : undefined} data-render={live ? 'exact' : 'approx'} data-state={state} data-zoom={scale.toFixed(2)} aria-label={`Document ${name}`}>
      {showPages && <OfficeToolbar label={t('Page tools')} left={left}
        zoom={{ value: scale, fit: zoomMode === 'fit', onChange: (v) => setZoom(v), onFit: () => setZoom('fit'), min: ZMIN, max: ZMAX }}
        indicator={indicator} edit={editSlot} />}
      {exact === 'none' && <LibreOfficeHint what="pages" pkg="libreoffice-writer" />}
      {notice.map((n) => <div key={n} className="sheet-banner hint" role="status">{n[0]!.toUpperCase() + n.slice(1)}</div>)}
      {edited && !!pdf && <div className="sheet-banner hint" role="status">{t('Showing a preview of your unsaved edits. Save to see the exact pages.')}</div>}
      {edit && <div className="sheet-banner hint" role="note">{t('Text, bold, italic and headings can be edited here, in place; layout, tables, pictures, links and fields are not changed. Every save is a new version. Use Open in default app for anything else.')}</div>}
      {editErr && <div className="viewer-err error-text" role="alert">{editErr}</div>}
      {state === 'loading' && !exactOn && (
        <div className="docx-skel" aria-hidden="true"><div className="docx-skel-page" style={{ width: Math.round(baseW * scale) }}><Skeleton lines={10} /></div></div>
      )}
      {state === 'text' && !exactOn && <div className="docx-scroll"><article className="docx-page">{text.map((l, i) => <p key={i} className="pre-wrap">{l}</p>)}</article></div>}
      <div className={`office-docx-split${edit ? ' editing' : ''}`}>
        <div className="docx-scroll office-docx-scroll" ref={scroll} tabIndex={0} aria-label={t('Document pages')} hidden={!showPages}>
          <div ref={host} className="docx-host" hidden={live || state !== 'ok'} />
          {exactOn && sp.doc && (
            <div className={`docx-pdf${painted ? ' on' : ''}${live ? ' live' : ''}`} data-pdf="1">
              <DocxPages doc={sp.doc} scale={scale} scroll={scroll} onSize={setPdfBase} onPainted={() => setPainted(true)} />
            </div>
          )}
        </div>
        {edit && state === 'ok' && (
          <aside className="docx-edit-panel" aria-label={t('Edit text')}>
            {paras.map((p) => (p.text || p.readOnly ? <ParaRow key={`${p.index}`} p={p} ids={ids}
              onText={(i, t) => apply((d) => d.setText(i, t))} onFlag={(i, f, on) => apply((d) => d.setFlag(i, f, on))} onStyle={(i, c) => apply((d) => d.setStyle(i, c))} /> : null))}
          </aside>
        )}
      </div>
    </div>
  )
}
