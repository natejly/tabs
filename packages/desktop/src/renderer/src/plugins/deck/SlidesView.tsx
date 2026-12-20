import { useEffect, useRef, useState } from 'react'
import { api, errText, type SlidesDoc } from '../../api'
import { slideBlocks } from '../../lib/slides'
import { Skeleton } from '../../ui'
import { t } from '../../../../shared/i18n'

type Slide = SlidesDoc['slides'][number]

/** Cards mount their body only once near the viewport (and stay), so 300 slides cost 300 empty boxes, not 300 trees. Text nodes only. */
function SlideCard({ s, n }: { s: Slide; n: number }) {
  const ref = useRef<HTMLElement>(null)
  const [near, setNear] = useState(n < 6)
  useEffect(() => {
    const el = ref.current
    if (near || !el) return
    if (typeof IntersectionObserver === 'undefined') { setNear(true); return }
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { setNear(true); io.disconnect() } }, { rootMargin: '800px 0px' })
    io.observe(el)
    return () => io.disconnect()
  }, [near])
  return (
    <article ref={ref} className="slide-card" aria-label={`Slide ${n}`}>
      <span className="slide-num tnum">{n}</span>
      {near && <>
        <h3 className="slide-title">{s.title || <span className="hint">{t('Untitled slide')}</span>}</h3>
        {slideBlocks(s.text).map((b, i) => 'p' in b
          ? <p key={i}>{b.p}</p>
          : <table key={i} className="slide-table"><tbody>{b.table.map((r, j) => <tr key={j}>{r.map((c, k) => <td key={k}>{c}</td>)}</tr>)}</tbody></table>)}
        {s.notes && <details className="slide-notes"><summary>{t('Notes')}</summary><p className="pre-wrap">{s.notes}</p></details>}
      </>}
    </article>
  )
}

/** Slides as text cards, plus the Quick Look picture of slide 1 when the server has one (macOS). */
export default function SlidesView({ path, thumb }: { path: string; thumb: { type: 'file' | 'attachment'; id: string; version?: number } }) {
  const [doc, setDoc] = useState<SlidesDoc | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [pic, setPic] = useState<string | null>(null)
  useEffect(() => {
    let dead = false
    setDoc(null); setErr(null)
    api.slides(path).then((d) => { if (!dead) setDoc(d) }).catch((e) => { if (!dead) setErr(errText(e)) })
    return () => { dead = true }
  }, [path])
  useEffect(() => {
    let dead = false, url: string | null = null
    setPic(null)
    api.thumb(thumb.type, thumb.id, thumb.version).then((b) => { url = URL.createObjectURL(b); if (dead) URL.revokeObjectURL(url); else setPic(url) }, () => {})
    return () => { dead = true; if (url) URL.revokeObjectURL(url) }
  }, [thumb.type, thumb.id, thumb.version])
  if (err) return <div className="viewer-err error-text" role="alert">{err}</div>
  if (!doc) return <Skeleton lines={6} />
  return (
    <div className="slides-view">
      {doc.warnings.map((w) => <div key={w} className="sheet-banner hint" role="status">{w[0]!.toUpperCase() + w.slice(1)}</div>)}
      {doc.total > doc.slides.length && <div className="sheet-banner hint" role="status">{t('Showing {length} of {total} slides', { length: doc.slides.length, total: doc.total })}</div>}
      <div className="slides-list">
        {pic && <img className="slide-pic" src={pic} alt={t('First slide')} />}
        {doc.slides.length === 0 && <p className="hint">{t('This presentation has no slides.')}</p>}
        {doc.slides.map((s, i) => <SlideCard key={i} s={s} n={i + 1} />)}
      </div>
    </div>
  )
}
