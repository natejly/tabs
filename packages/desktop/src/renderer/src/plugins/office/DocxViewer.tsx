import { useEffect, useRef, useState } from 'react'
import { errText } from '../../api'
import { Button, SegmentedControl, Skeleton } from '../../ui'
import { DocxDoc, type DocPara, type Flag, type StyleChoice } from './docxEdit'
import { blockExternalRels, docxPlainText, safeLink, sanitizeTree } from './officeSandbox'
import type { OfficeProps } from './types'

const BIG = 40 * 1024 * 1024
const ZOOMS = [['fit', 'Fit'], ['1', '100%'], ['1.5', '150%']] as const

/** Page cards on a quiet desk. Dark mode keeps a light paper with dark text: a Word page is white by design, and recolouring would change what the author made. */
const SHADOW_CSS = `
:host { display: block; }
.desk { padding: 16px 12px 32px; }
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
  if (p.readOnly) return <div className="docx-prow locked" data-locked="1"><span className="hint" title={`This paragraph ${p.readOnly}`}>Locked: {p.readOnly}</span><div className="docx-prow-text pre-wrap">{p.text || ' '}</div></div>
  const commit = () => { if (v !== p.text) onText(p.index, v) }
  return (
    <div className={`docx-prow${p.heading ? ' heading' : ''}`}>
      <div className="docx-ptools" role="toolbar" aria-label={`Format paragraph ${p.index + 1}`}>
        <Button type="button" size="sm" variant={p.bold ? 'primary' : 'ghost'} aria-pressed={p.bold} aria-label="Bold" onMouseDown={(e) => e.preventDefault()} onClick={() => onFlag(p.index, 'b', !p.bold)}><b>B</b></Button>
        <Button type="button" size="sm" variant={p.italic ? 'primary' : 'ghost'} aria-pressed={p.italic} aria-label="Italic" onMouseDown={(e) => e.preventDefault()} onClick={() => onFlag(p.index, 'i', !p.italic)}><i>I</i></Button>
        <Button type="button" size="sm" variant={p.heading === 1 ? 'primary' : 'ghost'} disabled={!ids.h1} aria-label="Heading 1" onMouseDown={(e) => e.preventDefault()} onClick={() => onStyle(p.index, p.heading === 1 ? 'normal' : 'h1')}>H1</Button>
        <Button type="button" size="sm" variant={p.heading === 2 ? 'primary' : 'ghost'} disabled={!ids.h2} aria-label="Heading 2" onMouseDown={(e) => e.preventDefault()} onClick={() => onStyle(p.index, p.heading === 2 ? 'normal' : 'h2')}>H2</Button>
        <Button type="button" size="sm" variant="ghost" aria-label="Normal" onMouseDown={(e) => e.preventDefault()} onClick={() => onStyle(p.index, 'normal')}>Normal</Button>
      </div>
      <textarea className="docx-pin" aria-label={`Paragraph ${p.index + 1}`} rows={Math.max(1, Math.min(8, Math.ceil(v.length / 48) + v.split('\n').length - 1))} value={v} spellCheck onChange={(e) => setV(e.target.value)} onBlur={commit}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); commit(); e.currentTarget.blur() } }} />
    </div>
  )
}

export default function DocxViewer({ load, name, editable, session }: OfficeProps) {
  const curBytes = useRef<Uint8Array | null>(null) // the package with our edits; the original from load() until the first one
  const [rev, setRev] = useState(0)
  const [edit, setEdit] = useState(false)
  const [paras, setParas] = useState<DocPara[]>([])
  const [ids, setIds] = useState<{ h1?: string; h2?: string }>({})
  const [editErr, setEditErr] = useState<string | null>(null)
  const chain = useRef<Promise<void>>(Promise.resolve())
  const host = useRef<HTMLDivElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const [state, setState] = useState<'loading' | 'ok' | 'text'>('loading')
  const [notice, setNotice] = useState<string[]>([])
  const [text, setText] = useState<string[]>([])
  const [zoom, setZoom] = useState<(typeof ZOOMS)[number][0]>('fit')
  const [count, setCount] = useState(0)
  const stage = useRef<HTMLElement | null>(null)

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
        await renderAsync(safe.bytes, body, styles, { className: 'docx', inWrapper: true, breakPages: true, ignoreLastRenderedPageBreak: true, renderHeaders: true, renderFooters: true, renderFootnotes: true, renderEndnotes: true, useBase64URL: false, experimental: false })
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
        setRev((n) => n + 1)
      } catch (e) { setEditErr(errText(e)) }
    })
  }

  // Fit-to-width by scaling the page stack (zoom keeps layout size honest for scrolling).
  useEffect(() => {
    const st = stage.current, box = scroll.current
    if (state !== 'ok' || !st || !box) return
    const apply = () => {
      st.style.setProperty('zoom', '1')
      if (zoom !== 'fit') return void st.style.setProperty('zoom', zoom)
      const first = st.querySelector('section.docx') as HTMLElement | null
      const w = first?.offsetWidth || st.scrollWidth
      st.style.setProperty('zoom', String(w ? Math.max(0.3, Math.min(1.25, (box.clientWidth - 24) / w)) : 1))
    }
    apply()
    const ro = new ResizeObserver(apply)
    ro.observe(box)
    return () => ro.disconnect()
  }, [state, zoom])

  return (
    <div className="office-docx" data-office="docx" data-page-count={count || undefined} aria-label={`Document ${name}`}>
      {notice.map((n) => <div key={n} className="sheet-banner hint" role="status">{n[0]!.toUpperCase() + n.slice(1)}</div>)}
      {state === 'ok' && <div className="office-bar"><SegmentedControl label="Zoom" value={zoom} options={ZOOMS.map(([value, label]) => ({ value, label }))} onChange={setZoom} />
        <span className="grow" />
        {editable && <Button type="button" size="sm" variant={edit ? 'primary' : 'secondary'} aria-pressed={edit} onClick={() => setEdit(!edit)}>{edit ? 'Done editing' : 'Edit text'}</Button>}
      </div>}
      {edit && <div className="sheet-banner hint" role="note">Text, bold, italic and headings can be edited here, in place; layout, tables, pictures, links and fields are not changed. Every save is a new version. Use Open in default app for anything else.</div>}
      {editErr && <div className="viewer-err error-text" role="alert">{editErr}</div>}
      {state === 'loading' && <Skeleton lines={6} />}
      {state === 'text' && <div className="docx-scroll"><article className="docx-page">{text.map((l, i) => <p key={i} className="pre-wrap">{l}</p>)}</article></div>}
      <div className={`office-docx-split${edit ? ' editing' : ''}`}>
        <div className="docx-scroll office-docx-scroll" ref={scroll} hidden={state !== 'ok'}><div ref={host} /></div>
        {edit && state === 'ok' && (
          <aside className="docx-edit-panel" aria-label="Edit text">
            {paras.map((p) => (p.text || p.readOnly ? <ParaRow key={`${p.index}`} p={p} ids={ids}
              onText={(i, t) => apply((d) => d.setText(i, t))} onFlag={(i, f, on) => apply((d) => d.setFlag(i, f, on))} onStyle={(i, c) => apply((d) => d.setStyle(i, c))} /> : null))}
          </aside>
        )}
      </div>
    </div>
  )
}
