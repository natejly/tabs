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
  const l = [{ name: 'Example kit (Meta)', body: 'MIT License' }, { name: 'Other tool', body: 'MIT License Copyright Someone' }, { name: 'Other', body: 'Apache License' }]
  assert.deepEqual(filterNotices(l, '').length, 3)
  assert.deepEqual(filterNotices(l, 'mit').map((n) => n.name), ['Example kit (Meta)', 'Other tool'])
  assert.deepEqual(filterNotices(l, 'mit someone').map((n) => n.name), ['Other tool'])
  assert.deepEqual(filterNotices(l, 'nope'), [])
})
