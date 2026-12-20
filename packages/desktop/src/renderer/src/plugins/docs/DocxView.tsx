import { createElement, useEffect, useMemo, useState, type ReactNode } from 'react'
import { api, errText } from '../../api'
import { Skeleton } from '../../ui'
import { FileBody } from './FileBody'
import { t } from '../../../../shared/i18n'

const TAGS = new Set('p h1 h2 h3 h4 h5 h6 strong em u s sub sup br ul ol li table thead tbody tr th td blockquote a img'.split(' '))
const IMG = /^data:image\/(png|jpeg|gif|webp);base64,/

/** The server's HTML is already allowlisted; this is the second wall: parse inertly (DOMParser runs nothing and fetches nothing) and rebuild
 *  React elements from an allowlist, so no markup string ever reaches innerHTML. Unknown elements vanish with their content. */
function build(n: Node, key: number): ReactNode {
  if (n.nodeType === 3) return n.textContent
  if (!(n instanceof Element)) return null
  const t = n.tagName.toLowerCase()
  if (!TAGS.has(t)) return null
  if (t === 'br') return createElement('br', { key })
  if (t === 'img') {
    const src = n.getAttribute('src') ?? ''
    return IMG.test(src) ? createElement('img', { key, src, alt: n.getAttribute('alt') ?? '', loading: 'lazy' }) : null
  }
  const kids = [...n.childNodes].map(build)
  if (t === 'a') {
    const href = n.getAttribute('href') ?? ''
    if (!/^(https?:|mailto:)/i.test(href)) return createElement('span', { key }, kids)
    return createElement('a', { key, href, rel: 'noopener noreferrer', target: '_blank', onClick: (e: { preventDefault(): void }) => { e.preventDefault(); void window.desktop.openExternal(href).catch(() => {}) } }, kids)
  }
  const span = (a: string) => (/^\d{1,2}$/.test(n.getAttribute(a) ?? '') ? Number(n.getAttribute(a)) : undefined)
  return createElement(t, t === 'td' || t === 'th' ? { key, colSpan: span('colspan'), rowSpan: span('rowspan') } : { key }, kids)
}

/** A Word document as a page. Falls back to the extracted text when the HTML is missing, too big or fails to load. */
export default function DocxView({ path, text }: { path: string; text: string }) {
  const [doc, setDoc] = useState<{ html: string; truncated: boolean; warnings: string[] } | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    let dead = false
    setDoc(null); setErr(null)
    api.docxHtml(path).then((d) => { if (!dead) setDoc(d) }).catch((e) => { if (!dead) setErr(errText(e)) })
    return () => { dead = true }
  }, [path])
  const nodes = useMemo(() => (doc?.html ? [...new DOMParser().parseFromString(doc.html, 'text/html').body.childNodes].map(build) : []), [doc])
  if (!doc && !err) return <Skeleton lines={6} />
  if (err || !doc || doc.truncated || !doc.html) {
    return <>
      <div className="sheet-banner hint" role="status">{err ? `Showing plain text (${err})` : t('This document is too large to lay out; showing plain text')}</div>
      <FileBody text={text} markdown={false} />
    </>
  }
  return (
    <div className="docx-scroll">
      {doc.warnings.map((w) => <div key={w} className="sheet-banner hint" role="status">{w[0]!.toUpperCase() + w.slice(1)}</div>)}
      <article className="docx-page">{nodes}</article>
    </div>
  )
}
