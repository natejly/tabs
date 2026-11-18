import { createHash } from 'node:crypto'
import { lookup } from 'node:dns/promises'
import fs from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import { BlockList, isIP } from 'node:net'
import path from 'node:path'
import { domainToASCII } from 'node:url'
import type { Hono } from 'hono'
import { denyNonOwner } from '../../auth.js'
import { visitedStore } from './visited.js'

export const HTML_MAX = 64 * 1024
export const ICON_MAX = 100 * 1024
export const HIT_TTL = 14 * 24 * 60 * 60 * 1000
export const MISS_TTL = 24 * 60 * 60 * 1000
const TIMEOUT = 5000

const blocked = new BlockList()
for (const [net, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.168.0.0', 16], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) blocked.addSubnet(net, bits, 'ipv4')
blocked.addSubnet('fc00::', 7, 'ipv6')
blocked.addSubnet('fe80::', 10, 'ipv6')
blocked.addSubnet('ff00::', 8, 'ipv6')
blocked.addAddress('::1', 'ipv6')
blocked.addAddress('::', 'ipv6')

/** Private, loopback, link-local, CGNAT, ULA, plus unspecified, multicast and reserved. Unparseable addresses are blocked. */
export function isBlockedIp(raw: string): boolean {
  let ip = raw.trim().toLowerCase()
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(ip)
  if (mapped) ip = mapped[1]!
  const kind = isIP(ip)
  if (kind !== 4 && kind !== 6) return true
  return blocked.check(ip, kind === 4 ? 'ipv4' : 'ipv6')
}

/** Lowercase ASCII hostname, or null when it is not a hostname. */
export function normalizeDomain(raw: string): string | null {
  const s = raw.trim().replace(/\.$/, '').toLowerCase()
  if (!s || s.length > 253 || /[\s/:@?#\\]/.test(s)) return null
  let ascii: string
  try { ascii = domainToASCII(s) } catch { return null }
  ascii = ascii.toLowerCase().replace(/\.$/, '')
  if (!ascii || ascii.length > 253 || !/^[a-z0-9.-]+$/.test(ascii) || ascii.includes('..')) return null
  if (ascii.split('.').some((l) => !l || l.length > 63 || l.startsWith('-') || l.endsWith('-'))) return null
  return ascii
}

export interface FaviconNet {
  lookup(host: string): Promise<string[]>
  get(url: string, pin: string, max: number, truncate: boolean): Promise<{ status: number; headers: { location?: string }; body: Buffer } | { error: string }>
}

type Hit = { status: 200; type: string; body: Buffer }
type Result = Hit | { status: 400 } | { status: 404; unknown?: true }

const cacheFile = (dir: string, domain: string) => path.join(dir, 'favicons', createHash('sha1').update(domain).digest('hex'))

function readCache(dir: string, domain: string, now: number): Result | null {
  try {
    const rec = JSON.parse(fs.readFileSync(cacheFile(dir, domain), 'utf8')) as { at: number; miss?: boolean; type?: string; body?: string }
    if (now - rec.at >= (rec.miss ? MISS_TTL : HIT_TTL)) return null
    if (rec.miss) return { status: 404 }
    if (!rec.type || !rec.body) return null
    return { status: 200, type: rec.type, body: Buffer.from(rec.body, 'base64') }
  } catch { return null }
}

// ponytail: one file, last write wins. Per-domain lock if a stampede shows up.
function writeCache(dir: string, domain: string, now: number, res: Result): void {
  if (res.status === 400) return
  const folder = path.join(dir, 'favicons')
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 })
  const rec = res.status === 404 ? { at: now, miss: true } : { at: now, miss: false, type: res.type, body: Buffer.from(res.body).toString('base64') }
  const file = cacheFile(dir, domain)
  const tmp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(rec), { mode: 0o600 })
  fs.renameSync(tmp, file)
}

const allowed = (url: URL): boolean => {
  if (url.username || url.password) return false
  if (url.protocol === 'https:') return url.port === '' || url.port === '443'
  if (url.protocol === 'http:') return url.port === '' || url.port === '80'
  return false
}

function attr(tag: string, name: string): string | undefined {
  const m = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>]+))`, 'i').exec(tag)
  const v = m?.[1] ?? m?.[2] ?? m?.[3]
  return v?.replace(/&amp;/g, '&')
}

function iconScore(rel: string, sizes?: string): number | null {
  const tokens = rel.toLowerCase().split(/\s+/)
  const apple = tokens.includes('apple-touch-icon') || tokens.includes('apple-touch-icon-precomposed')
  if (!apple && !tokens.includes('icon')) return null
  if (!sizes?.trim()) return apple ? 180 : 32
  if (sizes.trim().toLowerCase() === 'any') return 192
  let max = 0
  for (const part of sizes.trim().split(/\s+/)) {
    const m = /^(\d+)x(\d+)$/i.exec(part)
    if (m) max = Math.max(max, Number(m[1]), Number(m[2]))
  }
  return max || (apple ? 180 : 32)
}

/** Absolute URL of the best rel=icon / apple-touch-icon in the first bytes of the page, or null. */
export function pickIcon(html: string, base: string): string | null {
  let best: { score: number; href: string } | null = null
  for (const tag of html.matchAll(/<link\b[^>]*>/gi)) {
    const rel = attr(tag[0], 'rel')
    const href = attr(tag[0], 'href')
    if (!rel || !href) continue
    const score = iconScore(rel, attr(tag[0], 'sizes'))
    if (score === null) continue
    let abs: URL
    try { abs = new URL(href, base) } catch { continue }
    if (!allowed(abs)) continue
    if (!best || score > best.score) best = { score, href: abs.href }
  }
  return best?.href ?? null
}

function sanitizeSvg(text: string): string | null {
  const t = text.replace(/^\uFEFF/, '').trim()
  if (!t || t.length > ICON_MAX) return null
  if (!/^<\?xml[\s\S]*?\?>\s*<svg[\s>]/i.test(t) && !/^<svg[\s>]/i.test(t)) return null
  if (/<!doctype|<!entity|<\s*script\b|<\s*foreignobject\b|<\s*iframe\b|<\s*embed\b|<\s*object\b|javascript:|data:\s*text\/html|\son[a-z]+\s*=/i.test(t)) return null
  if (/\bhref\s*=\s*["']\s*(?!#)/i.test(t)) return null
  return t
}

function accept(body: Buffer): { type: string; body: Buffer } | null {
  if (body.length === 0 || body.length > ICON_MAX) return null
  if (body.length >= 8 && body[0] === 0x89 && body[1] === 0x50 && body[2] === 0x4e && body[3] === 0x47) return { type: 'image/png', body }
  if (body.length >= 3 && body[0] === 0xff && body[1] === 0xd8 && body[2] === 0xff) return { type: 'image/jpeg', body }
  if (body.length >= 12 && body.subarray(0, 4).toString('ascii') === 'RIFF' && body.subarray(8, 12).toString('ascii') === 'WEBP') return { type: 'image/webp', body }
  if (body.length >= 4 && body[0] === 0 && body[1] === 0 && (body[2] === 1 || body[2] === 2) && body[3] === 0) return { type: 'image/x-icon', body }
  const svg = sanitizeSvg(body.toString('utf8'))
  return svg ? { type: 'image/svg+xml', body: Buffer.from(svg) } : null
}

async function fetchUrl(start: string, net: FaviconNet, max: number, truncate: boolean): Promise<{ status: number; body: Buffer; url: string } | null> {
  let url: URL
  try { url = new URL(start) } catch { return null }
  for (let redirects = 0; ; redirects++) {
    if (!allowed(url)) return null
    let ips: string[]
    try { ips = await net.lookup(url.hostname) } catch { return null }
    if (!ips.length || ips.some(isBlockedIp)) return null
    let res: Awaited<ReturnType<FaviconNet['get']>>
    try { res = await net.get(url.href, ips[0]!, max, truncate) } catch { return null }
    if ('error' in res) return null
    if ([301, 302, 303, 307, 308].includes(res.status)) {
      if (!res.headers.location || redirects >= 3) return null
      try { url = new URL(res.headers.location, url) } catch { return null }
      continue
    }
    return { status: res.status, body: res.body, url: url.href }
  }
}

async function load(domain: string, net: FaviconNet, ddg: boolean): Promise<Hit | { status: 404 }> {
  let ips: string[]
  try { ips = await net.lookup(domain) } catch { return { status: 404 } }
  if (!ips.length || ips.some(isBlockedIp)) return { status: 404 }
  const page = await fetchUrl(`https://${domain}/`, net, HTML_MAX, true)
  const found: string[] = []
  if (page?.status === 200) {
    const icon = pickIcon(page.body.toString('utf8'), page.url)
    if (icon) found.push(icon)
  }
  if (page) found.push(`https://${domain}/favicon.ico`)
  const seen = new Set<string>()
  for (const u of found) {
    if (seen.has(u)) continue
    seen.add(u)
    const img = await fetchUrl(u, net, ICON_MAX, false)
    if (img?.status !== 200) continue
    const ok = accept(img.body)
    if (ok) return { status: 200, ...ok }
  }
  if (ddg && page) {
    const img = await fetchUrl(`https://icons.duckduckgo.com/ip3/${domain}.ico`, net, ICON_MAX, false)
    if (img?.status === 200) {
      const ok = accept(img.body)
      if (ok) return { status: 200, ...ok }
    }
  }
  return { status: 404 }
}

