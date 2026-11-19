import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { BotFile } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { putBlob } from '../../uploads/blobs.js'
import { createFile, files, versions, writeFile } from './tools.js'
import { diskFiles } from './disk.js'

const A = { authorization: 'Bearer tok', 'content-type': 'application/json' }
async function withCtx(fn: (x: { ctx: Ctx; a: string; post: (p: string, b?: unknown) => Response | Promise<Response>; app: ReturnType<typeof createApp> }) => Promise<void>) {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const app = createApp(ctx, 'tok')
  try { await fn({ ctx, a: ctx.agents.ensureMain().id, app, post: (p, b) => app.request(p, { method: 'POST', headers: A, body: JSON.stringify(b ?? {}) }) }) } finally { cleanup() }
}

test('rename keeps the folder and history; clashes and bad names are 400', () => withCtx(async ({ ctx, a, post }) => {
  const f = createFile(ctx, a, 'docs/plan.md', 'v1', 'owner')
  writeFile(ctx, { ...files(ctx).get(f.id)!, text: 'v2' }, 'owner')
  createFile(ctx, a, 'docs/taken.md', 'x', 'owner')
  const r = await post(`/api/files/${f.id}/rename`, { name: 'goal.md' })
  assert.equal(r.status, 200)
  const m = await r.json() as BotFile
  assert.equal(m.path, 'docs/goal.md')
  assert.equal(versions(ctx).list(f.id).length, 2)
  for (const name of ['', 'a/b.md', '.hid', 'taken.md']) assert.equal((await post(`/api/files/${f.id}/rename`, { name })).status, 400, name)
  assert.equal((await post(`/api/files/${f.id}/rename`, { name: 'Goal.md' })).status, 200) // case-only
  assert.equal(files(ctx).get(f.id)!.path, 'docs/Goal.md')
  assert.equal((await post('/api/files/nope/rename', { name: 'x.md' })).status, 404)
}))

test('duplicate: text and blob-backed files', () => withCtx(async ({ ctx, a, post }) => {
  const f = createFile(ctx, a, 'n/a.md', 'hello', 'owner')
  const c1 = await (await post(`/api/files/${f.id}/duplicate`)).json() as BotFile
  const c2 = await (await post(`/api/files/${f.id}/duplicate`)).json() as BotFile
  assert.deepEqual([c1.path, c2.path], ['n/a copy.md', 'n/a copy 2.md'])
  assert.equal(files(ctx).get(c1.id)!.text, 'hello')
  const blobId = putBlob(ctx.cfg.dataRoot, Buffer.from('%PDF-1.4 fake'))
  const b = files(ctx).put({ id: 'bin1', agentId: a, name: 'x.pdf', path: 'x.pdf', kind: 'pdf', version: 1, text: 'pdf text', mediaType: 'application/pdf', blobId, size: 13, createdAt: 1, updatedAt: 1, author: 'owner' })
  const d = await (await post(`/api/files/${b.id}/duplicate`)).json() as BotFile
  assert.equal(d.path, 'x copy.pdf')
  assert.notEqual(d.id, b.id)
  assert.equal(files(ctx).get(d.id)!.blobId, blobId)
}))

test('versions list, delete goes to Trash', () => withCtx(async ({ ctx, a, app }) => {
  const f = createFile(ctx, a, 'v.md', 'one', 'owner')
  writeFile(ctx, { ...files(ctx).get(f.id)!, text: 'two' }, 'owner')
  const vs = await (await app.request(`/api/files/${f.id}/versions`, { headers: A })).json() as unknown[]
  assert.equal(vs.length, 2)
  assert.equal((await app.request(`/api/files/${f.id}`, { method: 'DELETE', headers: A })).status, 200)
  assert.equal((await app.request(`/api/files/${f.id}`, { headers: A })).status, 404)
  const list = await (await app.request(`/api/files?agentId=${a}`, { headers: A })).json() as BotFile[]
  assert.ok(!list.some((x) => x.id === f.id))
  assert.ok(diskFiles(ctx).trash({ id: a, shared: false }).some((t) => t.id === f.id))
}))
