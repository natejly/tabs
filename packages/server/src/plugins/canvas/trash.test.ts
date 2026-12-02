import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Canvas, CanvasVersion, LibraryPage, TrashItem } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { setPinned, setRefresh } from './live.js'
import { sweepCanvasTrash } from './trash.js'

const TSX = `import { Section } from 'boathouse/canvas'\nexport default function Canvas() { return <Section id="s" title="Hi">x</Section> }`
const DAY = 86_400_000

function withCtx(fn: (x: { ctx: Ctx; a: string; f: (p: string, i?: RequestInit) => Promise<Response> }) => Promise<void>): Promise<void> {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const app = createApp(ctx, 'tok'.repeat(20))
  const f = (p: string, i: RequestInit = {}) => Promise.resolve(app.request(p, { ...i, headers: { Authorization: `Bearer ${'tok'.repeat(20)}`, 'Content-Type': 'application/json' } }))
  return fn({ ctx, a: ctx.agents.ensureMain().id, f }).finally(() => (ctx.scheduler.stop(), cleanup()))
}
const turn = () => ({ quiet: false, tainted: false, sources: new Set<string>(), source: 'user' as const })
const run = (ctx: Ctx, a: string, plugin: string, name: string, input: Record<string, unknown>, t = turn()) =>
  ctx.plugins.get(plugin)!.tools.find((x) => x.name === name)!.run(input, { ctx, t: { agent: ctx.agents.get(a)!, tAgentId: a, tSessionId: 's' }, turn: t } as never)
const tool = (ctx: Ctx, name: string) => ctx.plugins.get('canvas')!.tools.find((x) => x.name === name)!
const create = async (ctx: Ctx, a: string, title = 'Blank Canvas', t = turn()) => /canvas (\S+) /.exec(await run(ctx, a, 'canvas', 'canvas_create', { title, tsx: TSX }, t))![1]!
const trashOf = async (f: (p: string) => Promise<Response>, a: string) => (await (await f(`/api/files/trash?agentId=${a}`)).json()) as TrashItem[]
const library = async (f: (p: string) => Promise<Response>, a: string) => ((await (await f(`/api/library?agentId=${a}&kind=canvas`)).json()) as LibraryPage).items.map((i) => i.id)

test('canvas_delete: gone from list and Library, in Trash, restore brings it back intact', () => withCtx(async ({ ctx, a, f }) => {
  const id = await create(ctx, a)
  await run(ctx, a, 'canvas', 'canvas_edit', { id, baseVersion: 1, ops: [{ op: 'str_replace', old: '>x<', new: '>y<' }] })
  setPinned(ctx, id, true)
  assert.equal((await f(`/api/canvases/${id}/state`, { method: 'PUT', body: JSON.stringify({ state: { done: [1, 2] } }) })).status, 200)
  const before = ctx.store<Canvas>('canvases').get(id)!
  assert.deepEqual(await library(f, a), [id])

  const seen: unknown[] = []
  ctx.hub.subscribe((ch, p) => ch === 'canvas' && seen.push(p))
  assert.match(await run(ctx, a, 'canvas', 'canvas_delete', { id }), /Deleted canvas "Blank Canvas".*Trash for 30 days/)
  assert.deepEqual(seen, [{ type: 'deleted', id }])
  assert.equal(await run(ctx, a, 'canvas', 'canvas_list', {}), 'No canvases.')
  assert.deepEqual(await library(f, a), [])
  assert.equal((await f(`/api/canvases/${id}`)).status, 404)
  await assert.rejects(run(ctx, a, 'canvas', 'canvas_read', { id }), /No such canvas/)

  const tr = await trashOf(f, a)
  assert.equal(tr.length, 1)
  assert.deepEqual({ tid: tr[0]!.tid, kind: tr[0]!.kind, name: tr[0]!.name, pluginId: tr[0]!.pluginId }, { tid: id, kind: 'canvas', name: 'Blank Canvas', pluginId: 'canvas' })
  assert.equal(tr[0]!.expiresAt - tr[0]!.deletedAt, 30 * DAY)

  const r = await f('/api/files/trash/restore', { method: 'POST', body: JSON.stringify({ agentId: a, tid: id }) })
  assert.equal(r.status, 200)
  assert.deepEqual(ctx.store<Canvas>('canvases').get(id), before) // code, title, version, format, pin
  assert.deepEqual(await (await f(`/api/canvases/${id}/state`)).json(), { state: { done: [1, 2] } })
  assert.deepEqual(ctx.store<CanvasVersion>('canvas_versions').list(id).map((v) => v.version), [1, 2])
  assert.deepEqual(await library(f, a), [id])
  assert.match(await run(ctx, a, 'canvas', 'canvas_list', {}), new RegExp(`^${id} · Blank Canvas · v2`))
  assert.match(await run(ctx, a, 'canvas', 'canvas_read', { id }), /^version 2\n[\s\S]*>y</)
  assert.deepEqual(await trashOf(f, a), [])
  assert.equal((await f('/api/files/trash/restore', { method: 'POST', body: JSON.stringify({ agentId: a, tid: id }) })).status, 400) // already back
}))

