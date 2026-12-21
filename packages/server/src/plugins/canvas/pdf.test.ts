import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import type { Canvas } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { pdf } from '../../uploads/fixtures/make-fixtures.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { files } from '../files/tools.js'
import { findBrowser } from '../files/pdf.js'
import { canvasPdf, exportCanvasPdf, exportPage, NO_BROWSER, NO_KIT, pdfName, printCss } from './pdf.js'
import { canvases, canvasTools, writeVersion } from './tools.js'

const withCtx = (fn: (x: { ctx: Ctx; a: string }) => Promise<void>): Promise<void> => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  return fn({ ctx, a: ctx.agents.ensureMain().id }).finally(() => (ctx.scheduler.stop(), cleanup()))
}
const TSX = `import { Section, Math, BarChart } from 'boathouse/canvas'
export default function Canvas() { return <div><Section id="s" title="Details" defaultOpen={false}><p>COLLAPSED-MARKER</p><Math tex="E=mc^2" block /></Section><BarChart data={[{ label: 'a', value: 2 }, { label: 'b', value: 5 }]} /></div> }`
const mk = (ctx: Ctx, a: string, title = 'Quarterly Plan', tsx = TSX): Canvas => {
  const now = Date.now()
  return writeVersion(ctx, { id: `cv${now}${Math.random().toString(36).slice(2, 8)}`, agentId: a, title, version: 0, html: tsx, format: 'tsx', createdAt: now, updatedAt: now }, 'agent')
}
const states = (ctx: Ctx) => ctx.store<{ id: string; agentId: string; state: Record<string, unknown> }>('canvas_state')
const FAKE_PDF = pdf(['hello'])
const here = path.dirname(fileURLToPath(import.meta.url))
const kitPath = () => [process.env.BOATHOUSE_CANVAS_KIT, path.resolve(here, '../../../../desktop/out/canvas-kit/runtime.js')].find((p) => p && fs.existsSync(p))

