import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { diskFiles } from './disk.js'
import { files } from './tools.js'

const H = { authorization: 'Bearer tok', 'content-type': 'application/json' }
async function withApp(fn: (x: { ctx: ReturnType<typeof makeCtx>['ctx']; a: string; app: ReturnType<typeof createApp> }) => Promise<void>) {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const app = createApp(ctx, 'tok')
  try { await fn({ ctx, a: ctx.agents.ensureMain().id, app }) } finally { cleanup() }
}
const post = (app: ReturnType<typeof createApp>, url: string, body: unknown) => app.request(url, { method: 'POST', headers: H, body: JSON.stringify(body) })

test('New note: an empty markdown file is created, a repeat name is refused', () => withApp(async ({ ctx, a, app }) => {
  const r = await post(app, '/api/files', { agentId: a, path: 'Untitled note.md', text: '' })
  assert.equal(r.status, 200, await r.clone().text())
  const f = await r.json() as { id: string; kind: string }
  assert.equal(f.kind, 'md')
  assert.equal(files(ctx).get(f.id)!.path, 'Untitled note.md')
  assert.equal((await post(app, '/api/files', { agentId: a, path: 'Untitled note.md', text: '' })).status, 400)
  assert.equal((await post(app, '/api/files', { agentId: 'nope', path: 'x.md', text: '' })).status, 404)
}))

test('New folder: an empty folder is made, shows in the tree, and nested paths work', () => withApp(async ({ ctx, a, app }) => {
  const r = await post(app, '/api/files/folder', { agentId: a, path: 'ideas/2026' })
  assert.equal(r.status, 200, await r.clone().text())
  assert.deepEqual(diskFiles(ctx).folders({ id: a, shared: false }), ['ideas', 'ideas/2026'])
  const tree = await (await app.request(`/api/files/tree?agentId=${a}`, { headers: H })).json() as { folders: string[]; files: unknown[] }
  assert.deepEqual(tree.folders, ['ideas', 'ideas/2026'])
  assert.equal(tree.files.length, 0)
  for (const p of ['..', '../x', '.trash', '']) assert.equal((await post(app, '/api/files/folder', { agentId: a, path: p })).status, 400, p)
  assert.equal((await post(app, '/api/files/folder', { agentId: 'nope', path: 'x' })).status, 404)
}))