/** Owner-known sites only: the icon is fetched server-side, so an unknown domain (which model text can name at will) must cost no DNS and no GET. */
export type Known = (domain: string) => boolean

export async function resolveFavicon(raw: string, o: { dir: string; now: number; ddg: boolean; net: FaviconNet; known: Known }): Promise<Result> {
  const domain = normalizeDomain(raw)
  if (!domain) return { status: 400 }
  const cached = readCache(o.dir, domain, o.now)
  if (cached) return cached
  if (!o.known(domain)) return { status: 404, unknown: true } // not cached: it may become known on a click
  const res = await load(domain, o.net, o.ddg)
  writeCache(o.dir, domain, o.now, res)
  return res
}

export function mountFavicon(app: Hono, dir: string, net: FaviconNet, ddg: boolean, known: Known = () => false): void {
  const visits = visitedStore(dir)
  // The owner opened this site (a link click or a page in their browser): from now on its icon may be fetched. The renderer reports it.
  app.post('/api/favicon/visit', async (c) => {
    const no = denyNonOwner(c); if (no) return no // a paired phone must not re-enable fetches
    let host: string | null = null
    try { const u = new URL(String(((await c.req.json()) as { url?: unknown }).url ?? '')); host = u.protocol === 'https:' || u.protocol === 'http:' ? normalizeDomain(u.hostname) : null } catch { /* bad body or url */ }
    if (!host) return c.body(null, 400)
    visits.add(host)
    return c.body(null, 204)
  })
  app.get('/api/favicon', async (c) => {
    const res = await resolveFavicon(c.req.query('domain') ?? '', { dir, now: Date.now(), ddg, net, known: (d) => visits.has(d) || known(d) })
    if (res.status === 400) return c.body(null, 400)
    const headers: Record<string, string> = { 'cache-control': 'public, max-age=86400', 'x-content-type-options': 'nosniff' }
    if (res.status === 404 && res.unknown) return c.body(null, 204, { ...headers, 'cache-control': 'no-store' }) // a later visit must not meet a cached "none"
    if (res.status === 404) return c.body(null, 204, headers) // 204 not 404: Chromium logs a 404 resource as a console error
    if (res.type === 'image/svg+xml') headers['content-security-policy'] = "default-src 'none'; style-src 'unsafe-inline'"
    headers['content-type'] = res.type
    const bytes = new Uint8Array(res.body.byteLength)
    bytes.set(res.body)
    return c.body(bytes, 200, headers)
  })
}

