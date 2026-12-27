import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Canvas, CanvasVersion } from '@boathouse/protocol'
import { createApp } from './http.js'
import { embedImages, plain } from './plugins/canvas/htmlrender.js'
import { compileCanvas } from './plugins/canvas/compile.js'
import { applyOps, CANVAS_GUIDE, canvasTools, MAX_HTML, MAX_RENDER, restoreVersion, writeVersion } from './plugins/canvas/tools.js'
import { createFile } from './plugins/files/tools.js'
import { recover, type Ctx } from './ctx.js'
import { buildSnapshot, buildSystem } from './snapshot.js'
import { FakeClaude, makeCtx } from './testutil.js'
import { putBlob } from './uploads/blobs.js'

function withCtx(fn: (x: { ctx: Ctx; a: string }) => Promise<void> | void): Promise<void> | void {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const done = () => (ctx.scheduler.stop(), cleanup())
  const r = fn({ ctx, a: ctx.agents.ensureMain().id })
  return r instanceof Promise ? r.finally(done) : done()
}
const call = (ctx: Ctx, a: string, name: string, input: Record<string, unknown>, turn = { quiet: false, tainted: false, sources: new Set<string>(), source: 'user' as const }) =>
  ctx.plugins.get('canvas')!.tools.find((t) => t.name === name)!.run(input, { ctx, t: { agent: ctx.agents.get(a)!, tAgentId: a, tSessionId: 's' }, turn } as never)
/** A legacy html canvas (canvas_create now only makes tsx). */
const mk = async (ctx: Ctx, a: string, html = '<p>a</p><p>b</p>') => {
  const now = Date.now()
  return writeVersion(ctx, { id: `c${now}${Math.random().toString(36).slice(2, 8)}`, agentId: a, title: 'T', version: 0, html, createdAt: now, updatedAt: now }, 'agent').id
}
const TSX = `import { Section } from 'boathouse/canvas'\nexport default function Canvas() { return <Section id="s" title="Hi">x</Section> }`
const mkTsx = async (ctx: Ctx, a: string, tsx = TSX) => /canvas (\S+) /.exec(await call(ctx, a, 'canvas_create', { title: 'T', tsx }))![1]!

test('create, read, edit, versions', () => withCtx(async ({ ctx, a }) => {
  const id = await mk(ctx, a)
  assert.equal(await call(ctx, a, 'canvas_read', { id }), 'version 1\n<p>a</p><p>b</p>')
  await call(ctx, a, 'canvas_edit', { id, baseVersion: 1, ops: [{ op: 'str_replace', old: '<p>a</p>', new: '<p>z</p>' }, { op: 'set_title', title: 'U' }] })
  assert.equal(await call(ctx, a, 'canvas_read', { id }), 'version 2\n<p>z</p><p>b</p>')
  assert.equal(ctx.store<CanvasVersion>('canvas_versions').list(id).length, 2)
  assert.equal(ctx.store<Canvas>('canvases').get(id)!.title, 'U')
  assert.match(await call(ctx, a, 'canvas_list', {}), new RegExp(`^${id} · U · v2 · \\d{4}-`))
}))

test('create adds an artifact entry', () => withCtx(async ({ ctx, a }) => {
  const id = await mkTsx(ctx, a)
  const e = JSON.stringify(ctx.db.prepare("SELECT data FROM entries WHERE kind='artifact'").all())
  assert.ok(e.includes(id))
}))

test('str_replace with 0 or 2 matches throws and leaves the canvas unchanged', () => withCtx(async ({ ctx, a }) => {
  const id = await mk(ctx, a, '<i>x</i><i>x</i>')
  const bad = (old: string) => call(ctx, a, 'canvas_edit', { id, baseVersion: 1, ops: [{ op: 'set_title', title: 'N' }, { op: 'str_replace', old, new: 'y' }] })
  await assert.rejects(bad('nope'), /not found/)
  await assert.rejects(bad('x'), /2 times/)
  assert.equal(ctx.store<Canvas>('canvases').get(id)!.version, 1)
  assert.equal(ctx.store<Canvas>('canvases').get(id)!.title, 'T')
}))

