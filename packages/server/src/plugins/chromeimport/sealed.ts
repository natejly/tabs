import crypto from 'node:crypto'
import type { Ctx } from '../../ctx.js'
import type { CdpClient } from '../../slots.js'
import { sandboxFor } from '../computer/sandbox.js'
import { openV, sealV } from '../vault/secure.js'
import { hostMatches } from './cookies.js'
import { drop, feed } from './scrub.js'

/**
 * A sealed copy of the granted sites' cookies, so a Bot's computer that was stopped (RAM wiped) comes back signed in. The copy sits on the box,
 * encrypted; its key never does: it is a fresh random key per write, wrapped by the vault (Keychain on the Mac) and kept in the server's DB.
 * Revoke = delete the key row (the blob is then noise) and the blob. A snapshot or volume copy holds a blob nobody can open.
 */
const DIR = '/home/chrome/.boathouse' // inside the browser user's private 0700 home
export const BLOB = `${DIR}/logins.sealed`
interface KeyRow { id: string; agentId: string; k: string; at: number }
const keys = (ctx: Ctx) => ctx.store<KeyRow>('chromeimport_keys')

interface Cookie { name: string; value: string; domain: string; path: string; secure?: boolean; httpOnly?: boolean; sameSite?: string; expires?: number }
const SAME_SITE = new Set(['Strict', 'Lax', 'None'])
const tidy = (c: Cookie): Cookie => ({
  name: c.name, value: c.value, domain: c.domain, path: c.path, secure: !!c.secure, httpOnly: !!c.httpOnly,
  ...(c.sameSite && SAME_SITE.has(c.sameSite) ? { sameSite: c.sameSite } : {}),
  ...(typeof c.expires === 'number' && c.expires > 0 ? { expires: c.expires } : {}), // a session cookie has none
})
const live = (c: Cookie, sites: string[], now = Date.now()): boolean => sites.some((s) => hostMatches(c.domain, s)) && !(typeof c.expires === 'number' && c.expires > 0 && c.expires * 1000 <= now)
const zero = (cs: Cookie[]): void => { for (const c of cs) c.value = '' }

const box = (ctx: Ctx, agentId: string) => sandboxFor(ctx, agentId)
async function run(ctx: Ctx, agentId: string, command: string, input?: string): Promise<string | null> {
  const r = await box(ctx, agentId).exec(agentId, command, { as: 'screen', timeoutSec: 20, ...(input !== undefined ? { input } : {}) })
  return r.exitCode === 0 ? r.output : null
}

/** Delete this Bot's key (the data is then unreadable anywhere it was copied), its scrub hashes, and the blob. `blob: false` when the box is going away anyway. */
export async function wipe(ctx: Ctx, agentId: string, o: { blob?: boolean } = {}): Promise<void> {
  keys(ctx).del(agentId)
  drop(agentId)
  if (o.blob !== false) await run(ctx, agentId, `rm -f ${BLOB} ${BLOB}.tmp`).catch(() => null)
}

/** Encrypt under a NEW key (rotation: any older blob copy dies with its key). Blob first, then key, so a failed write keeps the old pair working. */
async function seal(ctx: Ctx, agentId: string, cookies: Cookie[]): Promise<void> {
  const plain = Buffer.from(JSON.stringify(cookies.map(tidy)))
  const key = crypto.randomBytes(32), iv = crypto.randomBytes(12)
  try {
    const c = crypto.createCipheriv('aes-256-gcm', key, iv)
    const ct = Buffer.concat([c.update(plain), c.final()])
    const blob = `b1:${Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64')}`
    // The ciphertext goes over stdin: never argv, env or a temp name.
    if ((await run(ctx, agentId, `umask 077; mkdir -p ${DIR} && cat > ${BLOB}.tmp && mv -f ${BLOB}.tmp ${BLOB}`, blob)) === null) throw new Error('The sealed copy was not written')
    keys(ctx).put({ id: agentId, agentId, k: sealV(ctx, key.toString('base64')), at: Date.now() })
  } finally { plain.fill(0); key.fill(0) }
}

/** The sealed cookies, or null when there is no key, no blob, or it does not open (all mean "no cookies"). Callers zero the result. */
async function open(ctx: Ctx, agentId: string): Promise<Cookie[] | null> {
  const row = keys(ctx).get(agentId)
  if (!row) return null
  let key: Buffer | undefined, plain: Buffer | undefined
  try {
    const blob = (await run(ctx, agentId, `cat ${BLOB}`))?.trim()
    if (!blob?.startsWith('b1:')) return null
    key = Buffer.from(openV(ctx, row.k), 'base64')
    const b = Buffer.from(blob.slice(3), 'base64')
    const d = crypto.createDecipheriv('aes-256-gcm', key, b.subarray(0, 12))
    d.setAuthTag(b.subarray(12, 28))
    plain = Buffer.concat([d.update(b.subarray(28)), d.final()])
    const out = JSON.parse(plain.toString('utf8')) as Cookie[]
    return Array.isArray(out) ? out : null
  } catch { return null } // never an error text: it could carry bytes
  finally { key?.fill(0); plain?.fill(0) }
}

const current = async (cdp: CdpClient): Promise<Cookie[]> => ((await cdp.send('Storage.getCookies', {})) as { cookies?: Cookie[] }).cookies ?? []

/** Save the browser's cookies for the live grants' sites. No live grants: nothing is kept (key and blob deleted). */
export async function persist(ctx: Ctx, agentId: string, cdp: CdpClient, sites: string[]): Promise<void> {
  if (!sites.length) return wipe(ctx, agentId)
  const mine = (await current(cdp)).filter((c) => live(c, sites))
  try { feed(agentId, mine.map((c) => c.value)); await seal(ctx, agentId, mine) } finally { zero(mine) }
}

/** Re-seal without the sites no longer granted, from the sealed copy itself (no browser needed). Nothing left: delete key and blob. */
export async function prune(ctx: Ctx, agentId: string, sites: string[]): Promise<void> {
  if (!sites.length) return wipe(ctx, agentId)
  const old = await open(ctx, agentId)
  if (!old) return
  const keep = old.filter((c) => live(c, sites))
  try { await seal(ctx, agentId, keep) } finally { zero(old); zero(keep) }
}

/**
 * A fresh browser (empty RAM store): put the sealed cookies of the still-granted sites back, only for sites the browser has none for (a browser that
 * merely restarted keeps fresher cookies in RAM). Also refills the scrub hashes from whatever the browser holds. Returns how many were restored.
 */
export async function restore(ctx: Ctx, agentId: string, cdp: CdpClient, sites: string[]): Promise<number> {
  if (!sites.length) { if (keys(ctx).get(agentId)) await wipe(ctx, agentId); return 0 }
  const now = (await current(cdp)).filter((c) => live(c, sites))
  feed(agentId, now.map((c) => c.value))
  const have = sites.filter((s) => now.some((c) => hostMatches(c.domain, s)))
  zero(now)
  const sealed = await open(ctx, agentId)
  if (!sealed) return 0
  const put = sealed.filter((c) => live(c, sites) && !have.some((s) => hostMatches(c.domain, s)))
  try {
    if (!put.length) return 0
    feed(agentId, put.map((c) => c.value))
    await cdp.send('Storage.setCookies', { cookies: put.map(tidy) })
    return put.length
  } finally { zero(sealed); zero(put) }
}
