import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Ctx } from '../../ctx.js'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { diskFiles } from './disk.js'
import { commitDraft, createFile, files, saveFile, versions } from './tools.js'

const A = { authorization: 'Bearer tok', 'content-type': 'application/json' }
function withCtx(fn: (x: { ctx: Ctx; a: string }) => Promise<void> | void): Promise<void> {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  return Promise.resolve(fn({ ctx, a: ctx.agents.ensureMain().id })).finally(cleanup)
}
const turn = () => ({ quiet: false, tainted: false, sources: new Set<string>(), source: 'user' as const })
const call = (ctx: Ctx, a: string, name: string, input: Record<string, unknown>) =>
  ctx.plugins.get('files')!.tools.find((x) => x.name === name)!.run(input, { ctx, t: { agent: ctx.agents.get(a)!, tAgentId: a, tSessionId: 's' }, turn: turn() } as never)
const rows = (ctx: Ctx, id: string) => versions(ctx).list(id)

test('draft: 50 one-character saves then a commit make exactly one version; the watcher does not add one', () => withCtx(({ ctx, a }) => {
  const f = createFile(ctx, a, 'n.md', 'x', 'owner')
  let text = ''
  for (let i = 0; i < 50; i++) { text += 'a'; assert.equal(saveFile(ctx, files(ctx).get(f.id)!, 1, text, true)!.version, 1) }
  assert.equal(rows(ctx, f.id).length, 1)
  assert.equal(files(ctx).get(f.id)!.text, text)
  diskFiles(ctx).reconcile({ id: a, shared: false }) // an outside-edit scan must read the draft as our own write
  assert.equal(rows(ctx, f.id).length, 1)
  assert.equal(files(ctx).get(f.id)!.version, 1)
  const c = commitDraft(ctx, f.id)!
  assert.equal(c.version, 2)
  const r = rows(ctx, f.id)
  assert.equal(r.length, 2)
  assert.deepEqual([r[1]!.author, r[1]!.label], ['owner', 'manual'])
  assert.equal(versions(ctx).get(`${f.id}:2`)!.text, text)
}))

test('draft: a commit with nothing changed makes no version; a stale base is a 409', () => withCtx(async ({ ctx, a }) => {
  const f = createFile(ctx, a, 'n.md', 'same', 'owner')
  assert.equal(commitDraft(ctx, f.id), undefined)
  saveFile(ctx, f, 1, 'other', true)
  saveFile(ctx, files(ctx).get(f.id)!, 1, 'same', true) // typed back to the original
  assert.equal(commitDraft(ctx, f.id), undefined)
  assert.equal(rows(ctx, f.id).length, 1)
  const app = createApp(ctx, 'tok')
  const put = (baseVersion: number, text: string, draft?: boolean) => app.request(`/api/files/${f.id}`, { method: 'PUT', headers: A, body: JSON.stringify({ baseVersion, text, draft }) })
  assert.equal((await put(9, 'x', true)).status, 409)
  assert.equal((await put(1, 'drafted', true)).status, 200)
  assert.equal(rows(ctx, f.id).length, 1)
  const r = await app.request(`/api/files/${f.id}/commit`, { method: 'POST', headers: A, body: '{}' })
  assert.equal(((await r.json()) as { version: number }).version, 2)
  const again = await app.request(`/api/files/${f.id}/commit`, { method: 'POST', headers: A, body: '{}' })
  assert.equal(((await again.json()) as { version: number }).version, 2)
  const list = await (await app.request(`/api/files/${f.id}/versions`, { headers: A })).json() as { version: number; label?: string }[]
  assert.deepEqual(list.map((v) => [v.version, v.label]), [[2, 'manual'], [1, undefined]])
  // a non-draft PUT keeps its old behaviour: one version per call
  assert.equal((await put(2, 'full save')).status, 200)
  assert.equal(rows(ctx, f.id).length, 3)
}))

test('draft: an agent write after an uncommitted draft makes an owner version, then an agent version', () => withCtx(async ({ ctx, a }) => {
  const f = createFile(ctx, a, 'n.md', 'hello world', 'owner')
  saveFile(ctx, f, 1, 'hello owner', true)
  await call(ctx, a, 'file_edit', { path: 'n.md', baseVersion: 1, ops: [{ op: 'str_replace', old: 'hello', new: 'bye' }] })
  const r = rows(ctx, f.id)
  assert.deepEqual(r.map((v) => [v.version, v.author]), [[1, 'owner'], [2, 'owner'], [3, 'agent']])
  assert.equal(versions(ctx).get(`${f.id}:2`)!.text, 'hello owner')
  assert.equal(files(ctx).get(f.id)!.text, 'bye owner')
}))

test('draft: restore commits a pending draft first and labels itself', () => withCtx(async ({ ctx, a }) => {
  const f = createFile(ctx, a, 'n.md', 'one', 'owner')
  saveFile(ctx, f, 1, 'draft text', true)
  const app = createApp(ctx, 'tok')
  assert.equal((await app.request(`/api/files/${f.id}/restore`, { method: 'POST', headers: A, body: JSON.stringify({ version: 1 }) })).status, 200)
  assert.deepEqual(rows(ctx, f.id).map((v) => [v.version, v.label]), [[1, undefined], [2, 'manual'], [3, 'restore']])
  assert.equal(files(ctx).get(f.id)!.text, 'one')
}))

test('draft: a second device saving a draft from a stale revision is a 409; clients that send no revision still work', () => withCtx(async ({ ctx, a }) => {
  const f = createFile(ctx, a, 'n.md', 'one', 'owner')
  const app = createApp(ctx, 'tok')
  const put = (body: object) => app.request(`/api/files/${f.id}`, { method: 'PUT', headers: A, body: JSON.stringify({ baseVersion: 1, draft: true, ...body }) })
  const first = await put({ text: 'phone edit', baseRev: f.updatedAt })
  assert.equal(first.status, 200)
  const { updatedAt } = await first.json() as { updatedAt: number }
  assert.equal((await put({ text: 'desktop edit', baseRev: f.updatedAt })).status, 409)
  assert.equal(files(ctx).get(f.id)!.text, 'phone edit')
  assert.equal((await put({ text: 'desktop edit', baseRev: updatedAt })).status, 200)
  assert.equal((await put({ text: 'old client' })).status, 200)
}))
