import assert from 'node:assert/strict'
import { test } from 'node:test'
import { officeExternal, officeName, type OfficeIo } from './officeExternal'

function rig(opts: { openErr?: string } = {}) {
  const files = new Map<string, { data: Buffer; mtimeMs: number }>()
  const log: string[] = [], events: { id: string; size: number }[] = []
  let t = 1000, tick: () => void = () => {}
  const io: OfficeIo = {
    tmp: '/tmp',
    mkdir: (d) => { log.push(`mkdir ${d}`) },
    write: (f, data) => { files.set(f, { data, mtimeMs: t }) },
    read: (f) => files.get(f)!.data,
    stat: (f) => { const x = files.get(f); return x ? { mtimeMs: x.mtimeMs, size: x.data.length } : undefined },
    rm: (d) => { log.push(`rm ${d}`) },
    list: () => [{ dir: '/tmp/boathouse-office/old', mtimeMs: 0 }, { dir: '/tmp/boathouse-office/new', mtimeMs: t }],
    openPath: async (f) => { log.push(`open ${f}`); return opts.openErr ?? '' },
    now: () => t,
    every: (fn) => { tick = fn; return () => { tick = () => {} } },
    notify: (e) => events.push(e),
  }
  return { io, files, log, events, tick: () => tick(), advance: (n: number) => { t += n }, set: (f: string, d: string) => files.set(f, { data: Buffer.from(d), mtimeMs: t }) }
}

test('names: only docx/xlsx/pptx, base name only, no separators', () => {
  assert.equal(officeName('../../a/b.docx'), 'b.docx')
  assert.equal(officeName('run.command'), undefined)
  assert.equal(officeName('x.docx.sh'), undefined)
  assert.equal(officeName('Q3 report.XLSX'), 'Q3 report.XLSX')
  assert.equal(officeName('noext'), undefined)
  assert.equal(officeName(5), undefined)
})

test('open writes a private copy, opens it, and refuses other types', async () => {
  const r = rig()
  const x = officeExternal(r.io)
  assert.ok('error' in await x.open('evil.sh', new Uint8Array([1])))
  assert.ok('error' in await x.open('a.docx', new Uint8Array(0)))
  const o = await x.open('a.docx', new Uint8Array([1, 2, 3]))
  assert.ok('id' in o)
  assert.ok(r.log.some((l) => /^open \/tmp\/boathouse-office\/[0-9a-f]{24}\/a\.docx$/.test(l)))
})

test('no handler: the error string comes back and the copy is removed', async () => {
  const r = rig({ openErr: 'No application knows how to open' })
  const o = await officeExternal(r.io).open('a.xlsx', new Uint8Array([1]))
  assert.deepEqual(o, { error: 'No application knows how to open' })
  assert.ok(r.log.some((l) => l.startsWith('rm ')))
})

test('a changed file notifies once it is quiet; an unchanged touch does not', async () => {
  const r = rig()
  const x = officeExternal(r.io)
  const o = await x.open('a.docx', new Uint8Array([1, 2, 3])) as { id: string }
  const file = [...r.files.keys()][0]!
  r.tick(); assert.equal(r.events.length, 0)
  r.advance(100); r.set(file, 'edited!'); r.tick() // first sight: not yet
  assert.equal(r.events.length, 0)
  r.advance(100); r.set(file, 'edited!!'); r.tick() // still changing
  r.advance(900); r.tick() // quiet past the debounce
  assert.deepEqual(r.events, [{ id: o.id, size: 8 }])
  r.advance(2000); r.tick(); assert.equal(r.events.length, 1)
  r.set(file, 'edited!!'); r.advance(100); r.tick(); r.advance(900); r.tick() // same bytes rewritten
  assert.equal(r.events.length, 1)
  assert.equal(Buffer.from(x.read(o.id)!).toString(), 'edited!!')
})

test('read and close only know ids main issued; close deletes the folder; sweep drops old folders', async () => {
  const r = rig()
  const x = officeExternal(r.io)
  assert.equal(x.read('/etc/passwd'), undefined)
  const o = await x.open('a.pptx', new Uint8Array([9])) as { id: string }
  x.close(o.id)
  assert.ok(r.log.includes(`rm /tmp/boathouse-office/${o.id}`))
  assert.equal(x.read(o.id), undefined)
  r.advance(25 * 3_600_000)
  r.log.length = 0
  x.sweep()
  assert.deepEqual(r.log, ['rm /tmp/boathouse-office/old'])
})
