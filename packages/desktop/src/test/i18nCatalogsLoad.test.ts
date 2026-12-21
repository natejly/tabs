import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { LOCALES, getCatalog, loadLocale } from '../shared/i18n'

const SHARED = new URL('../shared/', import.meta.url).pathname

// Node 22 ESM (the Playwright loader) refuses a JSON import without an import attribute.
test('every i18n-<lang>.ts imports its JSON catalog with { type: json }', () => {
  const files = readdirSync(SHARED).filter((f) => /^i18n-.+\.ts$/.test(f))
  assert.equal(files.length, 10)
  for (const f of files) {
    const imports = readFileSync(join(SHARED, f), 'utf8').split('\n').filter((l) => /^import .* from '.*\.json'/.test(l))
    assert.equal(imports.length, 1, f)
    assert.match(imports[0]!, /with \{ type: 'json' \}$/, f)
  }
})

test('loadLocale registers a non-empty catalog for every translated language', async () => {
  const ids = LOCALES.filter((l) => l.id !== 'en' && !l.pseudo).map((l) => l.id)
  assert.equal(ids.length, 10)
  for (const id of ids) {
    await loadLocale(id)
    assert.ok(Object.keys(getCatalog(id) ?? {}).length > 0, id)
  }
})