test('replace_all {tsx} converts a legacy html canvas to tsx and compile-checks it', () => withCtx(async ({ ctx, a }) => {
  const id = await mk(ctx, a)
  assert.equal(ctx.store<Canvas>('canvases').get(id)!.format, undefined)
  await assert.rejects(call(ctx, a, 'canvas_edit', { id, baseVersion: 1, ops: [{ op: 'replace_all', tsx: BAD }] }), /Compile error/)
  await call(ctx, a, 'canvas_edit', { id, baseVersion: 1, ops: [{ op: 'replace_all', tsx: TSX }] })
  assert.equal(ctx.store<Canvas>('canvases').get(id)!.format, 'tsx')
}))

test('stale baseVersion: unique str_replace rebases, replace_all rejects with the current version', () => withCtx(async ({ ctx, a }) => {
  const id = await mk(ctx, a)
  await call(ctx, a, 'canvas_edit', { id, baseVersion: 1, ops: [{ op: 'str_replace', old: '<p>a</p>', new: '<p>z</p>' }] })
  await call(ctx, a, 'canvas_edit', { id, baseVersion: 1, ops: [{ op: 'str_replace', old: '<p>b</p>', new: '<p>y</p>' }] })
  assert.equal(ctx.store<Canvas>('canvases').get(id)!.html, '<p>z</p><p>y</p>')
  await assert.rejects(call(ctx, a, 'canvas_edit', { id, baseVersion: 1, ops: [{ op: 'replace_all', html: 'x' }] }), /version 3 \(you sent 1\)\. Call canvas_read/)
  // rebase failure and stale replace_all never echo html
  await assert.rejects(call(ctx, a, 'canvas_edit', { id, baseVersion: 1, ops: [{ op: 'str_replace', old: 'gone', new: 'x' }] }), (e: Error) => /Call canvas_read/.test(e.message) && !e.message.includes('<p>'))
}))

test('validation: ops shape, baseVersion, title cap (atomic)', () => withCtx(async ({ ctx, a }) => {
  const id = await mk(ctx, a)
  const ed = (baseVersion: unknown, ops: unknown) => call(ctx, a, 'canvas_edit', { id, baseVersion, ops })
  await assert.rejects(ed(1, 'x'), /non-empty array/)
  await assert.rejects(ed(1, [null]), /Op 1: must be an object/)
  await assert.rejects(ed(1, ['str']), /Op 1: must be an object/)
  await assert.rejects(ed(1, [{ op: 'nope' }]), /unknown op/)
  for (const b of [0, -1, 1.5, '1', undefined]) await assert.rejects(ed(b, [{ op: 'set_title', title: 'x' }]), /positive integer/)
  const long = 'x'.repeat(201)
  await assert.rejects(ed(1, [{ op: 'set_title', title: long }]), /too long/)
  await assert.rejects(call(ctx, a, 'canvas_create', { title: long, tsx: TSX }), /too long/)
  assert.equal(ctx.store<Canvas>('canvases').get(id)!.version, 1)
  assert.equal(ctx.store<Canvas>('canvases').get(id)!.title, 'T')
}))

test('writeVersion is transactional: a failing version put rolls back the canvas row', () => withCtx(async ({ ctx, a }) => {
  const id = await mk(ctx, a)
  ctx.store<CanvasVersion>('canvas_versions').put = () => { throw new Error('boom') }
  await assert.rejects(call(ctx, a, 'canvas_edit', { id, baseVersion: 1, ops: [{ op: 'set_title', title: 'N' }] }), /boom/)
  assert.equal(ctx.store<Canvas>('canvases').get(id)!.version, 1)
}))

test('caps and unknown id', () => withCtx(async ({ ctx, a }) => {
  await assert.rejects(call(ctx, a, 'canvas_create', { title: 'T', tsx: 'x'.repeat(MAX_HTML + 1) }), /too large/)
  const id = await mk(ctx, a)
  const ops = Array.from({ length: 51 }, () => ({ op: 'set_title', title: 'q' }))
  await assert.rejects(call(ctx, a, 'canvas_edit', { id, baseVersion: 1, ops }), /50/)
  await assert.rejects(call(ctx, a, 'canvas_read', { id: 'nope' }), /No such canvas/)
  assert.throws(() => applyOps('a', 't', [{ op: 'replace_all', html: 'x'.repeat(MAX_RENDER + 1) }]), /too large/) // a page may hold inline pictures, so only a TSX body stays at MAX_HTML (checked in canvas_create and canvas_edit)
}))

