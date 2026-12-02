import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RequestFrame, ResponseFrame } from '@boathouse/protocol'
import { addMac, FakeClaude, makeCtx } from '../../testutil.js'
import type { ToolCtx } from '../../tools/types.js'
import { toolSurface } from '../../tools/types.js'
import { zshExec } from './exec.js'
import { hostTools } from './tools.js'

const tool = (n: string) => hostTools.find((t) => t.name === n)!
/** A two-page PDF written by hand (Helvetica text, no xref table: pdf.js rebuilds it). */
function pdf(): Buffer {
  const objs = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R 5 0 R]/Count 2>>',
    '<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]/Contents 4 0 R/Resources<</Font<</F1 7 0 R>>>>>>', '', '<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]/Contents 6 0 R/Resources<</Font<</F1 7 0 R>>>>>>', '', '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>']
  const stream = (t: string) => { const s = `BT /F1 12 Tf 20 100 Td (${t}) Tj ET`; return `<</Length ${s.length}>>\nstream\n${s}\nendstream` }
  objs[3] = stream('alpha page one'); objs[5] = stream('bravo page two')
  return Buffer.from(`%PDF-1.4\n${objs.map((o, i) => `${i + 1} 0 obj\n${o}\nendobj\n`).join('')}trailer<</Root 1 0 R/Size 8>>\n%%EOF`)
}

function setup(file: Buffer | undefined, frames: RequestFrame[] = []) {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  ctx.bridge.request = (async (f: RequestFrame) => {
    frames.push(f)
    return (file && f.type === 'read' && f.path === '/Users/me/a.pdf' ? { type: 'file', requestId: f.requestId, path: f.path, contentBase64: file.toString('base64') } : { type: 'file_error', requestId: f.requestId, message: 'outside the allowed folder' }) as ResponseFrame
  }) as never
  addMac(ctx)
  ctx.slots.get = (() => zshExec(ctx)) as never
  const c = { ctx, t: { agent: ctx.agents.ensureMain() }, signal: new AbortController().signal, authorizedBy: 'approval', tail() {}, attach() {} } as unknown as ToolCtx
  return { c, cleanup }
}

test('host_read_pdf: text and page range come back with the page count', async () => {
  const { c, cleanup } = setup(pdf())
  const all = await tool('host_read_pdf').run({ path: '/Users/me/a.pdf' }, c)
  assert.match(all, /showing pages 1-2 of 2/)
  assert.match(all, /alpha page one/); assert.match(all, /bravo page two/)
  const two = await tool('host_read_pdf').run({ path: '/Users/me/a.pdf', pages: '2' }, c)
  assert.match(two, /showing pages 2-2 of 2/); assert.doesNotMatch(two, /alpha/)
  await assert.rejects(tool('host_read_pdf').run({ path: '/Users/me/a.pdf', pages: '9' }, c), /has 2 pages/)
  cleanup()
})

test('host_read_pdf: same refusal as host_read_file outside the allowed roots, and not-a-PDF is an error', async () => {
  const { c, cleanup } = setup(pdf())
  const [a, b] = await Promise.allSettled([tool('host_read_file').run({ path: '/etc/x.pdf' }, c), tool('host_read_pdf').run({ path: '/etc/x.pdf' }, c)])
  assert.equal((a as PromiseRejectedResult).reason.message, (b as PromiseRejectedResult).reason.message)
  const bad = setup(Buffer.from('hello'))
  await assert.rejects(tool('host_read_pdf').run({ path: '/Users/me/a.pdf' }, bad.c), /Not a PDF/)
  cleanup(); bad.cleanup()
})

test('host_read_pdf: gated exactly like host_read_file', () => {
  const a = tool('host_read_pdf'), b = tool('host_read_file')
  assert.equal(toolSurface(a, {}), 'host_read')
  for (const k of ['surface', 'readOnly', 'destructive', 'skipApproval', 'gateWhenTainted', 'outboundWhenTainted', 'taintGate'] as const) assert.equal(a[k], b[k], k)
})
