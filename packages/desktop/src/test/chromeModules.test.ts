import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import * as newImport from '../renderer/src/plugins/chromeimport/lib'
import * as newStatus from '../renderer/src/plugins/chromectl/chromeStatus'

const R = path.join(import.meta.dirname, '../renderer/src')
const read = (p: string) => fs.readFileSync(path.join(R, p), 'utf8')

test('plugins/chromeimport/lib and plugins/chromectl/chromeStatus export their values', () => {
  assert.ok(Object.keys(newImport).length > 10)
  assert.ok(Object.keys(newStatus).includes('chromeLabel'))
})

test('old shim paths are gone; moved components import their sibling modules', () => {
  for (const f of ['lib/chromeimport.ts', 'lib/chromeStatus.ts', 'components/ChromeImport.tsx']) assert.ok(!fs.existsSync(path.join(R, f)), f)
  const ci = read('plugins/chromeimport/ChromeImport.tsx')
  assert.match(ci, /from '\.\/lib'/)
  assert.doesNotMatch(ci, /lib\/chromeimport'/)
  const cv = read('plugins/chromectl/ChromeView.tsx')
  assert.match(cv, /from '\.\/chromeStatus'/)
  assert.doesNotMatch(cv, /lib\/chromeStatus'/)
})
