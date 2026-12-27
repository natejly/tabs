import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { renderHtmlPng, withRenderCsp, type Runner } from '../../uploads/sandboxRender.js'
import { canvases } from '../canvas/tools.js'
import { createThumbs, fileThumbKey, MISS_MS, mdPlainLines, renderThumb, run, textSvg, thumbItem, type Out } from './thumb.js'

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'thumbt-'))
const svg = (n: string): Out => ({ bytes: Buffer.from(n), type: 'image/svg+xml' })

test('cache hit per version, new version regenerates', async () => {
  const dir = tmp()
  let n = 0
  const t = createThumbs({ dir, cap: 1e6, render: async () => svg(`r${++n}`) })
  const s = () => ({ name: 'a.md', text: 'x' })
  assert.equal((await t.get('f-1-1', s))!.bytes.toString(), 'r1')
  assert.equal((await t.get('f-1-1', s))!.bytes.toString(), 'r1')
  assert.equal(n, 1)
  assert.equal((await t.get('f-1-2', s))!.bytes.toString(), 'r2')
  fs.rmSync(dir, { recursive: true })
})

test('eviction drops the oldest over the cap', async () => {
  const dir = tmp()
  const t = createThumbs({ dir, cap: 25, render: async () => svg('0123456789') })
  for (const k of ['a', 'b', 'c']) { await t.get(k, () => ({ name: 'x.md', text: '' })); await new Promise((r) => setTimeout(r, 15)) }
  assert.deepEqual(fs.readdirSync(dir).sort(), ['b.svg', 'c.svg'])
  fs.rmSync(dir, { recursive: true })
})

test('at most 2 renders at once; one key shares a render', async () => {
  const dir = tmp()
  let cur = 0, max = 0, calls = 0
  const t = createThumbs({ dir, cap: 1e6, render: async () => { calls++; max = Math.max(max, ++cur); await new Promise((r) => setTimeout(r, 20)); cur--; return svg('x') } })
  await Promise.all([...'abcdef'].map((k) => t.get(k, () => ({ name: 'x.md', text: '' }))).concat(t.get('a', () => undefined)))
  assert.equal(max, 2)
  assert.equal(calls, 6)
  fs.rmSync(dir, { recursive: true })
})

test('a failed render is a miss, not a throw', async () => {
  const dir = tmp()
  const t = createThumbs({ dir, cap: 1e6, render: async () => { throw new Error('boom') } })
  assert.equal(await t.get('k', () => ({ name: 'x.pdf' })), undefined)
  fs.rmSync(dir, { recursive: true })
})

test('svg escapes text and caps the lines', () => {
  const s = textSvg('<b>&"t"', '<script>alert(1)</script>\n' + 'l\n'.repeat(40))
  assert.ok(!s.includes('<script>') && !s.includes('<b>'))
  assert.match(s, /&lt;script&gt;/)
  assert.equal((s.match(/<text /g) ?? []).length, 11)
})

test('a throwing render never crashes and a new version is retried', async () => {
  const dir = tmp()
  let n = 0
  const t = createThumbs({ dir, cap: 1e6, render: async () => { if (++n === 1) throw new Error('boom'); return svg('ok') } })
  assert.equal(await t.get('canvas2-c-1', () => ({ name: 'a.html', page: '<p/>' })), undefined)
  assert.equal(await t.get('canvas2-c-1', () => ({ name: 'a.html', page: '<p/>' })), undefined) // pinned miss for that version only
  assert.equal((await t.get('canvas2-c-2', () => ({ name: 'a.html', page: '<p/>' })))!.bytes.toString(), 'ok')
  fs.rmSync(dir, { recursive: true })
})