test('canvas_delete: a missing or foreign id is a clear error; present warns', () => withCtx(async ({ ctx, a }) => {
  await assert.rejects(run(ctx, a, 'canvas', 'canvas_delete', { id: 'nope' }), /No such canvas with id "nope".*canvas_list/)
  const other = ctx.agents.create({ name: 'O', emoji: 'o', kind: 'bot', plugins: ['canvas'] } as never)
  const theirs = await create(ctx, other.id)
  await assert.rejects(run(ctx, a, 'canvas', 'canvas_delete', { id: theirs }), /No such canvas/)
  assert.ok(ctx.store<Canvas>('canvases').get(theirs))
  const agent = ctx.agents.get(a)!
  assert.deepEqual(await tool(ctx, 'canvas_delete').present!(ctx, { id: 'nope' }, { agent } as never), { title: 'Delete canvas nope?', summary: 'It goes to the Trash for 30 days.', warning: 'No canvas found with that id.' })
  const mine = await create(ctx, a, 'Mine')
  const p = await tool(ctx, 'canvas_delete').present!(ctx, { id: mine }, { agent } as never)
  assert.equal(p.title, 'Delete canvas Mine?')
}))

test('file_delete on a canvas id points at canvas_delete and leaves the canvas alone', () => withCtx(async ({ ctx, a }) => {
  const id = await create(ctx, a)
  await assert.rejects(run(ctx, a, 'files', 'file_delete', { id }), new RegExp(`"${id}" is a canvas, not a file\\. Delete it with canvas_delete`))
  assert.ok(ctx.store<Canvas>('canvases').get(id))
  const p = await ctx.plugins.get('files')!.tools.find((x) => x.name === 'file_delete')!.present!(ctx, { id }, { agent: ctx.agents.get(a)! } as never)
  assert.match(String(p.warning), /canvas_delete/)
  await assert.rejects(run(ctx, a, 'files', 'file_delete', { id: 'ghost' }), /No such file/)
}))

test('30-day purge: an expired trashed canvas goes for good with its versions and state; a newer one stays', () => withCtx(async ({ ctx, a, f }) => {
  const old = await create(ctx, a, 'Old'), fresh = await create(ctx, a, 'Fresh')
  ctx.store('canvas_state').put({ id: old, agentId: old, state: { k: 1 } })
  await run(ctx, a, 'canvas', 'canvas_delete', { id: old })
  await run(ctx, a, 'canvas', 'canvas_delete', { id: fresh })
  const t = ctx.store<{ id: string; deletedAt: number }>('canvas_trash')
  t.put({ ...t.get(old)!, deletedAt: Date.now() - 31 * DAY })
  t.put({ ...t.get(fresh)!, deletedAt: Date.now() - 29 * DAY })
  assert.equal(sweepCanvasTrash(ctx), 1)
  assert.deepEqual((await trashOf(f, a)).map((i) => i.tid), [fresh])
  assert.equal(ctx.store<CanvasVersion>('canvas_versions').list(old).length, 0)
  assert.equal(ctx.store('canvas_state').get(old), undefined)
  assert.equal(ctx.store<CanvasVersion>('canvas_versions').list(fresh).length, 1)
  assert.equal(sweepCanvasTrash(ctx, Date.now() + 2 * DAY), 1)
  assert.deepEqual(await trashOf(f, a), [])
}))

