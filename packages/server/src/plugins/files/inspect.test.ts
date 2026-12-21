import Database from 'better-sqlite3'
import JSZip from 'jszip'
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { epubChapter, inspectKind, listArchive, readEntry, sqlitePage } from './inspect.js'

describe('file inspectors', () => {
  it('names the kind by extension', () => {
    assert.equal(inspectKind('a.TGZ'), 'archive')
    assert.equal(inspectKind('x.sqlite3'), 'sqlite')
    assert.equal(inspectKind('x.txt'), undefined)
  })
  it('lists a zip and opens a text entry in place, never an oversized one', async () => {
    const z = new JSZip(); z.file('a/b.txt', 'hi'); z.file('big.txt', 'x'.repeat(2 * 1024 * 1024))
    const buf = await z.generateAsync({ type: 'nodebuffer' })
    assert.ok((await listArchive(buf, 'x.zip')).entries.some((e) => e.name === 'a/b.txt'))
    assert.deepEqual(await readEntry(buf, 'x.zip', 'a/b.txt'), { kind: 'text', text: 'hi' })
    assert.equal((await readEntry(buf, 'x.zip', 'big.txt')).kind, 'none')
  })
  it('pages a SQLite file 50 rows at a time and refuses unknown table names', () => {
    const db = new Database(':memory:'); db.exec('create table t(a integer, b text)')
    for (let i = 0; i < 120; i++) db.prepare('insert into t values (?,?)').run(i, 's' + i)
    const buf = db.serialize()
    const p = sqlitePage(buf, 't', 2)
    assert.equal(p.total, 120); assert.equal(p.rows.length, 20); assert.deepEqual(p.columns, ['a', 'b'])
    assert.equal(sqlitePage(buf, 'x"; drop table t; --', 0).table, 't')
  })
  it('reads an EPUB chapter with scripts and external references removed', async () => {
    const z = new JSZip()
    z.file('META-INF/container.xml', '<rootfile full-path="OEBPS/c.opf"/>')
    z.file('OEBPS/c.opf', '<manifest><item id="a" href="a.xhtml"/></manifest><spine><itemref idref="a"/></spine>')
    z.file('OEBPS/a.xhtml', '<html><head><title>One</title></head><body onload="x()"><script>bad()</script><p>Hello</p><img src="http://e.com/x.png"></body></html>')
    const r = await epubChapter(await z.generateAsync({ type: 'nodebuffer' }))
    assert.equal(r.chapters[0]!.title, 'One')
    assert.ok(r.html.includes('Hello')); assert.doesNotMatch(r.html, /script|http|onload/)
  })
  it('keeps pictures from inside the book as data and takes chapter titles from its table of contents', async () => {
    const z = new JSZip()
    z.file('META-INF/container.xml', '<rootfile full-path="OEBPS/c.opf"/>')
    z.file('OEBPS/c.opf', '<manifest><item id="a" href="a.xhtml"/><item id="n" href="nav.xhtml" properties="nav"/></manifest><spine><itemref idref="a"/></spine>')
    z.file('OEBPS/nav.xhtml', '<nav><a href="a.xhtml">Opening</a></nav>')
    z.file('OEBPS/img/p.png', Buffer.from([1, 2, 3]))
    z.file('OEBPS/a.xhtml', '<html><body><p>Hi</p><img src="img/p.png"><img src="../../etc/passwd.png"></body></html>')
    const r = await epubChapter(await z.generateAsync({ type: 'nodebuffer' }))
    assert.equal(r.chapters[0]!.title, 'Opening')
    assert.match(r.html, /src="data:image\/png;base64,AQID"/); assert.doesNotMatch(r.html, /passwd/); assert.equal(r.text, 'Hi')
  })
})
