import assert from 'node:assert/strict'
import { test } from 'node:test'
import JSZip from 'jszip'
import { DocxDoc } from '../renderer/src/plugins/office/docxEdit'
import { makeDocx } from './officeFixtures'

const files = async (b: Uint8Array) => { const z = await JSZip.loadAsync(b); return Object.fromEntries(await Promise.all(Object.keys(z.files).filter((n) => !z.files[n]!.dir).map(async (n) => [n, await z.file(n)!.async('string')]))) }

test('lists paragraphs with style, bold and table flags', async () => {
  const d = await DocxDoc.open(await makeDocx({ link: 'https://example.com' }))
  const ps = d.paragraphs()
  assert.equal(ps[0]!.text, 'Quarterly report'); assert.equal(ps[0]!.heading, 1)
  assert.equal(ps[2]!.text, 'Boldwords then plain text.')
  assert.ok(ps.some((p) => p.inTable && p.text === 'Lakehouse'))
  assert.match(ps.find((p) => p.text === 'Visit the site')!.readOnly ?? '', /link/)
})

test('editing one paragraph leaves a bold run elsewhere bold and every other part identical', async () => {
  const src = await makeDocx()
  const d = await DocxDoc.open(src)
  d.setText(1, 'Offsite plan for November.')
  const out = await d.toBytes()
  const [a, b] = [await files(src), await files(out)]
  for (const k of Object.keys(a)) if (k !== 'word/document.xml') assert.equal(b[k], a[k], k)
  const again = (await DocxDoc.open(out)).paragraphs()
  assert.equal(again[1]!.text, 'Offsite plan for November.')
  assert.equal(again[2]!.text, 'Boldwords then plain text.')
  assert.match(b['word/document.xml']!, /<w:rPr><w:b\/><\/w:rPr><w:t xml:space="preserve">Boldwords /)
  assert.ok(b['word/document.xml']!.startsWith('<?xml'), 'declaration kept')
  assert.match(b['word/document.xml']!, /<w:tbl>.*Lakehouse.*<\/w:tbl>/s)
})

test('editing a bold paragraph keeps its run properties', async () => {
  const d = await DocxDoc.open(await makeDocx())
  d.setText(2, 'Boldwords replaced entirely.')
  const out = await d.toBytes()
  const p = (await DocxDoc.open(out)).paragraphs()[2]!
  assert.equal(p.text, 'Boldwords replaced entirely.'); assert.equal(p.bold, true)
})

test('bold, italic and heading style', async () => {
  const d = await DocxDoc.open(await makeDocx())
  d.setFlag(1, 'b', true); d.setFlag(1, 'i', true)
  assert.equal(d.setStyle(3, 'h1'), true)
  assert.equal(d.setStyle(0, 'normal'), true)
  assert.equal(d.setStyle(3, 'h2'), false) // the fixture defines no Heading 2
  const ps = (await DocxDoc.open(await d.toBytes())).paragraphs()
  assert.ok(ps[1]!.bold && ps[1]!.italic)
  assert.equal(ps[3]!.heading, 1); assert.equal(ps[0]!.heading, undefined)
  d.setFlag(1, 'b', false)
  assert.equal((await DocxDoc.open(await d.toBytes())).paragraphs()[1]!.bold, false)
})

test('read-only paragraphs refuse edits; unchanged text is a no-op', async () => {
  const d = await DocxDoc.open(await makeDocx({ link: 'https://example.com' }))
  const i = d.paragraphs().find((p) => p.readOnly)!.index
  assert.throws(() => d.setText(i, 'x'), /read-only/)
  d.setText(1, d.paragraphs()[1]!.text)
  assert.equal(d.dirty, false)
})

test('tracked changes and fields are locked', async () => {
  const z = await JSZip.loadAsync(await makeDocx())
  const x = (await z.file('word/document.xml')!.async('string')).replace('<w:r><w:t>Closing paragraph.</w:t></w:r>', '<w:ins w:id="1" w:author="a"><w:r><w:t>Closing paragraph.</w:t></w:r></w:ins>').replace('<w:r><w:t>Offsite plan for October.</w:t></w:r>', '<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:t>Offsite plan for October.</w:t></w:r>')
  z.file('word/document.xml', x)
  const ps = (await DocxDoc.open(await z.generateAsync({ type: 'uint8array' }))).paragraphs()
  assert.match(ps[1]!.readOnly ?? '', /field/); assert.match(ps[3]!.readOnly ?? '', /tracked/)
})