test('owner Trash: DELETE /api/canvases/:id trashes; Delete forever and Empty Trash purge canvases beside files', () => withCtx(async ({ ctx, a, f }) => {
  const one = await create(ctx, a, 'One'), two = await create(ctx, a, 'Two')
  await run(ctx, a, 'files', 'file_create', { path: 'n.md', text: 'hi' })
  assert.equal((await f(`/api/canvases/${one}`, { method: 'DELETE' })).status, 200)
  assert.equal((await f(`/api/canvases/${one}`, { method: 'DELETE' })).status, 404)
  assert.equal((await f(`/api/canvases/${two}`, { method: 'DELETE' })).status, 200)
  await run(ctx, a, 'files', 'file_delete', { path: 'n.md' })
  assert.deepEqual((await trashOf(f, a)).map((i) => i.kind).sort(), ['canvas', 'canvas', 'md'])
  assert.deepEqual(await (await f(`/api/files/trash?agentId=${a}&tid=${one}`, { method: 'DELETE' })).json(), { removed: 1 })
  assert.equal(ctx.store<CanvasVersion>('canvas_versions').list(one).length, 0)
  assert.deepEqual(await (await f(`/api/files/trash?agentId=${a}`, { method: 'DELETE' })).json(), { removed: 2 })
  assert.deepEqual(await trashOf(f, a), [])
  assert.equal(ctx.store('canvas_trash').list().length, 0)
}))

test('a refresh routine pauses while its canvas is in the Trash and resumes on restore', () => withCtx(async ({ ctx, a, f }) => {
  const id = await create(ctx, a)
  const l = setRefresh(ctx, id, '0 8 * * *')
  await run(ctx, a, 'canvas', 'canvas_delete', { id })
  assert.equal(ctx.scheduler.get(l.routineId)!.paused, true)
  await f('/api/files/trash/restore', { method: 'POST', body: JSON.stringify({ agentId: a, tid: id }) })
  assert.equal(ctx.scheduler.get(l.routineId)!.paused, false)
  assert.equal(((await (await f(`/api/canvases/${id}`)).json()) as { refresh?: { routineId: string } }).refresh?.routineId, l.routineId)
  await run(ctx, a, 'canvas', 'canvas_delete', { id })
  await f(`/api/files/trash?agentId=${a}&tid=${id}`, { method: 'DELETE' })
  assert.equal(ctx.scheduler.get(l.routineId), undefined) // Delete forever takes the routine too
}))

test('a revoked source and a deleted Bot purge trashed canvases too', () => withCtx(async ({ ctx, a, f }) => {
  const web = { ...turn(), sources: new Set(['web']) }
  const tainted = await create(ctx, a, 'W', web)
  await run(ctx, a, 'canvas', 'canvas_delete', { id: tainted })
  assert.equal((await ctx.plugins.purgeSource('web')).plugins.canvas, 1)
  assert.deepEqual(await trashOf(f, a), [])
  const bot = ctx.agents.create({ name: 'B', emoji: 'b', kind: 'bot', plugins: ['canvas'] } as never)
  const id = await create(ctx, bot.id)
  await run(ctx, bot.id, 'canvas', 'canvas_delete', { id })
  assert.equal((await f(`/api/agents/${bot.id}`, { method: 'DELETE' })).status, 200)
  assert.equal(ctx.store('canvas_trash').get(id), undefined)
  assert.equal(ctx.store<CanvasVersion>('canvas_versions').list(id).length, 0)
}))
