import assert from 'node:assert/strict'
import test from 'node:test'
import JSZip from 'jszip'
import { SOFFICE_PATHS, stripExternalRels } from './officepdf.js'

const rels = (body: string) => `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${body}</Relationships>`
async function pkg(files: Record<string, string>): Promise<Buffer> {
  const z = new JSZip()
  for (const [k, v] of Object.entries(files)) z.file(k, v)
  return z.generateAsync({ type: 'nodebuffer' })
}
const read = async (b: Buffer, name: string) => (await JSZip.loadAsync(b)).file(name)!.async('string')

test('external relationships are removed from every .rels part, internal ones stay', async () => {
  const out = await stripExternalRels(await pkg({
    '[Content_Types].xml': '<Types/>',
    'ppt/slides/_rels/slide1.xml.rels': rels([
      '<Relationship Id="rId1" Type="http://x/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>',
      '<Relationship Id="rId2" Type="http://x/image" Target="http://evil.test/pixel.png?a>b" TargetMode="External"/>',
      '<Relationship Id="rId3" Type="http://x/oleObject" Target="file:///etc/passwd" TargetMode="External"></Relationship>',
      '<Relationship Id="rId4" Type="http://x/hyperlink" Target="https://example.com" TargetMode=\'External\'/>',
      '<Relationship Id="rId5" Type="http://x/image" Target="media/image1.png"/>',
    ].join('')),
    '_rels/.rels': rels('<Relationship Id="rId1" Type="http://x/officeDocument" Target="ppt/presentation.xml"/>'),
    'ppt/media/image1.png': 'png-bytes',
  }))
  const x = await read(out, 'ppt/slides/_rels/slide1.xml.rels')
  assert.ok(x.includes('slideLayout1.xml') && x.includes('media/image1.png'))
  assert.ok(!/evil\.test|etc\/passwd|example\.com|External/.test(x), x)
  assert.equal(await read(out, '_rels/.rels'), rels('<Relationship Id="rId1" Type="http://x/officeDocument" Target="ppt/presentation.xml"/>'))
  assert.equal(await read(out, 'ppt/media/image1.png'), 'png-bytes')
})

test('a scheme or network path in Target goes even when it is not marked External', async () => {
  const out = await stripExternalRels(await pkg({
    'word/_rels/document.xml.rels': rels('<Relationship Id="a" Type="t" Target="\\\\\\\\host\\\\share\\\\x.png"/><Relationship Id="b" Type="t" Target="//host/x.png"/><Relationship Id="c" Type="t" Target="ftp://h/x"/><Relationship Id="d" Type="t" Target="styles.xml"/>'),
  }))
  assert.equal(await read(out, 'word/_rels/document.xml.rels'), rels('<Relationship Id="d" Type="t" Target="styles.xml"/>'))
})

test('input with nothing to strip, and non-zip input, come back unchanged', async () => {
  const clean = await pkg({ '_rels/.rels': rels('<Relationship Id="1" Type="t" Target="a.xml"/>') })
  assert.equal(await stripExternalRels(clean), clean)
  const ole = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 1, 2, 3, 4])
  assert.equal(await stripExternalRels(ole), ole)
  const broken = Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), Buffer.alloc(30, 7)])
  assert.equal(await stripExternalRels(broken), broken)
})

test('LibreOffice is also looked for in the per-user app folder and both Homebrew prefixes', () => {
  for (const p of ['/Applications/LibreOffice.app/Contents/MacOS/soffice', '/opt/homebrew/bin/soffice', '/usr/local/bin/soffice']) assert.ok(SOFFICE_PATHS.includes(p), p)
  assert.ok(SOFFICE_PATHS.some((p) => /\/Applications\/LibreOffice\.app/.test(p) && !p.startsWith('/Applications')))
})

test('a .rels that inflates past the cap is left alone and never inflated whole', async () => {
  const big = rels('<Relationship Id="rId1" Type="http://x/image" Target="http://evil.test/x.png" TargetMode="External"/>' + ' '.repeat(6 * 1_048_576))
  const z = await pkg({ '[Content_Types].xml': '<Types/>', 'word/_rels/document.xml.rels': big })
  assert.equal(await stripExternalRels(z), z)
})
