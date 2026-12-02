import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Markdown } from '../renderer/src/components/Markdown'
import { docDir, exportImagePaths, imageMime, imgCandidates, imgRefs, isImageName, relImgPath, rewriteImgRefs } from '../renderer/src/lib/embeds'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parseAssets, writeAssets } from '../main/exportdoc'

;(globalThis as { document?: unknown }).document ??= { documentElement: { dataset: {} } }

// the owner's doc: `![[gripes-images/stoplights.png|300]]`, standard syntax, spaces, %20, a subfolder doc
const DOC = '# Gripes\n\n![[gripes-images/stoplights.png|300]]\n\n![[gripes-images/coding-tab.png|600x200]]\n\n![shot](gripes-images/a%20b.png)\n\n![[my pic.png]]\n\n![remote](https://x.com/y.png)\n\n```\n![code](nope.png)\n```\n'

test('relative image paths resolve against the doc folder, then the files root', () => {
  assert.equal(relImgPath('gripes-images/s.png'), 'gripes-images/s.png')
  assert.equal(relImgPath('s.png', 'notes'), 'notes/s.png')
  assert.equal(relImgPath('../s.png', 'notes/deep'), 'notes/s.png')
  assert.equal(relImgPath('./a%20b.png?x=1', 'n'), 'n/a b.png')
  assert.equal(relImgPath('/top.png', 'n'), 'top.png')
  assert.equal(relImgPath('../../x.png', 'n'), null)
  for (const u of ['https://a/b.png', 'data:image/png;base64,AA', 'blob:x', '//cdn/x.png', 'map.html']) assert.equal(relImgPath(u), null, u)
  assert.deepEqual(imgCandidates('gripes-images/s.png', 'notes'), ['notes/gripes-images/s.png', 'gripes-images/s.png'])
  assert.equal(docDir({ path: 'a/b/c.md' }), 'a/b')
  assert.equal(docDir({ path: 'c.md' }), '')
})

test('imgRefs lists every relative image of both syntaxes', () => {
  const r = imgRefs(DOC)
  for (const x of ['gripes-images/stoplights.png', 'gripes-images/coding-tab.png', 'gripes-images/a b.png', 'my pic.png']) assert.ok(r.includes(x), x)
  assert.ok(!r.some((x) => x.startsWith('http')))
})

