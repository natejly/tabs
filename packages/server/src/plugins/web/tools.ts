import dns from 'node:dns'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import { cleanUrl, fetchNeedsAsk, getSites, searchChats, siteOfUrl, trustedUrl } from './gate.js'
import { urlItem } from './present.js'
import { domainTrusted } from '../../trusted.js'
import type { Ctx } from '../../ctx.js'
import { extract } from '../../uploads/extract.js'
import { MB, NATIVE_PDF_BYTES } from '../../uploads/limits.js'
import { S, str, type Target, type ToolDef } from '../../tools/types.js'

const MAX_BYTES = 1_000_000
const MAX_CHARS = 20_000
const MAX_REDIRECTS = 5
/** Course notes and papers are PDFs of a few MB; a cut-off PDF cannot be parsed, so these get the same ceiling as native PDF attachments. */
const PDF_MAX_BYTES = NATIVE_PDF_BYTES
const isPdf = (type: string) => /^application\/pdf\b/i.test(type)

/** Loopback, private, link-local, ULA, CGNAT, multicast, unspecified (v4, v6 and v4-mapped v6). */
export function isBlockedIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number) as [number, number]
    return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
  }
  const w = v6Words(ip)
  if (w) {
    if (w[0] === 0x2002) return true // 6to4
    const v4 = (): string => `${w[6]! >> 8}.${w[6]! & 255}.${w[7]! >> 8}.${w[7]! & 255}`
    const lead = w.slice(0, 5).every((n) => n === 0) && w[5] === 0xffff // v4-mapped
    if (lead || w.slice(0, 6).every((n) => n === 0) || (w[0] === 0x64 && w[1] === 0xff9b && w.slice(2, 6).every((n) => n === 0))) return isBlockedIp(v4())
  }
  const x = ip.toLowerCase()
  return x === '::' || x === '::1' || /^f[cd]/.test(x) || /^fe[89ab]/.test(x) || x.startsWith('ff')
}

/** Expand an IPv6 literal (incl. dotted-quad tail and '::') to 8 16-bit words. */
function v6Words(ip: string): number[] | null {
  let x = ip.toLowerCase()
  const d = /^(.*:)(\d+\.\d+\.\d+\.\d+)$/.exec(x)
  if (d) {
    const p = d[2]!.split('.').map(Number) as [number, number, number, number]
    x = d[1]! + ((p[0] << 8) | p[1]).toString(16) + ':' + ((p[2] << 8) | p[3]).toString(16)
  }
  const [h, t, extra] = x.split('::')
  if (extra !== undefined) return null
  const head = h ? h.split(':') : [], tail = t ? t.split(':') : []
  const fill = t === undefined ? 0 : 8 - head.length - tail.length
  const w = [...head, ...Array<string>(Math.max(fill, 0)).fill('0'), ...tail].map((n) => parseInt(n, 16))
  return w.length === 8 && w.every((n) => n >= 0 && n <= 0xffff) ? w : null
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
  /** Cancels the fetch (Stop). */
  signal?: AbortSignal
  /** Total time for all hops and the body (default 45 s); the per-socket idle timeout alone lets a trickling server hold a turn. */
  deadlineMs?: number
}

/**
 * SSRF-guarded GET. http(s) only; every hop (including redirects) is resolved and any private, loopback or link-local address is
 * refused. The checked address is the one connected to (custom `lookup`), so DNS rebinding between check and connect cannot help.
 */
export async function fetchPage(url: string, o: FetchOpts = {}): Promise<string> {
  let cur = url
  const sig = AbortSignal.any([AbortSignal.timeout(o.deadlineMs ?? 45_000), ...(o.signal ? [o.signal] : [])])
  const stopped = () => (o.signal?.aborted ? new Error('Cancelled') : new Error('The page took too long to load'))
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (sig.aborted) throw stopped()
    const u = new URL(cur)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('Only http and https links can be fetched')
    const host = u.hostname.replace(/^\[|\]$/g, '')
    const resolve = o.resolve ?? ((h) => dns.promises.lookup(h, { all: true }))
    const addrs = net.isIP(host) ? [{ address: host, family: net.isIP(host) }] : await Promise.race([resolve(host), new Promise<never>((_, no) => { if (sig.aborted) no(stopped()); else sig.addEventListener('abort', () => no(stopped()), { once: true }) })])
    if (!addrs.length) throw new Error(`Could not resolve ${host}`)
    if (addrs.some((a) => isBlockedIp(a.address)) && !(o.allowPrivateForTest && hop === 0)) throw new Error('Blocked: that address is private or local')
    const pinned = addrs[0]!
    const res = await new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer; cut: boolean }>((resolveP, reject) => {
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
          const cap = isPdf(String(r.headers['content-type'] ?? '')) ? PDF_MAX_BYTES : MAX_BYTES
          r.on('data', (c: Buffer) => { n += c.length; if (n > cap) { r.destroy(); resolveP({ status: r.statusCode ?? 0, headers: r.headers, body: Buffer.concat(chunks), cut: true }) } else chunks.push(c) })
          r.on('end', () => resolveP({ status: r.statusCode ?? 0, headers: r.headers, body: Buffer.concat(chunks), cut: false }))
          r.on('error', reject)
        },
      )
      req.on('timeout', () => req.destroy(new Error('The page took too long to respond')))
      const onAbort = () => req.destroy(stopped())
      if (sig.aborted) onAbort(); else { sig.addEventListener('abort', onAbort, { once: true }); req.on('close', () => sig.removeEventListener('abort', onAbort)) }
      req.on('error', reject)
      req.end()
    })
    if (res.status >= 300 && res.status < 400 && res.headers.location) { cur = new URL(res.headers.location, u).toString(); continue }
    if (res.status >= 400) throw new Error(`The page answered with error ${res.status}`)
    const type = String(res.headers['content-type'] ?? 'text/plain')
    if (isPdf(type)) {
      if (res.cut) throw new Error(`That PDF is too large to read here (over ${PDF_MAX_BYTES / MB} MB)`)
      return pdfText(res.body, sig, stopped)
    }
    if (!/^(text\/|application\/(json|xml|xhtml))/i.test(type)) throw new Error(`Can't read this kind of content (${type.split(';')[0]})`)
    const text = res.body.toString('utf8')
    return (/html/i.test(type) ? htmlToText(text) : text).slice(0, MAX_CHARS)
  }
  throw new Error('Too many redirects')
}

