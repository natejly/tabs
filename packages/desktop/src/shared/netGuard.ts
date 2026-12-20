import dns from 'node:dns'
import net from 'node:net'
// Port of the server's SSRF guard (plugins/web/tools.ts isBlockedIp) for Bot browser sessions in the desktop. Electron-free: tests load it directly.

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
export function v6Words(ip: string): number[] | null {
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

/** Keep in sync with packages/server/src/plugins/web/tools.ts (PRIVATE_DNS_ALLOWLIST and friends). */
export const PRIVATE_DNS_ALLOWLIST = ['yale.edu'] as const

export function hostOnPrivateDnsAllowlist(host: string, allowlist: readonly string[] = PRIVATE_DNS_ALLOWLIST): boolean {
  const h = host.replace(/^\[|\]$/g, '').toLowerCase().replace(/\.$/, '')
  if (!h || net.isIP(h)) return false
  return allowlist.some((d) => {
    const s = d.toLowerCase().replace(/^\*\./, '').replace(/\.$/, '')
    return !!s && (h === s || h.endsWith(`.${s}`))
  })
}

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

export function privateDnsBlocked(host: string, addrs: { address: string }[], allowlist: readonly string[] = PRIVATE_DNS_ALLOWLIST): boolean {
  if (!addrs.some((a) => isBlockedIp(a.address))) return false
  if (hostOnPrivateDnsAllowlist(host, allowlist) && addrs.every((a) => !isBlockedIp(a.address) || isCampusPrivateIp(a.address))) return false
  return true
}

/** Test seam, same contract as the server's guardOpts: a fixture page lives on 127.0.0.1. Only the e2e app sets both. */
export const loopbackOk = (): boolean => process.env.BOATHOUSE_BROWSER_TEST_LOOPBACK === '1' && !!process.env.BOATHOUSE_FAKE_PROVIDER

/**
 * Whether a Bot-session request to `url` must be cancelled. http(s) only (plus the page's own about:/blob:/data: documents, which carry no network),
 * a literal or resolved address in a blocked range, or a name that is local by definition. `lookup` resolves a name to every address.
 * ponytail: the name is resolved here and again by Chromium, so a rebinding DNS answer can slip between them; the server's headless path pins the address, a tab cannot.
 */
export async function botRequestBlocked(url: string, lookup: (host: string) => Promise<string[]>): Promise<boolean> {
  let u: URL
  try { u = new URL(url) } catch { return true }
  if (u.protocol === 'about:' || u.protocol === 'blob:' || u.protocol === 'data:') return false // the page's own documents: no network
  if (u.protocol !== 'http:' && u.protocol !== 'https:' && u.protocol !== 'ws:' && u.protocol !== 'wss:') return true
  if (loopbackOk()) return false
  const h = u.hostname.replace(/^\[|\]$/g, '').toLowerCase().replace(/\.$/, '')
  if (!h) return true
  if (net.isIP(h)) return isBlockedIp(h)
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal')) return true
  try { const a = await lookup(h); return !a.length || privateDnsBlocked(h, a.map((address) => ({ address }))) } catch { return true } // unresolvable: nothing to fetch
}

export const lookupAll = async (h: string): Promise<string[]> => (await dns.promises.lookup(h, { all: true })).map((a) => a.address)
