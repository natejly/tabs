import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Markdown } from '../renderer/src/components/Markdown'
import { docDir, imgCandidates, imgRefs, relImgPath } from '../renderer/src/lib/embeds'
import { parseAssets } from '../main/exportdoc'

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