test('export page: state embedded, kit in export mode, print stylesheet applied', () => {
  const page = exportPage({ js: 'module.exports={}', kit: '/*KIT</script>*/', state: { 'section:s': false, x: '</script>' }, title: 'A <b>', paper: 'A4' })
  assert.match(page, /<script id="cv-export" type="application\/json">\{"state":\{"section:s":false/)
  assert.ok(!/<\/script>\*\//.test(page), 'kit source cannot close its script tag')
  assert.ok(page.includes('\\u003c/script\\u003e'), 'state is escaped')
  assert.match(page, /<style id="bh-print">[\s\S]*@page\{size:A4;margin:16mm\}/)
  assert.ok(page.indexOf('id="bh-print"') > page.indexOf('KIT'), 'print css comes after the kit')
  const css = printCss('Letter')
  for (const re of [/size:Letter/, /print-color-adjust:exact/, /thead\{display:table-header-group\}/, /break-inside:avoid/, /break-after:avoid/, /--bh-bg:#fff!important/, /color-scheme:light/]) assert.match(css, re)
})

test('pdfName: canvas title as a Library file name', () => {
  assert.equal(pdfName('Quarterly Plan'), 'Quarterly Plan.pdf')
  assert.equal(pdfName('a/b: c?'), 'a-b- c-.pdf')
  assert.equal(pdfName('  ...'), 'Canvas.pdf')
})

test('exports need a tsx canvas, a browser and the kit', () => withCtx(async ({ ctx, a }) => {
  const cv = mk(ctx, a)
  await assert.rejects(canvasPdf(ctx, { ...cv, format: 'html' }, undefined, { browser: '/x', kit: 'k' }), /Only TSX/)
  const old = process.env.BOATHOUSE_CHROME
  process.env.BOATHOUSE_CHROME = '/nonexistent/chrome'
  try { await assert.rejects(canvasPdf(ctx, cv, undefined, { kit: 'k' }), new RegExp(NO_BROWSER.slice(0, 20))) } finally { if (old === undefined) delete process.env.BOATHOUSE_CHROME; else process.env.BOATHOUSE_CHROME = old }
  await assert.rejects(canvasPdf(ctx, cv, undefined, { browser: '/x', kit: '' }), new RegExp(NO_KIT.slice(0, 20)))
}))

test('export: PDF lands in the Library under the canvas name, saved state is read but never written', () => withCtx(async ({ ctx, a }) => {
  const cv = mk(ctx, a)
  states(ctx).put({ id: cv.id, agentId: cv.id, state: { 'section:s': false, 'check:c': true } })
  const before = JSON.stringify(states(ctx).get(cv.id))
  let seen = ''
  const print = async (_b: string, page: string) => { seen = page; return FAKE_PDF }
  const f = await exportCanvasPdf(ctx, cv, { browser: '/fake', kit: '/*kit*/', print })
  assert.match(seen, /"section:s":false/, 'saved state is embedded as it is: the kit, not the state, forces sections open')
  assert.match(seen, /id="cv-export"/)
  assert.equal(f.name, 'Quarterly Plan.pdf')
  assert.equal(f.agentId, a)
  assert.equal(files(ctx).byPath({ id: a, shared: false }, 'Quarterly Plan.pdf')!.id, f.id)
  assert.equal(JSON.stringify(states(ctx).get(cv.id)), before, 'canvas state untouched')
  assert.equal(canvases(ctx).get(cv.id)!.version, cv.version, 'canvas untouched')
  const again = await exportCanvasPdf(ctx, cv, { browser: '/fake', kit: '/*kit*/', print })
  assert.equal(again.id, f.id)
  assert.equal(again.version, f.version + 1, 'same name: new version, like every delivered file')
}))

test('export: a real browser prints the collapsed section, math and chart', { skip: !findBrowser() || !kitPath() ? 'no browser or built canvas kit (pnpm --filter @boathouse/desktop build:canvas-kit)' : false }, () => withCtx(async ({ ctx, a }) => {
  const cv = mk(ctx, a)
  states(ctx).put({ id: cv.id, agentId: cv.id, state: { 'section:s': false } })
  const before = JSON.stringify(states(ctx).get(cv.id))
  const tmps = () => fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith('boathouse-canvaspdf-')).length
  const t0 = tmps()
  const bytes = await canvasPdf(ctx, cv, undefined, { kit: fs.readFileSync(kitPath()!, 'utf8') })
  assert.equal(bytes.subarray(0, 4).toString(), '%PDF')
  assert.equal(JSON.stringify(states(ctx).get(cv.id)), before)
  assert.equal(tmps(), t0, 'temp dirs are removed')
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cvpdf-test-')), 'o.pdf')
  fs.writeFileSync(out, bytes)
  try {
    const text = execFileSync('pdftotext', ['-layout', out, '-'], { encoding: 'utf8' })
    assert.match(text, /COLLAPSED-MARKER/)
    assert.match(text, /Details/)
    assert.match(text, /mc/, 'KaTeX text is present')
  } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e }
  finally { fs.rmSync(path.dirname(out), { recursive: true, force: true }) }
}))

const tool = (ctx: Ctx, a: string, input: Record<string, unknown>) =>
  canvasTools.find((t) => t.name === 'canvas_export_pdf')!.run(input, { ctx, signal: new AbortController().signal, t: { agent: ctx.agents.get(a)!, tAgentId: a, tSessionId: 's' }, turn: { quiet: false, tainted: false, sources: new Set<string>(), source: 'user' } } as never)

test('canvas_export_pdf: only your own canvases', () => withCtx(async ({ ctx, a }) => {
  await assert.rejects(tool(ctx, a, { id: 'nope' }), /No such canvas/)
}))

test('canvas_export_pdf: real browser saves the PDF and adds a card', { skip: !findBrowser() || !kitPath() ? 'no browser or built canvas kit' : false }, () => withCtx(async ({ ctx, a }) => {
  const cv = mk(ctx, a, 'Tool Canvas')
  const old = process.env.BOATHOUSE_CANVAS_KIT
  process.env.BOATHOUSE_CANVAS_KIT = kitPath()!
  try {
    assert.match(await tool(ctx, a, { id: cv.id }), /Exported canvas \S+ to Tool Canvas\.pdf/)
  } finally { if (old === undefined) delete process.env.BOATHOUSE_CANVAS_KIT; else process.env.BOATHOUSE_CANVAS_KIT = old }
  assert.ok(files(ctx).byPath({ id: a, shared: false }, 'Tool Canvas.pdf'))
  assert.match(JSON.stringify(ctx.db.prepare("SELECT data FROM entries WHERE kind='artifact'").all()), /Tool Canvas\.pdf/)
}))
