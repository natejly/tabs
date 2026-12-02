import { useEffect, useRef, useState } from 'react'
import { errText } from '../../api'
import { SegmentedControl, Skeleton } from '../../ui'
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
export default function DocxViewer({ load, name }: OfficeProps) {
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
      const buf = await load()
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
  }, [load])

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
      {state === 'ok' && <div className="office-bar"><SegmentedControl label="Zoom" value={zoom} options={ZOOMS.map(([value, label]) => ({ value, label }))} onChange={setZoom} /></div>}
      {state === 'loading' && <Skeleton lines={6} />}
      {state === 'text' && <div className="docx-scroll"><article className="docx-page">{text.map((l, i) => <p key={i} className="pre-wrap">{l}</p>)}</article></div>}
      <div className="docx-scroll office-docx-scroll" ref={scroll} hidden={state !== 'ok'}><div ref={host} /></div>
    </div>
  )
}
