import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { canvases, canvasTools, MAX_RENDER, versions } from '../canvas/tools.js'
import { htmlPreviewTool } from '../genui/htmlpreview.js'
import { ORCH_READS, orchTools } from './delegate.js'
import { newRec } from './fakesdk.js'
import { dropTemp, tempOf } from './sendmedia.js'
import { callExtra } from './sessiontools.js'
import { events, sessions } from './store.js'

const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(32, 7)])
function rig() {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const cwd = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'st-')))
  const bot = ctx.agents.ensureMain()
  const s = newRec(bot.id, cwd)
  sessions(ctx).put(s)
  const call = async (name: string, a: Record<string, unknown>) => { const r = await callExtra(ctx, s, name, a); return { r, text: r.content.map((p) => (p.type === 'text' ? p.text : '')).join('\n'), isError: !!r.isError } }
  return { ctx, bot, s, cwd, call, done: () => { dropTemp(s.id); fs.rmSync(cwd, { recursive: true, force: true }); cleanup() } }
}
const pages = (x: ReturnType<typeof rig>) => events(x.ctx, x.s.id).flatMap((e) => (e.kind === 'page' ? [e] : []))

test('html_render in a session publishes a page of its Bot and posts an inline page event; pictures from the session folder are embedded, secrets and outside files are not', async () => {
  const x = rig()
  try {
    fs.writeFileSync(path.join(x.cwd, 'chart.png'), PNG)
    fs.writeFileSync(path.join(x.cwd, '.env'), 'SECRET=1')
    const outside = path.join(fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'st-out-'))), 'out.png'); fs.writeFileSync(outside, PNG)
    const html = `<!doctype html><img src="chart.png"><img src=".env"><img src="${outside}"><img src="https://example.com/a.png"><p>hi</p>`
    const out = await x.call('html_render', { title: 'Report', html, caption: 'The numbers' })
    assert.ok(!out.isError, out.text)
    const id = /Published page (\S+) \(version 1\), 1 picture embedded\./.exec(out.text)?.[1]
    assert.ok(id, out.text)
    assert.match(out.text, /left as written: \.env, .*out\.png\./)
    const cv = canvases(x.ctx).get(id)!
    assert.equal(cv.agentId, x.bot.id)
    assert.equal(cv.format, 'html', 'served through the Bot page sandbox (canvas://, CANVAS_CSP)')
    assert.match(cv.html, /src="data:image\/png;base64,/)
    assert.ok(cv.html.includes('src=".env"') && cv.html.includes(`src="${outside}"`) && cv.html.includes('https://example.com/a.png') && !cv.html.includes('SECRET'))
    assert.deepEqual(pages(x).map(({ id, title, version, caption }) => ({ id, title, version, caption })), [{ id, title: 'Report', version: 1, caption: 'The numbers' }])
    assert.equal(fs.readFileSync(path.join(tempOf(x.s.id), 'Report.html'), 'utf8'), html, 'the page as written is still saved as a file')
    assert.match(out.text, /Saved as .*Report\.html\./)

    const again = await x.call('html_render', { id, title: 'Report', html: '<p>two</p>' })
    assert.match(again.text, new RegExp(`Published page ${id} \\(version 2\\)`))
    assert.equal(canvases(x.ctx).get(id)!.html, '<p>two</p>')
    assert.equal(versions(x.ctx).list(id).length, 2)
    assert.deepEqual(pages(x).map((e) => e.version), [1, 2])
  } finally { x.done() }
})

test('html_render in a session: only its own pages are replaced, the Bot size limit holds, and the owner switch still applies', async () => {
  const x = rig()
  try {
    const mine = canvases(x.ctx).put({ id: 'botpage', agentId: x.bot.id, title: 'Bot page', version: 1, html: '<p>bot</p>', format: 'html', createdAt: 1, updatedAt: 1 })
    for (const id of [mine.id, 'nope']) {
      const r = await x.call('html_render', { id, html: '<p>x</p>' })
      assert.ok(r.isError); assert.match(r.text, /No page .* from this session/)
    }
    assert.equal(canvases(x.ctx).get(mine.id)!.html, '<p>bot</p>')
    const big = await x.call('html_render', { html: 'x'.repeat(MAX_RENDER + 1) })
    assert.ok(big.isError); assert.match(big.text, /too large \(max 25 MiB/)
    assert.ok((await x.call('html_render', { html: 'x'.repeat(2 * 1024 * 1024) })).text.startsWith('Published page'), 'over the old 1 MB cap is fine')
    assert.ok((await x.call('html_render', { html: ' ' })).isError)
    x.ctx.settings.put({ plugins: { 'claude-code': { sendMedia: false } } } as never, 'owner')
    assert.match((await x.call('html_render', { html: '<p>x</p>' })).text, /turned off/)
    assert.equal(pages(x).length, 1)
  } finally { x.done() }
})

test('html_preview is a session tool with the Bot tool\'s own description, read-only, and returns the rendered picture', async () => {
  const x = rig()
  const { launcher } = await import('../boathouse-browser/session.js')
  const real = launcher.launch
  try {
    const tools = orchTools()
    const pv = tools.find((t) => t.name === 'html_preview')!
    assert.equal(pv.description, htmlPreviewTool.description)
    assert.deepEqual((pv.inputSchema as { properties: unknown; required: unknown }).properties, htmlPreviewTool.properties)
    assert.ok(ORCH_READS.includes('html_preview') && !ORCH_READS.includes('html_render'))
    const hr = tools.find((t) => t.name === 'html_render')!
    assert.match(hr.description, /sandboxed page shown inline.*html_preview.*10 MiB each, 25 MiB page.*light or dark theme/s)
    assert.ok(canvasTools.some((t) => t.name === 'html_render'), 'the Bot tool it mirrors')

    let sub: ((e: never) => void) | undefined
    launcher.launch = async () => ({
      cdp: { close() {}, async send(m: string) {
        if (m === 'Target.createTarget') return { targetId: 't' }
        if (m === 'Target.attachToTarget') return { sessionId: 'sid' }
        if (m === 'Page.getFrameTree') return { frameTree: { frame: { id: 'f' } } }
        if (m === 'Page.setDocumentContent') { sub?.({ method: 'Runtime.exceptionThrown', sessionId: 'sid', params: { exceptionDetails: { text: 'bad' } } } as never); return {} }
        if (m === 'Runtime.evaluate') return { result: { value: 'complete' } }
        if (m === 'Page.captureScreenshot') return { data: 'UE5H' }
        return {}
      } },
      close() {}, onExit() {}, onEvent: (cb: never) => { sub = cb; return () => {} },
    }) as never
    const out = await x.call('html_preview', { html: '<p>x</p>', width: 100, theme: 'dark' })
    assert.ok(!out.isError, out.text)
    assert.match(out.text, /Rendered at 320px wide\..*exception: bad/s)
    assert.deepEqual(out.r.content.filter((p) => p.type === 'image'), [{ type: 'image', data: 'UE5H', mimeType: 'image/png' }])
    assert.equal(pages(x).length, 0, 'a preview publishes nothing')
  } finally { launcher.launch = real; x.done() }
})