test('sandboxRender: CSP first, minimal env, timeout; unset bin is undefined', async () => {
  const seen: { input?: string; env?: NodeJS.ProcessEnv; timeout?: number; args?: string[] } = {}
  const run: Runner = async (_b, args, o) => { Object.assign(seen, { input: o.input, env: o.env, timeout: o.timeout, args }); fs.writeFileSync(args[args.indexOf('--out') + 1]!, 'PNG') }
  process.env.SECRET_X = 's'
  const png = await renderHtmlPng('<h1>x</h1>', { width: 10, height: 20, bin: '/x/render', run })
  assert.equal(png!.toString(), 'PNG')
  assert.ok(seen.input!.startsWith('<meta http-equiv="Content-Security-Policy"') && seen.input!.includes("connect-src 'none'") && seen.input!.endsWith('<h1>x</h1>'))
  assert.deepEqual(Object.keys(seen.env!).sort(), ['HOME', 'PATH', 'TMPDIR'])
  assert.ok(seen.timeout! > 0)
  const failing: Runner = async () => { throw new Error('x') }
  assert.equal(await renderHtmlPng('<p/>', { width: 1, height: 1, bin: '/x', run: failing }), undefined)
  delete process.env.BOATHOUSE_RENDER_BIN
  assert.equal(await renderHtmlPng('<p/>', { width: 1, height: 1 }), undefined)
  delete process.env.SECRET_X
})

test('tsx canvas thumbItem carries the kit and compiled module', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const kit = path.join(tmp(), 'runtime.js')
  fs.writeFileSync(kit, 'window.__KIT=1')
  process.env.BOATHOUSE_CANVAS_KIT = kit
  try {
    canvases(ctx).put({ id: 'ct', agentId: 'a', title: 'T', version: 2, format: 'tsx', html: 'export default () => null', createdAt: 1, updatedAt: 1 } as never)
    const it = thumbItem(ctx, 'canvas', 'ct')!
    assert.equal(it.key, 'canvas2-ct-2')
    const s = it.src()!
    assert.ok(s.page!.includes('window.__KIT=1') && s.page!.includes('cv-js') && s.page!.includes('exports'))
    delete process.env.BOATHOUSE_CANVAS_KIT
    assert.equal(it.src(), undefined) // no kit: placeholder
  } finally { delete process.env.BOATHOUSE_CANVAS_KIT; cleanup() }
})

test('withRenderCsp keeps a leading doctype first, CSP before everything else', () => {
  const a = withRenderCsp('<!doctype html><p>x</p>')
  assert.ok(a.startsWith('<!doctype html><meta http-equiv="Content-Security-Policy"') && a.endsWith('<p>x</p>'))
  assert.ok(withRenderCsp('  <!DOCTYPE html>\n<script>1</script>').indexOf('Content-Security-Policy') < 40)
  assert.ok(withRenderCsp('<p>x</p>').startsWith('<meta http-equiv="Content-Security-Policy"'))
})

const FX = path.join(import.meta.dirname, '../../uploads/fixtures')
const text = (n: string, t: string) => renderThumb({ name: n, bytes: Buffer.from(t) })

test('markdown thumbnails show plain text: no table rules, fence languages, task boxes or link syntax', () => {
  const src = ['| a | b |', '|---|---|', '| 1 | 2 |', '- [ ] todo', '- [x] done', '```js', 'let x = 1', '```', 'See [docs](http://x.y) and `code` and **bold**', '---', '> quoted'].join('\n')
  assert.deepEqual(mdPlainLines(src).map((l) => l.text), ['a   b', '1   2', '• todo', '• done', 'let x = 1', 'See docs and code and bold', 'quoted'])
  const out = textSvg('n.md', src)
  for (const raw of ['|---|', '```', 'js<', '[ ]', '](http']) assert.ok(!out.includes(raw), raw)
  assert.deepEqual(mdPlainLines('# T\n\n\n').map((l) => [l.text, l.heading]), [['T', true]])
})

test('every text tile is 4:3 with no border or rule; only a clipped one fades', () => {
  const one = textSvg('a.md', 'one line'), many = textSvg('a.md', 'l\n'.repeat(40))
  for (const x of [one, many]) assert.match(x, /viewBox="0 0 256 192"/)
  for (const x of [one, many]) assert.ok(!/<line |stroke=/.test(x))
  assert.ok(!one.includes('linearGradient') && !one.includes('a.md') && many.includes('linearGradient'))
})

test('a spreadsheet thumbnail is a grid with column letters and the cells\' own text', async () => {
  const { xlsx } = await import('../../uploads/fixtures/make-fixtures.js')
  const out = await renderThumb({ name: 'b.xlsx', bytes: xlsx(6) })
  assert.equal(out?.type, 'image/svg+xml')
  const svg = out!.bytes.toString()
  assert.match(svg, /viewBox="0 0 256 192"/)
  assert.match(svg, />A</); assert.match(svg, /<line /); assert.match(svg, />row1</)
})

