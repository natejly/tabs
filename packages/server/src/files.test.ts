import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { BotFile, BotFileVersion } from '@boathouse/protocol'
import { recover, type Ctx } from './ctx.js'
import { createApp } from './http.js'
import { buildSnapshot, buildSystem } from './snapshot.js'
import { FakeClaude, makeCtx } from './testutil.js'
import { pairExtensionToken } from './plugins/capture/index.js'
import { caps, diskFiles } from './plugins/files/disk.js'
import { ragPlugin } from './ragtest.js'
caps.files = 50 // these tests exercise the cap; the real one is 500

function withCtx(fn: (x: { ctx: Ctx; a: string }) => Promise<void> | void): Promise<void> | void {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  pairExtensionToken(ctx) // chromectl's not-paired context line would otherwise join the blocks these tests count
  const done = () => (ctx.scheduler.stop(), cleanup())
  const r = fn({ ctx, a: ctx.agents.ensureMain().id })
  return r instanceof Promise ? r.finally(done) : done()
}
const turn = () => ({ quiet: false, tainted: false, sources: new Set<string>(), source: 'user' as const })
const call = (ctx: Ctx, a: string, name: string, input: Record<string, unknown>, t = turn()) =>
  ctx.plugins.get('files')!.tools.find((x) => x.name === name)!.run(input, { ctx, t: { agent: ctx.agents.get(a)!, tAgentId: a, tSessionId: 's' }, turn: t } as never)
const mk = async (ctx: Ctx, a: string, text = 'a\nb\nc', name = 'n.md') => /file (\S+) /.exec(await call(ctx, a, 'file_create', { name, text }))![1]!
const files = (ctx: Ctx) => diskFiles(ctx)
const sys = async (ctx: Ctx, a: string) => { const ag = ctx.agents.get(a)!; return (await buildSystem(ctx, ag, buildSnapshot(ctx, ag))).map((b) => b.text).join('\n') }
const H = { authorization: 'Bearer tok', 'content-type': 'application/json' }

test('create, list, read (with line range), edit, versions, card', () => withCtx(async ({ ctx, a }) => {
  const id = await mk(ctx, a)
  assert.equal(await call(ctx, a, 'file_read', { id }), 'version 1\na\nb\nc')
  assert.equal(await call(ctx, a, 'file_read', { id, from: 2, to: 3 }), 'version 1 (lines 2-3 of 3)\nb\nc')
  assert.match(await call(ctx, a, 'file_list', {}), new RegExp(`^${id} · n\\.md · \\d+ B · v1`))
  await call(ctx, a, 'file_edit', { id, baseVersion: 1, ops: [{ op: 'str_replace', old: 'b', new: 'z' }, { op: 'rename', name: 'm.txt' }] })
  assert.equal(await call(ctx, a, 'file_read', { id }), 'version 2\na\nz\nc')
  assert.equal(files(ctx).get(id)!.name, 'm.txt')
  assert.equal(files(ctx).get(id)!.kind, 'txt')
  assert.equal(diskFiles(ctx).versions.list(id).length, 2)
  const cards = ctx.db.prepare("SELECT data FROM entries WHERE kind='artifact'").all().map((r) => JSON.parse((r as { data: string }).data))
  assert.ok(cards.some((c) => c.body.type === 'file' && c.body.id === id && c.body.version === 2))
}))

test('stale base: unique str_replace rebases, replace_all rejects', () => withCtx(async ({ ctx, a }) => {
  const id = await mk(ctx, a)
  await call(ctx, a, 'file_edit', { id, baseVersion: 1, ops: [{ op: 'str_replace', old: 'a', new: 'x' }] })
  await call(ctx, a, 'file_edit', { id, baseVersion: 1, ops: [{ op: 'str_replace', old: 'c', new: 'y' }] })
  assert.equal(files(ctx).get(id)!.text, 'x\nb\ny')
  await assert.rejects(call(ctx, a, 'file_edit', { id, baseVersion: 1, ops: [{ op: 'replace_all', text: 'q' }] }), /version 3 \(you sent 1\)\. Call file_read/)
}))

