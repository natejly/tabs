import fs from 'node:fs'
import type { Hono } from 'hono'
import type { Ctx } from '../../ctx.js'
import { blobPath, blobSize, readBlob, readRange } from '../../uploads/blobs.js'
import { HttpError } from '../../util.js'
import { attachments } from './attach.js'
import { diskFiles } from './disk.js'
import { fileSource } from './dmg.js'
import { ENTRY_MAX, INSPECT_MAX, inspectKind, listArchive, readEntry } from './inspect.js'
import { files } from './tools.js'
import { inspectIn } from './inspectjob.js'
import { PasswordError, protectionOf } from './unlock.js'

const DMG_MAX = 4 * 1024 * 1024 * 1024
type Q = (k: string) => string | undefined
export interface Target { name: string; bytes?: Buffer; path?: string }

/**
 * `/api/files/:id/…` and `/api/attachments/:id/…`:
 * - `inspect` (GET, or POST when a password rides along): `entry` opens one archive entry, `table` and `page` page a database, `chapter` reads an EPUB chapter.
 * - `protection`: what password-protects the original, if anything. `unlock` returns the decrypted Office package; `unlock-text` the text of an OpenDocument file.
 * The password only ever travels in a POST body (a GET ignores one) and is never stored; guesses are limited per file, and every read of the file itself runs in a worker with a time limit.
 */
const tries = new Map<string, number[]>()
/** At most 10 password attempts a minute per file. Key stretching is deliberately slow, so guessing is made slower still. */
export function passwordLocked(key: string, now = Date.now()): void {
  if ((tries.get(key) ?? []).filter((t) => now - t < 60_000).length >= 10) throw new HttpError(429, 'Too many password attempts. Wait a minute and try again.')
}
/** Reserves one password attempt (refused past the limit). Callers refund it with `refundAttempt` when the password turns out right. */
export function passwordAttempt(key: string, now = Date.now()): number {
  passwordLocked(key, now)
  const recent = (tries.get(key) ?? []).filter((t) => now - t < 60_000)
  tries.set(key, [...recent, now])
  if (tries.size > 500) for (const [k, v] of tries) if (now - v[v.length - 1]! >= 60_000) tries.delete(k)
  return now
}
function refundAttempt(key: string, stamp: number): void {
  const v = tries.get(key) ?? []
  const i = v.indexOf(stamp)
  if (i >= 0) tries.set(key, [...v.slice(0, i), ...v.slice(i + 1)])
}

/** Runs `f` (a read that carries a password). The attempt is reserved BEFORE the slow work, so parallel guesses cannot all pass the check; it is given back unless the password was wrong. */
export async function guessing<T>(key: string, password: unknown, f: () => Promise<T>): Promise<T> {
  if (typeof password !== 'string') return f()
  const stamp = passwordAttempt(key)
  try { const r = await f(); refundAttempt(key, stamp); return r } catch (e) { if (!(e instanceof PasswordError && e.incorrect)) refundAttempt(key, stamp); throw e }
}

const pw = (e: unknown): never => { throw e instanceof PasswordError ? new HttpError(409, e.message) : e instanceof HttpError ? e : new HttpError(400, `Could not read this file: ${(e as Error).message}`) }
/** One look inside a file already in memory (a .dmg may come as a path), for any route that has checked who may read it. `key` counts password guesses. */
export const inspectTarget = async (t: Target, q: Q, key: string) => {
  const kind = inspectKind(t.name)
  if (!kind || kind === 'font' || kind === 'audio') throw new HttpError(400, 'Nothing to inspect in this file')
  const dmg = /\.dmg$/i.test(t.name)
  if (!dmg && !t.bytes && t.path && (fs.statSync(t.path, { throwIfNoEntry: false })?.size ?? 0) > INSPECT_MAX) throw new HttpError(400, `Larger than ${INSPECT_MAX / 1024 / 1024} MB; download it instead`)
  if (dmg ? !t.path && !t.bytes : !t.bytes) throw new HttpError(404, 'The original is gone')
  if (!dmg && t.bytes!.length > INSPECT_MAX) throw new HttpError(400, `Larger than ${INSPECT_MAX / 1024 / 1024} MB; download it instead`)
  try {
    if (kind === 'sqlite') return { kind, ...(await inspectIn<object>({ fn: 'sqlite', table: q('table'), page: Number(q('page')) }, t.bytes!)) }
    if (kind === 'epub') return { kind, ...(await inspectIn<object>({ fn: 'epub', chapter: Number(q('chapter')) }, t.bytes!)) }
    const entry = q('entry'), password = q('password')
    if (!dmg) return await guessing(key, password, async () => entry ? { kind, entry: await inspectIn<object>({ fn: 'entry', name: t.name, entry, password }, t.bytes!), limit: ENTRY_MAX } : { kind, ...(await inspectIn<object>({ fn: 'list', name: t.name, password }, t.bytes!)) })
    const src = t.path ? fileSource(t.path) : t.bytes!
    if (t.path && fs.statSync(t.path).size > DMG_MAX) throw new HttpError(400, 'Larger than 4 GB; download it instead')
    return entry ? { kind, entry: await readEntry(src, t.name, entry), limit: ENTRY_MAX } : { kind, ...(await listArchive(src, t.name)) }
  } catch (e) { return pw(e) }
}

