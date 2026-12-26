import dns from 'node:dns'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import { cleanUrl, fetchNeedsAsk, getSites, searchChats, siteOfUrl, trustedUrl } from './gate.js'
import { urlItem } from './present.js'
import { domainTrusted } from '../../trusted.js'
import type { Ctx } from '../../ctx.js'
import { extract } from '../../uploads/extract.js'
import { FULL_TEXT_CHARS, MB, NATIVE_PDF_BYTES } from '../../uploads/limits.js'
import { pageRange } from '../../tools/range.js'
import { optNum, S, str, type Target, type ToolDef } from '../../tools/types.js'

const MAX_BYTES = 1_000_000
const MAX_CHARS = 20_000
/** One PDF page is returned whole up to this (the loop spills a long result so output_read reaches the rest); longer than this is cut, with a note. Well inside the extractor's budget, which only stops between pages. */
const PAGE_CEILING = 200_000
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

/** Host suffixes whose RFC1918/CGNAT/ULA DNS answers are treated as campus or VPN split-DNS, not SSRF. Exact suffix only (`yale.edu` and `*.yale.edu`, not `notyale.edu`). IP literals never match. */
export const PRIVATE_DNS_ALLOWLIST = ['yale.edu'] as const

/** True for an exact allowlist suffix (`yale.edu`, `cs.yale.edu`). IP literals and empty hosts never match. */
export function hostOnPrivateDnsAllowlist(host: string, allowlist: readonly string[] = PRIVATE_DNS_ALLOWLIST): boolean {
  const h = host.replace(/^\[|\]$/g, '').toLowerCase().replace(/\.$/, '')
  if (!h || net.isIP(h)) return false
  return allowlist.some((d) => {
    const s = d.toLowerCase().replace(/^\*\./, '').replace(/\.$/, '')
    return !!s && (h === s || h.endsWith(`.${s}`))
  })
}

/** RFC1918, CGNAT and IPv6 ULA (typical campus/VPN answers). Not loopback, link-local, metadata, multicast, unspecified or 6to4. */
export function isCampusPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number) as [number, number]
    return a === 10 || (a === 100 && b >= 64 && b <= 127) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
  }
  const w = v6Words(ip)
  if (w) {
    if (w[0] === 0x2002) return false
    const v4 = (): string => `${w[6]! >> 8}.${w[6]! & 255}.${w[7]! >> 8}.${w[7]! & 255}`
    const lead = w.slice(0, 5).every((n) => n === 0) && w[5] === 0xffff
    if (lead || w.slice(0, 6).every((n) => n === 0) || (w[0] === 0x64 && w[1] === 0xff9b && w.slice(2, 6).every((n) => n === 0))) return isCampusPrivateIp(v4())
  }
  return /^f[cd]/i.test(ip)
}

/** Whether a resolved hop should be refused. Allowlisted hosts may use campus-private answers; a loopback, link-local or metadata answer still blocks, as do IP-literal URLs. */
export function privateDnsBlocked(host: string, addrs: { address: string }[], allowlist: readonly string[] = PRIVATE_DNS_ALLOWLIST): boolean {
  if (!addrs.some((a) => isBlockedIp(a.address))) return false
  if (hostOnPrivateDnsAllowlist(host, allowlist) && addrs.every((a) => !isBlockedIp(a.address) || isCampusPrivateIp(a.address))) return false
  return true
}

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', mdash: '\u2014', ndash: '\u2013', hellip: '\u2026', rsquo: '\u2019', lsquo: '\u2018', rdquo: '\u201d', ldquo: '\u201c', copy: '\u00a9', middot: '\u00b7' }
const codePoint = (n: number, raw: string): string => { try { return String.fromCodePoint(n) } catch { return raw } }
/** Page text with its structure kept: links as "text (url)", one line per block, `&#8217;` and the common named entities decoded. */
export function htmlToText(h: string): string {
  return h
    .replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<a\s[^>]*?href\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>([\s\S]*?)<\/a>/gi, (_m, d: string | undefined, sq: string | undefined, t: string) => {
      const href = (d ?? sq ?? '').trim(), label = t.replace(/<[^>]+>/g, '').trim()
      return href && !/^(#|javascript:|mailto:)/i.test(href) && href !== label ? `${label} (${href})` : label
    })
    .replace(/<pre\b[^>]*>[\s\S]*?<\/pre>/gi, (m) => m.replace(/\n/g, '\u0001')) // a code block keeps its lines
    .replace(/\s+/g, ' ')
    .replace(/<\/?(?:p|div|br|li|ul|ol|tr|table|pre|blockquote|h[1-6]|section|article|header|footer|nav|hr)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi, (m, d: string, x: string, n: string) => d ? codePoint(+d, m) : x ? codePoint(parseInt(x, 16), m) : NAMED[n!.toLowerCase()] ?? m)
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/\u0001/g, '\n')
    .trim()
}

