import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import * as oldPath from '../renderer/src/lib/vault'
import * as newPath from '../renderer/src/plugins/vault/lib'

const R = path.join(import.meta.dirname, '../renderer/src')
const read = (p: string) => fs.readFileSync(path.join(R, p), 'utf8')

test('every plugins/vault/lib export is the same object at the old lib/vault path', () => {
  const names = Object.keys(newPath)
  assert.ok(names.length > 5)
  for (const k of names) assert.equal((oldPath as Record<string, unknown>)[k], (newPath as Record<string, unknown>)[k], k)
})

test('approvalOf stays in the kernel lib/vault, not the plugin', () => {
  assert.equal(typeof oldPath.approvalOf, 'function')
  assert.ok(!('approvalOf' in newPath))
})

test('components/apps/VaultView is a shim; plugin VaultView imports ./lib', () => {
  assert.match(read('components/apps/VaultView.tsx'), /export \* from '\.\.\/\.\.\/plugins\/vault\/VaultView'/)
  const v = read('plugins/vault/VaultView.tsx')
  assert.match(v, /from '\.\/lib'/)
  assert.doesNotMatch(v, /lib\/vault'/)
})
