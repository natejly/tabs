import assert from 'node:assert/strict'
import { test } from 'node:test'
import JSZip from 'jszip'
import { DOMParser, XMLSerializer } from '@xmldom/xmldom'
import { blockExternalRels, cleanCss, docxPlainText, pptxPlainSlides, safeLink, sanitizeTree } from '../renderer/src/plugins/office/officeSandbox'
import { makeDocx, makePptx } from './officeFixtures'

const tree = (inner: string) => new DOMParser().parseFromString(`<div>${inner}</div>`, 'text/xml').documentElement as never
const out = (n: never) => new XMLSerializer().serializeToString(n)

test('sanitizeTree removes code, frames, forms and handlers', () => {
  const t = tree('<p onclick="x()" style="color:red">hi</p><script>alert(1)</script><iframe src="https://e.com"/><form><input/></form><object data="x"/><link href="https://e.com/a.css"/><svg><foreignObject><p>x</p></foreignObject></svg>')
  const r = sanitizeTree(t)
  const s = out(t)
  assert.doesNotMatch(s, /script|iframe|form|input|object|link|foreignObject|onclick/i)
  assert.match(s, /color:red/)
  assert.ok(r.removed >= 5)
})

test('external pictures become a labeled placeholder; blob and data pictures stay', () => {
  const t = tree('<img src="https://tracker.example/p.gif"/><img src="//cdn.example/x.png"/><img src="file:///etc/x"/><img src="blob:abc"/><img src="data:image/png;base64,AAAA"/><img src="javascript:1"/><img src="data:text/html;base64,AAAA"/>')
  const r = sanitizeTree(t)
  const s = out(t)
  assert.equal(r.blockedImages, 5)
  assert.equal(s.match(/External image blocked/g)!.length, 10) // text + aria-label per placeholder
  assert.doesNotMatch(s, /tracker|cdn\.example|file:|javascript|text\/html/)
  assert.match(s, /blob:abc/)
  assert.match(s, /data:image\/png/)
})

test('links keep only http(s), mailto and #fragments; targets are dropped', () => {
  const t = tree('<a href="https://a.example" target="_blank">a</a><a href="javascript:alert(1)">b</a><a href="data:text/html,x">c</a><a href="mailto:x@y.z">d</a><a href="#bm">e</a><a href="file:///etc/passwd">f</a>')
  sanitizeTree(t)
  const s = out(t)
  assert.match(s, /href="https:\/\/a\.example"/)
  assert.match(s, /mailto:x@y\.z/)
  assert.match(s, /href="#bm"/)
  assert.doesNotMatch(s, /javascript|data:text|file:|target=/)
  assert.match(s, /rel="noopener noreferrer"/)
  assert.equal(safeLink('javascript:1'), null)
  assert.equal(safeLink(' https://x.y/z '), 'https://x.y/z')
})

