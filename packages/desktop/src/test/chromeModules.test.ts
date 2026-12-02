import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import * as newImport from '../renderer/src/plugins/chromeimport/lib'

const R = path.join(import.meta.dirname, '../renderer/src')
const read = (p: string) => fs.readFileSync(path.join(R, p), 'utf8')

test('plugins/chromeimport/lib exports its values', () => {
  assert.ok(Object.keys(newImport).length > 10)
})

test('old shim paths are gone; moved components import their sibling modules', () => {
  for (const f of ['lib/chromeimport.ts', 'lib/chromeStatus.ts', 'components/ChromeImport.tsx']) assert.ok(!fs.existsSync(path.join(R, f)), f)
  const ci = read('plugins/chromeimport/ChromeImport.tsx')
  assert.match(ci, /from '\.\/lib'/)
  assert.doesNotMatch(ci, /lib\/chromeimport'/)
  assert.ok(!fs.existsSync(path.join(R, 'plugins/chromectl')), 'the Chrome extension page is gone')
})