export function inspectRoutes(app: Hono, ctx: Ctx): void {
  /** The stored original, held whole only when it is small enough to be looked into (else its path alone says how big it is). */
  const original = (name: string, blobId: string | undefined): Buffer | undefined =>
    blobId && !/\.dmg$/i.test(name) && (blobSize(ctx.cfg.dataRoot, blobId) ?? 0) <= INSPECT_MAX ? readBlob(ctx.cfg.dataRoot, blobId) : undefined
  const fileTarget = (id: string): Target => {
    const f = files(ctx).get(id)
    if (!f) throw new HttpError(404, 'No such file')
    const fresh = diskFiles(ctx).freshBytes(f.id)
    return { name: f.name, bytes: fresh ?? original(f.name, f.blobId), path: !fresh && f.blobId ? blobPath(ctx.cfg.dataRoot, f.blobId) : undefined }
  }
  const attTarget = (id: string): Target => {
    const a = attachments(ctx).get(id)
    if (!a) throw new HttpError(404, 'No such attachment')
    return { name: a.name, bytes: original(a.name, a.blobId), path: a.blobId ? blobPath(ctx.cfg.dataRoot, a.blobId) : undefined }
  }
  const whole = (t: Target): Buffer => {
    const size = t.bytes?.length ?? (t.path ? fs.statSync(t.path, { throwIfNoEntry: false })?.size ?? 0 : 0)
    if (size > INSPECT_MAX) throw new HttpError(400, `Larger than ${INSPECT_MAX / 1024 / 1024} MB; download it instead`)
    const b = t.bytes ?? (t.path && size ? fs.readFileSync(t.path) : undefined)
    if (!b) throw new HttpError(404, 'The original is gone')
    return b
  }
  const body = async (c: { req: { json(): Promise<unknown> } }) => ((await c.req.json().catch(() => ({}))) ?? {}) as Record<string, string | number | undefined>
  const mount = (base: string, target: (id: string) => Target) => {
    app.get(`${base}/:id/inspect`, async (c) => c.json(await inspectTarget(target(c.req.param('id')), (k) => (k === 'password' ? undefined : c.req.query(k)), `${base}/${c.req.param('id')}`))) // a password in a URL lands in logs and history: only the POST carries one
    app.post(`${base}/:id/inspect`, async (c) => { const b = await body(c); return c.json(await inspectTarget(target(c.req.param('id')), (k) => (b[k] === undefined ? undefined : String(b[k])), `${base}/${c.req.param('id')}`)) })
    app.get(`${base}/:id/protection`, async (c) => {
      const t = target(c.req.param('id'))
      let probe: Buffer | undefined = t.bytes
      if (/\.pdf$/i.test(t.name) && t.path) { const size = fs.statSync(t.path).size; probe = Buffer.concat([readRange(t.path, 0, Math.min(size, 8192)), size > 8192 ? readRange(t.path, Math.max(8192, size - 4096), Math.min(4096, size - 8192)) : Buffer.alloc(0)]) }
      else if (!probe && t.path && fs.statSync(t.path).size <= INSPECT_MAX) probe = fs.readFileSync(t.path)
      return c.json({ protection: probe && probe.length >= 8 ? (await protectionOf(probe, t.name)) ?? null : null })
    })
    app.post(`${base}/:id/unlock`, async (c) => {
      const b = await body(c)
      try { return c.body(new Uint8Array(await guessing(`${base}/${c.req.param('id')}`, b.password, () => inspectIn<Uint8Array>({ fn: 'office', password: typeof b.password === 'string' ? b.password : undefined }, whole(target(c.req.param('id'))), 60_000))), 200, { 'content-type': 'application/octet-stream' }) } catch (e) { return pw(e) }
    })
    app.post(`${base}/:id/unlock-text`, async (c) => {
      const b = await body(c)
      try { return c.json({ text: await guessing(`${base}/${c.req.param('id')}`, b.password, () => inspectIn<string>({ fn: 'odf', password: typeof b.password === 'string' ? b.password : undefined }, whole(target(c.req.param('id'))), 60_000)) }) } catch (e) { return pw(e) }
    })
  }
  mount('/api/files', fileTarget)
  mount('/api/attachments', attTarget)
}