test('css loses external url() and @import, keeps data and fragments', () => {
  const r = cleanCss('@import url(https://e.com/a.css); a{background:url("http://e.com/x.png")} b{background:url(data:image/png;base64,AA)} c{fill:url(#g)}')
  assert.equal(r.blocked, 2)
  assert.doesNotMatch(r.css, /e\.com/)
  assert.match(r.css, /data:image\/png/)
  assert.match(r.css, /url\(#g\)/)
  const t = tree('<style>p{background:url(https://e.com/t.gif)}</style><p style="background-image:url(https://e.com/u.gif)">x</p>')
  const s = sanitizeTree(t)
  assert.equal(s.blockedImages, 2)
  assert.doesNotMatch(out(t), /e\.com/)
})

test('blockExternalRels strips external image relationships from a docx and keeps hyperlinks', async () => {
  const docx = await makeDocx({ externalImage: 'https://tracker.example/pixel.png', link: 'https://example.com/page' })
  const r = await blockExternalRels(docx)
  assert.equal(r.images, 1)
  const z = await JSZip.loadAsync(r.bytes)
  const rels = await z.file('word/_rels/document.xml.rels')!.async('string')
  assert.doesNotMatch(rels, /tracker\.example/)
  assert.match(rels, /example\.com\/page/)
  assert.match(rels, /styles\.xml/)
  assert.deepEqual((await docxPlainText(r.bytes)).filter(Boolean), ['Quarterly report', 'Offsite plan for October.', 'Boldwords then plain text.', 'Closing paragraph.', 'Venue', 'Capacity', 'Lakehouse', '40', 'Visit the site'])
})

test('blockExternalRels leaves a clean package byte-for-byte alone, and strips a pptx picture', async () => {
  const clean = await makePptx()
  const same = await blockExternalRels(clean)
  assert.equal(same.bytes, clean)
  assert.equal(same.images, 0)
  const bad = await blockExternalRels(await makePptx({ externalImage: 'http://tracker.example/t.png' }))
  assert.equal(bad.images, 1)
  const z = await JSZip.loadAsync(bad.bytes)
  assert.doesNotMatch(await z.file('ppt/slides/_rels/slide1.xml.rels')!.async('string'), /tracker/)
})

test('pptxPlainSlides reads titles and body text in presentation order', async () => {
  const s = await pptxPlainSlides(await makePptx())
  assert.equal(s.length, 3)
  assert.deepEqual(s.map((x) => x.title), ['Kickoff', 'Agenda', 'Wrap up'])
  assert.deepEqual(s[1]!.text, ['Roadmap review and workshops'])
})

// content-07: the checks read the CSS as the browser does (escapes, comments), so a different spelling is the same url()
test('css: escaped and commented spellings of url(), @import, image-set, expression and -moz-binding are stripped', () => {
  const bad = [
    'a{background:\\75rl(https://e.com/x.png)}', 'a{background:u\\72l(https://e.com/x.png)}', 'a{background:\\000075rl(https://e.com/x.png)}', 'a{background:\\55 RL(https://e.com/x.png)}',
    'a{background:ur\\6c(//e.com/x.png)}', 'a{background:url(\\68ttps://e.com/x.png)}', 'a{background:url(\\22 https://e.com/x.png\\22 )}', '@\\69mport "https://e.com/a.css";', '@IMPORT\\20 url(//e.com/a.css);',
    'a{background:image\\2d set(\\22 https://e.com/x.png\\22  1x)}', 'a{width:\\65xpression(alert(1))}', 'a{-moz-\\62inding:url(https://e.com/b.xml)}',
    'a{background:\\5c 75rl(https://e.com/x.png)}', 'a{background:\\5c 5c 75rl(https://e.com/x.png)}', // an escape that reads as an escape
    'a{background:url(/* c */https://e.com/x.png)}', '/**/@import/**/url(https://e.com/a.css);', 'a{background:u/**/rl(https://e.com/x.png)}',
  ]
  for (const css of bad) {
    const r = cleanCss(css)
    assert.ok(r.blocked > 0, css)
    assert.doesNotMatch(r.css, /e\.com/, css)
    assert.doesNotMatch(r.css, /\\|\/\*/, css) // nothing is left for the browser to read a second time
  }
  const keep = cleanCss('.a\\:b{color:red} c{background:url(data:image/png;base64,AA)} d{fill:url(#g)} /* note */ e{margin:0}')
  assert.equal(keep.blocked, 0)
  assert.match(keep.css, /\.a\\:b\{color:red\}/) // a class name's own escape stays
  assert.equal(cleanCss('a{content:"\\\\"}').blocked, 0)
  const hostile = cleanCss('\\5c 5c 5c 5c 5c 5c 75rl(https://e.com/x) a{background:url(https://e.com/y)}')
  assert.ok(hostile.blocked > 0 && !/e\.com/.test(hostile.css))
})

test('css: quoted url() holding a paren or an escaped quote is tokenized, not skipped', () => {
  const bad = [
    'a{background:url("https://e.com/a)b")}',
    "a{background:url('https://e.com/a)b')}",
    'a{background:url("https://e.com/a\\"b")}',
    'a{background:u\\72l("https://e.com/a)b")}',
    'a{background:url( "https://e.com/a" )}',
    'a{background:url("https://e.com/a" x)}',
    'a{background:url("https://e.com/a'
  ]
  for (const css of bad) {
    const r = cleanCss(css)
    assert.ok(r.blocked > 0, css)
    assert.doesNotMatch(r.css, /e\.com/, css)
  }
  const keep = cleanCss('a{background:url("data:image/png;base64,AA")} b{background:url( \'#g\' )} c{background:url("blob:x)y")}')
  assert.equal(keep.blocked, 0)
})

test('css: src(), paint(), element() and cross-fade() are stripped too', () => {
  for (const c of ['a{background:src("https://e.com/x")}', 'a{background:SRC(https://e.com/x)}', 'a{background:paint(x)}', 'a{background:element(#y)}', 'a{background:cross-fade(url(https://e.com/x), red)}', 'a{background:-webkit-cross-fade(red, blue)}']) {
    const r = cleanCss(c)
    assert.ok(r.blocked > 0 && !/e\.com/.test(r.css), c)
  }
  assert.equal(cleanCss('a{font-src:1;resource(2)}').blocked, 0)
})
