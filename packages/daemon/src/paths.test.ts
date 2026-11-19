import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { OUTSIDE, resolveScoped } from './paths.js'

const base = realpathSync(mkdtempSync(join(tmpdir(), 'gb-paths-')))
const root = join(base, 'root')
const outside = join(base, 'outside')
mkdirSync(root); mkdirSync(outside)
writeFileSync(join(outside, 'secret'), 's')
writeFileSync(join(root, 'ok.txt'), 'ok')
symlinkSync(outside, join(root, 'link'))
symlinkSync(join(base, 'nowhere'), join(root, 'dangling'))
symlinkSync(join(root, 'ok.txt'), join(root, 'inner-link'))

test('allows files inside (relative, absolute, not-yet-existing, inner symlink)', async () => {
  assert.equal(await resolveScoped(root, 'ok.txt'), join(root, 'ok.txt'))
  assert.equal(await resolveScoped(root, join(root, 'ok.txt')), join(root, 'ok.txt'))
  assert.equal(await resolveScoped(root, 'new/dir/f.txt'), join(root, 'new/dir/f.txt'))
  assert.equal(await resolveScoped(root, 'inner-link'), join(root, 'ok.txt'))
})

test('rejects .. escapes and absolute outside paths', async () => {
  for (const p of ['../outside/secret', 'a/../../outside', join(outside, 'secret'), '/etc/passwd'])
    await assert.rejects(resolveScoped(root, p), { message: OUTSIDE }, p)
})

test('rejects symlinks resolving outside (dir, through dir, dangling, new file under link)', async () => {
  for (const p of ['link', 'link/secret', 'dangling', 'link/new.txt'])
    await assert.rejects(resolveScoped(root, p), { message: OUTSIDE }, p)
})