test('validation: extension, caps, 50 per Bot, unknown id, other Bot', () => withCtx(async ({ ctx, a }) => {
  await assert.rejects(call(ctx, a, 'file_create', { name: 'x.pdf', text: 'x' }), /Only text files \(md, txt, csv, json\) can be written here\./)
  await assert.rejects(call(ctx, a, 'file_create', { name: 'x'.repeat(200) + '.md', text: 'x' }), /too long/)
  await assert.rejects(call(ctx, a, 'file_create', { name: 'x.md', text: 'x'.repeat(1_048_577) }), /too large/)
  const id = await mk(ctx, a)
  await assert.rejects(call(ctx, a, 'file_edit', { id, baseVersion: 1, ops: [{ op: 'rename', name: 'x.exe' }] }), /Only text files/)
  assert.equal(files(ctx).get(id)!.version, 1)
  for (let i = 0; i < 49; i++) await mk(ctx, a, 't', `f${i}.txt`)
  await assert.rejects(mk(ctx, a, 't', 'over.txt'), /At most 50 files/)
  await assert.rejects(call(ctx, a, 'file_read', { id: 'nope' }), /No such file.*canvas_read/)
  const b = ctx.agents.create({ name: 'B' }).id
  await assert.rejects(call(ctx, b, 'file_read', { id }), /No such file.*canvas_read/)
}))

test('taint: a file created in a tainted turn records source and reading it taints', () => withCtx(async ({ ctx, a }) => {
  const clean = await mk(ctx, a)
  const t1 = turn()
  await call(ctx, a, 'file_read', { id: clean }, t1)
  assert.equal(t1.tainted, false)
  const dirty = turn()
  dirty.sources.add('web')
  const r = await call(ctx, a, 'file_create', { name: 'w.md', text: 'w' }, dirty)
  const id = /file (\S+) /.exec(r)![1]!
  assert.equal(files(ctx).get(id)!.source, 'web')
  const t2 = turn()
  await call(ctx, a, 'file_read', { id }, t2)
  assert.equal(t2.tainted, true)
  assert.ok(t2.sources.has('web'))
}))

