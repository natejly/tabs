import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

// Electron 45 (#55799): a synchronous callback inside a 'certificate-error' listener frees the request URL before the app-level emit reads it, crashing the main process.
test('main never registers a certificate-error listener that could call back synchronously', () => {
  const dir = fileURLToPath(new URL('.', import.meta.url))
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.ts') && !n.endsWith('.test.ts'))) {
    const src = readFileSync(join(dir, f), 'utf8').split('\n').filter((l) => !l.trim().startsWith('//')).join('\n')
    assert.ok(!/on\(\s*['"]certificate-error['"]/.test(src), `${f} registers a certificate-error listener`)
  }
})
