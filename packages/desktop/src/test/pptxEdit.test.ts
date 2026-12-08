import assert from 'node:assert/strict'
import { test } from 'node:test'
import JSZip from 'jszip'
import { PptxDoc } from '../renderer/src/plugins/office/pptxEdit'
import { makePptx } from './officeFixtures'

const titles = async (b: Uint8Array) => (await (await PptxDoc.open(b)).slides()).map((s) => s.shapes[0]!.text)
/** Every relationship target in the package exists, and every Override names a real part. */
async function valid(b: Uint8Array) {
  const z = await JSZip.loadAsync(b)
  for (const n of Object.keys(z.files).filter((f) => f.endsWith('.rels'))) {
    const dir = n.replace(/_rels\/[^/]*$/, '')
    for (const m of (await z.file(n)!.async('string')).matchAll(/<Relationship [^>]*>/g)) {
      if (/TargetMode="External"/.test(m[0])) continue
      const t = /Target="([^"]*)"/.exec(m[0])![1]!
      const path = (t.startsWith('/') ? t.slice(1) : dir + t).split('/').reduce<string[]>((a, s) => (s === '..' ? (a.pop(), a) : s === '.' ? a : (a.push(s), a)), []).join('/')
      assert.ok(z.file(path), `${n} -> ${path}`)
    }
  }
  for (const m of (await z.file('[Content_Types].xml')!.async('string')).matchAll(/<Override PartName="\/([^"]+)"/g)) assert.ok(z.file(m[1]!), `override ${m[1]}`)
}

test('lists slides in order with text boxes', async () => {
  const s = await (await PptxDoc.open(await makePptx())).slides()
  assert.equal(s.length, 3)
  assert.deepEqual(s[1]!.shapes.map((x) => x.text), ['Agenda', 'Roadmap review and workshops'])
  assert.equal(s[0]!.shapes[0]!.placeholder, 'title')
})

test('set shape text keeps run properties and other parts', async () => {
  const src = await makePptx()
  const d = await PptxDoc.open(src)
  await d.setShapeText(0, 1, 'Line one\nLine two')
  const out = await d.toBytes()
  const sh = (await (await PptxDoc.open(out)).slides())[0]!.shapes[1]!
  assert.equal(sh.text, 'Line one\nLine two')
  const z = await JSZip.loadAsync(out)
  assert.match(await z.file('ppt/slides/slide1.xml')!.async('string'), /sz="2400"><a:solidFill><a:srgbClr val="1F2937"\/><\/a:solidFill><\/a:rPr><a:t>Line two/)
  assert.equal(await z.file('ppt/slides/slide2.xml')!.async('string'), await (await JSZip.loadAsync(src)).file('ppt/slides/slide2.xml')!.async('string'))
})

test('reorder, duplicate and delete keep a valid package', async () => {
  let d = await PptxDoc.open(await makePptx())
  await d.move(0, 2)
  assert.deepEqual(await titles(await d.toBytes()), ['Agenda', 'Wrap up', 'Kickoff'])
  d = await PptxDoc.open(await d.toBytes())
  await d.duplicate(1)
  let out = await d.toBytes()
  assert.deepEqual(await titles(out), ['Agenda', 'Wrap up', 'Wrap up', 'Kickoff'])
  await valid(out)
  d = await PptxDoc.open(out)
  await d.remove(0)
  out = await d.toBytes()
  assert.deepEqual(await titles(out), ['Wrap up', 'Wrap up', 'Kickoff'])
  await valid(out)
  assert.equal(JSZip.loadAsync(out).then((z) => z.file('ppt/slides/slide2.xml')).constructor, Promise)
  await assert.rejects(async () => { const x = await PptxDoc.open(await makePptx({ slides: [['Only', 'one']] })); await x.remove(0) }, /at least one/)
})

test('duplicate drops the notes slide relationship and delete removes notes parts', async () => {
  const z = await JSZip.loadAsync(await makePptx())
  const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
  z.file('ppt/notesSlides/notesSlide1.xml', '<p:notes xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"/>')
  z.file('ppt/slides/_rels/slide1.xml.rels', (await z.file('ppt/slides/_rels/slide1.xml.rels')!.async('string')).replace('</Relationships>', `<Relationship Id="rId9" Type="${REL}/notesSlide" Target="../notesSlides/notesSlide1.xml"/></Relationships>`))
  z.file('[Content_Types].xml', (await z.file('[Content_Types].xml')!.async('string')).replace('</Types>', '<Override PartName="/ppt/notesSlides/notesSlide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml"/></Types>'))
  const src = await z.generateAsync({ type: 'uint8array' })
  let d = await PptxDoc.open(src)
  await d.duplicate(0)
  let out = await d.toBytes()
  await valid(out)
  assert.ok(!(await (await JSZip.loadAsync(out)).file('ppt/slides/_rels/slide4.xml.rels')!.async('string')).includes('notesSlide'))
  d = await PptxDoc.open(src)
  await d.remove(0)
  out = await d.toBytes()
  await valid(out)
  assert.equal((await JSZip.loadAsync(out)).file('ppt/notesSlides/notesSlide1.xml'), null)
})