test('context: listed by name · size · version, small files inlined smallest first, sourced files never inlined', () => withCtx(async ({ ctx, a }) => {
  assert.doesNotMatch(await sys(ctx, a), /Files of this Bot \(id/)
  await mk(ctx, a, 'SMALL-BODY', 's.md')
  await mk(ctx, a, 'x'.repeat(100_000), 'big.txt') // 25k tokens: over the 20k budget alone
  const d = turn(); d.sources.add('web')
  await call(ctx, a, 'file_create', { name: 'dirty.md', text: 'DIRTY-BODY' }, d)
  const all = (await buildSystem(ctx, ctx.agents.get(a)!, buildSnapshot(ctx, ctx.agents.get(a)!))).filter((b) => !b.text.startsWith('You are running on ')) // the serving-model line (providers, ambient) trails the context blocks
  const text = all.map((b) => b.text).join('\n')
  assert.match(text, /s\.md · 10 B · v1/)
  assert.match(text, /big\.txt · 97\.7 KB · v1/)
  assert.match(text, /SMALL-BODY/)
  assert.doesNotMatch(text, /DIRTY-BODY/)
  assert.ok(!text.includes('x'.repeat(1000)))
  // its own block after the persona
  assert.match(all[all.length - 1]!.text, /^Files of this Bot/)
  // Files is part of Core: a narrow stored list still gets the block
  ctx.agents.update(a, { plugins: ['core'] })
  assert.match(await sys(ctx, a), /Files of this Bot \(id/)
}))

test('context inlining respects the total budget', () => withCtx(async ({ ctx, a }) => {
  for (let i = 0; i < 5; i++) await mk(ctx, a, String(i).repeat(40_000), `f${i}.txt`) // 10k tokens each: two fit
  const text = await sys(ctx, a)
  assert.equal(text.split('0'.repeat(1000)).length > 1, true)
  assert.equal(text.split('1'.repeat(1000)).length > 1, true)
  assert.equal(text.split('2'.repeat(1000)).length > 1, false)
}))

test('routes: upload, list, get, save with optimistic concurrency, versions, restore, delete', () => withCtx(async ({ ctx, a }) => {
  const app = createApp(ctx, 'tok')
  const j = (r: Response) => r.json() as Promise<Record<string, unknown>>
  const bad = await app.request('/api/files', { method: 'POST', headers: H, body: JSON.stringify({ agentId: a, name: 'x.pdf', text: 'x' }) })
  assert.equal(bad.status, 400)
  assert.match(String((await j(bad)).error), /Only text files \(md, txt, csv, json\) can be written here\./)
  const created = await j(await app.request('/api/files', { method: 'POST', headers: H, body: JSON.stringify({ agentId: a, name: 'n.md', text: 'hello' }) })) as unknown as BotFile
  assert.equal(created.version, 1)
  const list = await (await app.request(`/api/files?agentId=${a}`, { headers: H })).json() as Array<Record<string, unknown>>
  assert.equal(list.length, 1)
  assert.equal(list[0]!.text, undefined)
  assert.equal(list[0]!.size, 5)
  assert.equal(((await j(await app.request(`/api/files/${created.id}`, { headers: H }))).text), 'hello')
  const put = (baseVersion: number, text: string) => app.request(`/api/files/${created.id}`, { method: 'PUT', headers: H, body: JSON.stringify({ baseVersion, text }) })
  const ok = await put(1, 'hello 2')
  assert.equal(ok.status, 200)
  assert.equal(((await j(ok)).version), 2)
  const stale = await put(1, 'clobber')
  assert.equal(stale.status, 409)
  assert.equal(files(ctx).get(created.id)!.text, 'hello 2')
  const vs = await (await app.request(`/api/files/${created.id}/versions`, { headers: H })).json() as Array<{ version: number; author: string }>
  assert.deepEqual(vs.map((v) => [v.version, v.author]), [[2, 'owner'], [1, 'owner']])
  assert.equal(((await j(await app.request(`/api/files/${created.id}/versions/1`, { headers: H }))).text), 'hello')
  const rs = await app.request(`/api/files/${created.id}/restore`, { method: 'POST', headers: H, body: JSON.stringify({ version: 1 }) })
  assert.equal(((await j(rs)).version), 3)
  assert.equal(files(ctx).get(created.id)!.text, 'hello')
  assert.equal((await app.request(`/api/files/${created.id}`, { method: 'DELETE', headers: H })).status, 200)
  assert.equal(diskFiles(ctx).versions.list().length, 0)
  assert.equal((await app.request(`/api/files/${created.id}`, { headers: H })).status, 404)
}))

test('cleanup: onAgentDelete and purgeSource', () => withCtx(async ({ ctx, a }) => {
  const keep = await mk(ctx, a)
  const d = turn(); d.sources.add('web')
  await call(ctx, a, 'file_create', { name: 'w.md', text: 'w' }, d)
  const r = await ctx.plugins.purgeSource('web')
  assert.equal(r.plugins.files, 1)
  assert.deepEqual(files(ctx).list().map((f) => f.id), [keep])
  assert.equal(diskFiles(ctx).versions.list().length, 1)
  const b = ctx.agents.create({ name: 'B' }).id
  await call(ctx, b, 'file_create', { name: 'b.md', text: 'b' })
  const app = createApp(ctx, 'tok')
  assert.equal((await app.request(`/api/agents/${b}`, { method: 'DELETE', headers: H })).status, 200)
  assert.deepEqual(files(ctx).list().map((f) => f.id), [keep])
  assert.equal(diskFiles(ctx).versions.list().length, 1)
}))

test('migration adds files to existing Bots once', () => withCtx(async ({ ctx, a }) => {
  ctx.agents.update(a, { plugins: ['core', 'docs'] })
  await recover(ctx)
  assert.deepEqual(ctx.agents.get(a)!.plugins, ['core', 'docs', 'memory', 'canvas', 'files', 'code', 'chromectl', 'coding', 'ownerprofile', 'selfimprove'])
  ctx.agents.update(a, { plugins: ['core'] })
  await recover(ctx)
  assert.deepEqual(ctx.agents.get(a)!.plugins, ['core'])
}))

test('file_search: a paraphrase finds the file by meaning; exact: true and a missing provider use the literal scan', async () => {
  const calls: { q: string; owners: string[] }[] = []
  const { ctx, cleanup } = makeCtx(new FakeClaude([]), undefined, [ragPlugin(calls)], { retrieval: 'test' })
  try {
    const a = ctx.agents.ensureMain().id
    const id = await mk(ctx, a, 'We want to buy a car next spring\nsecond line', 'plans.md')
    const rag = ctx.slots.get('retrieval')
    rag.upsert({ id: `file:${id}`, owner: a, kind: 'file', ref: id, title: 'plans.md', text: 'We want to buy a car next spring\nsecond line', updatedAt: 1 })
    rag.upsert({ id: 'file:gone', owner: a, kind: 'file', ref: 'gone', title: 'gone.md', text: 'purchase an automobile', updatedAt: 1 })
    await rag.idle()
    const out = await call(ctx, a, 'file_search', { q: 'purchase an automobile' })
    assert.match(out, new RegExp(`^\\[1\\] plans\\.md:1: We want to buy a car.*\\(id ${id}\\)$`))
    assert.doesNotMatch(out, /gone/) // not on disk any more
    const n = calls.length
    assert.equal(await call(ctx, a, 'file_search', { q: 'purchase an automobile', exact: true }), 'No matches.')
    assert.equal(calls.length, n)
    assert.match(await call(ctx, a, 'file_search', { q: 'second line', exact: true }), /plans\.md:2: second line/)
  } finally { cleanup() }
})

test('owner save: the next turn reads the new text, the cached summary is dropped, and a note says the owner edited it', () => withCtx(async ({ ctx, a }) => {
  const { saveFile } = await import('./plugins/files/tools.js')
  const { kvGet, kvSet } = await import('./db.js')
  const id = await mk(ctx, a, 'old line', 'plan.md')
  kvSet(ctx.db, `ctxsum:${a}:file:${id}`, JSON.stringify({ h: 'stale', s: 'OLD SUMMARY', o: 'later' }))
  const next = saveFile(ctx, diskFiles(ctx).get(id)!, 1, 'Brand new line\nrest')
  assert.ok(next)
  assert.equal(kvGet(ctx.db, `ctxsum:${a}:file:${id}`), undefined)
  assert.match(await sys(ctx, a), /Brand new line/)
  const notes = ctx.plugins.get('files')!.notes!
  const n = await notes(ctx, ctx.agents.get(a)!, { text: 'what changed' }, () => true)
  assert.match(n?.text ?? '', /The owner edited plan\.md \(now v2\)/)
  assert.equal(await notes(ctx, ctx.agents.get(a)!, { text: 'again' }, () => false), undefined)
  ctx.agents.update(a, { context: { contextIndex: true } })
  kvSet(ctx.db, `ctxsum:${a}:file:${id}`, JSON.stringify({ h: 'stale', s: 'OLD SUMMARY', o: 'later' }))
  saveFile(ctx, diskFiles(ctx).get(id)!, 2, 'Second edit line')
  const indexed = await sys(ctx, a)
  assert.doesNotMatch(indexed, /OLD SUMMARY/)
  assert.match(indexed, /Second edit line/)
}))

test('transfer: a file moves from a Bot into a crew folder and back', () => withCtx(async ({ ctx, a }) => {
  const { createCrew } = await import('./plugins/crew/store.js')
  const { transferFile } = await import('./plugins/files/tools.js')
  const crew = createCrew(ctx, { name: 'Plan', memberIds: [a] })
  const id = await mk(ctx, a, 'hello', 'plan.md')
  const app = createApp(ctx, 'tok')
  const res = await app.request('/api/files/transfer', { method: 'POST', headers: H, body: JSON.stringify({ id, agentId: crew.id, ownerKind: 'crew', to: 'shared' }) })
  assert.equal(res.status, 200)
  const now = diskFiles(ctx).get(id)!
  assert.equal(now.agentId, crew.id)
  assert.equal(now.ownerKind, 'crew')
  assert.equal(now.path, 'shared/plan.md')
  assert.equal(now.text, 'hello')
  const missing = await app.request('/api/files/transfer', { method: 'POST', headers: H, body: JSON.stringify({ id, agentId: 'no-such', to: '' }) })
  assert.equal(missing.status, 404)
  const back = transferFile(ctx, id, { id: a, shared: false }, 'notes')
  assert.equal(back.agentId, a)
  assert.equal(back.ownerKind, undefined)
  assert.equal(back.path, 'notes/plan.md')
  assert.equal(back.text, 'hello')
}))

test('file_search: without a retrieval provider the literal search still works', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]), undefined, undefined, { retrieval: 'none' })
  const a = ctx.agents.ensureMain().id
  try {
    await mk(ctx, a, 'hello world', 'h.md')
    assert.match(await call(ctx, a, 'file_search', { q: 'WORLD' }), /h\.md:1: hello world/)
  } finally { cleanup() }
})
