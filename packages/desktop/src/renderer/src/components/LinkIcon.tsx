import { useEffect, useState, type ReactNode } from 'react'
import { rawFetch } from '../api'
import { linkIconPlan } from '../lib/linkicons/known'

// Resolved icons (src, or null for a miss) live for the app session, so a remounted icon paints at once.
// ponytail: unbounded per session (a handful of domains); blob URLs are shared and never revoked.
export const iconCache = new Map<string, string | null>()
const inflight = new Map<string, Promise<string | null>>()
export const iconKey = (href?: string) => {
  const plan = linkIconPlan(href)
  return plan ? (plan.kind === 'known' ? plan.src : `domain:${plan.domain}`) : undefined
}
const cached = (href?: string) => { const k = iconKey(href); return k ? iconCache.get(k) ?? null : null }

const decode = (src: string) => new Promise<string | null>((res) => {
  const img = new Image()
  img.onload = () => res(src)
  img.onerror = () => res(null)
  img.src = src
})

/**
 * The owner opened this link or page: tell the server it may now fetch that site's icon. The server only fetches icons for sites the owner
 * knows, so model-written links never cause a request on render. Fire and forget; the icon shows on the next mount.
 */
export function noteVisit(href?: string): void {
  const plan = linkIconPlan(href)
  if (plan?.kind !== 'fetch') return
  const key = `domain:${plan.domain}`
  if (iconCache.get(key) === null) iconCache.delete(key) // a miss recorded before the visit is stale now
  void rawFetch('/api/favicon/visit', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url: href }) }).catch(() => {})
}

function resolve(key: string, href?: string): Promise<string | null> {
  let p = inflight.get(key)
  if (!p) {
    const plan = linkIconPlan(href)!
    p = (plan.kind === 'known'
      ? decode(plan.src)
      : rawFetch(`/api/favicon?domain=${encodeURIComponent(plan.domain)}`)
        .then(async (r) => {
          if (!r.ok) throw new Error('miss')
          return decode(URL.createObjectURL(await r.blob()))
        })
        .catch(() => null)
    ).then((src) => { iconCache.set(key, src); inflight.delete(key); return src })
    inflight.set(key, p)
  }
  return p
}

/** The resolved icon src for a link (bundled mark or cached favicon), or null while loading or on a miss. */
export function useLinkIcon(href?: string): string | null {
  const [shown, setShown] = useState<string | null>(() => cached(href))
  useEffect(() => {
    const key = iconKey(href)
    if (!key) { setShown(null); return }
    if (iconCache.has(key)) { setShown(iconCache.get(key)!); return }
    let dead = false
    setShown(null)
    void resolve(key, href).then((src) => { if (!dead) setShown(src) })
    return () => { dead = true }
  }, [href])
  return shown
}

/** 14px mark before an external link. Nothing until the image has loaded, so a miss takes no space. */
export function LinkIcon({ href }: { href?: string }) {
  const shown = useLinkIcon(href)
  if (!shown) return null
  return <img className="link-icon" src={shown} alt="" width={14} height={14} />
}

/** The site's mark when there is one, else `fallback` (the generic glyph). For chips and tool rows that already carry an icon. */
export function SiteIcon({ href, fallback }: { href?: string; fallback: ReactNode }) {
  const shown = useLinkIcon(href)
  return shown ? <img className="link-icon" src={shown} alt="" width={14} height={14} /> : <>{fallback}</>
}