/** Text of a response body: the Content-Type charset, else an HTML `<meta charset>`, else UTF-8 (an unknown label also falls back). */
export function decodeBody(body: Buffer, type: string): string {
  const label = /charset\s*=\s*"?([\w.:-]+)/i.exec(type)?.[1] ?? (/html/i.test(type) ? /<meta[^>]+charset\s*=\s*["']?([\w.:-]+)/i.exec(body.subarray(0, 2048).toString('latin1'))?.[1] : undefined)
  try { return new TextDecoder(label ?? 'utf-8').decode(body) } catch { return body.toString('utf8') }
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
  /** PDF pages to return, 1-based inclusive [from, to] (without it, the first pages that fit). Other content ignores it, with a note. */
  pages?: [number, number]
  /** First character of the text to return (a page cut at MAX_CHARS says which offset continues it). Other content than HTML/text ignores it. */
  offset?: number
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
    if (privateDnsBlocked(host, addrs) && !(o.allowPrivateForTest && hop === 0)) throw new Error(`Blocked: ${host} resolves to a private or local address on this network (campus or VPN DNS can do this), so web_fetch will not read it. You have not read this page: do not describe its contents. If the owner has it open in a tab, read that tab instead, or ask them to paste or attach it.`)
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
      return pdfText(res.body, sig, stopped, o.pages)
    }
    if (!/^(text\/|application\/(json|xml|xhtml))/i.test(type)) throw new Error(`Can't read this kind of content (${type.split(';')[0]})`)
    let text = decodeBody(res.body, type)
    if (res.cut) text = text.replace(/<(script|style|noscript)\b(?![\s\S]*<\/\1>)[\s\S]*$/i, '').replace(/<[^>]*$/, '') // an unclosed script/style or half a tag at the cut is not text
    const all = (/html/i.test(type) ? htmlToText(text) : text) + (res.cut ? '\n[The page was cut at 1 MB; the rest was not read.]' : '')
    const from = o.offset ?? 0, to = from + MAX_CHARS
    if (from > 0 && from >= all.length) return `[offset ${from} is past the end of the page (${all.length} characters).]`
    return all.slice(from, to) + (all.length > to ? `\n[truncated: showing characters ${from}-${to} of ${all.length}. Call again with offset=${to} for more.]` : '') + (o.pages ? '\n\n[page and pages only apply to PDFs; this is not a PDF.]' : '')
  }
  throw new Error('Too many redirects')
}

/** Text of a PDF via the upload extractor (worker thread, own timeout). The race only stops the wait at the fetch deadline; the worker is bounded by its own timeout. Whole pages from `want` (default the start) up to MAX_CHARS, with a note on the page count and how to continue. */
async function pdfText(body: Buffer, sig: AbortSignal, stopped: () => Error, want?: [number, number]): Promise<string> {
  if (sig.aborted) throw stopped()
  let onAbort!: () => void
  const abort = new Promise<never>((_, no) => { onAbort = () => no(stopped()); sig.addEventListener('abort', onAbort, { once: true }) })
  try {
    const r = await Promise.race([extract('pdf', body, FULL_TEXT_CHARS, { from: want?.[0] ?? 1, to: want?.[1], budget: MAX_CHARS, signal: sig }), abort])
    if (!r.pageTexts) throw new Error('This PDF has no readable text; it may be a scan') // the extractor's own errors (password, corrupt) already read as plain sentences
    const text = r.pageTexts ?? [], total = r.pages ?? 0, from = want?.[0] ?? 1, to = Math.min(want?.[1] ?? total, total)
    if (from > total) throw new Error(`This PDF has ${total} pages`)
    const out: string[] = []
    let chars = 0, p = from, cutPage = 0
    for (; p <= to; p++) {
      const t = `--- page ${p} ---\n\n${(text[p - from] ?? '').trimEnd()}`
      if (out.length && chars + t.length > MAX_CHARS) break
      out.push(t.slice(0, PAGE_CEILING)) // only the first page can exceed MAX_CHARS; a later one that does ends the loop above
      if (t.length > PAGE_CEILING) cutPage = p
      chars += t.length
    }
    const last = p - 1
    const more = last < total ? `. For more, call web_fetch again with the same url and pages "${last + 1}-${Math.min(total, last + out.length)}" (or page ${last + 1})` : ''
    const cutNote = cutPage ? `\n\n[Page ${cutPage} was cut at ${PAGE_CEILING.toLocaleString('en-US')} characters; the rest of that page is not shown.]` : ''
    return out.join('\n\n') + cutNote + (want || more ? `\n\n[${out.length === 1 ? `Page ${from}` : `Pages ${from}-${last}`} of ${total}${more}]` : '')
  } finally { sig.removeEventListener('abort', onAbort); abort.catch(() => {}) }
}

