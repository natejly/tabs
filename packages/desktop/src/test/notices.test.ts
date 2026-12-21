import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { filterNotices, parseNotices } from '../renderer/src/lib/notices'

test('parseNotices splits THIRD_PARTY_NOTICES.md into named sections', () => {
  assert.deepEqual(parseNotices('# Title\n\nintro\n\n## A\n\nbody a\n\n## B (x)\nbody b\n'), [{ name: 'A', body: 'body a' }, { name: 'B (x)', body: 'body b' }])
  const real = parseNotices(fs.readFileSync(path.join(import.meta.dirname, '../../../../THIRD_PARTY_NOTICES.md'), 'utf8'))
  assert.ok(real.length >= 3 && real.every((n) => n.body.length > 0))
})

test('filterNotices matches every word against the name or the license text', () => {
  const l = [{ name: 'Astryx (Meta)', body: 'MIT License' }, { name: 'T3 Code', body: 'MIT License Copyright T3 Tools' }, { name: 'Other', body: 'Apache License' }]
  assert.deepEqual(filterNotices(l, '').length, 3)
  assert.deepEqual(filterNotices(l, 'mit').map((n) => n.name), ['Astryx (Meta)', 'T3 Code'])
  assert.deepEqual(filterNotices(l, 'mit t3').map((n) => n.name), ['T3 Code'])
  assert.deepEqual(filterNotices(l, 'nope'), [])
})