test('with embeds, a staged image renders as <img> with its size hint; a missing one is a hint', () => {
  const images = { 'gripes-images/stoplights.png': 'data:image/png;base64,AAA', 'gripes-images/coding-tab.png': 'data:image/png;base64,BBB', 'gripes-images/a b.png': 'data:image/png;base64,CCC' }
  const h = renderToStaticMarkup(createElement(Markdown, { text: DOC, embeds: { agentId: 'a', html: {}, dir: '', images } }))
  assert.match(h, /<img src="data:image\/png;base64,AAA"[^>]*width:300px/)
  assert.match(h, /<img src="data:image\/png;base64,BBB"[^>]*width:600px[^>]*height:200px/)
  assert.match(h, /<img src="data:image\/png;base64,CCC" alt="shot"/)
  assert.match(h, /Not found: my pic\.png/)
  assert.ok(!/src="gripes|src="my pic|src="nope/.test(h), 'no raw relative src survives')
  const live = renderToStaticMarkup(createElement(Markdown, { text: '![[my pic.png]]', embeds: { agentId: 'a', dir: '' } }))
  assert.match(live, /my pic\.png…/) // viewer: loading until the file index answers
})

test('md export assets: only safe relative paths', () => {
  const d = new ArrayBuffer(2)
  const ok = parseAssets([{ path: 'gripes-images/a b.png', data: d }, { path: './x.png', data: d }, { path: '../evil.png', data: d }, { path: '/abs.png', data: d }, { path: 'a/../b.png', data: d }, { path: 'C:/x.png', data: d }, { path: 'n.png', data: 'str' }])
  assert.deepEqual(ok.map((a) => a.path), ['gripes-images/a b.png', 'x.png'])
  assert.deepEqual(parseAssets(undefined), [])
})

test('svg is an image with its own mime; unknown types have none', () => {
  assert.equal(imageMime('a/Logo.SVG'), 'image/svg+xml')
  assert.equal(imageMime('x.png'), 'image/png')
  assert.equal(imageMime('x.html'), undefined)
  assert.ok(isImageName('logo.svg') && isImageName('a.webp') && !isImageName('a.pdf'))
  assert.ok(imgRefs('![[logo.svg]] ![s](d/x.svg)').includes('logo.svg') && imgRefs('![[logo.svg]]').length === 1)
})

test('export paths: safe refs stay, escaping ones go under assets/ without clashes', () => {
  const m = exportImagePaths(['sub/a.png', './b.png', '../img/a.png', '../other/a.png', '/abs/c.png', 'assets/a.png', 'C:/d.png', 'x\\y.png', 'a/../e.png', '../..'])
  assert.equal(m.get('sub/a.png'), 'sub/a.png')
  assert.equal(m.get('./b.png'), 'b.png')
  assert.equal(m.get('assets/a.png'), 'assets/a.png')
  assert.equal(m.get('../img/a.png'), 'assets/a-2.png') // assets/a.png is taken by a kept ref
  assert.equal(m.get('../other/a.png'), 'assets/a-3.png')
  assert.equal(m.get('/abs/c.png'), 'assets/c.png')
  assert.equal(m.get('C:/d.png'), 'assets/d.png')
  assert.equal(m.get('x\\y.png'), 'assets/y.png')
  assert.equal(m.get('a/../e.png'), 'assets/e.png')
  assert.equal(m.get('../..'), 'assets/image')
  // whatever the input, what parseAssets accepts is exactly what we emit: nothing is ever dropped or written outside
  const out = parseAssets([...m.values()].map((path) => ({ path, data: new ArrayBuffer(1) })))
  assert.equal(out.length, m.size - 1) // the extensionless `assets/image` (from `../..`) is not an image path: dropped
  assert.ok(out.every((a) => !a.path.includes('..') && !a.path.startsWith('/')))
})

test('rewrite points only the escaping refs at assets/, keeping size, alt, title; code stays', () => {
  const doc = '![a](../img/a%20b.png "t") ![[../img/s.svg|300]] ![k](keep/k.png) ![[miss.png]]\n\n`![c](../img/a%20b.png)`\n\n```\n![[../img/s.svg]]\n```\n'
  const map = new Map([['../img/a b.png', 'assets/a b.png'], ['../img/s.svg', 'assets/s.svg']])
  const r = rewriteImgRefs(doc, map)
  assert.match(r, /^!\[a\]\(assets\/a%20b\.png "t"\) !\[\[assets\/s\.svg\|300\]\] !\[k\]\(keep\/k\.png\) !\[\[miss\.png\]\]/)
  assert.ok(r.includes('`![c](../img/a%20b.png)`') && r.includes('```\n![[../img/s.svg]]\n```'))
  assert.equal(rewriteImgRefs(doc, new Map()), doc)
})

test('md export assets: image extension only, no dot-leading segment', () => {
  const d = new ArrayBuffer(2)
  const ok = parseAssets(['.ssh/authorized_keys', '.envrc', 'a/.hidden/x.png', 'notes.txt', 'noext', 'img/.png', 'img/a.PNG', 'img/b.svg', 'img/c.webp', 'img/d.jpeg'].map((path) => ({ path, data: d })))
  assert.deepEqual(ok.map((a) => a.path), ['img/a.PNG', 'img/b.svg', 'img/c.webp', 'img/d.jpeg'])
  assert.equal(exportImagePaths(['.ssh/id.png']).get('.ssh/id.png'), 'assets/id.png')
})

test('md export writes never go through a symlink and never overwrite', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'exp-'))
  const dir = path.join(root, 'out'), elsewhere = path.join(root, 'elsewhere')
  fs.mkdirSync(dir); fs.mkdirSync(elsewhere)
  fs.symlinkSync(path.join(elsewhere, 'target.png'), path.join(dir, 'dangling.png')) // a dangling link at the file
  fs.symlinkSync(elsewhere, path.join(dir, 'linked')) // a linked folder
  fs.writeFileSync(path.join(dir, 'keep.png'), 'old')
  const b = (path: string) => ({ path, data: Buffer.from('new') })
  const n = writeAssets(dir, [b('dangling.png'), b('linked/x.png'), b('keep.png'), b('fresh/ok.png')])
  assert.equal(n, 1)
  assert.deepEqual(fs.readdirSync(elsewhere), [])
  assert.equal(fs.readFileSync(path.join(dir, 'keep.png'), 'utf8'), 'old')
  assert.equal(fs.readFileSync(path.join(dir, 'fresh/ok.png'), 'utf8'), 'new')
  fs.rmSync(root, { recursive: true, force: true })
})
