import crypto from 'node:crypto'
import type { Ctx } from '../../ctx.js'
import type { CdpClient } from '../../slots.js'
import { sandboxFor } from '../computer/sandbox.js'
import { log } from '../../log.js'
import { openV, sealV, vaultKey } from '../vault/secure.js'
import { hostMatches } from './cookies.js'
import { drop, feed } from './scrub.js'

/** Decision 3: the key is wrapped by the owner's Mac Keychain, never by the file key that sits next to the DB. Tests swap `ok`. */
export const wrap = { ok: (ctx: Ctx): boolean => vaultKey(ctx) !== undefined }
/** The sealed copy exists but could not be read (box unreachable, Keychain locked, blob won't open). NOT the same as "there is none". `unseen`: its bytes never arrived whole, so the copy itself may be fine. */
export class SealedUnreadable extends Error { constructor(m: string, readonly unseen = false) { super(m) } }
let warned = false

/**
 * A sealed copy of the granted sites' cookies, so a Bot's computer that was stopped (RAM wiped) comes back signed in. The copy sits on the box,
 * encrypted; its key never does: it is a fresh random key per write, wrapped by the vault (Keychain on the Mac) and kept in the server's DB.
 * Revoke = delete the key row (the blob is then noise) and the blob. A snapshot or volume copy holds a blob nobody can open.
 */
const DIR = '/home/chrome/.boathouse' // inside the browser user's private 0700 home
export const BLOB = `${DIR}/logins.sealed`
/** More than the copy of a full browser (about 3,300 cookies of 4 KB, in base64). Ordinary output keeps 100,000 characters, some 300 cookies, and a cut copy does not open. */
const BLOB_CHARS = 24_000_000
interface KeyRow { id: string; agentId: string; k: string; at: number }
const keys = (ctx: Ctx) => ctx.store<KeyRow>('chromeimport_keys')

export interface Cookie { name: string; value: string; domain: string; path: string; secure?: boolean; httpOnly?: boolean; sameSite?: string; expires?: number }
const SAME_SITE = new Set(['Strict', 'Lax', 'None'])
export const tidy = (c: Cookie): Cookie => ({
  name: c.name, value: c.value, domain: c.domain, path: c.path, secure: !!c.secure, httpOnly: !!c.httpOnly,
  ...(c.sameSite && SAME_SITE.has(c.sameSite) ? { sameSite: c.sameSite } : {}),
  ...(typeof c.expires === 'number' && c.expires > 0 ? { expires: c.expires } : {}), // a session cookie has none
})
export const live = (c: Cookie, sites: string[], now = Date.now()): boolean => sites.some((s) => hostMatches(c.domain, s)) && !(typeof c.expires === 'number' && c.expires > 0 && c.expires * 1000 <= now)
const zero = (cs: Cookie[]): void => { for (const c of cs) c.value = '' }

const box = (ctx: Ctx, agentId: string) => sandboxFor(ctx, agentId)
/** Never starts a computer: sealed-copy upkeep is not a reason to wake one. */
const running = async (ctx: Ctx, agentId: string): Promise<boolean> => { try { return (await box(ctx, agentId).state(agentId)) === 'running' } catch { return false } }
/** The whole output, or null when the command failed or some of its output is missing. */
async function run(ctx: Ctx, agentId: string, command: string, input?: string): Promise<string | null> {
  const r = await box(ctx, agentId).exec(agentId, command, { as: 'screen', timeoutSec: 20, maxOutput: BLOB_CHARS, ...(input !== undefined ? { input } : {}) })
  return r.exitCode === 0 && !r.cut ? r.output : null
}

/** One operation at a time per Bot: a persist that read its sites before a revoke cannot re-seal after it. */
const chains = new Map<string, Promise<unknown>>()
function lock<T>(agentId: string, fn: () => Promise<T>): Promise<T> {
  const next = (chains.get(agentId) ?? Promise.resolve()).then(fn, fn)
  const tail = next.catch(() => {})
  chains.set(agentId, tail)
  void tail.then(() => { if (chains.get(agentId) === tail) chains.delete(agentId) })
  return next
}
type Sites = string[] | (() => string[])
const sitesOf = (s: Sites): string[] => (typeof s === 'function' ? s() : s)

