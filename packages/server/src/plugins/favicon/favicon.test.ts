import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { Hono } from 'hono'
import { BUILTIN } from '../builtin.js'
import { HIT_TTL, HTML_MAX, ICON_MAX, MISS_TTL, isBlockedIp, mountFavicon, normalizeDomain, resolveFavicon, type FaviconNet } from './favicon.js'
import favicon, { knownSite } from './index.js'

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00])
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xd9])
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), Buffer.from('ok')])
const ICO = Buffer.from([0x00, 0x00, 0x01, 0x00, 0x01])
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><rect width="1" height="1"/></svg>')
const BAD_SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')
const GIF = Buffer.from('GIF89a')

const html = (head: string) => Buffer.from(`<html><head>${head}</head><body>${'x'.repeat(20)}</body></html>`)

const ipHost = (h: string) => /^\d+\.\d+\.\d+\.\d+$/.test(h) || h.includes(':')

function world(pages: Record<string, { status: number; body?: Buffer; location?: string }>, ips: Record<string, string[]> = {}) {
  const gets: { url: string; pin: string; max: number }[] = []
  const lookups: string[] = []
  const net: FaviconNet = {
    async lookup(host) {
      lookups.push(host)
      if (ipHost(host)) return [host]
      const found = ips[host]
      if (!found) throw new Error(`dns ${host}`)
      return found
    },
    async get(url, pin, max, truncate) {
      gets.push({ url, pin, max })
      const s = pages[url]
      if (!s) return { error: `missing ${url}` }
      const body = s.body ?? Buffer.alloc(0)
      const slice = truncate || body.length <= max ? body.subarray(0, truncate ? max : body.length) : body.subarray(0, max + 1)
      if (!truncate && body.length > max) return { error: 'too big' }
      return { status: s.status, headers: s.location ? { location: s.location } : {}, body: slice }
    },
  }
  return { net, gets, lookups }
}

const pub = { 'example.com': ['1.1.1.1'], 'www.example.com': ['1.1.1.1'], 'cdn.example': ['8.8.8.8'], 'icons.duckduckgo.com': ['1.1.1.1'] }

async function run(domain: string, pages: Record<string, { status: number; body?: Buffer; location?: string }>, extra?: { ips?: Record<string, string[]>; ddg?: boolean; now?: number; dir?: string; known?: (d: string) => boolean }) {
  const dir = extra?.dir ?? fs.mkdtempSync(path.join(os.tmpdir(), 'fav-'))
  const w = world(pages, { ...pub, ...extra?.ips })
  const res = await resolveFavicon(domain, { dir, now: extra?.now ?? 1_700_000_000_000, ddg: extra?.ddg ?? false, net: w.net, known: extra?.known ?? (() => true) })
  return { ...w, res, dir }
}

test('normalizeDomain lowercases and punycodes; rejects urls, ports and paths', () => {
  assert.equal(normalizeDomain('Example.COM'), 'example.com')
  assert.equal(normalizeDomain('Example.COM.'), 'example.com')
  assert.equal(normalizeDomain('münchen.de'), 'xn--mnchen-3ya.de')
  for (const bad of ['', '  ', 'https://example.com', 'example.com/a', 'example.com:443', 'ex ample.com', 'user@example.com', '::1']) {
    assert.equal(normalizeDomain(bad), null, bad)
  }
})

test('isBlockedIp rejects private, loopback, link-local, CGNAT and ULA', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.9', '169.254.169.254', '100.64.0.1', '100.127.255.255', '0.0.0.0', '224.0.0.1', '255.255.255.255', '::1', '::', 'fe80::1', 'fc00::1', 'fd12:3456::1', 'ff02::1', '::ffff:127.0.0.1', '::ffff:10.1.2.3']) {
    assert.equal(isBlockedIp(ip), true, ip)
  }
  for (const ip of ['8.8.8.8', '1.1.1.1', '172.15.255.255', '172.32.0.1', '100.63.255.255', '100.128.0.1', '192.0.2.1', '2001:4860:4860::8888']) {
    assert.equal(isBlockedIp(ip), false, ip)
  }
})

