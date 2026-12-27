import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { copyable, copyFile, fileFormats, type CopyIo } from './copyFile'

const GNOME = 'electron application/osclipboard;format="x-special/gnome-copied-files"'
const realOf = (f: string): string | undefined => { try { return realpathSync.native(f) } catch { return undefined } }

/** A root with a file, a folder and links, a folder outside it, and a clipboard that only records (never the machine's own). */
function setup(t: TestContext) {
  const base = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'copyfile-')))
  t.after(() => rmSync(base, { recursive: true, force: true }))
  const root = path.join(base, 'root'), out = path.join(base, 'outside')
  mkdirSync(path.join(root, 'dir'), { recursive: true }); mkdirSync(out)
  writeFileSync(path.join(root, 'a b#1.txt'), 'inside'); writeFileSync(path.join(out, 'secret.txt'), 'outside')
  symlinkSync(path.join(root, 'a b#1.txt'), path.join(root, 'ok-link.txt'))
  symlinkSync(path.join(out, 'secret.txt'), path.join(root, 'bad-link.txt'))
  symlinkSync(out, path.join(root, 'bad-dir'))
  symlinkSync(path.join(root, 'dir'), path.join(root, 'dir-link'))
  const wrote: Record<string, string>[] = []
  const io: CopyIo = { roots: [root], real: realOf, platform: 'linux', write: async (f) => { wrote.push(f) } }
  return { root, out, wrote, io }
}

test('a file goes on the clipboard as a file, with the formats Linux file managers read', async (t) => {
  const { root, wrote, io } = setup(t)
  const file = path.join(root, 'a b#1.txt')
  assert.equal(await copyFile(file, io), true)
  assert.equal(wrote.length, 1) // one write: the two formats never describe different files
  assert.deepEqual(Object.keys(wrote[0]!), ['text/uri-list', GNOME])
  const uri = wrote[0]!['text/uri-list']!
  assert.match(uri, /a%20b%231\.txt$/)
  assert.equal(fileURLToPath(uri), file)
  assert.equal(wrote[0]![GNOME], `copy\n${uri}`)
})

test('macOS gets the file URL alone', () => {
  assert.deepEqual(fileFormats('/Users/x/a.txt', 'darwin'), { 'text/uri-list': 'file:///Users/x/a.txt' })
})

test('links are resolved before the folder check, and the real file is what is copied', async (t) => {
  const { root, out, wrote, io } = setup(t)
  assert.equal(await copyFile(path.join(root, 'ok-link.txt'), io), true)
  assert.equal(fileURLToPath(wrote[0]!['text/uri-list']!), path.join(root, 'a b#1.txt'))
  for (const bad of ['bad-link.txt', 'bad-dir/secret.txt', '../outside/secret.txt']) assert.equal(await copyFile(`${root}/${bad}`, io), false, bad)
  assert.equal(await copyFile(path.join(out, 'secret.txt'), io), false)
  assert.equal(wrote.length, 1)
})

test('a folder, a missing file and anything that is not an absolute path are refused', async (t) => {
  const { root, wrote, io } = setup(t)
  for (const bad of [path.join(root, 'dir'), path.join(root, 'dir-link'), root, path.join(root, 'gone.txt'), 'a b#1.txt', '', undefined, 7, [path.join(root, 'a b#1.txt')]]) {
    assert.equal(copyable(bad, io), undefined, String(bad))
    assert.equal(await copyFile(bad, io), false, String(bad))
  }
  assert.equal(wrote.length, 0)
})

test('a clipboard that refuses the write says so', async (t) => {
  const { root, io } = setup(t)
  assert.equal(await copyFile(path.join(root, 'a b#1.txt'), { ...io, write: async () => { throw new Error('no clipboard') } }), false)
})