/** Delete the key first (the data is then unreadable wherever it was copied), then the blob if the computer is up. */
async function wipe0(ctx: Ctx, agentId: string, blob = true): Promise<void> {
  keys(ctx).del(agentId)
  drop(agentId)
  if (blob && (await running(ctx, agentId))) await run(ctx, agentId, `rm -f ${BLOB} ${BLOB}.tmp`).catch(() => null)
}
/** Delete this Bot's key (and scrub hashes) and, when the computer is running, the blob. `blob: false` when the box is going away anyway. */
export const wipe = (ctx: Ctx, agentId: string, o: { blob?: boolean } = {}): Promise<void> => lock(agentId, () => wipe0(ctx, agentId, o.blob))

/** AES-256-GCM under a fresh random key; the key is wrapped by the vault (Keychain). Pure: nothing is written anywhere. Throws if the key cannot be wrapped. */
export function encrypt(ctx: Ctx, cookies: Cookie[]): { k: string; blob: string } {
  const plain = Buffer.from(JSON.stringify(cookies.map(tidy)))
  const key = crypto.randomBytes(32), iv = crypto.randomBytes(12)
  try {
    const k = sealV(ctx, key.toString('base64'))
    const c = crypto.createCipheriv('aes-256-gcm', key, iv)
    const ct = Buffer.concat([c.update(plain), c.final()])
    return { k, blob: `b1:${Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64')}` }
  } finally { plain.fill(0); key.fill(0) }
}
/** The inverse of `encrypt`. Throws SealedUnreadable with fixed text (never an error that could carry bytes). Callers zero the result. */
export function decrypt(ctx: Ctx, k: string, blob: string): Cookie[] {
  let key: Buffer | undefined, plain: Buffer | undefined
  try {
    if (!blob.startsWith('b1:')) throw new Error('bad blob')
    key = Buffer.from(openV(ctx, k), 'base64')
    const b = Buffer.from(blob.slice(3), 'base64')
    const d = crypto.createDecipheriv('aes-256-gcm', key, b.subarray(0, 12))
    d.setAuthTag(b.subarray(12, 28))
    plain = Buffer.concat([d.update(b.subarray(28)), d.final()])
    const parsed = JSON.parse(plain.toString('utf8')) as Cookie[]
    if (!Array.isArray(parsed)) throw new Error('bad blob')
    return parsed
  } catch { throw new SealedUnreadable('The sealed copy could not be read') } finally { key?.fill(0); plain?.fill(0) }
}

/**
 * Encrypt under a NEW key (rotation). Order: wrap the key (abort before touching the box if that fails), write the blob (the old key is dead from the
 * moment the new blob lands), then store the key row; if that fails the blob is useless, so both go.
 */
async function seal(ctx: Ctx, agentId: string, cookies: Cookie[]): Promise<void> {
  const { k: wrapped, blob } = encrypt(ctx, cookies)
  // The ciphertext goes over stdin: never argv, env or a temp name.
  if ((await run(ctx, agentId, `umask 077; mkdir -p ${DIR} && cat > ${BLOB}.tmp && mv -f ${BLOB}.tmp ${BLOB}`, blob)) === null) throw new Error('The sealed copy was not written')
  try { keys(ctx).put({ id: agentId, agentId, k: wrapped, at: Date.now() }) } catch (e) { await wipe0(ctx, agentId); throw e }
}

/** The sealed cookies; null when there is none (no key row, or no blob). Throws SealedUnreadable when there should be one and it can't be read. Callers zero the result. */
async function open(ctx: Ctx, agentId: string): Promise<Cookie[] | null> {
  const row = keys(ctx).get(agentId)
  if (!row) return null
  const out = await run(ctx, agentId, `[ -e ${BLOB} ] || { echo none; exit 0; }; cat ${BLOB}`).catch(() => null)
  if (out === null) throw new SealedUnreadable('The sealed copy could not be read', true) // fixed text: never an error that could carry bytes
  const blob = /b1:[A-Za-z0-9+/=]+/.exec(out)?.[0] // the box can add a notice of its own after it, whose letters would decode as more bytes
  if (!blob && /^none$/m.test(out)) return null
  return decrypt(ctx, row.k, blob ?? '')
}