async function dnsLookup(host: string): Promise<string[]> {
  if (isIP(host)) return [host]
  const rows = await lookup(host, { all: true, verbatim: true })
  return rows.map((r) => r.address)
}

function header(v: string | string[] | undefined): string | undefined {
  const s = Array.isArray(v) ? v[0] : v
  return s || undefined
}

function httpGet(urlStr: string, pin: string, max: number, truncate: boolean): Promise<{ status: number; headers: { location?: string }; body: Buffer } | { error: string }> {
  let url: URL
  try { url = new URL(urlStr) } catch { return Promise.resolve({ error: 'bad url' }) }
  const family = isIP(pin)
  if (family !== 4 && family !== 6) return Promise.resolve({ error: 'bad pin' })
  const lib = url.protocol === 'https:' ? https : http
  return new Promise((resolve) => {
    let settled = false
    const finish = (r: { status: number; headers: { location?: string }; body: Buffer } | { error: string }) => { if (!settled) { settled = true; resolve(r) } }
    const req = lib.request({
      protocol: url.protocol,
      hostname: url.hostname,
      servername: url.hostname,
      port: url.port || (url.protocol === 'https:' ? 443 : 80),
      path: `${url.pathname}${url.search}` || '/',
      method: 'GET',
      headers: { 'user-agent': 'Boathouse', accept: '*/*', 'accept-encoding': 'identity' },
      lookup: (_hostname, options, callback) => {
        const all = typeof options === 'object' && !!options && 'all' in options && options.all
        if (all) (callback as (err: null, addresses: { address: string; family: number }[]) => void)(null, [{ address: pin, family }])
        else (callback as (err: null, address: string, family: number) => void)(null, pin, family)
      },
      timeout: TIMEOUT,
    }, (res) => {
      const chunks: Buffer[] = []
      let n = 0
      res.on('data', (c: Buffer) => {
        if (settled) return
        if (!truncate && n + c.length > max) { res.destroy(); finish({ error: 'too big' }); return }
        const take = truncate ? c.subarray(0, Math.max(0, max - n)) : c
        if (take.length) { chunks.push(take); n += take.length }
        if (truncate && n >= max) {
          finish({ status: res.statusCode ?? 0, headers: { location: header(res.headers.location) }, body: Buffer.concat(chunks) })
          res.destroy()
        }
      })
      res.on('end', () => finish({ status: res.statusCode ?? 0, headers: { location: header(res.headers.location) }, body: Buffer.concat(chunks) }))
      res.on('error', () => finish({ error: 'read' }))
    })
    req.on('timeout', () => { req.destroy(); finish({ error: 'timeout' }) })
    req.on('error', () => finish({ error: 'net' }))
    req.end()
  })
}

export const realNet = (): FaviconNet => ({ lookup: dnsLookup, get: httpGet })
