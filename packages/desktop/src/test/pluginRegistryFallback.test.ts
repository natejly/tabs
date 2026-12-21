import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { FALLBACK_MODULES } from '../renderer/src/plugins/registry'

test('the node fallback lists every renderer plugin module, so a visibility check under node sees what the app sees', () => {
  const dir = path.join(import.meta.dirname, '../renderer/src/plugins')
  const dirs = fs.readdirSync(dir).filter((d) => fs.existsSync(path.join(dir, d, 'index.ts')))
  assert.ok(dirs.length > 14)
  assert.equal(FALLBACK_MODULES.length, dirs.length, `fallback has ${FALLBACK_MODULES.length} modules, ${dirs.length} plugin folders have an index.ts`)
  assert.equal(new Set(FALLBACK_MODULES.map((m) => m.id)).size, dirs.length, 'each module has its own id')
})
