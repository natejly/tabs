import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AttachmentRef, BotFile } from '@boathouse/protocol'
import { createApp } from '../../http.js'
import { sanitizeHtml } from '../../uploads/sanitize.js'
import { docxView, ExtractError, slides } from '../../uploads/extract.js'
import { DOCX_HTML_MAX } from '../../uploads/limits.js'
import { docxHtml } from '../../uploads/parse.js'
import { docx, hello, pptx, xlsx } from '../../uploads/fixtures/make-fixtures.js'
import { makeCtx, FakeClaude } from '../../testutil.js'

const A = { authorization: 'Bearer tok' }
async function withApp(fn: (x: { a: string; app: ReturnType<typeof createApp> }) => Promise<void>): Promise<void> {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  return fn({ a: ctx.agents.ensureMain().id, app: createApp(ctx, 'tok') }).finally(cleanup)
}
const up = (app: ReturnType<typeof createApp>, a: string, name: string, bytes: Buffer, path = '/api/files/upload') => {
  const f = new FormData()
  f.set('agentId', a)
  f.set('file', new File([new Uint8Array(bytes)], name))
  return app.request(path, { method: 'POST', headers: A, body: f })
}
const R = 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"'
const rel = (id: string, type: string, target: string) => `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${target}" TargetMode="External"/>`
/** A docx with a javascript: hyperlink, an https one, and a linked (remote) image. */
const hostile = () => docx({
  'word/_rels/document.xml.rels': `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rel('rId5', 'hyperlink', 'javascript:alert(1)')}${rel('rId6', 'hyperlink', 'https://ok.example/p')}${rel('rId7', 'image', 'http://evil.example/track.png')}</Relationships>`,
  'word/document.xml': `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ${R} xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><w:body><w:p><w:hyperlink r:id="rId5"><w:r><w:t>evil link</w:t></w:r></w:hyperlink><w:hyperlink r:id="rId6"><w:r><w:t>good link</w:t></w:r></w:hyperlink></w:p><w:p><w:r><w:drawing><wp:inline><a:graphic><a:graphicData><pic:pic><pic:blipFill><a:blip r:link="rId7"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p></w:body></w:document>`,
})

test('sanitizer: scripts, remote images, javascript: links, handlers, svg, style never survive', () => {
  const dirty = [
    '<p onclick="x()" style="color:red" class="a">hi<script>alert(1)</script>there</p>',
    '<img src="http://x/t.png"><img src="//x/t.png" onerror="alert(1)"><img src="data:image/svg+xml;base64,AAAA"><img src="data:image/png;base64,iVBORw0=" alt="ok">',
    '<a href="javascript:alert(1)">a</a><a href=" JaVa\tScRiPt:alert(1)">b</a><a href="java&#115;cript&colon;alert(1)">c</a><a href="data:text/html,x">d</a><a href="https://ok.example/?a=1&amp;b=2" target="_self" onmouseover="x">e</a><a href="mailto:a@b.c">f</a>',
    '<svg><script>alert(1)</script><a href="javascript:x">s</a></svg><math><mi>m</mi></math><iframe src="http://x">fr</iframe><style>p{}</style><object data=x></object><link rel=stylesheet href=http://x><meta http-equiv=refresh content=0>',
    '<!-- <script>x</script> --><p unclosed="<script>alert(1)</script>">t</p><b>bold</b> 1 < 2 > 0',
  ].join('')
  const out = sanitizeHtml(dirty)
  for (const bad of ['script', 'alert', 'onclick', 'onerror', 'onmouseover', 'style', 'class', 'javascript', 'http://', 'evil', '//x', 'svg', 'iframe', 'object', 'math', 'target', 'data:text', '<b>']) assert.ok(!out.toLowerCase().includes(bad), `${bad} survived: ${out}`)
  assert.ok(out.includes('<img src="data:image/png;base64,iVBORw0=" alt="ok">'))
  assert.ok(out.includes('<a href="https://ok.example/?a=1&amp;b=2">e</a>') && out.includes('<a href="mailto:a@b.c">f</a>'))
  assert.ok(out.includes('1 &lt; 2 &gt; 0'))
})

test('sanitizer: allowed structure kept, unbalanced tags closed, stray closers ignored', () => {
  assert.equal(sanitizeHtml('<h1>T</h1><ul><li>a<li>b</ul></p><table><tr><td colspan="2" style="x">c</td></tr></table><p>open'), '<h1>T</h1><ul><li>a<li>b</li></li></ul><table><tr><td colspan="2">c</td></tr></table><p>open</p>')
})

test('docx html: hostile hyperlinks and linked images are neutralised end to end', async () => {
  const r = await docxHtml(hostile())
  assert.ok(r.html.includes('evil link') && r.html.includes('good link'), r.html)
  assert.ok(!/javascript|evil\.example|<img/i.test(r.html), r.html)
  assert.ok(r.html.includes('<a href="https://ok.example/p">'))
  assert.equal(r.truncated, false)
})

test('docx html: oversized output is dropped with truncated set', async () => {
  const para = `<w:p><w:r><w:t>${'y'.repeat(10_000)}</w:t></w:r></w:p>`
  const big = docx({ 'word/document.xml': `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${para.repeat(Math.ceil(DOCX_HTML_MAX / 10_000) + 2)}</w:body></w:document>` })
  const r = await docxHtml(big)
  assert.equal(r.truncated, true)
  assert.equal(r.html, '')
})

test('preview routes: slides, docx and grid formulas for files and attachments; wrong kind and bad files are 4xx', { timeout: 60_000 }, () => withApp(async ({ a, app }) => {
  const f = await (await up(app, a, 'deck.pptx', pptx())).json() as BotFile
  const s = await (await app.request(`/api/files/${f.id}/slides`, { headers: A })).json() as { slides: { title: string }[]; total: number }
  assert.deepEqual(s.slides.map((x) => x.title), ['Welcome', 'Roadmap & plans'])
  assert.equal(s.total, 2)
  const at = await (await up(app, a, 'deck.pptx', pptx(), '/api/attachments')).json() as AttachmentRef
  assert.equal(((await (await app.request(`/api/attachments/${at.id}/slides`, { headers: A })).json()) as { total: number }).total, 2)

  const d = await (await up(app, a, 'memo.docx', hostile())).json() as BotFile
  const h = await (await app.request(`/api/files/${d.id}/docx`, { headers: A })).json() as { html: string }
  assert.ok(h.html.includes('good link') && !/javascript:/i.test(h.html))

  const x = await (await up(app, a, 'book.xlsx', xlsx(3))).json() as BotFile
  const g = await (await app.request(`/api/files/${x.id}/grid?sheet=Calc`, { headers: A })).json() as { formulas?: (string | undefined)[][] }
  assert.equal(g.formulas?.[2]?.[0], 'A1+A2')

  const p = await (await up(app, a, 'hello.pdf', hello())).json() as BotFile
  assert.equal((await app.request(`/api/files/${p.id}/slides`, { headers: A })).status, 400)
  assert.equal((await app.request(`/api/files/${f.id}/docx`, { headers: A })).status, 400)
  assert.equal((await app.request(`/api/files/${f.id}/slides`)).status, 401)

}))

test('slides worker op: an unreadable presentation is a readable ExtractError, which the route maps to 400', async () => {
  await assert.rejects(slides(pptx({ 'ppt/presentation.xml': 'not xml' })), (e: Error) => /PPTX/.test(e.message) && (e as ExtractError).code === 'corrupt')
  await assert.rejects(docxView(Buffer.from('PK\x03\x04 nope')), /DOCX/)
})
