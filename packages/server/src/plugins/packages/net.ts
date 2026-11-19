import dns from 'node:dns'
import net from 'node:net'
import { HttpError } from '../../util.js'
import { isBlockedIp } from '../web/tools.js'
import { LIMITS } from './validate.js'

type Addr = { address: string; family: number }
/** Seams for tests: the real network, DNS and clock. Production never changes them. */
export const deps: { fetch: typeof fetch; resolve(host: string): Promise<Addr[]>; now(): number } = {
  fetch: (...a) => globalThis.fetch(...a),
  resolve: (h) => dns.promises.lookup(h, { all: true }),
  now: () => Date.now(),
}

const MAX_REDIRECTS = 3
const bad = (m: string) => new HttpError(400, m)

/** https only, no credentials. */
export function checkLink(raw: string): URL {
  let u: URL
  try { u = new URL(raw.trim()) } catch { throw bad('That is not a valid link.') }
  if (u.protocol !== 'https:') throw bad('Only https:// links can be installed from.')
  if (u.username || u.password) throw bad('Remove the username and password from the link.')
  return u
}

/**
 * GET with the owner's click as the only trigger. Redirects are followed by hand (at most 3, each re-checked as https), every hop's
 * host must resolve to public addresses (ponytail: resolved before fetch connects, so a rebinding resolver could still win the
 * race; pin the address with a custom agent like web_fetch if that matters), and the body is read as a stream and aborted at `max`.
 */
export async function download(url: string, o: { max: number; redirects?: number }): Promise<Buffer> {
  let cur = checkLink(url)
  const redirects = o.redirects ?? MAX_REDIRECTS
  for (let hop = 0; ; hop++) {
    const host = cur.hostname.replace(/^\[|\]$/g, '')
    const addrs = net.isIP(host) ? [{ address: host, family: net.isIP(host) }] : await deps.resolve(host).catch(() => [])
    if (!addrs.length) throw bad(`Could not find ${host}.`)
    if (addrs.some((a) => isBlockedIp(a.address))) throw bad('That address is private or local, so Boathouse will not fetch it.')
    let res: Response
    try { res = await deps.fetch(cur.toString(), { redirect: 'manual', headers: { 'user-agent': 'Boathouse/1 (plugin install)' }, signal: AbortSignal.timeout(30_000) }) } catch (e) {
      throw bad(`The download failed: ${e instanceof Error ? e.message : String(e)}`)
    }
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      void res.body?.cancel().catch(() => {})
      if (hop >= redirects) throw bad(redirects ? 'The link redirected too many times.' : 'The link redirected, which is not allowed here.')
      let next: URL
      try { next = new URL(res.headers.get('location')!, cur) } catch { throw bad('The link redirected somewhere invalid.') }
      if (next.protocol !== 'https:') throw bad('The link redirected to a non-https address.')
      cur = checkLink(next.toString())
      continue
    }
    if (!res.ok) { void res.body?.cancel().catch(() => {}); throw bad(`The download failed (error ${res.status}).`) }
    const chunks: Buffer[] = []
    let n = 0
    const reader = res.body?.getReader()
    if (!reader) return Buffer.alloc(0)
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      n += value.length
      if (n > o.max) { void reader.cancel().catch(() => {}); throw bad(`The download is larger than ${Math.round(o.max / 1_000_000 * 10) / 10} MB.`) }
      chunks.push(Buffer.from(value))
    }
    return Buffer.concat(chunks)
  }
}

/** A package zip from a link: size-capped, and it must really be a zip whatever Content-Type said. */
export async function downloadZip(url: string): Promise<Buffer> {
  const b = await download(url, { max: LIMITS.zip })
  if (b.length < 4 || b.readUInt32LE(0) !== 0x04034b50) throw bad('The download is not a zip file.')
  return b
}
