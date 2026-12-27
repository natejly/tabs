import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import type { Ctx } from '../../ctx.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { extractNow } from '../../uploads/parse.js'
import { pdf } from '../../uploads/fixtures/make-fixtures.js'
import { diskFiles } from './disk.js'
import { filesDir } from './paths.js'
import { findBrowser, mdBody } from './pdf.js'
import { createFile, files, fileTools } from './tools.js'
import { tool as exportPdf } from './pdf.js'

function withCtx(fn: (x: { ctx: Ctx; a: string; dir: string }) => Promise<void>): Promise<void> {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
  const a = ctx.agents.ensureMain().id
  return fn({ ctx, a, dir: filesDir(root, { id: a, shared: false }) }).finally(cleanup)
}
const call = (ctx: Ctx, a: string, input: Record<string, unknown>, signal = new AbortController().signal) =>
  exportPdf.run(input, { ctx, signal, t: { agent: ctx.agents.get(a)!, tAgentId: a, tSessionId: 's' }, turn: { quiet: false, tainted: false, sources: new Set<string>(), source: 'user' } } as never)
const tmps = () => fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith('boathouse-pdf-')).length
const script = (body: string) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'fakebin-')), p = path.join(d, 'bin')
  fs.writeFileSync(p, `#!/bin/sh\n${body}\n`, { mode: 0o755 })
  return p
}
const env = async (k: string, v: string | undefined, fn: () => Promise<void>) => {
  const old = process.env[k]
  if (v === undefined) delete process.env[k]; else process.env[k] = v
  try { await fn() } finally { if (old === undefined) delete process.env[k]; else process.env[k] = old }
}
// A fake browser: finds the --print-to-pdf= argument and writes a minimal PDF there.
const FAKE = `for a in "$@"; do case "$a" in --print-to-pdf=*) o="\${a#--print-to-pdf=}";; esac; done\nprintf '%s' '${pdf(['hello']).toString('latin1')}' > "$o"`

test('gating fields match file_create', () => {
  const pick = (t: { surface?: unknown; readOnly?: boolean; write?: boolean; outboundIf?: unknown; destructive?: unknown; when?: unknown; boxOnly?: unknown }) => ({ surface: t.surface, readOnly: t.readOnly, write: t.write, outboundIf: t.outboundIf, destructive: t.destructive, when: t.when, boxOnly: t.boxOnly })
  assert.deepEqual(pick(exportPdf), pick(fileTools.find((t) => t.name === 'file_create')!))
})

test('export_pdf: wrong type and escaping out path are refused; no browser gives the viewer hint', () => withCtx(async ({ ctx, a }) => {
  createFile(ctx, a, 'a.md', '# hi', 'agent'); createFile(ctx, a, 'a.txt', 'x', 'agent')
  await assert.rejects(call(ctx, a, { path: 'a.txt' }), /\.md/)
  await assert.rejects(call(ctx, a, { path: '../a.md' }), /\.\./)
  await assert.rejects(call(ctx, a, { path: 'a.md', out: '../x.pdf' }), /\.\./)
  await assert.rejects(call(ctx, a, { path: 'a.md', out: 'x.md' }), /\.pdf/)
  await env('BOATHOUSE_CHROME', '/nonexistent/chrome', () => assert.rejects(call(ctx, a, { path: 'a.md' }), /Export → PDF/))
}))

test('export_pdf: fake browser, file lands as a versioned PDF next to the source, temp dirs are removed', () => withCtx(async ({ ctx, a }) => {
  createFile(ctx, a, 'docs/a.md', '# hi', 'agent')
  const before = tmps()
  await env('BOATHOUSE_CHROME', script(FAKE), async () => {
    const r = await call(ctx, a, { path: 'docs/a.md' })
    assert.match(r, /Exported docs\/a\.md to docs\/a\.pdf/)
    const f = files(ctx).byPath({ id: a, shared: false }, 'docs/a.pdf')!
    assert.equal(f.version, 1)
    await call(ctx, a, { path: 'docs/a.md' })
    assert.equal(files(ctx).byPath({ id: a, shared: false }, 'docs/a.pdf')!.version, 2)
  })
  assert.equal(tmps(), before)
}))

test('export_pdf: browser failure, timeout-free abort, and no PDF written all error and clean up', () => withCtx(async ({ ctx, a }) => {
  createFile(ctx, a, 'a.md', '# hi', 'agent')
  const before = tmps()
  await env('BOATHOUSE_CHROME', script('exit 1'), () => assert.rejects(call(ctx, a, { path: 'a.md' }), /did not produce a PDF/))
  const ac = new AbortController()
  await env('BOATHOUSE_CHROME', script('exec sleep 30'), async () => {
    const p = call(ctx, a, { path: 'a.md' }, ac.signal)
    setTimeout(() => ac.abort(), 300)
    await assert.rejects(p, /Cancelled/)
  })
  assert.equal(tmps(), before)
}))

test('markdown: elements render, raw html and script are escaped, bad links dropped', () => {
  const h = mdBody('# T\n\n- a\n- b\n\n| x | y |\n|---|---|\n| 1 | 2 |\n\n```\n<b>code</b>\n```\n\n<script>alert(1)</script> [l](javascript:x) [ok](https://e.com)', () => undefined)
  for (const s of ['<h1>T</h1>', '<ul><li>a</li><li>b</li></ul>', '<th>x</th>', '<td>2</td>', '&lt;b&gt;code', '&lt;script&gt;', '<a href="https://e.com">ok</a>']) assert.ok(h.includes(s), s)
  assert.ok(!h.includes('<script') && !h.includes('javascript:'))
})

