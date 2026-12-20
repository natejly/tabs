import assert from 'node:assert/strict'
import { test } from 'node:test'
import { hasHiddenTag, normalizeTags, parseHiddenTags } from './threadTags.js'

test('tags: trimmed, deduped, capped at 64 chars and 16 tags', () => {
  assert.deepEqual(normalizeTags(' a, B ,a\nb\n\n'), ['a', 'B'])
  assert.equal(normalizeTags(['x'.repeat(100)])[0]!.length, 64)
  assert.equal(normalizeTags(Array.from({ length: 30 }, (_, i) => `t${i}`)).length, 16)
  assert.deepEqual(normalizeTags(5), [])
})
test('hidden tags match case-insensitively; empty list hides nothing', () => {
  assert.equal(hasHiddenTag(['Wip'], parseHiddenTags('wip, later')), true)
  assert.equal(hasHiddenTag(['x'], parseHiddenTags('')), false)
  assert.equal(hasHiddenTag(undefined, ['x']), false)
})