test('a private address is a miss and nothing is fetched', async () => {
  const { res, gets } = await run('example.com', {}, { ips: { 'example.com': ['10.1.2.3'] } })
  assert.equal(res.status, 404)
  assert.equal(gets.length, 0)
})

test('redirects are re-checked and a private hop is not fetched', async () => {
  const { res, gets } = await run('example.com', {
    'https://example.com/': { status: 302, location: 'https://rebind.example/secret' },
  }, { ips: { 'example.com': ['1.1.1.1'], 'rebind.example': ['169.254.169.254'] } })
  assert.equal(res.status, 404)
  assert.deepEqual(gets.map((g) => g.url), ['https://example.com/'])
})

test('only http 80 and https 443 are fetched, and redirects stop at 3', async () => {
  const pages: Record<string, { status: number; body?: Buffer; location?: string }> = {
    'https://example.com/': { status: 200, body: html('<link rel="icon" href="https://cdn.example:8443/a.png"><link rel="icon" href="/ok.png" sizes="32x32">') },
    'https://example.com/ok.png': { status: 200, body: PNG },
  }
  const odd = await run('example.com', pages)
  assert.equal(odd.res.status, 200)
  assert.ok(odd.gets.every((g) => !g.url.includes(':8443')))
  assert.ok(odd.gets.some((g) => g.url === 'https://example.com/ok.png'))

  const chain: Record<string, { status: number; location?: string; body?: Buffer }> = {
    'https://example.com/': { status: 302, location: 'https://example.com/a' },
    'https://example.com/a': { status: 302, location: 'https://example.com/b' },
    'https://example.com/b': { status: 302, location: 'https://example.com/c' },
    'https://example.com/c': { status: 302, location: 'https://example.com/d' },
    'https://example.com/d': { status: 200, body: html('<link rel="icon" href="/d.png">') },
    'https://example.com/favicon.ico': { status: 404 },
  }
  const hops = await run('example.com', chain)
  assert.equal(hops.res.status, 404)
  assert.deepEqual(hops.gets.map((g) => g.url), ['https://example.com/', 'https://example.com/a', 'https://example.com/b', 'https://example.com/c'])
})

test('picks the largest icon, else /favicon.ico; rejects oversize, gif and script svg', async () => {
  const best = await run('example.com', {
    'https://example.com/': { status: 200, body: html('<link rel="icon" href="/small.png" sizes="16x16"><link rel="apple-touch-icon" href="/apple.png">') },
    'https://example.com/apple.png': { status: 200, body: PNG },
  })
  assert.equal(best.res.status, 200)
  assert.ok(best.gets.some((g) => g.url === 'https://example.com/apple.png'))
  assert.equal(best.gets.find((g) => g.url.endsWith('.png'))!.max, ICON_MAX)
  if (best.res.status === 200) assert.equal(best.res.type, 'image/png')

  const late = 'x'.repeat(HTML_MAX) + '<link rel="icon" href="/late.png">'
  const cut = await run('example.com', {
    'https://example.com/': { status: 200, body: Buffer.from(late) },
    'https://example.com/favicon.ico': { status: 200, body: ICO },
  })
  assert.equal(cut.res.status, 200)
  assert.ok(!cut.gets.some((g) => g.url.endsWith('late.png')))
  assert.equal(cut.gets.find((g) => g.url === 'https://example.com/')!.max, HTML_MAX)
  if (cut.res.status === 200) assert.equal(cut.res.type, 'image/x-icon')

  const huge = Buffer.concat([PNG, Buffer.alloc(ICON_MAX)])
  const sized = await run('example.com', {
    'https://example.com/': { status: 200, body: html('<link rel="icon" href="/big.png">') },
    'https://example.com/big.png': { status: 200, body: huge },
    'https://example.com/favicon.ico': { status: 200, body: JPEG },
  })
  assert.equal(sized.res.status, 200)
  if (sized.res.status === 200) assert.equal(sized.res.type, 'image/jpeg')

  const gif = await run('example.com', {
    'https://example.com/': { status: 404 },
    'https://example.com/favicon.ico': { status: 200, body: GIF },
  })
  assert.equal(gif.res.status, 404)

  const webp = await run('example.com', {
    'https://example.com/': { status: 404 },
    'https://example.com/favicon.ico': { status: 200, body: WEBP },
  })
  assert.equal(webp.res.status, 200)
  if (webp.res.status === 200) assert.equal(webp.res.type, 'image/webp')

  const bad = await run('example.com', {
    'https://example.com/': { status: 200, body: html('<link rel="icon" type="image/svg+xml" href="/a.svg">') },
    'https://example.com/a.svg': { status: 200, body: BAD_SVG },
    'https://example.com/favicon.ico': { status: 200, body: SVG },
  })
  assert.equal(bad.res.status, 200)
  if (bad.res.status === 200) assert.equal(bad.res.type, 'image/svg+xml')
})