test('export_pdf: a picture over the old 2 MB is in the page; one that is missing or too big is named, never left out in silence', () => withCtx(async ({ ctx, a }) => {
  const dir = diskFiles(ctx).ensure({ id: a, shared: false })
  for (const [n, mb] of [['ok.png', 3], ['huge.png', 21]] as const) { fs.writeFileSync(path.join(dir, n), 'x'); fs.truncateSync(path.join(dir, n), mb * 1_048_576) }
  createFile(ctx, a, 'pics.md', '![a](ok.png)\n\n![b](huge.png)\n\n![c](gone.png)\n', 'agent')
  await env('BOATHOUSE_CHROME', script(FAKE), async () => {
    const out = await call(ctx, a, { path: 'pics.md' })
    assert.match(out, /Left out \(not found, not a picture, or over 20 MB each or 60 MB together\): huge\.png, gone\.png\.$/)
  })
}))

test('plantuml: fake binary renders, no binary keeps code and reports the count', () => withCtx(async ({ ctx, a }) => {
  const src = '# D\n\n```plantuml\n@startuml\nA -> B\n@enduml\n```\n\n@startuml\nC -> D\n@enduml\n'
  createFile(ctx, a, 'd.md', src, 'agent')
  let html = ''
  const chrome = script(`${FAKE}\nfor a in "$@"; do case "$a" in http*) wget -qO /dev/null "$a" 2>/dev/null; curl -s "$a" > "$(dirname "$o")/page.html";; esac; done\ncp "$(dirname "$o")/page.html" /tmp/boathouse-pdf-test-page.html`)
  await env('BOATHOUSE_CHROME', chrome, async () => {
    await env('BOATHOUSE_PLANTUML', script('cat >/dev/null; printf "<svg xmlns=\\"http://www.w3.org/2000/svg\\"></svg>"'), async () => {
      assert.doesNotMatch(await call(ctx, a, { path: 'd.md' }), /not rendered/)
      html = fs.readFileSync('/tmp/boathouse-pdf-test-page.html', 'utf8')
      assert.equal(html.match(/data:image\/svg\+xml;base64/g)?.length, 2)
    })
    await env('BOATHOUSE_PLANTUML', '/nonexistent/plantuml', async () => {
      assert.match(await call(ctx, a, { path: 'd.md', out: 'd2.pdf' }), /2 PlantUML diagrams were not rendered.*local plantuml install is needed/)
      html = fs.readFileSync('/tmp/boathouse-pdf-test-page.html', 'utf8')
      assert.ok(html.includes('A -&gt; B') && !html.includes('data:image/svg'))
    })
    await env('BOATHOUSE_PLANTUML', script('cat >/dev/null; exit 3'), async () => assert.match(await call(ctx, a, { path: 'd.md', out: 'd3.pdf' }), /2 PlantUML diagrams were not rendered/))
  })
  fs.rmSync('/tmp/boathouse-pdf-test-page.html', { force: true })
}))

const real = findBrowser()
test('export_pdf real browser: file://, meta refresh, script and remote image never load', { skip: !real && 'no Chromium-family browser', timeout: 120_000 }, () => withCtx(async ({ ctx, a, dir }) => {
  let hits = 0
  const srv = http.createServer((_q, r) => { hits++; r.end('<p>LOCALSERVERLEAK</p>') })
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok))
  const port = (srv.address() as { port: number }).port
  fs.mkdirSync(path.join(dir, 'img'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'img', 'ok.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>')
  const doc = `<html><head><meta http-equiv="refresh" content="0;url=file:///etc/hosts"><meta http-equiv=refresh content="0;url=http://127.0.0.1:${port}/x"></head><body>
<p>BODYTEXTOK</p><iframe src="file:///etc/hosts"></iframe><img src="file:///etc/hosts"><img src="http://127.0.0.1:${port}/i.png"><img src="img/ok.svg">
<script>document.write('SCRIPTRAN')</script><img src="https://example.com/x.png"></body></html>`
  createFile(ctx, a, 'evil.html', doc, 'agent')
  createFile(ctx, a, 'evil2.md', `BODYTEXTOK2\n\n![x](file:///etc/hosts) ![y](http://127.0.0.1:${port}/y.png) ![z](../../etc/hosts)\n`, 'agent')
  try {
    for (const [p, ok] of [['evil.html', 'BODYTEXTOK'], ['evil2.md', 'BODYTEXTOK2']] as const) {
      await call(ctx, a, { path: p })
      const f = files(ctx).byPath({ id: a, shared: false }, p.replace(/\.\w+$/, '.pdf'))!
      assert.ok(f.blobId || f.text, 'stored')
      const text = f.text
      assert.ok(text.includes(ok), `${p}: body text in ${text}`)
      assert.ok(!/localhost|127\.0\.0\.1\s+|SCRIPTRAN|LOCALSERVERLEAK|nobroadcasthost/i.test(text), `${p}: leaked ${text}`)
    }
    assert.equal(hits, 0, 'local test server must get no requests')
  } finally { srv.close(); srv.closeAllConnections() }
}))
void extractNow

test('export_pdf: the local page server answers only Host 127.0.0.1:<port> (DNS rebinding)', () => withCtx(async ({ ctx, a }) => {
  createFile(ctx, a, 'a.md', '# hi', 'agent')
  const mark = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'host-')), 'codes')
  const chrome = script(`${FAKE}\nfor a in "$@"; do case "$a" in http*) curl -s -o /dev/null -w '%{http_code} ' -H 'Host: evil.test' "$a" >> '${mark}'; curl -s -o /dev/null -w '%{http_code}' "$a" >> '${mark}';; esac; done`)
  await env('BOATHOUSE_CHROME', chrome, async () => { await call(ctx, a, { path: 'a.md' }) })
  assert.equal(fs.readFileSync(mark, 'utf8'), '421 200')
}))
