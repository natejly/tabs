import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import * as kernelVault from '../renderer/src/lib/vault'
import * as newPath from '../renderer/src/plugins/vault/lib'

const R = path.join(import.meta.dirname, '../renderer/src')
const read = (p: string) => fs.readFileSync(path.join(R, p), 'utf8')

test('plugins/vault/lib exports are not re-exported from the kernel lib/vault', () => {
  const names = Object.keys(newPath)
  assert.ok(names.length > 5)
  for (const k of names) assert.ok(!(k in kernelVault), k)
})

test('approvalOf stays in the kernel lib/vault, not the plugin', () => {
  assert.equal(typeof kernelVault.approvalOf, 'function')
  assert.ok(!('approvalOf' in newPath))
})

test('components/apps/VaultView shim is gone; plugin VaultView imports ./lib', () => {
  assert.ok(!fs.existsSync(path.join(R, 'components/apps/VaultView.tsx')))
  const v = read('plugins/vault/VaultView.tsx')
  assert.match(v, /from '\.\/lib'/)
  assert.doesNotMatch(v, /lib\/vault'/)
})