const SEARCH_TIMEOUT_MS = 20_000
export async function braveSearch(query: string, key: string, f: typeof fetch = fetch, signal?: AbortSignal): Promise<string> {
  const res = await f(`https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=8`, { signal: AbortSignal.any([AbortSignal.timeout(SEARCH_TIMEOUT_MS), ...(signal ? [signal] : [])]), headers: { 'X-Subscription-Token': key, accept: 'application/json' } })
  if (!res.ok) throw new Error(`Search failed (error ${res.status})`)
  const j = (await res.json()) as { web?: { results?: { title: string; url: string; description?: string }[] } }
  const rs = j.web?.results ?? []
  return rs.length ? rs.map((r) => `${r.title}\n${r.url}\n${htmlToText(r.description ?? '')}`).join('\n\n') : 'No results'
}

export const BRAVE_HOST = 'api.search.brave.com'
/** Where a search on the Claude plan goes. */
export const PLAN_HOST = 'api.anthropic.com'

export const webFetchTool: ToolDef = {
  name: 'web_fetch',
  readOnly: true,
  description: 'Fetch a web page by URL and return its text (PDFs too). Only public http(s) pages. The first choice for reading a page; use a browser only when the page needs a sign-in, a click or script. Not for search-engine result pages: use web_search.',
  properties: { url: S('Full http(s) URL'), page: { type: 'number', description: 'PDF page (1-based); a long PDF says what to ask for next' }, pages: S('PDF pages "3" or "1-4"'), offset: { type: 'integer', description: 'Start at this character of a long page; a cut page says which offset to ask for next' } },
  required: ['url'],
  outboundWhenTainted: true,
  observation: (i) => `${String(i.url ?? '')}|${String(i.page ?? i.pages ?? '')}|${String(i.offset ?? '')}`,
  taintGate: (i, c) => !(c && trustedUrl(String(i.url ?? ''), getSites(c.ctx))) && fetchNeedsAsk(String(i.url ?? ''), { seen: c?.turn.seen }), // a trusted host never asks; see fetchNeedsAsk for the ceiling
  prepare: async (i) => ({ ...i, url: cleanUrl(String(i.url ?? '')) }), // the card and audit show what is fetched
  rememberLabel: (i) => { const s = siteOfUrl(String(i.url ?? '')); return s ? `Always allow ${s}` : undefined },
  alwaysSite: (i) => siteOfUrl(String(i.url ?? '')), // the kernel adds it via the owner-only trusted-sites path
  summary: (i) => `Fetch ${String(i.url ?? '')}`,
  present: async (_c, i) => ({ title: 'Fetch a web page?', items: [urlItem(String(i.url ?? ''))] }),
  run: async (i, c) => fetchPage(cleanUrl(str(i.url, 'url')), { signal: c.signal, pages: pagesOf(i), offset: offsetOf(i) }),
}
const offsetOf = (i: Record<string, unknown>): number | undefined => { const n = optNum(i.offset); return n !== undefined && n > 0 ? Math.floor(n) : undefined }
/** `pages` ("3", "1-4") wins over `page`, as attachment_read; undefined when neither is given. */
export function pagesOf(i: Record<string, unknown>): [number, number] | undefined {
  if (typeof i.pages === 'string' && i.pages) return pageRange(i.pages)
  const p = optNum(i.page)
  if (p === undefined) return undefined
  if (!Number.isInteger(p) || p < 1) throw new Error('page is a PDF page number, 1 or more')
  return [p, p]
}
/** The host the configured search provider calls (undefined when it has none, or no provider). */
const providerHost = (c: { ctx: Ctx; t: Target }): string | undefined => { try { return c.ctx.slots.get('search', { agent: c.t.agent }).host } catch { return undefined } }
const trustedProvider = (c: { ctx: Ctx; t: Target }): boolean => { const h = providerHost(c); return !!h && domainTrusted(h, getSites(c.ctx)) }
export const webSearchTool: ToolDef = {
  name: 'web_search',
  readOnly: true,
  description: 'Search the web and return titles, links and what each page says. Always use this to search, never a search-engine page in web_fetch or a browser; then read what you need with web_fetch.',
  properties: { query: S('Search query') },
  required: ['query'],
  outboundWhenTainted: true,
  taintGate: (_i, c) => !(c && (searchChats.has(c.t.mSessionId) || trustedProvider(c))),
  rememberLabel: () => 'Always allow web search',
  approved: (_i, c) => { searchChats.add(c.t.mSessionId) },
  alwaysSite: (_i, c) => providerHost(c), // the kernel adds it via the owner-only trusted-sites path
  summary: (i) => `Search ${String(i.query ?? '')}`,
  run: async (i, c) => c.ctx.slots.get('search', { agent: c.t.agent }).search!(str(i.query, 'query'), { signal: c.signal }),
}
