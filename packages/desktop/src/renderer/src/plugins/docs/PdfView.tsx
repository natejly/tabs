import { pdfjs, pdfWorker as worker, type PDFDocumentProxy } from './pdfjsLib'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Icon } from '../../components/icons'
import { Tip, Button, Select } from '../../ui'
import { createPortal } from 'react-dom'
import { errText } from '../../api'
import { PasswordPrompt } from './PasswordPrompt'
import { Skeleton } from '../../ui'
import { t } from '../../../../shared/i18n'

/** First page as a ~72px-wide PNG for file lists. */
export async function pdfThumb(buf: ArrayBuffer): Promise<Blob> {
  pdfjs.GlobalWorkerOptions.workerSrc = worker()
  const d = await pdfjs.getDocument({ data: new Uint8Array(buf), isEvalSupported: false }).promise
  try {
    const page = await d.getPage(1)
    const vp = page.getViewport({ scale: 72 / page.getViewport({ scale: 1 }).width })
    const c = document.createElement('canvas')
    c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height)
    await page.render({ canvasContext: c.getContext('2d')!, viewport: vp }).promise
    return await new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('no thumbnail'))), 'image/png'))
  } finally { void d.destroy() }
}

const ZOOMS = [['fit', 'Fit'], ['1', '100%'], ['1.5', '150%']] as const

function Page({ doc, n, scale, est, root, onSeen }: { doc: PDFDocumentProxy; n: number; scale: number; est: { w: number; h: number }; root: React.RefObject<HTMLDivElement>; onSeen(n: number, on: boolean): void }) {
  const wrap = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [near, setNear] = useState(false)
  const [size, setSize] = useState<{ w: number; h: number }>()
  useEffect(() => {
    const el = wrap.current
    if (!el) return
    // Render the visible pages and one screen either side; the rest stay empty boxes.
    const near = new IntersectionObserver(([e]) => setNear(!!e?.isIntersecting), { root: root.current, rootMargin: '100% 0px' })
    // The first callback fires for any overlap, so require the 0.4 ratio itself; the parent reports the topmost page seen.
    const seen = new IntersectionObserver(([e]) => onSeen(n, !!e && e.isIntersecting && e.intersectionRatio >= 0.4), { root: root.current, threshold: 0.4 })
    near.observe(el); seen.observe(el)
    return () => { near.disconnect(); seen.disconnect(); onSeen(n, false) }
  }, [n, onSeen, root])
  useEffect(() => {
    if (!near) return
    let task: { cancel(): void; promise: Promise<unknown> } | undefined
    let dead = false
    // Via then(): a destroyed document throws synchronously from getPage (sendWithPromise of null); that must land in the catch below.
    Promise.resolve().then(() => doc.getPage(n)).then((page) => {
      if (dead || !canvas.current) return
      const vp = page.getViewport({ scale })
      const dpr = window.devicePixelRatio || 1
      const c = canvas.current
      c.width = Math.floor(vp.width * dpr); c.height = Math.floor(vp.height * dpr)
      setSize({ w: vp.width, h: vp.height })
      task = page.render({ canvasContext: c.getContext('2d')!, viewport: vp, transform: dpr === 1 ? undefined : [dpr, 0, 0, dpr, 0, 0] })
      task.promise.catch(() => {}) // a cancelled render rejects
    }).catch(() => {})
    return () => { dead = true; task?.cancel() }
  }, [near, doc, n, scale])
  const w = size?.w ?? est.w, h = size?.h ?? est.h
  return (
    <div ref={wrap} id={`pdf-page-${n}`} className="pdf-page" style={{ width: w, height: h }}>
      <canvas ref={canvas} style={{ width: w, height: h }} aria-label={`Page ${n}`} />
    </div>
  )
}