test('text kinds from stored bytes: markdown, csv table, code, each a faded paper svg', async () => {
  const md = (await text('n.md', '# Title\n\n- **one**\n- two'))!
  const csv = (await text('d.csv', 'a,b,c\n1,2,3\n4,5,6'))!
  const code = (await text('x.py', 'def f():\n    return 1'))!
  for (const o of [md, csv, code]) assert.equal(o.type, 'image/svg+xml')
  assert.match(md.bytes.toString(), /font-weight="700"[^>]*>Title</) // heading
  assert.match(md.bytes.toString(), />• one</) // bullet, bold markers stripped
  assert.equal((csv.bytes.toString().match(/<rect x="12"/g) ?? []).length, 3) // one row rect per line
  assert.match(code.bytes.toString(), /return 1/)
})

test('a table thumbnail keeps every cell inside its own column and says when one is cut', () => {
  const s = textSvg('m.csv', 'Mooring,Zone,Depth (m),Checked\nM01,Visitor pontoon,2.0,2026-03-03')
  assert.match(s, />M01</)
  assert.match(s, />Visitor po…</)
  assert.match(s, />Depth \(m\)</)
  for (const [, x, v] of s.matchAll(/<text x="([\d.]+)"[^>]*>([^<]*)</g)) {
    const col = Math.round((Number(x) - 17) / (232 / 3))
    assert.ok(Number(x) + v!.length * 6.33 <= 12 + (col + 1) * (232 / 3), `"${v}" runs past column ${col}`)
  }
})

test('svg passes through; binary bytes under a text name are not drawn as text', async () => {
  assert.equal((await text('a.svg', '<svg/>'))!.type, 'image/svg+xml')
  const bin = await renderThumb({ name: 'x.py', bytes: Buffer.from([1, 0, 2]) })
  assert.equal(bin, undefined)
  assert.equal(await text('a.zip', 'PK'), undefined) // unknown: the client keeps the badge
})

test('thumb cache serves the second request from disk (file with a blob)', async () => {
  const dir = tmp()
  let n = 0
  const t = createThumbs({ dir, cap: 1e6, render: async (s) => { n++; return renderThumb(s) } })
  const src = () => ({ name: 'n.md', bytes: Buffer.from('# Hi') })
  const a = await t.get('file-f1-1-ab', src)
  const b = await t.get('file-f1-1-ab', src)
  assert.equal(a!.bytes.toString(), b!.bytes.toString())
  assert.equal(n, 1)
  fs.rmSync(dir, { recursive: true })
})

test('pdf and docx first page via Quick Look (macOS only)', { skip: process.platform !== 'darwin' }, async () => {
  // book.xlsx is not here: 4c8c263d4 ("Canvas polish - readable Word/Excel thumbs") draws spreadsheets as an SVG grid (sheetSvg), covered by the grid test above.
  for (const f of ['hello.pdf', 'memo.docx']) {
    const o = await renderThumb({ name: f, bytes: fs.readFileSync(path.join(FX, f)) })
    assert.equal(o?.type, 'image/png', f)
    assert.ok(o!.bytes.length > 200, f)
  }
})

test('run SIGKILLs a tool that ignores SIGTERM after the timeout', async () => {
  const dir = tmp(), pidFile = path.join(dir, 'pid'), script = path.join(dir, 'hang.js')
  fs.writeFileSync(script, `process.on('SIGTERM', () => {}); require('fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setInterval(() => {}, 1000)`)
  fs.chmodSync(script, 0o755)
  const t0 = Date.now()
  await assert.rejects(run(process.execPath, [script], 300))
  assert.ok(Date.now() - t0 < 5000)
  const pid = Number(fs.readFileSync(pidFile, 'utf8'))
  await new Promise((r) => setTimeout(r, 100))
  assert.throws(() => process.kill(pid, 0), /ESRCH/)
  fs.rmSync(dir, { recursive: true })
})