test('hits cache for 14 days and misses for 1 day', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fav-'))
  const pages = {
    'https://example.com/': { status: 404 as const },
    'https://example.com/favicon.ico': { status: 200 as const, body: PNG },
  }
  const now = 1_700_000_000_000
  const first = await run('Example.COM', pages, { dir, now })
  assert.equal(first.res.status, 200)
  const file = path.join(dir, 'favicons', createHash('sha1').update('example.com').digest('hex'))
  assert.equal(fs.existsSync(file), true)
  const second = await run('example.com', {}, { dir, now: now + HIT_TTL - 1 })
  assert.equal(second.gets.length, 0)
  assert.equal(second.res.status, 200)
  const third = await run('example.com', pages, { dir, now: now + HIT_TTL + 1 })
  assert.ok(third.gets.length > 0)

  const missDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fav-'))
  const missPages = { 'https://no-icon.example/': { status: 404 as const }, 'https://no-icon.example/favicon.ico': { status: 404 as const } }
  const missIps = { 'no-icon.example': ['8.8.8.8'] }
  const m1 = await run('no-icon.example', missPages, { dir: missDir, now, ips: missIps })
  assert.equal(m1.res.status, 404)
  const m2 = await run('no-icon.example', {}, { dir: missDir, now: now + MISS_TTL - 1, ips: missIps })
  assert.equal(m2.lookups.length, 0)
  const m3 = await run('no-icon.example', missPages, { dir: missDir, now: now + MISS_TTL + 1, ips: missIps })
  assert.ok(m3.lookups.length > 0)
})

test('DuckDuckGo fallback is off unless asked, and never runs for a blocked host', async () => {
  const pages = { 'https://example.com/': { status: 404 as const }, 'https://example.com/favicon.ico': { status: 404 as const }, 'https://icons.duckduckgo.com/ip3/example.com.ico': { status: 200 as const, body: PNG } }
  const off = await run('example.com', pages, { ddg: false })
  assert.equal(off.res.status, 404)
  assert.ok(!off.gets.some((g) => g.url.includes('duckduckgo')))
  const on = await run('example.com', pages, { ddg: true })
  assert.equal(on.res.status, 200)
  assert.ok(on.gets.some((g) => g.url === 'https://icons.duckduckgo.com/ip3/example.com.ico'))
  const blocked = await run('example.com', pages, { ddg: true, ips: { 'example.com': ['127.0.0.1'] } })
  assert.equal(blocked.res.status, 404)
  assert.ok(!blocked.gets.some((g) => g.url.includes('duckduckgo')))
})

test('GET /api/favicon sets Cache-Control and serves the image', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fav-'))
  const w = world({
    'https://example.com/': { status: 404 },
    'https://example.com/favicon.ico': { status: 200, body: PNG },
  }, pub)
  const app = new Hono()
  mountFavicon(app, dir, w.net, false, (d) => d === 'example.com' || d === 'no-icon.example')
  const bad = await app.request('http://localhost/api/favicon?domain=https://nope')
  assert.equal(bad.status, 400)
  const ok = await app.request('http://localhost/api/favicon?domain=example.com')
  assert.equal(ok.status, 200)
  assert.equal(ok.headers.get('cache-control'), 'public, max-age=86400')
  assert.equal(ok.headers.get('content-type'), 'image/png')
  assert.equal(ok.headers.get('x-content-type-options'), 'nosniff')
  const bytes = Buffer.from(await ok.arrayBuffer())
  assert.equal(bytes[0], 0x89)
  const miss = await app.request('http://localhost/api/favicon?domain=no-icon.example')
  assert.equal(miss.status, 204)
  assert.equal(miss.headers.get('cache-control'), 'public, max-age=86400')
})

