import '../../testutil.js' // loads the plugin in its usual order (a direct import of this module meets a cycle)
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { filesOf, packOf, safeJoin } from './movecode.js'

test('safeJoin refuses paths that leave the project or touch .git', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-'))
  for (const bad of ['../x', '/etc/passwd', 'a/../../x', '.git/config', 'a/.GIT/x', '', 'a//b']) assert.throws(() => safeJoin(root, bad), /Not a path/, bad)
  fs.symlinkSync(os.tmpdir(), path.join(root, 'link'))
  assert.throws(() => safeJoin(root, 'link/x'), /Not a path/)
  assert.equal(safeJoin(root, 'a/b.txt'), path.join(root, 'a', 'b.txt'))
})

test('filesOf stops at the byte budget and skips links', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-'))
  fs.writeFileSync(path.join(root, 'a'), 'x'.repeat(100))
  fs.symlinkSync('a', path.join(root, 'l'))
  assert.deepEqual(filesOf(root, ['a', 'l'], { bytes: 1000 }).map((f) => f.path), ['a'])
  assert.throws(() => filesOf(root, ['a'], { bytes: 10 }), /Too much to move/)
})

test('packOf carries the commit, the edits and the new files', async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-'))
  const g = (...a: string[]) => execFileSync('git', ['-c', 'user.email=a@b.c', '-c', 'user.name=t', ...a], { cwd: d })
  g('init', '-q'); fs.writeFileSync(path.join(d, 'f.txt'), 'one\n'); g('add', '.'); g('commit', '-q', '-m', 'one')
  fs.writeFileSync(path.join(d, 'g.txt'), 'new\n'); g('add', 'g.txt'); g('commit', '-q', '-m', 'two') // unpushed: no remote at all
  fs.writeFileSync(path.join(d, 'f.txt'), 'edited\n'); fs.writeFileSync(path.join(d, 'u.txt'), 'untracked\n')
  const p = await packOf(d, false)
  assert.match(p.head!, /^[0-9a-f]{40}/)
  assert.ok(p.bundle && Buffer.from(p.bundle, 'base64').length > 0)
  assert.match(Buffer.from(p.patch!, 'base64').toString(), /\+edited/)
  assert.deepEqual(p.files.map((f) => f.path), ['u.txt'])
})
