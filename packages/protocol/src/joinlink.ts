import type { JoinNode } from './index.js'
// Pairing addresses and boathouse://join links. Shared by the desktop app and the daemon CLI (Node only: Buffer).

export const JOIN_MAX_NODES = 16
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])
const hostOf = (url: string): string => { try { return new URL(url).hostname } catch { return '' } }
const isTailnetHost = (h: string): boolean => { const m = /^100\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(h); return !!m && +m[1]! >= 64 && +m[1]! <= 127 }

/** Pairing target: https anywhere, plain http only to loopback or a Tailscale (100.64.0.0/10) address. */
export function isPairableUrl(raw: string): boolean {
  let u: URL
  try { u = new URL(raw) } catch { return false }
  if (u.protocol === 'https:') return true
  if (u.protocol !== 'http:') return false
  return LOCAL_HOSTS.has(u.hostname) || isTailnetHost(u.hostname)
}

/**
 * What a person types for a server, made canonical: `100.99.2.50:4000` gets http:// (loopback and Tailscale) or https:// (anything else),
 * the trailing slash goes. Undefined when the result is not pairable.
 */
export function normalizePairUrl(raw: string): string | undefined {
  let s = raw.trim()
  if (!s) return undefined
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) {
    const host = s.split(/[/:]/)[0] ?? ''
    s = `${LOCAL_HOSTS.has(host) || isTailnetHost(host) ? 'http' : 'https'}://${s}`
  }
  if (!isPairableUrl(s)) return undefined
  const u = new URL(s)
  return u.origin + u.pathname.replace(/\/+$/, '')
}

/** A pairing code as typed (`9221 3017`, `9221-3017`) to its digits; undefined unless 6 or 8 digits. */
export function normalizePairCode(raw: string): string | undefined {
  const c = raw.replace(/[\s-]/g, '')
  return /^(\d{6}|\d{8})$/.test(c) ? c : undefined
}

/** boathouse://join?v=1&n=<base64url(JSON [{name,url,code}])>. */
export function encodeJoin(nodes: readonly JoinNode[]): string {
  const n = Buffer.from(JSON.stringify(nodes.map(({ name, url, code }) => ({ name: name.slice(0, 40), url, code })))).toString('base64url')
  return `boathouse://join?v=1&n=${n}`
}

/** The nodes in a join link; anything malformed, oversize, of another version, or pointing somewhere unpairable is undefined. */
export function parseJoin(link: string): JoinNode[] | undefined {
  try {
    const u = new URL(link.trim())
    const n = u.searchParams.get('n')
    if (u.protocol !== 'boathouse:' || u.host !== 'join' || u.searchParams.get('v') !== '1' || !n || n.length > 8192 || !/^[A-Za-z0-9_-]+$/.test(n)) return undefined
    const arr = JSON.parse(Buffer.from(n, 'base64url').toString('utf8')) as unknown
    if (!Array.isArray(arr) || !arr.length || arr.length > JOIN_MAX_NODES) return undefined
    const out: JoinNode[] = []
    for (const x of arr as Array<Partial<JoinNode>>) {
      if (typeof x?.url !== 'string' || typeof x.code !== 'string' || typeof x.name !== 'string' || !isPairableUrl(x.url) || !/^(\d{6}|\d{8})$/.test(x.code)) return undefined
      out.push({ name: x.name.slice(0, 40) || hostOf(x.url), url: x.url.replace(/\/+$/, ''), code: x.code })
    }
    return out
  } catch { return undefined }
}
