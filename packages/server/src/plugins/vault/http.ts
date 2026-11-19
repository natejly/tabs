import dns from 'node:dns'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import { isBlockedIp } from '../web/tools.js'

export const MAX_BODY = 65_536
const MAX_HOPS = 5

export interface HttpRes { status: number; headers: Record<string, string | string[] | undefined>; body: string }
export interface HttpReq { method: string; headers: Record<string, string>; body?: string }

/** One request, no redirects. The host is resolved here, any private/loopback address is refused, and the checked address is the one connected to. */
async function send(u: URL, r: HttpReq): Promise<HttpRes> {
  const host = u.hostname.replace(/^\[|\]$/g, '')
  const addrs = net.isIP(host) ? [{ address: host, family: net.isIP(host) }] : await dns.promises.lookup(host, { all: true })
  if (!addrs.length) throw new Error(`Could not resolve ${host}`)
  if (addrs.some((a) => isBlockedIp(a.address))) throw new Error('Blocked: that address is private or local')
  const pinned = addrs[0]!
  return new Promise((resolve, reject) => {
    const req = (u.protocol === 'https:' ? https : http).request(u, {
      method: r.method, headers: r.headers, timeout: 15_000,
      lookup: ((_h: string, o: { all?: boolean }, cb: (...a: unknown[]) => void) => (o?.all ? cb(null, [pinned]) : cb(null, pinned.address, pinned.family))) as never,
    }, (res) => {
      const chunks: Buffer[] = []
      let n = 0
      const done = () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') })
      res.on('data', (c: Buffer) => { n += c.length; if (n > MAX_BODY) { chunks.push(c.subarray(0, c.length - (n - MAX_BODY))); res.destroy(); done() } else chunks.push(c) })
      res.on('end', done)
      res.on('error', reject)
    })
    req.on('timeout', () => req.destroy(new Error('The server took too long to respond')))
    req.on('error', reject)
    req.end(r.body)
  })
}

/** Test seam. */
export const deps = { send }

/** http(s) only. Every hop's host must pass `allows` BEFORE anything (headers, body) is sent to it. */
export async function vaultFetch(url: string, r: HttpReq, allows: (host: string) => boolean): Promise<HttpRes> {
  let cur = new URL(url), req = r
  for (let hop = 0; hop <= MAX_HOPS; hop++) {
    if (cur.protocol !== 'http:' && cur.protocol !== 'https:') throw new Error('Only http and https links can be called')
    if (!allows(cur.hostname)) throw new Error(`Not sending to ${cur.hostname}: the secret is not allowed for that site`)
    const res = await deps.send(cur, req)
    const loc = res.headers.location
    if (res.status >= 300 && res.status < 400 && typeof loc === 'string') {
      cur = new URL(loc, cur)
      if (res.status === 303 || ((res.status === 301 || res.status === 302) && req.method === 'POST')) req = { method: 'GET', headers: req.headers }
      continue
    }
    return res
  }
  throw new Error('Too many redirects')
}