/** Pages render to <canvas> as they scroll into view. `text` is the server's extraction, used for find (no scripts or links from the PDF run). */
/** `bar`: the viewer header's kind slot, which holds the pager, zoom and find so the header stays one band. Without it they sit in a bar above the pages. */
export default function PdfView({ load, text, bar }: { load(): Promise<ArrayBuffer>; text: string; bar?: HTMLElement | null }) {
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [lock, setLock] = useState<'required' | 'incorrect' | null>(null)
  const [password, setPassword] = useState<string | undefined>()
  const bytes = useRef<ArrayBuffer | null>(null) // kept while the password prompt is open, so a retry sends only the password
  const [zoom, setZoom] = useState<(typeof ZOOMS)[number][0]>('fit')
  const [width, setWidth] = useState(600)
  const [base, setBase] = useState<{ w: number; h: number }>({ w: 612, h: 792 })
  const [cur, setCur] = useState(1)
  const seen = useRef(new Set<number>())
  const onSeen = useCallback((n: number, on: boolean) => { on ? seen.current.add(n) : seen.current.delete(n); if (seen.current.size) setCur(Math.min(...seen.current)) }, [])
  const [finding, setFinding] = useState(false)
  const [q, setQ] = useState('')
  const [hit, setHit] = useState(0)
  const root = useRef<HTMLDivElement>(null)

  useEffect(() => { bytes.current = null; setPassword(undefined) }, [load]) // a different file starts clean
  useEffect(() => {
    let dead = false
    let d: PDFDocumentProxy | undefined
    pdfjs.GlobalWorkerOptions.workerSrc = worker()
    setLock(null)
    ;(bytes.current ? Promise.resolve(bytes.current) : load()).then(async (buf) => {
      bytes.current = buf
      d = await pdfjs.getDocument({ data: new Uint8Array(buf.slice(0)), isEvalSupported: false, password }).promise
      bytes.current = null
      if (dead) return void d.destroy()
      const vp = (await d.getPage(1)).getViewport({ scale: 1 })
      if (dead) return void d.destroy() // a switch or unmount during getPage: never publish a document the cleanup already destroyed
      setBase({ w: vp.width, h: vp.height })
      setDoc(d)
    }).catch((e) => { if (dead) return; if (e?.name === 'PasswordException') setLock(e.code === 2 ? 'incorrect' : 'required'); else { bytes.current = null; setErr(errText(e)) } })
    // Drop the destroyed document from state too, or Pages keep calling getPage on it until the next load lands.
    return () => { dead = true; setDoc(null); void d?.destroy() }
  }, [load, password])
  useEffect(() => {
    const el = root.current
    if (!el) return
    const ro = new ResizeObserver(() => setWidth(el.clientWidth))
    ro.observe(el)
    setWidth(el.clientWidth)
    return () => ro.disconnect()
  }, [doc])

  const scale = zoom === 'fit' ? Math.max(0.2, (width - 8) / base.w) : Number(zoom)
  const est = { w: base.w * scale, h: base.h * scale }
  // Page-split extraction ("--- page N ---") for find: plain substring, one hit per page.
  const pages = useMemo(() => text.split(/--- page \d+ ---/).slice(1).map((t) => t.toLowerCase()), [text])
  const hits = useMemo(() => (q.trim() ? pages.flatMap((t, i) => (t.includes(q.trim().toLowerCase()) ? [i + 1] : [])) : []), [pages, q])
  const go = (n: number) => root.current?.querySelector(`#pdf-page-${n}`)?.scrollIntoView({ block: 'start' })
  const step = (d: number) => {
    if (!hits.length) return
    const i = (hit + d + hits.length) % hits.length
    setHit(i); go(hits[i]!)
  }
  useEffect(() => { setHit(0); if (hits[0]) go(hits[0]) }, [q]) // eslint-disable-line react-hooks/exhaustive-deps

  if (lock) return <PasswordPrompt incorrect={lock === 'incorrect'} onSubmit={setPassword} />
  if (err) return <div className="viewer-err error-text" role="alert">{err}</div>
  if (!doc) return <Skeleton lines={6} />
  const pager = <>
        <Button disabled={cur <= 1} onClick={() => go(cur - 1)} aria-label={t('Previous page')} variant="ghost" size="sm">‹</Button>
        <span className="tnum hint" aria-label={`Page ${cur} of ${doc.numPages}`}>{cur} / {doc.numPages}</span>
        <Button disabled={cur >= doc.numPages} onClick={() => go(cur + 1)} aria-label={t('Next page')} variant="ghost" size="sm">›</Button>
  </>
  const tools = <>
        <Select label={t('Zoom')} className="inline" value={zoom} onChange={(v) => setZoom(v as typeof zoom)} options={ZOOMS.map(([v, l]) => ({ value: v, label: l }))} />
        {finding || q ? (
          <input className="input sm" type="search" aria-label={t('Find in document')} placeholder={t('Find…')} value={q} autoFocus onChange={(e) => setQ(e.target.value)}
            onBlur={() => { if (!q) setFinding(false) }} onKeyDown={(e) => { if (e.key === 'Enter') step(e.shiftKey ? -1 : 1); else if (e.key === 'Escape' && !q) setFinding(false) }} />
        ) : <Tip label={t('Find')}><Button type="button" aria-label={t('Find in document')} onClick={() => setFinding(true)} variant="ghost" size="sm" className="icon"><Icon name="search" size={14} /></Button></Tip>}
        {q.trim() && <span className="hint tnum">{hits.length ? `${hit + 1}/${hits.length} pages` : t('No matches')}</span>}
  </>
  return (
    <div className="pdf-view">
      {bar && createPortal(<>{pager}{tools}</>, bar)}
      {!bar && <div className="pdf-bar">{pager}{tools}</div>}
      <div ref={root} className="pdf-pages">
        {Array.from({ length: doc.numPages }, (_, i) => <Page key={i} doc={doc} n={i + 1} scale={scale} est={est} root={root} onSeen={onSeen} />)}
      </div>
    </div>
  )
}