test('history keeps 50 versions; restore makes a new version', () => withCtx(async ({ ctx, a }) => {
  const id = await mk(ctx, a, 'v1')
  for (let v = 1; v < 55; v++) await call(ctx, a, 'canvas_edit', { id, baseVersion: v, ops: [{ op: 'replace_all', html: `v${v + 1}` }] })
  const vs = ctx.store<CanvasVersion>('canvas_versions').list(id)
  assert.equal(vs.length, 50)
  assert.equal(vs[0]!.version, 6)
  const r = restoreVersion(ctx, id, 10)
  assert.equal(r.version, 56)
  assert.equal(r.html, 'v10')
  assert.throws(() => restoreVersion(ctx, id, 1), /No such version/)
}))

test('taint: reading a canvas with a source taints the turn', () => withCtx(async ({ ctx, a }) => {
  const clean = await mk(ctx, a)
  const turn = () => ({ quiet: false, tainted: false, sources: new Set<string>(), source: 'user' as const })
  const t1 = turn()
  await call(ctx, a, 'canvas_read', { id: clean }, t1)
  assert.equal(t1.tainted, false)
  const dirty = turn()
  dirty.sources.add('web')
  const id = (await call(ctx, a, 'canvas_create', { title: 'W', tsx: TSX }, dirty), ctx.store<Canvas>('canvases').list(a).find((c) => c.title === 'W')!.id)
  assert.equal(ctx.store<Canvas>('canvases').get(id)!.source, 'web')
  const t2 = turn()
  await call(ctx, a, 'canvas_read', { id }, t2)
  assert.equal(t2.tainted, true)
  assert.ok(t2.sources.has('web'))
}))

test('purgeSource deletes tagged canvases and their versions', () => withCtx(async ({ ctx, a }) => {
  const keep = await mk(ctx, a)
  const turn = { quiet: false, tainted: false, sources: new Set(['web']), source: 'user' as const }
  await call(ctx, a, 'canvas_create', { title: 'W', tsx: TSX }, turn)
  const r = await ctx.plugins.purgeSource('web')
  assert.equal(r.plugins.canvas, 1)
  assert.deepEqual(ctx.store<Canvas>('canvases').list().map((c) => c.id), [keep])
  assert.equal(ctx.store<CanvasVersion>('canvas_versions').list().length, 1)
}))

test('prompt carries the canvas guide for every Bot (part of Core), even with a narrow stored list', () => withCtx(async ({ ctx, a }) => {
  const text = async (agent = ctx.agents.get(a)!) => (await buildSystem(ctx, agent, buildSnapshot(ctx, agent))).map((b) => b.text).join('\n')
  assert.ok((await text()).includes(CANVAS_GUIDE))
  ctx.agents.update(a, { plugins: ['core'] })
  assert.ok((await text()).includes(CANVAS_GUIDE))
}))

test('migration adds canvas to Bots with docs once', () => withCtx(async ({ ctx, a }) => {
  ctx.agents.update(a, { plugins: ['core', 'docs'] })
  await recover(ctx)
  assert.deepEqual(ctx.agents.get(a)!.plugins!.filter((p) => !ctx.plugins.everyBotIds().includes(p)), ['core', 'docs', 'memory', 'canvas', 'files', 'ownerprofile', 'selfimprove', 'python', 'botcomputer']) // connections are added besides
  ctx.agents.update(a, { plugins: ['core', 'docs'] })
  await recover(ctx)
  assert.deepEqual(ctx.agents.get(a)!.plugins, ['core', 'docs']) // flag set: not re-added
}))

const api = (ctx: Ctx) => {
  const app = createApp(ctx, 'tok'.repeat(20))
  const h = { Authorization: `Bearer ${'tok'.repeat(20)}` }
  return (path: string, init: RequestInit = {}) => app.request(path, { ...init, headers: { ...h, 'Content-Type': 'application/json' } })
}

