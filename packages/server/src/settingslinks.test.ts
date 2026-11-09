import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'
import { digestItem } from './plugins/health/digest.js'

const here = (p: string) => new URL(p, import.meta.url)

test('health digest: points at a page that exists after the settings consolidation (advanced/logs; plain mode falls back to General)', () => {
  const d = digestItem({ bySurface: { server: 3 }, byLevel: { loud: 3 } }, { enabled: true, threshold: 1 } as never, 'a')!
  assert.equal(d.href, 'settings:advanced/logs')
  assert.doesNotMatch(d.summary ?? '', /Settings > Health/)
})

test('copy names pages that exist: no "Apps" page, "Settings > Health" or "Settings > Plugins" in health, computer hint and slot errors', () => {
  const stale = /open Apps\b|in Apps\b|Settings [>›] (Health|Plugins)/
  for (const f of ['plugins/health/check.ts', 'plugins/computer/index.ts', 'plugins/computer/docker.ts', 'slots.ts', 'plugins/registry.ts']) {
    for (const [i, line] of fs.readFileSync(here(f), 'utf8').split('\n').entries()) assert.doesNotMatch(line, stale, `${f}:${i + 1}`)
  }
})

test('slot errors do not end a sentence twice', async () => {
  const { SlotError } = await import('./slots.js')
  assert.doesNotMatch(new SlotError('transcriber', 'local', 'Download the model in Settings > Voice.').message, /\.\./)
})
