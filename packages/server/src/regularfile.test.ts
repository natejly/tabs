import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test, type TestContext } from 'node:test'
import { inFolder, openRegular, readPlain, removeTree } from './regularfile.js'
import { exchanging, plantPairs } from './testexchange.js'

const { O_RDONLY, O_WRONLY, O_CREAT, O_EXCL } = fs.constants
const NOTE = 'made-up-note-4417'
function folder(t: TestContext): string {
  const d = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'regular-'))
  t.after(() => fs.rmSync(d, { recursive: true, force: true }))
  return d
}
const read = (file: string, o?: { hardLinks?: boolean }): string => { const fd = openRegular(file, O_RDONLY, o); try { return fs.readFileSync(fd, 'utf8') } finally { fs.closeSync(fd) } }

test('opens a regular file, and nothing else that can have its name', { timeout: 10_000 }, (t) => {
  const d = folder(t), at = (n: string) => path.join(d, n)
  fs.mkdirSync(at('real')); fs.writeFileSync(at('real/a.txt'), 'mine')
  assert.equal(read(at('real/a.txt')), 'mine')
  assert.throws(() => read(at('missing')), { code: 'ENOENT' })
  fs.symlinkSync(at('real/a.txt'), at('link')); assert.throws(() => read(at('link')))
  fs.symlinkSync(at('real'), at('dir')); assert.throws(() => read(at('dir/a.txt'))) // the folder is the link
  assert.throws(() => read(at('real'))) // a folder
  execFileSync('mkfifo', [at('pipe')]); assert.throws(() => read(at('pipe'))); assert.throws(() => openRegular(at('pipe'), O_WRONLY)) // neither waits
  fs.linkSync(at('real/a.txt'), at('second')); assert.throws(() => read(at('real/a.txt')))
  assert.equal(read(at('second'), { hardLinks: true }), 'mine')
})

test('a new file is only made where nothing has its name', (t) => {
  const d = folder(t), at = (n: string) => path.join(d, n), make = (f: string) => fs.closeSync(openRegular(f, O_WRONLY | O_CREAT | O_EXCL))
  make(at('new')); assert.equal(fs.statSync(at('new')).mode & 0o777, 0o600)
  assert.throws(() => make(at('new')), { code: 'EEXIST' })
  fs.symlinkSync(at('elsewhere'), at('link')); assert.throws(() => make(at('link')), { code: 'EEXIST' })
  assert.ok(!fs.existsSync(at('elsewhere')))
})

test('a folder keeps its meaning while it is worked in', { skip: process.platform !== 'linux' }, (t) => {
  const d = folder(t), at = (n: string) => path.join(d, n)
  fs.mkdirSync(at('work')); fs.mkdirSync(at('other')); fs.symlinkSync(at('other'), at('link'))
  assert.throws(() => inFolder(at('link'), () => 0)); assert.throws(() => inFolder(at('missing'), () => 0), { code: 'ENOENT' })
  inFolder(at('work'), (w) => {
    fs.renameSync(at('work'), at('moved')); fs.symlinkSync(at('other'), at('work'))
    fs.writeFileSync(path.join(w, 'a.txt'), 'mine'); fs.renameSync(path.join(w, 'a.txt'), path.join(w, 'b.txt'))
  })
  assert.deepEqual([fs.readdirSync(at('moved')), fs.readdirSync(at('other'))], [['b.txt'], []])
})

