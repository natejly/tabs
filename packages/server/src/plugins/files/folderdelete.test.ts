import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { diskFiles } from './disk.js'
import { createFile, files } from './tools.js'

const H = { authorization: 'Bearer tok', 'content-type': 'application/json' }
async function withApp(fn: (x: { ctx: ReturnType<typeof makeCtx>['ctx']; a: string; app: ReturnType<typeof createApp> }) => Promise<void>) {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const app = createApp(ctx, 'tok')
  try { await fn({ ctx, a: ctx.agents.ensureMain().id, app }) } finally { cleanup() }
}

test('deleting a folder trashes its files (nested too), removes the folders, and restore brings them back', () => withApp(async ({ ctx, a, app }) => {
  const f1 = createFile(ctx, a, 'proj/a.md', 'a', 'owner'), f2 = createFile(ctx, a, 'proj/deep/b.md', 'b', 'owner'), keep = createFile(ctx, a, 'projx/c.md', 'c', 'owner')
  const store = diskFiles(ctx), ref = { id: a, shared: false }
  const r = await app.request(`/api/files/folder?agentId=${a}&path=proj`, { method: 'DELETE', headers: H })
  assert.equal(r.status, 200)
  const body = await r.json() as { removed: number; ids: string[] }
  assert.equal(body.removed, 2)
  assert.deepEqual(body.ids.sort(), [f1.id, f2.id].sort())
  assert.equal(files(ctx).get(f1.id), undefined)
  assert.ok(files(ctx).get(keep.id), 'a folder that only shares the prefix stays')
  assert.deepEqual(store.folders(ref), ['projx'])
  assert.equal(store.trash(ref).length, 2)
  const back = await app.request('/api/files/trash/restore', { method: 'POST', headers: H, body: JSON.stringify({ agentId: a, tid: f2.id }) })
  assert.equal(back.status, 200, await back.clone().text())
  assert.equal(files(ctx).get(f2.id)!.path, 'proj/deep/b.md')
  assert.ok(store.folders(ref).includes('proj/deep'))
}))

test('folder delete refuses paths that escape or are hidden, and a symlink inside is never followed', () => withApp(async ({ ctx, a, app }) => {
  for (const p of ['..', '../x', '/etc', '.trash', '.history/x', '']) {
    const r = await app.request(`/api/files/folder?agentId=${a}&path=${encodeURIComponent(p)}`, { method: 'DELETE', headers: H })
    assert.equal(r.status, 400, p)
  }
  createFile(ctx, a, 'dir/a.md', 'a', 'owner')
  const store = diskFiles(ctx), root = store.ensure({ id: a, shared: false })
  const outside = fs.mkdtempSync(`${root}-out-`)
  fs.writeFileSync(`${outside}/keep.txt`, 'x')
  fs.symlinkSync(outside, `${root}/dir/link`)
  await app.request(`/api/files/folder?agentId=${a}&path=dir`, { method: 'DELETE', headers: H })
  assert.ok(fs.existsSync(`${outside}/keep.txt`), 'the link target is untouched')
  fs.rmSync(outside, { recursive: true, force: true })
}))

test('folder delete and Trash need the owner token', () => withApp(async ({ a, app }) => {
  const r = await app.request(`/api/files/folder?agentId=${a}&path=x`, { method: 'DELETE' })
  assert.equal(r.status, 401)
  assert.equal((await app.request(`/api/files/trash?agentId=${a}`)).status, 401)
  assert.equal((await app.request(`/api/files/trash?agentId=${a}`, { method: 'DELETE' })).status, 401)
}))

test('empty Trash and delete forever are permanent', () => withApp(async ({ ctx, a, app }) => {
  const f1 = createFile(ctx, a, 'x/a.md', 'a', 'owner'), f2 = createFile(ctx, a, 'x/b.md', 'b', 'owner')
  await app.request(`/api/files/folder?agentId=${a}&path=x`, { method: 'DELETE', headers: H })
  const one = await (await app.request(`/api/files/trash?agentId=${a}&tid=${f1.id}`, { method: 'DELETE', headers: H })).json() as { removed: number }
  assert.equal(one.removed, 1)
  const all = await (await app.request(`/api/files/trash?agentId=${a}`, { method: 'DELETE', headers: H })).json() as { removed: number }
  assert.equal(all.removed, 1)
  assert.deepEqual(diskFiles(ctx).trash({ id: a, shared: false }), [])
  assert.equal((await app.request('/api/files/trash/restore', { method: 'POST', headers: H, body: JSON.stringify({ agentId: a, tid: f2.id }) })).status, 400)
}))
