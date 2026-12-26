import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { setPictureRenderer } from './picture.js'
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