// content-05: an HTML file's thumbnail never goes to Quick Look (it fetches a page's remote images and styles). A fake qlmanage on PATH records any call.
test('an html file, attachment or doc is drawn by the offline renderer or gets the icon, never Quick Look', { skip: process.platform !== 'darwin' }, async () => {
  const dir = tmp(), mark = path.join(dir, 'ql-called')
  fs.writeFileSync(path.join(dir, 'qlmanage'), `#!/bin/sh\ntouch "${mark}"\nexit 1\n`, { mode: 0o755 })
  const seen: string[] = []
  fs.writeFileSync(path.join(dir, 'render'), `#!/bin/sh\nwhile [ $# -gt 0 ]; do [ "$1" = --out ] && out="$2"; shift; done\ncat > "${path.join(dir, 'stdin.html')}"\nprintf PNGBYTES > "$out"\n`, { mode: 0o755 })
  const savedPath = process.env.PATH, savedBin = process.env.BOATHOUSE_RENDER_BIN
  process.env.PATH = `${dir}:${savedPath}`
  try {
    delete process.env.BOATHOUSE_RENDER_BIN // no renderer: the icon (undefined), and still no Quick Look
    for (const src of [{ name: 'a.html', text: '<img src="https://x.test/p.png">' }, { name: 'b.HTM', bytes: Buffer.from('<p>hi</p>') }, { name: 'c.html', text: 'x'.repeat(2 * 1024 * 1024 + 1) }]) {
      assert.equal(await renderThumb(src, async () => undefined), undefined, src.name)
    }
    assert.equal(fs.existsSync(mark), false, 'Quick Look was not called')
    process.env.BOATHOUSE_RENDER_BIN = path.join(dir, 'render') // a renderer: it draws the page, with the strict policy in front
    const out = await renderThumb({ name: 'a.html', bytes: Buffer.from('<!doctype html><img src="https://x.test/p.png">') })
    assert.equal(out?.type, 'image/png')
    assert.equal(out?.bytes.toString(), 'PNGBYTES')
    assert.match(fs.readFileSync(path.join(dir, 'stdin.html'), 'utf8'), /^<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'/)
    assert.equal(fs.existsSync(mark), false)
    void seen
  } finally { process.env.PATH = savedPath; if (savedBin === undefined) delete process.env.BOATHOUSE_RENDER_BIN; else process.env.BOATHOUSE_RENDER_BIN = savedBin }
})

test('a failed thumbnail is retried after a minute, and a new version at once', async () => {
  let t = 1_000, calls = 0, ok = false
  const th = createThumbs({ dir: tmp(), cap: 1e6, now: () => t, render: async () => { calls++; return ok ? svg('fine') : undefined } })
  const src = () => ({ name: 'a.md', text: 'x' })
  assert.equal(await th.get('f-1-1', src), undefined)
  assert.equal(await th.get('f-1-1', src), undefined)
  assert.equal(calls, 1, 'the miss is remembered')
  assert.equal(await th.get('f-1-2', src), undefined)
  assert.equal(calls, 2, 'another version is another key')
  ok = true; t += MISS_MS - 1
  assert.equal(await th.get('f-1-1', src), undefined)
  assert.equal(calls, 2, 'not yet')
  t += 2
  assert.equal((await th.get('f-1-1', src))!.bytes.toString(), 'fine')
})

test('an html file never reuses a thumbnail cached under the old key (Quick Look drew it)', () => {
  const f = { id: 'a', version: 2, blobId: 'abcdef123456' }
  assert.notEqual(fileThumbKey({ ...f, name: 'p.html' }), fileThumbKey({ ...f, name: 'p.pdf' }))
  assert.match(fileThumbKey({ ...f, name: 'P.HTM' }), /^file4-/)
  assert.match(fileThumbKey({ ...f, name: 'p.pdf' }), /^file3-/)
})

test('without the macOS helper a canvas or page is drawn by the headless browser; with none it keeps the icon', async () => {
  const saved = process.env.BOATHOUSE_RENDER_BIN
  delete process.env.BOATHOUSE_RENDER_BIN
  try {
    let drawn = ''
    const out = await renderThumb({ name: 'c.html', text: '<p>c</p>', page: '<p>c</p>' }, async (html) => { drawn = html; return Buffer.from('PNG') })
    assert.deepEqual([out?.type, out?.bytes.toString(), drawn], ['image/png', 'PNG', '<p>c</p>'])
    assert.equal((await renderThumb({ name: 'a.html', bytes: Buffer.from('<p>f</p>') }, async () => Buffer.from('PNG2')))?.type, 'image/png')
    assert.equal(await renderThumb({ name: 'c.html', page: '<p>c</p>' }, async () => undefined), undefined)
  } finally { if (saved !== undefined) process.env.BOATHOUSE_RENDER_BIN = saved }
})
