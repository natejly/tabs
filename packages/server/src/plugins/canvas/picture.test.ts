import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { drawPicture, setPictureRenderer } from './picture.js'
import { findBrowser } from '../boathouse-browser/binary.js'
import { canvases, writeVersion } from './tools.js'

const PNG = Buffer.from('89504e470d0a1a0a', 'hex')

test('canvas picture: PNG of the asked version through the renderer, cached; 404 without one, for a missing version or kit', async () => {
  const m = makeCtx(new FakeClaude([]))
  const kit = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'kit-')), 'kit.js')
  fs.writeFileSync(kit, '/*kit*/')
  const was = process.env.BOATHOUSE_CANVAS_KIT
  const pages: { html: string; width: number; dark: boolean }[] = []
  try {
    const { ctx } = m
    const app = createApp(ctx, 'tok')
    const get = (p: string) => app.request(p, { headers: { Authorization: 'Bearer tok' } })
    const tsx = "export default function Canvas() { return <p>first</p> }"
    const cv = canvases(ctx).put({ id: 'p1', agentId: ctx.agents.ensureMain().id, title: 'T', version: 1, format: 'tsx', html: tsx, createdAt: 1, updatedAt: 1 })
    setPictureRenderer(async (html, o) => (pages.push({ html, ...o }), PNG))

    delete process.env.BOATHOUSE_CANVAS_KIT
    assert.equal((await get('/api/canvases/p1/picture?v=1&width=300')).status, 404, 'a tsx page needs the kit')

    process.env.BOATHOUSE_CANVAS_KIT = kit
    const ok = await get('/api/canvases/p1/picture?v=1')
    assert.equal(ok.status, 200)
    assert.equal(ok.headers.get('content-type'), 'image/png')
    assert.deepEqual(Buffer.from(await ok.arrayBuffer()), PNG)
    assert.equal(pages.length, 1)
    assert.equal(pages[0]!.width, 390)
    assert.match(pages[0]!.html, /\/\*kit\*\//)
    assert.doesNotMatch(pages[0]!.html, /export default/, 'the compiled module, not the source')
    await get('/api/canvases/p1/picture?v=1')
    assert.equal(pages.length, 1, 'cached')

    ctx.store('canvas_state').put({ id: 'p1', agentId: cv.agentId, state: { done: true } })
    await get('/api/canvases/p1/picture?v=1')
    assert.match(pages[1]!.html, /id="cv-export"[^>]*>\{"state":\{"done":true\}\}/, 'the saved state is drawn, and a change is a new picture')
    writeVersion(ctx, { ...cv, html: tsx.replace('first', 'second') }, 'agent')
    await get('/api/canvases/p1/picture?v=2&theme=dark')
    assert.match(pages[2]!.html, /second/)
    assert.equal(pages[2]!.dark, true)
    assert.equal((await get('/api/canvases/p1/picture?v=9')).status, 404)
    assert.equal((await get('/api/canvases/nope/picture')).status, 404)

    setPictureRenderer(async () => undefined)
    assert.equal((await get('/api/canvases/p1/picture?v=2&width=500')).status, 404, 'no renderer')
  } finally {
    setPictureRenderer()
    if (was === undefined) delete process.env.BOATHOUSE_CANVAS_KIT; else process.env.BOATHOUSE_CANVAS_KIT = was
    m.cleanup()
  }
})

test('canvas picture: at most two are drawn at a time, whatever sizes are asked for', async () => {
  const m = makeCtx(new FakeClaude([]))
  let now = 0, most = 0
  try {
    const { ctx } = m
    const app = createApp(ctx, 'tok')
    canvases(ctx).put({ id: 'p2', agentId: ctx.agents.ensureMain().id, title: 'T', version: 1, format: 'html', html: '<p>x</p>', createdAt: 1, updatedAt: 1 })
    setPictureRenderer(async () => { most = Math.max(most, ++now); await new Promise((r) => setTimeout(r, 50)); now--; return PNG })
    await Promise.all([300, 400, 500, 600, 700, 800].map((w) => app.request(`/api/canvases/p2/picture?width=${w}&theme=${w % 200 ? 'dark' : 'light'}`, { headers: { Authorization: 'Bearer tok' } })))
    assert.equal(most, 2)
  } finally { setPictureRenderer(); m.cleanup() }
})

const browser = (() => { try { return !!findBrowser() } catch { return false } })()
test('a page that never lets go gives no picture and does not hold its slot', { skip: !browser, timeout: 60_000 }, async () => {
  const from = Date.now()
  assert.equal(await drawPicture('<p>x</p><script>setTimeout(() => { for (;;); }, 100)</script>', { width: 300, dark: false }, 3000), undefined)
  assert.ok(Date.now() - from < 20_000)
})
