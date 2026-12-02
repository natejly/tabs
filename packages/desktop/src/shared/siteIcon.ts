import { isWebUrl } from './webUrl'

/**
 * Picking the best icon for a pinned site: apple-touch-icon and manifest icons (large, square) beat the 16px favicon.
 * Pure: main collects the candidates from the page (ICON_PROBE_JS) and the manifest, this ranks them, main fetches the best (main/favicon.ts caps the size).
 */
export interface IconCandidate { href: string; rel?: string; sizes?: string; type?: string; /** where it was declared */ from: 'link' | 'manifest' | 'guess' }

/** Runs in the page (isolated world): its icon links and manifest address, as plain strings. Reads nothing else. */
export const ICON_PROBE_JS = `(() => {
  const links = [...document.querySelectorAll('link[rel]')].filter((l) => /(^|\\s)(icon|shortcut|apple-touch-icon|apple-touch-icon-precomposed|mask-icon|manifest)(\\s|$)/i.test(l.getAttribute('rel') || '')).slice(0, 30)
    .map((l) => ({ rel: (l.getAttribute('rel') || '').toLowerCase(), href: l.href || '', sizes: l.getAttribute('sizes') || '', type: l.getAttribute('type') || '' }))
  return { links, site: (document.querySelector('meta[property="og:site_name"]') || document.querySelector('meta[name="application-name"]') || {}).content || '' }
})()`

/** The largest side a `sizes` value names ("180x180", "16x16 32x32"); "any" is a vector. 0 when it says nothing. */
export function maxSide(sizes: string | undefined): number {
  let best = 0
  for (const t of (sizes ?? '').toLowerCase().split(/\s+/)) {
    if (t === 'any') best = Math.max(best, 512)
    const m = /^(\d{1,4})x(\d{1,4})$/.exec(t)
    if (m) best = Math.max(best, Math.min(+m[1]!, +m[2]!))
  }
  return best
}

/** Higher is better. Sizes count up to 512 (a bigger file would not fit the cap anyway); apple-touch-icon and manifest icons get a lead over a plain favicon of the same size. */
export function iconScore(c: IconCandidate): number {
  const rel = c.rel ?? ''
  if (rel.includes('mask-icon') || rel === 'manifest') return -1
  const apple = rel.includes('apple-touch-icon')
  const svg = /svg/.test(c.type ?? '') || /\.svg(\?|#|$)/i.test(c.href)
  let side = maxSide(c.sizes)
  if (!side) side = apple ? 180 : svg ? 150 : c.from === 'guess' ? 16 : /\.ico(\?|#|$)/i.test(c.href) ? 16 : c.from === 'manifest' ? 96 : 32
  return Math.min(side, 512) + (apple ? 20 : c.from === 'manifest' ? 10 : 0)
}

const abs = (href: string, base: string): string | null => { try { const u = new URL(href, base).href; return isWebUrl(u) ? u : null } catch { return null } }

/** Addresses to try, best first: declared icons, then the manifest's, then /favicon.ico. Unusable addresses and repeats are dropped. */
export function rankIcons(page: string, links: readonly IconCandidate[], manifest: readonly IconCandidate[] = []): string[] {
  let origin = ''
  try { origin = new URL(page).origin } catch { return [] }
  const all = [...links, ...manifest, { href: '/favicon.ico', from: 'guess' as const }]
  const seen = new Set<string>()
  const out: { u: string; s: number; i: number }[] = []
  all.forEach((c, i) => {
    const u = abs(c.href, c.from === 'manifest' ? (c as IconCandidate & { base?: string }).base ?? page : page)
    const s = iconScore(c)
    if (!u || s < 0 || seen.has(u)) return
    seen.add(u); out.push({ u, s, i })
  })
  void origin
  return out.sort((a, b) => b.s - a.s || a.i - b.i).map((x) => x.u)
}

/** The icons a web app manifest lists, with their addresses made absolute against the manifest's own. */
export function manifestIcons(json: unknown, manifestUrl: string): IconCandidate[] {
  const list = (json && typeof json === 'object' ? (json as { icons?: unknown }).icons : undefined)
  if (!Array.isArray(list)) return []
  return list.slice(0, 20).flatMap((x): IconCandidate[] => {
    const o = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>
    const href = typeof o.src === 'string' ? abs(o.src, manifestUrl) : null
    if (!href) return []
    const purpose = typeof o.purpose === 'string' ? o.purpose : ''
    if (/monochrome/.test(purpose)) return []
    return [{ href, rel: 'manifest-icon', sizes: typeof o.sizes === 'string' ? o.sizes : '', type: typeof o.type === 'string' ? o.type : '', from: 'manifest' }]
  })
}
