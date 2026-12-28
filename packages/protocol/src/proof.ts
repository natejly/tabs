import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { isTailnetName } from './access.js'
import { dataRootId } from './dataroot.js'
import { serverAt } from './datalock.js'
import { healthProof, readCliToken } from './serverproof.js'
// Who answers at an address, asked before a token goes there: an address is only a hint (a number moves to another computer, a port to another program or a tunnel). Node only.

const bare = (url: string): string => url.replace(/\/+$/, '')
const sameHex = (got: unknown, want: string): boolean => typeof got === 'string' && got.length === want.length && timingSafeEqual(Buffer.from(got), Buffer.from(want))

/** `silent`: no answer, or a proxy with nothing behind it. `stranger`: something answered without the proof (another computer, or a Tabs from before /device-proof). `revoked`: it is that server, and its owner removed this device there. `expired`: it is that server, and the token was not used for too long. */
export type DeviceProof = 'proved' | 'revoked' | 'expired' | 'stranger' | 'silent'

/** A small JSON answer from an address that may be anyone's: at most `max` bytes, read within `ms` whatever the body does (on Node 22 a fetch's own time limit can be lost once its headers came). Null for anything else. */
export async function smallJson(r: Pick<Response, 'body'>, max = 16_384, ms = 5000): Promise<unknown> {
  const reader = r.body?.getReader()
  if (!reader) return null
  const read = async (): Promise<unknown> => {
    const parts: Uint8Array[] = []
    for (let n = 0; ;) {
      const { done, value } = await reader.read()
      if (done) return JSON.parse(Buffer.concat(parts).toString('utf8'))
      if ((n += value.byteLength) > max) throw new Error('too large')
      parts.push(value)
    }
  }
  let timer: NodeJS.Timeout | undefined
  try { return await Promise.race([read(), new Promise((_, no) => { timer = setTimeout(() => no(new Error('too slow')), ms) })]) } catch { return null } finally { clearTimeout(timer); void reader.cancel().catch(() => {}) }
}

/**
 * Is `url` the server this device token was issued by? The server answers HMAC(sha256(token), nonce) at /device-proof, asked with only a 12-character prefix of that hash and a fresh nonce, so nothing sent can be turned into the answer
 * and a stranger on a saved LAN address (cafe Wi-Fi, a hotel) cannot give it. An older server has no such route: unproven, so never chosen.
 * `bound`: it must also say that it was asked at this very address, so a computer that passes the question on to the real server gets nothing. For a server known to say so (it pairs own computers by itself).
 */
export async function deviceProof(url: string, token: string, fetchFn: typeof fetch = fetch, timeoutMs = 3000, bound = false): Promise<DeviceProof> {
  const key = createHash('sha256').update(token).digest('hex'), nonce = randomBytes(16).toString('hex')
  try {
    const r = await fetchFn(`${bare(url)}/device-proof?k=${key.slice(0, 12)}&nonce=${nonce}`, { signal: AbortSignal.timeout(timeoutMs), redirect: 'error' })
    if (r.status >= 500) return 'silent'
    const j = (await smallJson(r, 4096, timeoutMs)) as { proof?: unknown; at?: unknown; revoked?: unknown; expired?: unknown } | null
    const said = (got: unknown, text: string): boolean => sameHex(got, createHmac('sha256', key).update(text).digest('hex'))
    return r.ok && said(j?.proof, nonce) && (!bound || said(j?.at, `at:${new URL(url).hostname}:${nonce}`)) ? 'proved' : said(j?.revoked, `revoked:${nonce}`) ? 'revoked' : said(j?.expired, `expired:${nonce}`) ? 'expired' : 'stranger'
  } catch { return 'silent' }
}
export const verifyDevice = async (url: string, token: string, fetchFn: typeof fetch = fetch, timeoutMs = 3000): Promise<boolean> => (await deviceProof(url, token, fetchFn, timeoutMs)) === 'proved'

/** What to throw when a server says that its owner removed this computer: `revoked` tells it from a server that is only away. */
export const removedError = (more: object = {}): Error => Object.assign(new Error('the server removed this computer; join again with a new code'), { revoked: true }, more)

/**
 * The first of a server's addresses that proves it gave this token. None does (all silent, or a server from before the proof): the first, which the token was given at.
 * Throws when another one is in use (`now`): what answers there may be a stranger by now. Throws `removedError` when it says at one of them that this computer was removed.
 */
export async function provenAddress(urls: readonly string[], token: string, now?: string, f: typeof fetch = fetch): Promise<string> {
  if (urls.length > 1) {
    const said = urls.map((u) => deviceProof(u, token, f))
    for (const [i, p] of said.entries()) if ((await p) === 'proved') return urls[i]!
    if ((await Promise.all(said)).includes('revoked')) throw removedError()
    if (now !== undefined && bare(now) !== bare(urls[0]!)) throw new Error('none of its addresses proved to be that server; its token was not sent')
  }
  return urls[0]!
}

/** The id of the computer the server at `url` is on, when it says it. One from before `/me` said it tells a pairing with full control only. */
export async function machineOf(url: string, token: string, f: typeof fetch = fetch): Promise<string | undefined> {
  for (const [path, key] of [['me', 'server'], ['pair/back', 'machineId']] as const) try {
    const r = await f(`${bare(url)}/api/devices/${path}`, { redirect: 'error', headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(5000) })
    const id = r.ok ? ((await smallJson(r)) as Record<string, unknown> | null)?.[key] : undefined
    if (typeof id === 'string' && id) return isTailnetName(id) ? undefined : id
  } catch { return undefined }
  return undefined
}

/** `unknown`: it names this data folder and gives no proof (a server from before the proof). `stranger`: anything else that answers, another program included. `down`: no answer. */
export type OwnProof = 'proved' | 'stranger' | 'unknown' | 'down'

/**
 * Is `url` this computer's own server, the one that uses `dataRoot`? Only that one can answer a fresh challenge keyed on the token in cli.json (`/health?proof=`, answered to this computer only).
 * The data-root id is a hash of the path, the same on every computer with the same user name, so alone it proves nothing.
 */
export async function ownServerProof(url: string, dataRoot: string, f: typeof fetch = fetch, timeoutMs = 5000): Promise<OwnProof> {
  const nonce = randomBytes(16).toString('hex')
  let r: Response
  try { r = await f(`${bare(url)}/health?proof=${nonce}`, { signal: AbortSignal.timeout(timeoutMs), redirect: 'manual' }) } catch { return 'down' } // a program that sends every page to its login holds the port: it answers
  if (r.status >= 500) return 'down' // a proxy with nothing behind it, or a server that is stopping
  const theirs = (await r.json().catch(() => null)) as { dataRootId?: unknown; proof?: unknown } | null
  if (!theirs || (theirs.dataRootId !== dataRootId(dataRoot) && theirs.dataRootId !== (serverAt(dataRoot)?.id ?? ''))) return 'stranger' // the server of this very folder may name it by another path; it wrote down how
  const token = readCliToken(dataRoot) // read after the answer: a server that just started has written it by then
  if (theirs.proof === undefined) return 'unknown'
  if (!token) return 'stranger' // a server that proves itself has written cli.json into its own folder
  const u = new URL(url)
  return sameHex(theirs.proof, healthProof(token, u.port || (u.protocol === 'https:' ? '443' : '80'), nonce)) ? 'proved' : 'stranger'
}