test('http: list omits html, get/404, versions newest first, restore, delete', () =>
  withCtx(async ({ ctx, a }) => {
    const f = api(ctx)
    const id = await mk(ctx, a)
    await call(ctx, a, 'canvas_edit', { id, baseVersion: 1, ops: [{ op: 'set_title', title: 'T2' }] })
    const l = (await (await f(`/api/canvases?agentId=${a}`)).json()) as Record<string, unknown>[]
    assert.equal(l.length, 1)
    assert.equal(l[0]!.title, 'T2')
    assert.ok(!('html' in l[0]!))
    assert.equal(((await (await f(`/api/canvases/${id}`)).json()) as { html: string }).html, '<p>a</p><p>b</p>')
    const nope = await f('/api/canvases/nope')
    assert.equal(nope.status, 404)
    assert.deepEqual(await nope.json(), { error: 'No such canvas' })
    const vs = (await (await f(`/api/canvases/${id}/versions`)).json()) as { version: number; author: string; title: string }[]
    assert.deepEqual(vs.map((v) => v.version), [2, 1])
    assert.ok(!('html' in vs[0]!))
    assert.deepEqual(await (await f(`/api/canvases/${id}/versions/1`)).json(), { version: 1, html: '<p>a</p><p>b</p>', title: 'T', format: 'html' })
    assert.equal((await f(`/api/canvases/${id}/versions/9`)).status, 404)
    const r = await f(`/api/canvases/${id}/restore`, { method: 'POST', body: JSON.stringify({ version: 1 }) })
    const rc = (await r.json()) as { version: number; title: string }
    assert.deepEqual([rc.version, rc.title], [3, 'T'])
    assert.equal((await f(`/api/canvases/${id}/restore`, { method: 'POST', body: JSON.stringify({ version: 9 }) })).status, 404)
    const seen: unknown[] = []
    ctx.hub.subscribe((ch, p) => ch === 'canvas' && seen.push(p))
    assert.equal((await f(`/api/canvases/${id}`, { method: 'DELETE' })).status, 200)
    assert.deepEqual(seen, [{ type: 'deleted', id }])
    assert.equal(ctx.store<CanvasVersion>('canvas_versions').list(id).length, 3) // in the Trash: history kept for a restore
    assert.equal((await f(`/api/canvases/${id}`, { method: 'DELETE' })).status, 404)
  }))

test('http: deleting a Bot removes its canvases and versions', () =>
  withCtx(async ({ ctx }) => {
    const f = api(ctx)
    const bot = ctx.agents.create({ name: 'B', emoji: 'b', kind: 'bot', plugins: ['canvas'] } as never)
    const id = await mk(ctx, bot.id)
    assert.equal((await f(`/api/agents/${bot.id}`, { method: 'DELETE' })).status, 200)
    assert.equal(ctx.store<Canvas>('canvases').get(id), undefined)
    assert.equal(ctx.store<CanvasVersion>('canvas_versions').list(id).length, 0)
  }))

