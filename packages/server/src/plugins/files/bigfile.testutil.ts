import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import type { BotFile } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { readBlob } from '../../uploads/blobs.js'
import { docx, hello } from '../../uploads/fixtures/make-fixtures.js'
import { expire } from './attach.js'
import { diskFiles, FileStore } from './disk.js'
import { filesDir, type OwnerRef } from './paths.js'
import { files, versions } from './tools.js'

// Shared by the bigfile*.test.ts files. There are several because one took more than the two minutes a test file gets.

export const A = { authorization: 'Bearer tok' }
export const READ_LIMIT = 100 * 1_048_576
export const OLD = new Date(Date.now() - 60_000)
/** A sparse file of `size` bytes with a recognisable start and end, written a minute ago (so nothing takes it for a file still being written). */
export function sparse(abs: string, size = READ_LIMIT + 1): void {
  fs.rmSync(abs, { force: true })
  const fd = fs.openSync(abs, 'w')
  fs.writeSync(fd, 'HEAD', 0)
  fs.writeSync(fd, 'TAIL', size - 4)
  fs.closeSync(fd)
  fs.utimesSync(abs, OLD, OLD)
}
/** Enough to tell the very same file, never rewritten or replaced. */
export const mark = (abs: string) => { const s = fs.statSync(abs); return { ino: s.ino, size: s.size, mtime: s.mtimeMs } }
export const withCtx = async (fn: (x: { ctx: Ctx; a: string; ref: OwnerRef; dir: string; app: ReturnType<typeof createApp> }) => Promise<void>) => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const a = ctx.agents.ensureMain().id, ref = { id: a, shared: false }
    ctx.plugins.start() // wires the text extraction of files that appear in the folder
    diskFiles(ctx).ensure(ref)
    await fn({ ctx, a, ref, dir: filesDir(ctx.cfg.dataRoot, ref), app: createApp(ctx, 'tok') })
  } finally { cleanup() }
}

export const get = async (app: ReturnType<typeof createApp>, url: string) => {
  const r = await app.request(url, { headers: A })
  return r.status === 302 ? app.request(r.headers.get('location')!, { headers: A }) : r
}
export const bytesAt = async (app: ReturnType<typeof createApp>, id: string) => {
  const r = await get(app, `/api/files/${id}/blob`)
  assert.equal(r.status, 200, await r.clone().text().then((t) => t.slice(0, 200)))
  return Buffer.from(await r.arrayBuffer())
}
export const post = (app: ReturnType<typeof createApp>, url: string, body: unknown = {}, method = 'POST') => app.request(url, { method, headers: { ...A, 'content-type': 'application/json' }, body: JSON.stringify(body) })
export const upload = async (app: ReturnType<typeof createApp>, agentId: string, name: string, bytes: Buffer) => {
  const f = new FormData()
  f.set('agentId', agentId); f.set('file', new File([new Uint8Array(bytes)], name))
  const r = await app.request('/api/files/upload', { method: 'POST', headers: A, body: f })
  assert.equal(r.status, 200, await r.clone().text())
  return (await r.json()) as BotFile
}
export const quiet = (abs: string, bytes: Buffer) => { fs.writeFileSync(abs, bytes); fs.utimesSync(abs, OLD, OLD) }
export const until = async (ok: () => boolean, what: string) => { for (const end = Date.now() + 20_000; !ok();) { assert.ok(Date.now() < end, `timed out: ${what}`); await new Promise((r) => setTimeout(r, 20)) } }
export const mp4 = (tail: string) => Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.from(tail)])

export const csvOf = (n: string) => Buffer.from(`a,b\n${`${n},2\n`.repeat(300_000)}`)
/** An index written before it kept which originals each history holds. */
export const forget = (ctx: Ctx) => { for (const o of diskFiles(ctx).all()) { for (const e of [...o.entries.values(), ...[...o.trashRecs.values()].map((r) => r.entry)]) delete e.held; o.save() } }
/** The files part of a server start: everything the store knows comes from disk again. */
export const restart = (ctx: Ctx) => {
  const d = diskFiles(ctx), { adopted } = d
  for (const o of d.all()) { o.watcher?.close(); clearTimeout(o.timer); clearTimeout(o.settle) }
  Object.assign(d, new FileStore(ctx), { adopted })
  d.reconcileAll(); d.sweepTrash(); expire(ctx)
}
export const listOf = (dir: string, name: string) => path.join(dir, '.history', name, 'meta.json')
export const originals = (ctx: Ctx, id: string) => versions(ctx).list(id).map((v) => [v.version, (v as { blobId?: string }).blobId]).filter(([, b]) => b)
/** A Word file uploaded and then saved in the app: only its first version still holds the upload. */
export const savedTwice = async (ctx: Ctx, app: ReturnType<typeof createApp>, agentId: string, name = 'memo.docx') => {
  const first = await upload(app, agentId, name, docx()), second = docx({ 'docProps/app.xml': '<x/>' })
  const r = await app.request(`/api/files/${first.id}/office?baseVersion=${first.version}`, { method: 'PUT', headers: A, body: new Uint8Array(second) })
  assert.equal(r.status, 200, await r.clone().text())
  return { id: first.id, first: first.blobId!, version: first.version, second }
}
export const trashed = (ctx: Ctx, ref: OwnerRef) => diskFiles(ctx).trash(ref).map((t) => ({ ...t, bytes: fs.readFileSync(path.join(filesDir(ctx.cfg.dataRoot, ref), '.trash', t.tid, 'data')) }))

/** A PDF uploaded, deleted and gone from the Trash too: its original. */
export const deletedForGood = async (ctx: Ctx, app: ReturnType<typeof createApp>, agentId: string, tail: string) => {
  const f = await upload(app, agentId, 'secret.pdf', Buffer.concat([hello(), Buffer.from(`% ${tail}`)]))
  for (const url of [`/api/files/${f.id}`, `/api/files/trash?agentId=${agentId}`]) assert.equal((await post(app, url, undefined, 'DELETE')).status, 200)
  return () => !!readBlob(ctx.cfg.dataRoot, f.blobId!)
}
