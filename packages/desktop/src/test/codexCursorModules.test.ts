import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import * as oldApi from '../renderer/src/lib/code/api'
import { cursorApi } from '../renderer/src/plugins/cursor/api'
import { codexApi } from '../renderer/src/plugins/codex/api'

const R = path.join(import.meta.dirname, '../renderer/src')
const read = (p: string) => fs.readFileSync(path.join(R, p), 'utf8')

test('lib/code/api re-exports the plugin cursorApi/codexApi (same objects)', () => {
  assert.equal(oldApi.cursorApi, cursorApi)
  assert.equal(oldApi.codexApi, codexApi)
  assert.ok(!/export const (cursorApi|codexApi)/.test(read('lib/code/api.ts')))
})

test('CodexStatus lives in plugins/codex; Apps.tsx imports it', () => {
  assert.match(read('plugins/codex/CodexStatus.tsx'), /export function CodexStatus\(/)
  const apps = read('pages/Apps.tsx')
  assert.ok(!/function CodexStatus/.test(apps))
  assert.match(apps, /from '\.\.\/plugins\/codex\/CodexStatus'/)
})