/** Text of a PDF via the upload extractor (worker thread, own timeout). The race only stops the wait at the fetch deadline; the worker is bounded by its own timeout. */
async function pdfText(body: Buffer, sig: AbortSignal, stopped: () => Error): Promise<string> {
  if (sig.aborted) throw stopped()
  let onAbort!: () => void
  const abort = new Promise<never>((_, no) => { onAbort = () => no(stopped()); sig.addEventListener('abort', onAbort, { once: true }) })
  try {
    const r = await Promise.race([extract('pdf', body, MAX_CHARS), abort])
    if (!r.text.trim()) throw new Error('This PDF has no readable text; it may be a scan')
    return r.text // the extractor's own errors (password, corrupt) already read as plain sentences
  } finally { sig.removeEventListener('abort', onAbort); abort.catch(() => {}) }
}

export async function braveSearch(query: string, key: string, f: typeof fetch = fetch, signal?: AbortSignal): Promise<string> {
  const res = await f(`https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=8`, { signal, headers: { 'X-Subscription-Token': key, accept: 'application/json' } })
  if (!res.ok) throw new Error(`Search failed (error ${res.status})`)
  const j = (await res.json()) as { web?: { results?: { title: string; url: string; description?: string }[] } }
  const rs = j.web?.results ?? []
  return rs.length ? rs.map((r) => `${r.title}\n${r.url}\n${htmlToText(r.description ?? '')}`).join('\n\n') : 'No results'
}

export const BRAVE_HOST = 'api.search.brave.com'

export const webFetchTool: ToolDef = {
  name: 'web_fetch',
  readOnly: true,
  description: 'Fetch a web page by URL and return its text (PDFs too). Only public http(s) pages.',
  properties: { url: S('Full http(s) URL') },
  required: ['url'],
  outboundWhenTainted: true,
  taintGate: (i, c) => !(c && trustedUrl(String(i.url ?? ''), getSites(c.ctx))) && fetchNeedsAsk(String(i.url ?? ''), { seen: c?.turn.seen }), // a trusted host never asks; see fetchNeedsAsk for the ceiling
  prepare: async (i) => ({ ...i, url: cleanUrl(String(i.url ?? '')) }), // the card and audit show what is fetched
  rememberLabel: (i) => { const s = siteOfUrl(String(i.url ?? '')); return s ? `Always allow ${s}` : undefined },
  alwaysSite: (i) => siteOfUrl(String(i.url ?? '')), // the kernel adds it via the owner-only trusted-sites path
  summary: (i) => `Fetch ${String(i.url ?? '')}`,
  present: async (_c, i) => ({ title: 'Fetch a web page?', items: [urlItem(String(i.url ?? ''))] }),
  run: async (i, c) => fetchPage(cleanUrl(str(i.url, 'url')), { signal: c.signal }),
}
/** The host the configured search provider calls (undefined when it has none, or no provider). */
const providerHost = (c: { ctx: Ctx; t: Target }): string | undefined => { try { return c.ctx.slots.get('search', { agent: c.t.agent }).host } catch { return undefined } }
const trustedProvider = (c: { ctx: Ctx; t: Target }): boolean => { const h = providerHost(c); return !!h && domainTrusted(h, getSites(c.ctx)) }
export const webSearchTool: ToolDef = {
  name: 'web_search',
  readOnly: true,
  description: 'Search the web and return titles, links and snippets.',
  properties: { query: S('Search query') },
  required: ['query'],
  outboundWhenTainted: true,
  taintGate: (_i, c) => !(c && (searchChats.has(c.t.mSessionId) || trustedProvider(c))),
  rememberLabel: () => `Always allow ${BRAVE_HOST}`, // local search is always Brave
  approved: (_i, c) => { searchChats.add(c.t.mSessionId) },
  alwaysSite: (_i, c) => providerHost(c), // the kernel adds it via the owner-only trusted-sites path
  summary: (i) => `Search ${String(i.query ?? '')}`,
  run: async (i, c) => c.ctx.slots.get('search', { agent: c.t.agent }).search!(str(i.query, 'query'), { signal: c.signal }),
}
