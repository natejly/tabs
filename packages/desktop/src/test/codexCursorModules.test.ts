import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { cursorApi } from '../renderer/src/plugins/cursor/api'
import { codexApi } from '../renderer/src/plugins/codex/api'

const R = path.join(import.meta.dirname, '../renderer/src')
const read = (p: string) => fs.readFileSync(path.join(R, p), 'utf8')

test('lib/code/api shim is gone; cursorApi/codexApi live in their plugins', () => {
  assert.ok(!fs.existsSync(path.join(R, 'lib/code/api.ts')))
  assert.ok(cursorApi && codexApi)
})

test('CodexStatus lives in plugins/codex; Apps.tsx imports it', () => {
  assert.match(read('plugins/codex/CodexStatus.tsx'), /export function CodexStatus\(/)
  const apps = read('pages/Apps.tsx')
  assert.ok(!/function CodexStatus/.test(apps))
  assert.match(apps, /from '\.\.\/plugins\/codex\/CodexStatus'/)
})