test('favicon is a hidden built-in with no tools', () => {
  assert.equal(favicon.id, 'favicon')
  assert.equal(favicon.hidden, true)
  assert.equal(favicon.suggestable, false)
  assert.equal(favicon.tools.length, 0)
  assert.equal(BUILTIN.some((p) => p.id === 'favicon'), true)
})

const icon = { 'https://example.com/': { status: 200 as const, body: html('<link rel="icon" href="/i.png">') }, 'https://example.com/i.png': { status: 200 as const, body: PNG } }

test('an unknown domain makes no DNS lookup and no GET, and is not cached', async () => {
  const { res, gets, lookups, dir } = await run('evil.example', icon, { known: () => false, ips: { 'evil.example': ['1.1.1.1'] } })
  assert.equal(res.status, 404)
  assert.equal(gets.length, 0)
  assert.equal(lookups.length, 0)
  assert.equal(fs.existsSync(path.join(dir, 'favicons')), false)
})

test('a known domain still resolves; a cached icon is served for an otherwise unknown domain', async () => {
  const ok = await run('example.com', icon, { known: (d) => d === 'example.com' })
  assert.equal(ok.res.status, 200)
  const again = await run('example.com', {}, { known: () => false, dir: ok.dir })
  assert.equal(again.res.status, 200)
  assert.equal(again.gets.length + again.lookups.length, 0)
})

test('route: unknown is a no-store 204 with no network; a reported visit makes it fetchable; bad visits are refused', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fav-'))
  const w = world(icon, pub)
  const app = new Hono<{ Variables: { principal: unknown } }>()
  let kind = 'owner'
  app.use('*', async (c, next) => { c.set('principal', { kind }); await next() })
  mountFavicon(app as unknown as Hono, dir, w.net, false, (d) => d === 'trusted.example')
  const miss = await app.request('http://localhost/api/favicon?domain=example.com')
  assert.equal(miss.status, 204)
  assert.equal(miss.headers.get('cache-control'), 'no-store')
  assert.equal(w.gets.length + w.lookups.length, 0)
  const post = (url: unknown) => app.request('http://localhost/api/favicon/visit', { method: 'POST', body: JSON.stringify({ url }), headers: { 'content-type': 'application/json' } })
  for (const bad of ['', 'javascript:alert(1)', 'file:///etc/passwd', 'not a url', 5]) assert.equal((await post(bad)).status, 400, String(bad))
  assert.equal((await app.request('http://localhost/api/favicon?domain=example.com')).status, 204)
  kind = 'device'
  assert.equal((await post('https://example.com/page')).status, 403)
  assert.equal((await app.request('http://localhost/api/favicon?domain=example.com')).status, 204)
  kind = 'owner'
  assert.equal((await post('https://example.com/page')).status, 204)
  const hit = await app.request('http://localhost/api/favicon?domain=example.com')
  assert.equal(hit.status, 200)
  // exact host only: a sibling of a visited host stays unknown
  const sib = await app.request('http://localhost/api/favicon?domain=www.example.com')
  assert.equal(sib.status, 204)
  assert.equal(w.gets.every((g) => g.url.includes('//example.com/')), true)
})

test('knownSite: trusted domains and subdomains, connected-app homepages, nothing else', () => {
  const ctx = { settings: { get: () => ({ trustedDomains: ['trusted.example'] }) }, plugins: { list: () => [{ homepage: 'https://app.example/x' }, { homepage: 'not a url' }, {}] } }
  const k = (d: string) => knownSite(ctx as never, d)
  for (const d of ['trusted.example', 'a.trusted.example', 'app.example']) assert.equal(k(d), true, d)
  for (const d of ['evil.example', 'trusted.example.evil.example', 'xtrusted.example', 'example']) assert.equal(k(d), false, d)
})