// Another process keeps exchanging the folder with a link to another one; whatever is read or written in that second is the folder's own.
test('a folder that is replaced over and over never leads anywhere else', { skip: process.platform !== 'linux', timeout: 20_000 }, async (t) => {
  const d = folder(t), at = (n: string) => path.join(d, n)
  fs.mkdirSync(at('work')); fs.writeFileSync(at('work/a.txt'), 'mine')
  fs.mkdirSync(at('other')); fs.writeFileSync(at('other/a.txt'), NOTE)
  fs.symlinkSync(at('other'), at('link'))
  const stop = await exchanging(t, d, [['work', 'link']])
  if (!stop) return t.skip('no python3 with renameat2 here')
  let own = 0, refused = 0, wrote = 0
  try {
    for (const end = Date.now() + 1000; Date.now() < end;) {
      try { assert.equal(read(at('work/a.txt')), 'mine'); own++ } catch (e) { if (e instanceof assert.AssertionError) throw e; refused++ }
      try { inFolder(at('work'), (w) => { fs.writeFileSync(path.join(w, 'new.txt'), 'x'); fs.renameSync(path.join(w, 'new.txt'), path.join(w, 'done.txt')) }); wrote++ } catch { refused++ }
    }
  } finally { await stop() }
  assert.ok(own && wrote, `${own} read, ${wrote} written, ${refused} refused`)
  assert.deepEqual(fs.readdirSync(at('other')), ['a.txt'])
  assert.equal(fs.readFileSync(at('other/a.txt'), 'utf8'), NOTE)
})

test('the start of a file is read as text, through a link too; a pipe is not waited for', { timeout: 10_000 }, (t) => {
  const d = folder(t), at = (n: string) => path.join(d, n)
  fs.writeFileSync(at('a.txt'), 'one two'); fs.symlinkSync('a.txt', at('link'))
  assert.equal(readPlain(at('a.txt'), 100), 'one two'); assert.equal(readPlain(at('link'), 3), 'one')
  execFileSync('mkfifo', [at('pipe')]); fs.symlinkSync('pipe', at('to-pipe'))
  for (const n of ['pipe', 'to-pipe', 'missing', '.']) assert.throws(() => readPlain(at(n), 100), n)
})

test('removing a folder takes everything in it, and links but not what they lead to', (t) => {
  const d = folder(t), at = (n: string) => path.join(d, n)
  fs.mkdirSync(at('other')); fs.writeFileSync(at('other/a.txt'), NOTE)
  fs.mkdirSync(at(`tree/${'x/'.repeat(300)}`), { recursive: true }); fs.writeFileSync(at('tree/.hidden'), 'x'); fs.writeFileSync(at('tree/x/ro'), 'x', { mode: 0o400 })
  fs.symlinkSync(at('other'), at('tree/x/link')); fs.symlinkSync('nowhere', at('tree/x/dangling')); execFileSync('mkfifo', [at('tree/x/pipe')])
  if (process.platform === 'linux') fs.writeFileSync(Buffer.concat([Buffer.from(at('tree/x/')), Buffer.from([0x66, 0xff, 0xfe])]), 'x') // a name that is not text
  removeTree(at('tree')); assert.ok(!fs.existsSync(at('tree')))
  fs.symlinkSync(at('other'), at('link')); removeTree(at('link')); assert.throws(() => fs.lstatSync(at('link')))
  fs.writeFileSync(at('file'), 'x'); removeTree(at('file')); assert.ok(!fs.existsSync(at('file')))
  removeTree(at('missing')); removeTree(at('missing/too'))
  assert.equal(fs.readFileSync(at('other/a.txt'), 'utf8'), NOTE)
})

