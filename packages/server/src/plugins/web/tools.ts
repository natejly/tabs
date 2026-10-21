import dns from 'node:dns'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import { S, str, type ToolDef } from '../../tools/types.js'

const MAX_BYTES = 1_000_000
const MAX_CHARS = 20_000
const MAX_REDIRECTS = 5

/** Loopback, private, link-local, ULA, CGNAT, multicast, unspecified (v4, v6 and v4-mapped v6). */
export function isBlockedIp(ip: string): boolean {
  const m = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)
  if (m) return isBlockedIp(m[1]!)
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number) as [number, number]
    return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
  }
  const x = ip.toLowerCase()
  return x === '::' || x === '::1' || /^f[cd]/.test(x) || /^fe[89ab]/.test(x) || x.startsWith('ff')
}

export function htmlToText(h: string): string {
  const ent: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&nbsp;': ' ' }
  return h
    .replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(?:amp|lt|gt|quot|#39|nbsp);/g, (e) => ent[e]!)
    .replace(/\s+/g, ' ')
    .trim()
}

interface FetchOpts {
  /** Test seam: name resolution. */
  resolve?: (host: string) => Promise<{ address: string; family: number }[]>
  /** Test seam: skips the block check on the first hop only, so a test's loopback server can answer (redirect hops are still checked). */
  allowPrivateForTest?: boolean
}

/**
 * SSRF-guarded GET. http(s) only; every hop (including redirects) is resolved and any private, loopback or link-local address is
 * refused. The checked address is the one connected to (custom `lookup`), so DNS rebinding between check and connect cannot help.
 */
export async function fetchPage(url: string, o: FetchOpts = {}): Promise<string> {
  let cur = url
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const u = new URL(cur)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('Only http and https links can be fetched')
    const host = u.hostname.replace(/^\[|\]$/g, '')
    const resolve = o.resolve ?? ((h) => dns.promises.lookup(h, { all: true }))
    const addrs = net.isIP(host) ? [{ address: host, family: net.isIP(host) }] : await resolve(host)
    if (!addrs.length) throw new Error(`Could not resolve ${host}`)
    if (addrs.some((a) => isBlockedIp(a.address)) && !(o.allowPrivateForTest && hop === 0)) throw new Error('Blocked: that address is private or local')
    const pinned = addrs[0]!
    const res = await new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }>((resolveP, reject) => {
      const lib = u.protocol === 'https:' ? https : http
      const req = lib.request(
        u,
        {
          method: 'GET', timeout: 15_000, headers: { 'user-agent': 'Boathouse/1 (+web_fetch)', accept: 'text/html,text/plain,application/json;q=0.9,*/*;q=0.5' },
          lookup: ((_h: string, opts: { all?: boolean }, cb: (...a: unknown[]) => void) => (opts?.all ? cb(null, [pinned]) : cb(null, pinned.address, pinned.family))) as never,
        },
        (r) => {
          const chunks: Buffer[] = []
          let n = 0
          r.on('data', (c: Buffer) => { n += c.length; if (n > MAX_BYTES) { r.destroy(); resolveP({ status: r.statusCode ?? 0, headers: r.headers, body: Buffer.concat(chunks) }) } else chunks.push(c) })
          r.on('end', () => resolveP({ status: r.statusCode ?? 0, headers: r.headers, body: Buffer.concat(chunks) }))
          r.on('error', reject)
        },
      )
      req.on('timeout', () => req.destroy(new Error('The page took too long to respond')))
      req.on('error', reject)
      req.end()
    })
    if (res.status >= 300 && res.status < 400 && res.headers.location) { cur = new URL(res.headers.location, u).toString(); continue }
    if (res.status >= 400) throw new Error(`The page answered with error ${res.status}`)
    const type = String(res.headers['content-type'] ?? 'text/plain')
    if (!/^(text\/|application\/(json|xml|xhtml))/i.test(type)) throw new Error(`Can't read this kind of content (${type.split(';')[0]})`)
    const text = res.body.toString('utf8')
    return (/html/i.test(type) ? htmlToText(text) : text).slice(0, MAX_CHARS)
  }
  throw new Error('Too many redirects')
}

export async function braveSearch(query: string, key: string, f: typeof fetch = fetch): Promise<string> {
  const res = await f(`https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=8`, { headers: { 'X-Subscription-Token': key, accept: 'application/json' } })
  if (!res.ok) throw new Error(`Search failed (error ${res.status})`)
  const j = (await res.json()) as { web?: { results?: { title: string; url: string; description?: string }[] } }
  const rs = j.web?.results ?? []
  return rs.length ? rs.map((r) => `${r.title}\n${r.url}\n${htmlToText(r.description ?? '')}`).join('\n\n') : 'No results'
}

export const webFetchTool: ToolDef = {
  name: 'web_fetch',
  description: 'Fetch a web page by URL and return its text. Only public http(s) pages.',
  properties: { url: S('Full http(s) URL') },
  required: ['url'],
  summary: (i) => `Fetch ${String(i.url ?? '')}`,
  run: async (i) => fetchPage(str(i.url, 'url')),
}
export const webSearchTool: ToolDef = {
  name: 'web_search',
  description: 'Search the web and return titles, links and snippets.',
  properties: { query: S('Search query') },
  required: ['query'],
  summary: (i) => `Search ${String(i.query ?? '')}`,
  run: async (i) => braveSearch(str(i.query, 'query'), process.env.BRAVE_API_KEY ?? ''),
}
