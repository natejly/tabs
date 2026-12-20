import fs from 'node:fs'
import type { Hono } from 'hono'
import type { Ctx } from '../../ctx.js'
import { blobPath, readBlob, readRange } from '../../uploads/blobs.js'
import { HttpError } from '../../util.js'
import { attachments } from './attach.js'
import { diskFiles } from './disk.js'
import { fileSource } from './dmg.js'
import { ENTRY_MAX, epubChapter, INSPECT_MAX, inspectKind, listArchive, readEntry, sqlitePage } from './inspect.js'
import { files } from './tools.js'
import { decryptOffice, PasswordError, protectionOf, unlockOdf } from './unlock.js'

const DMG_MAX = 4 * 1024 * 1024 * 1024
type Q = (k: string) => string | undefined
interface Target { name: string; bytes?: Buffer; path?: string }

/**
 * `/api/files/:id/…` and `/api/attachments/:id/…`:
 * - `inspect` (GET, or POST when a password rides along): `entry` opens one archive entry, `table` and `page` page a database, `chapter` reads an EPUB chapter.
 * - `protection`: what password-protects the original, if anything. `unlock` returns the decrypted Office package; `unlock-text` the text of an OpenDocument file.
 * The password only ever travels in a POST body and is never stored.
 */
export function inspectRoutes(app: Hono, ctx: Ctx): void {
  const pw = (e: unknown): never => { throw e instanceof PasswordError ? new HttpError(409, e.message) : e instanceof HttpError ? e : new HttpError(400, `Could not read this file: ${(e as Error).message}`) }
  const run = async (t: Target, q: Q) => {
    const kind = inspectKind(t.name)
    if (!kind || kind === 'font' || kind === 'audio') throw new HttpError(400, 'Nothing to inspect in this file')
    const dmg = /\.dmg$/i.test(t.name)
    if (dmg ? !t.path && !t.bytes : !t.bytes) throw new HttpError(404, 'The original is gone')
    if (!dmg && t.bytes!.length > INSPECT_MAX) throw new HttpError(400, `Larger than ${INSPECT_MAX / 1024 / 1024} MB; download it instead`)
    try {
      if (kind === 'sqlite') return { kind, ...sqlitePage(t.bytes!, q('table'), Number(q('page'))) }
      if (kind === 'epub') return { kind, ...(await epubChapter(t.bytes!, Number(q('chapter')))) }
      const src = dmg ? (t.path ? fileSource(t.path) : t.bytes!) : t.bytes!, entry = q('entry')
      if (dmg && t.path && fs.statSync(t.path).size > DMG_MAX) throw new HttpError(400, 'Larger than 4 GB; download it instead')
      return entry ? { kind, entry: await readEntry(src, t.name, entry, q('password')), limit: ENTRY_MAX } : { kind, ...(await listArchive(src, t.name, q('password'))) }
    } catch (e) { return pw(e) }
  }
  const fileTarget = (id: string): Target => {
    const f = files(ctx).get(id)
    if (!f) throw new HttpError(404, 'No such file')
    const fresh = diskFiles(ctx).freshBytes(f.id)
    return { name: f.name, bytes: fresh ?? (f.blobId && !/\.dmg$/i.test(f.name) ? readBlob(ctx.cfg.dataRoot, f.blobId) : undefined), path: !fresh && f.blobId ? blobPath(ctx.cfg.dataRoot, f.blobId) : undefined }
  }
  const attTarget = (id: string): Target => {
    const a = attachments(ctx).get(id)
    if (!a) throw new HttpError(404, 'No such attachment')
    return { name: a.name, bytes: a.blobId && !/\.dmg$/i.test(a.name) ? readBlob(ctx.cfg.dataRoot, a.blobId) : undefined, path: a.blobId ? blobPath(ctx.cfg.dataRoot, a.blobId) : undefined }
  }
  const whole = (t: Target): Buffer => {
    const b = t.bytes ?? (t.path ? fs.readFileSync(t.path) : undefined)
    if (!b) throw new HttpError(404, 'The original is gone')
    if (b.length > INSPECT_MAX) throw new HttpError(400, `Larger than ${INSPECT_MAX / 1024 / 1024} MB; download it instead`)
    return b
  }
  const body = async (c: { req: { json(): Promise<unknown> } }) => ((await c.req.json().catch(() => ({}))) ?? {}) as Record<string, string | number | undefined>
  const mount = (base: string, target: (id: string) => Target) => {
    app.get(`${base}/:id/inspect`, async (c) => c.json(await run(target(c.req.param('id')), (k) => c.req.query(k))))
    app.post(`${base}/:id/inspect`, async (c) => { const b = await body(c); return c.json(await run(target(c.req.param('id')), (k) => (b[k] === undefined ? undefined : String(b[k])))) })
    app.get(`${base}/:id/protection`, async (c) => {
      const t = target(c.req.param('id'))
      let probe: Buffer | undefined = t.bytes
      if (/\.pdf$/i.test(t.name) && t.path) { const size = fs.statSync(t.path).size; probe = Buffer.concat([readRange(t.path, 0, Math.min(size, 8192)), size > 8192 ? readRange(t.path, Math.max(8192, size - 4096), Math.min(4096, size - 8192)) : Buffer.alloc(0)]) }
      else if (!probe && t.path && fs.statSync(t.path).size <= INSPECT_MAX) probe = fs.readFileSync(t.path)
      return c.json({ protection: probe && probe.length >= 8 ? (await protectionOf(probe, t.name)) ?? null : null })
    })
    app.post(`${base}/:id/unlock`, async (c) => {
      const b = await body(c)
      try { return c.body(new Uint8Array(decryptOffice(whole(target(c.req.param('id'))), typeof b.password === 'string' ? b.password : undefined)), 200, { 'content-type': 'application/octet-stream' }) } catch (e) { return pw(e) }
    })
    app.post(`${base}/:id/unlock-text`, async (c) => {
      const b = await body(c)
      try { return c.json({ text: await unlockOdf(whole(target(c.req.param('id'))), typeof b.password === 'string' ? b.password : undefined) }) } catch (e) { return pw(e) }
    })
  }
  mount('/api/files', fileTarget)
  mount('/api/attachments', attTarget)
}