test('folders that may not be listed or changed are removed too, and only what is removed changes', { skip: process.getuid?.() === 0 }, (t) => {
  const d = folder(t), at = (n: string) => path.join(d, n), mode = (n: string) => fs.statSync(at(n)).mode & 0o777
  fs.mkdirSync(at('kept/sub'), { recursive: true }); fs.mkdirSync(at('other')); fs.writeFileSync(at('other/a.txt'), NOTE)
  for (const n of ['kept', 'other']) fs.chmodSync(at(n), 0o500)
  try {
    for (const m of [0o000, 0o100, 0o300, 0o400, 0o500, 0o555, 0o600]) {
      fs.mkdirSync(at('tree/empty'), { recursive: true }); fs.mkdirSync(at('tree/full/deep/deeper'), { recursive: true })
      for (const n of ['full', 'full/deep', 'full/deep/deeper']) { fs.writeFileSync(at(`tree/${n}/a.txt`), 'x', { mode: 0o400 }); fs.symlinkSync(at('other'), at(`tree/${n}/link`)) }
      for (const n of ['full/deep/deeper', 'full/deep', 'full', 'empty', '.']) fs.chmodSync(at(`tree/${n}`), m)
      removeTree(at('tree')); assert.ok(!fs.existsSync(at('tree')), m.toString(8))
      assert.equal(mode('other'), 0o500)
    }
    // a link that takes the folder's name after its mode was looked at
    fs.mkdirSync(at('tree/sub'), { recursive: true }); fs.writeFileSync(at('tree/sub/a.txt'), 'x'); fs.chmodSync(at('tree/sub'), 0o300)
    const own = fs.lstatSync as (...a: unknown[]) => unknown
    const m = t.mock.method(fs, 'lstatSync', (...a: unknown[]) => { const r = own(...a); if (String(a[0]).endsWith('/sub')) { m.mock.restore(); fs.renameSync(at('tree/sub'), at('moved')); fs.symlinkSync(at('other'), at('tree/sub')) } return r })
    removeTree(at('tree')); assert.ok(!fs.existsSync(at('tree'))); assert.ok(fs.lstatSync(at('moved')).isDirectory(), 'it came to that')
    // the folder above what is removed is not changed
    assert.throws(() => removeTree(at('kept/sub')), { code: 'EACCES' }); assert.equal(mode('kept'), 0o500)
    assert.equal(mode('other'), 0o500); assert.equal(fs.readFileSync(at('other/a.txt'), 'utf8'), NOTE)
  } finally { for (const n of ['kept', 'other', 'moved', 'tree']) if (fs.existsSync(at(n))) fs.chmodSync(at(n), 0o700) }
})

test('a folder that becomes a link while its tree is removed costs the link', { skip: process.platform !== 'linux' }, (t) => {
  const d = folder(t), at = (n: string) => path.join(d, n)
  fs.mkdirSync(at('other/deep'), { recursive: true }); fs.writeFileSync(at('other/a.txt'), NOTE); fs.writeFileSync(at('other/deep/a.txt'), NOTE)
  for (const n of ['first', 'second']) { // before it is opened, and after
    fs.mkdirSync(at('tree/sub/deep'), { recursive: true }); fs.writeFileSync(at('tree/sub/a.txt'), 'x')
    const own = fs.openSync, swap = () => { m.mock.restore(); fs.renameSync(at('tree/sub'), at(`moved-${n}`)); fs.symlinkSync(at('other'), at('tree/sub')) }
    const m = t.mock.method(fs, 'openSync', (p: fs.PathLike, ...a: [number]) => {
      const mine = String(p).endsWith('/sub')
      if (mine && n === 'first') swap()
      const fd = own(p, ...a)
      if (mine && n === 'second') swap()
      return fd
    })
    removeTree(at('tree'))
    assert.ok(!fs.existsSync(at('tree')), n)
    assert.deepEqual([fs.readdirSync(at('other')), fs.readdirSync(at('other/deep'))], [['a.txt', 'deep'], ['a.txt']], n)
  }
})

test('folders that are replaced over and over while their tree is removed never lead anywhere else', { skip: process.platform !== 'linux', timeout: 30_000 }, async (t) => {
  const d = folder(t), at = (n: string) => path.join(d, n)
  fs.mkdirSync(at('other/deep'), { recursive: true }); fs.writeFileSync(at('other/deep/a.txt'), NOTE)
  const stop = await exchanging(t, d, plantPairs(d, at('tree'), at('other')))
  if (!stop) return t.skip('no python3 with renameat2 here')
  let n = 0
  try {
    for (const end = Date.now() + 1500; Date.now() < end; n++) { try { removeTree(at('tree')) } catch { /* still being changed */ } if (!fs.existsSync(at('tree'))) plantPairs(d, at('tree'), at('other')) }
  } finally { await stop() }
  assert.ok(n > 10, String(n))
  assert.equal(fs.readFileSync(at('other/deep/a.txt'), 'utf8'), NOTE)
})