const BAD = 'export default function Canvas() { return <div> }'
test('compileCanvas: ok, syntax error with position, disallowed imports', () => {
  assert.match(compileCanvas(TSX).js, /require\(['"]boathouse\/canvas['"]\)/)
  assert.throws(() => compileCanvas(BAD), /Compile error: .*\(\d+:\d+\)/)
  assert.throws(() => compileCanvas("import x from 'lodash'\nexport default () => x"), /cannot import "lodash"/)
  assert.throws(() => compileCanvas("export default () => { import('https://x.y/z.js') }"), /cannot import/)
  compileCanvas("import { useState } from 'react'\nexport default () => null")
  assert.throws(() => compileCanvas("import { z } from 'zod'\nexport default () => null"), /cannot import "zod"/)
  assert.throws(() => compileCanvas("import 'foo'\nexport default () => null"), /cannot import "foo"/)
  compileCanvas("import type { X } from 'foo'\nexport default () => null")
})

test('canvas_create tsx writes format tsx; bad tsx writes nothing; edit recompiles', () => withCtx(async ({ ctx, a }) => {
  await assert.rejects(call(ctx, a, 'canvas_create', { title: 'B', tsx: BAD }), /Compile error/)
  assert.equal(ctx.store<Canvas>('canvases').list().length, 0)
  const id = await mkTsx(ctx, a)
  assert.equal(ctx.store<Canvas>('canvases').get(id)!.format, 'tsx')
  assert.equal(ctx.store<CanvasVersion>('canvas_versions').get(`${id}:1`)!.format, 'tsx')
  await assert.rejects(call(ctx, a, 'canvas_edit', { id, baseVersion: 1, ops: [{ op: 'str_replace', old: '>x<', new: '><b' }] }), /Compile error/)
  assert.equal(ctx.store<Canvas>('canvases').get(id)!.version, 1)
  await call(ctx, a, 'canvas_edit', { id, baseVersion: 1, ops: [{ op: 'replace_all', tsx: 'export default () => null' }] })
  assert.equal(ctx.store<Canvas>('canvases').get(id)!.html, 'export default () => null')
  assert.equal(restoreVersion(ctx, id, 1).format, 'tsx')
}))

test('http: version route returns format and compiled js; legacy html has none', () => withCtx(async ({ ctx, a }) => {
  const f = api(ctx)
  const t = await mkTsx(ctx, a), h = await mk(ctx, a)
  const v = (await (await f(`/api/canvases/${t}/versions/1`)).json()) as { format: string; js: string }
  assert.equal(v.format, 'tsx')
  assert.match(v.js, /exports\.default/)
  assert.deepEqual(await (await f(`/api/canvases/${h}/versions/1`)).json(), { version: 1, html: '<p>a</p><p>b</p>', title: 'T', format: 'html' })
}))

test('http: canvas state roundtrip, size cap, kept in Trash, cleared on purge', () => withCtx(async ({ ctx, a }) => {
  const f = api(ctx)
  const id = await mkTsx(ctx, a)
  assert.deepEqual(await (await f(`/api/canvases/${id}/state`)).json(), { state: {} })
  assert.equal((await f(`/api/canvases/${id}/state`, { method: 'PUT', body: JSON.stringify({ state: { k: [1, 2] } }) })).status, 200)
  assert.deepEqual(await (await f(`/api/canvases/${id}/state`)).json(), { state: { k: [1, 2] } })
  assert.equal((await f(`/api/canvases/${id}/state`, { method: 'PUT', body: JSON.stringify({ state: { k: 'x'.repeat(70_000) } }) })).status, 413)
  assert.equal((await f(`/api/canvases/${id}/state`, { method: 'PUT', body: JSON.stringify({ state: 'no' }) })).status, 400)
  assert.equal((await f('/api/canvases/nope/state')).status, 404)
  await f(`/api/canvases/${id}`, { method: 'DELETE' })
  assert.deepEqual(ctx.store<{ state: unknown }>('canvas_state').get(id)?.state, { k: [1, 2] })
  await f(`/api/files/trash?agentId=${a}&tid=${id}`, { method: 'DELETE' })
  assert.equal(ctx.store('canvas_state').get(id), undefined)
}))

test('html_render publishes an html canvas, embeds local pictures and hides them from reads', () => withCtx(async ({ ctx, a }) => {
  const out = await call(ctx, a, 'html_render', { title: 'P', html: '<p>hi</p>' })
  const id = /page (\S+) /.exec(out)![1]!
  assert.equal(ctx.store<Canvas>('canvases').get(id)!.format, 'html')
  const png = Buffer.alloc(300, 7)
  const r = embedImages('<img src="a/b.png"><div style="background:url(x.png)"></div><img src="https://e.com/y.png"><img src="gone.png">', (p) => (p === 'a/b.png' || p === 'x.png' ? { mime: 'image/png', bytes: png } : undefined))
  assert.equal(r.embedded, 2)
  assert.deepEqual(r.missing, ['gone.png'])
  assert.match(r.html, /src="data:image\/png;base64,/)
  assert.match(r.html, /url\(data:image\/png;base64,/)
  assert.ok(r.html.includes('https://e.com/y.png'))
  assert.equal(plain(r.html).includes(png.toString('base64')), false)
  const large = `data:image/png;base64,${'A'.repeat(9 * 1_048_576)}` // a picture of several MB: one regex match over it overflows the stack
  assert.equal(plain(`<img src="${large}"><p>a</p><img src="${large}"><img src="data:image/gif;base64,AAAA">`), '<img src="data:image/png;base64,..."><p>a</p><img src="data:image/png;base64,..."><img src="data:image/gif;base64,AAAA">')
  await assert.rejects(call(ctx, a, 'canvas_create', { title: 'T', tsx: 'x'.repeat(MAX_HTML + 1) }), /too large/)
}))

test('embedImages stops where the page would pass its limit, however often one picture is named', () => {
  const r = embedImages('<img src="a.png"><img src="a.png"><img src="a.png">', () => ({ mime: 'image/png', bytes: Buffer.alloc(3000) }), 9000)
  assert.deepEqual([r.embedded, r.missing], [2, ['a.png']])
  assert.ok(r.html.length <= 9000)
})

test('html_render embeds one 12 MiB picture, and tells the Bot only the limit it has: the whole page', () => withCtx(async ({ ctx, a }) => {
  const photo = Buffer.alloc(12 * 1_048_576, 7)
  createFile(ctx, a, 'images/photo.png', '', 'owner', undefined, undefined, { kind: 'image', blobId: putBlob(ctx.cfg.dataRoot, photo), size: photo.length, mediaType: 'image/png' })
  const out = await call(ctx, a, 'html_render', { title: 'P', html: '<img src="images/photo.png">' })
  assert.match(out, /, 1 picture embedded\./)
  assert.ok(ctx.store<Canvas>('canvases').get(/page (\S+) /.exec(out)![1]!)!.html.includes(photo.toString('base64')))
  const sizes = canvasTools.find((t) => t.name === 'html_render')!.description.match(/\d+ Mi?B[^,;.)]*/g)
  assert.deepEqual(sizes, [`${MAX_RENDER / 1_048_576} MiB page`])
}))

test('embedImages reads every way markup names a picture, and leaves what is not a name alone', () => {
  const D = 'data:image/png;base64,cGlj'
  const run = (html: string) => { const r = embedImages(html, (p) => (/^(a|b|it's|a \(1\))\.png$/.test(p) ? { mime: 'image/png', bytes: Buffer.from('pic') } : undefined)); return [r.html, r.embedded, r.missing] }
  for (const [html, out, n] of [
    ['<img src=a.png>', `<img src=${D}>`, 1],
    ['<IMG alt="x > y" SRC=a.png width=9>', `<IMG alt="x > y" SRC=${D} width=9>`, 1],
    [`<img src="it's.png">`, `<img src="${D}">`, 1],
    ['<img srcset="a.png 1x,b.png 2x" src="a.png">', `<img srcset="${D} 1x,${D} 2x" src="${D}">`, 3],
    ["<source srcset='a.png, b.png 640w'>", `<source srcset='${D}, ${D} 640w'>`, 2],
    ['<svg><image x="1" href="a.png"/><image xlink:href=\'b.png\'/><feImage href="a.png"/></svg>', `<svg><image x="1" href="${D}"/><image xlink:href='${D}'/><feImage href="${D}"/></svg>`, 3],
    ['<video poster="a.png"></video>', `<video poster="${D}"></video>`, 1],
    ['<img style="background:url(a.png)" data-src="b.png">', `<img style="background:url(${D})" data-src="${D}">`, 2],
    ['<style>p{background:url( "a (1).png" )}i{background:url( b.png )}</style>', `<style>p{background:url( "${D}" )}i{background:url(${D})}</style>`, 2],
    ['<script>pic.src = "a.png"</script>', `<script>pic.src = "${D}"</script>`, 1],
  ] as const) assert.deepEqual(run(html), [out, n, []], html)
  for (const html of ['<a href="a.png">open</a>', '<image href="#a"/>', '<img alt="the src=a.png one">', `<img srcset="${D} 2x" src=https://e.com/a.png>`, '<img src="">', `<script>x.innerHTML = '<img src="' + name + '">'</script>`]) assert.deepEqual(run(html), [html, 0, []], html)
  const gone = '<img src=1.png><img srcset="2.png 2x, 3.png"><image href="4.png"/><video poster=5.png></video>'
  assert.deepEqual(run(gone), [gone, 0, ['1.png', '2.png', '3.png', '4.png', '5.png']], 'each one is listed')
})

test('embedImages takes a hostile page in one go: text that only starts to name a picture, over and over', () => {
  for (const part of ['url(', 'url("', "url('", 'url( ', 'src="', 'src= ', '<img ', '<img "', `<img "'`, '<img a="', '<img src=a ', '<img srcset="1 ']) for (const [open, close] of [['', ''], ['<img ', '>']]) {
    const html = open + part.repeat(Math.floor(200_000 / part.length)) + close, from = process.cpuUsage()
    embedImages(html, () => undefined)
    const { user, system } = process.cpuUsage(from)
    assert.ok(user + system < 1_000_000, `${open}${part} took ${Math.round((user + system) / 1000)} ms`) // about 20 ms, unless the time grows with the square of the length
  }
})