const current = async (cdp: CdpClient): Promise<Cookie[]> => ((await cdp.send('Storage.getCookies', {})) as { cookies?: Cookie[] }).cookies ?? []
const id = (c: Cookie) => `${c.name}\0${c.domain}\0${c.path}`

/**
 * Save the browser's cookies for the granted sites (sites that went `missing` count: their sealed cookies are kept until the browser has newer ones).
 * No sites: nothing is kept (key and blob deleted). Without a Keychain key nothing is written: the cookies stay in RAM only.
 * Throws SealedUnreadable, with the old copy and key left as they were, when that copy did not arrive and may hold a login the browser lacks.
 */
export function persist(ctx: Ctx, agentId: string, cdp: CdpClient, sites: Sites): Promise<void> {
  return lock(agentId, async () => {
    const want = sitesOf(sites)
    if (!want.length) return wipe0(ctx, agentId)
    if (!wrap.ok(ctx)) { if (!warned) (warned = true, log.warn('chromeimport', '[chromeimport] no Keychain key: imported logins stay in the computer\'s memory only')); return }
    const mine = (await current(cdp)).filter((c) => live(c, want))
    const have = new Set(want.filter((s) => mine.some((m) => hostMatches(m.domain, s))))
    let old: Cookie[] = []
    try {
      feed(agentId, mine.map((c) => c.value))
      try { old = (await open(ctx, agentId)) ?? [] } catch (e) { if ((e as SealedUnreadable).unseen && have.size < new Set(want).size) throw e } // one that will not open is replaced by what the browser has
      const carry = old.filter((c) => live(c, want) && !want.some((s) => hostMatches(c.domain, s) && have.has(s)))
      await seal(ctx, agentId, [...mine, ...carry])
    } finally { zero(mine); zero(old) }
  })
}

/** Re-seal without the sites no longer granted, from the sealed copy itself. If that can't be done (box stopped or unreachable, unreadable copy) the key is deleted: revocation fails toward deletion. */
export function prune(ctx: Ctx, agentId: string, sites: Sites): Promise<void> {
  return lock(agentId, async () => {
    const want = sitesOf(sites)
    if (!want.length || !wrap.ok(ctx) || !(await running(ctx, agentId))) return wipe0(ctx, agentId)
    let old: Cookie[] | null
    try { old = await open(ctx, agentId) } catch { return wipe0(ctx, agentId) }
    if (!old) return
    const keep = old.filter((c) => live(c, want))
    try { await seal(ctx, agentId, keep) } catch { await wipe0(ctx, agentId) } finally { zero(old); zero(keep) }
  })
}

/**
 * A fresh browser (empty RAM store): put the sealed cookies of the still-granted sites back, per cookie, skipping the ones the browser already has
 * (a browser that merely restarted keeps fresher cookies in RAM). Also refills the scrub hashes. Returns how many were restored.
 * Throws SealedUnreadable when the copy exists but can't be read: the caller must not conclude the logins are gone.
 */
export function restore(ctx: Ctx, agentId: string, cdp: CdpClient, sites: Sites): Promise<number> {
  return lock(agentId, async () => {
    const want = sitesOf(sites)
    if (!want.length) { if (keys(ctx).get(agentId)) await wipe0(ctx, agentId); return 0 }
    const now = (await current(cdp)).filter((c) => live(c, want))
    feed(agentId, now.map((c) => c.value))
    const have = new Set(now.map(id))
    zero(now)
    const sealed = await open(ctx, agentId)
    if (!sealed) return 0
    const put = sealed.filter((c) => live(c, want) && !have.has(id(c)))
    try {
      if (!put.length) return 0
      feed(agentId, put.map((c) => c.value))
      await cdp.send('Storage.setCookies', { cookies: put.map(tidy) })
      return put.length
    } finally { zero(sealed); zero(put) }
  })
}
