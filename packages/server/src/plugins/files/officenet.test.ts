import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import JSZip from 'jszip'
import { createPdfConverter, findSoffice, netIsolation, stripExternalRels } from './officepdf.js'

/** A tiny docx that names `base` three ways: a linked picture (relationship), a hyperlink (relationship), and an INCLUDEPICTURE field in the text. */
async function lure(base: string): Promise<Buffer> {
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"'
  const pic = '<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="914400" cy="914400"/><wp:docPr id="1" name="p"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="1" name="p"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:link="rIdImg"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="914400" cy="914400"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>'
  const field = `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> INCLUDEPICTURE "${base}/field.png" \\d </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>field</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>`
  const z = new JSZip()
  z.file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
  z.file('_rels/.rels', '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
  z.file('word/_rels/document.xml.rels', `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdImg" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${base}/linked.png" TargetMode="External"/><Relationship Id="rIdLink" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${base}/link.html" TargetMode="External"/></Relationships>`)
  z.file('word/document.xml', `<?xml version="1.0"?><w:document ${W}><w:body><w:p><w:r><w:t>Hello</w:t></w:r></w:p><w:p>${pic}</w:p><w:p><w:hyperlink r:id="rIdLink"><w:r><w:t>link</w:t></w:r></w:hyperlink></w:p><w:p>${field}</w:p></w:body></w:document>`)
  return z.generateAsync({ type: 'nodebuffer' })
}

async function listener() {
  const hits: string[] = []
  const srv = http.createServer((req, res) => { hits.push(req.url ?? ''); res.statusCode = 404; res.end() })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${(srv.address() as { port: number }).port}`
  return { hits, base, close: () => new Promise<void>((r) => srv.close(() => r())) }
}

const soffice = findSoffice()

test('server conversion of a docx with external image, link and field never reaches a local listener', { skip: !soffice }, async () => {
  const l = await listener()
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bh-net-'))
  try {
    const pdf = await createPdfConverter({ dir, soffice: () => soffice }).convert('net-1', 'lure.docx', await lure(l.base))
    assert.equal(pdf.subarray(0, 4).toString(), '%PDF')
    assert.deepEqual(l.hits, [], `fetched: ${l.hits.join(', ')} (network isolation: ${netIsolation()})`)
  } finally { await l.close(); fs.rmSync(dir, { recursive: true, force: true }) }
})

const convertDirect = async (bin: string, docx: Buffer) => { // LibreOffice with no isolation at all: only the package decides what it can fetch
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bh-net2-'))
  try {
    fs.writeFileSync(path.join(tmp, 'in.docx'), docx)
    await new Promise<void>((resolve) => execFile(bin, [`-env:UserInstallation=file://${path.join(tmp, 'profile')}`, '--headless', '--norestore', '--convert-to', 'pdf', '--outdir', tmp, path.join(tmp, 'in.docx')], { cwd: tmp, env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: tmp, LANG: 'C.UTF-8' }, timeout: 60_000 }, () => resolve()))
    return fs.existsSync(path.join(tmp, 'in.pdf'))
  } finally { fs.rmSync(tmp, { recursive: true, force: true }) }
}

test('relationship stripping alone (no network namespace) stops the linked picture and hyperlink; the unstripped file is fetched (control)', { skip: !soffice }, async () => {
  const raw = await listener()
  assert.ok(await convertDirect(soffice!, await lure(raw.base)))
  await raw.close()
  assert.ok(raw.hits.some((u) => u.includes('linked.png')), 'control: LibreOffice fetches a linked picture from the unstripped file')
  const l = await listener()
  assert.ok(await convertDirect(soffice!, await stripExternalRels(await lure(l.base))))
  await l.close()
  // Field codes (INCLUDEPICTURE) are not stripped from the text; this LibreOffice build did not fetch them headless, but that is not a guarantee. Isolation covers it on Linux.
  assert.deepEqual(l.hits.filter((u) => /linked|link\.html/.test(u)), [])
  if (l.hits.length) console.log(`note: LibreOffice fetched via field code without isolation: ${l.hits.join(', ')}`)
})
