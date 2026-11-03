import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import * as oldImport from '../renderer/src/lib/chromeimport'
import * as newImport from '../renderer/src/plugins/chromeimport/lib'
import * as oldStatus from '../renderer/src/lib/chromeStatus'
import * as newStatus from '../renderer/src/plugins/chromectl/chromeStatus'

const R = path.join(import.meta.dirname, '../renderer/src')
const read = (p: string) => fs.readFileSync(path.join(R, p), 'utf8')

test('every plugins/chromeimport/lib export is the same object at the old lib/chromeimport path', () => {
  const names = Object.keys(newImport)
  assert.ok(names.length > 10)
  for (const k of names) assert.equal((oldImport as Record<string, unknown>)[k], (newImport as Record<string, unknown>)[k], k)
})

test('every plugins/chromectl/chromeStatus export is the same object at the old lib/chromeStatus path', () => {
  const names = Object.keys(newStatus)
  assert.ok(names.includes('chromeLabel'))
  for (const k of names) assert.equal((oldStatus as Record<string, unknown>)[k], (newStatus as Record<string, unknown>)[k], k)
})

test('old paths are shims; moved components import their sibling modules', () => {
  assert.match(read('lib/chromeimport.ts'), /export \* from '\.\.\/plugins\/chromeimport\/lib'/)
  assert.match(read('lib/chromeStatus.ts'), /export \* from '\.\.\/plugins\/chromectl\/chromeStatus'/)
  assert.match(read('components/ChromeImport.tsx'), /export \* from '\.\.\/plugins\/chromeimport\/ChromeImport'/)
  const ci = read('plugins/chromeimport/ChromeImport.tsx')
  assert.match(ci, /from '\.\/lib'/)
  assert.doesNotMatch(ci, /lib\/chromeimport'/)
  const cv = read('plugins/chromectl/ChromeView.tsx')
  assert.match(cv, /from '\.\/chromeStatus'/)
  assert.doesNotMatch(cv, /lib\/chromeStatus'/)
})
