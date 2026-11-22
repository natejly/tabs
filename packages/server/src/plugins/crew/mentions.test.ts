import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mentionedIds } from './mentions.js'

const known = [{ id: 'a', name: 'Ann' }, { id: 'm', name: 'Mary Jane' }, { id: 'ma', name: 'Mary' }, { id: 'b', name: 'Ben' }]

test('mentions: names in order, longest match, whole words, case-insensitive, no emails', () => {
  assert.deepEqual(mentionedIds('@Ben and @ann please', known), { ids: ['b', 'a'], everyone: false })
  assert.deepEqual(mentionedIds('ask @Mary Jane first, then @Mary', known).ids, ['m', 'ma'])
  assert.deepEqual(mentionedIds('@Annabel is not @Ann', known).ids, ['a'])
  assert.deepEqual(mentionedIds('mail ann@Ben.com', known).ids, [])
  assert.deepEqual(mentionedIds('hi @Everyone', known), { ids: [], everyone: true })
  assert.deepEqual(mentionedIds('@Ben @Ben', known).ids, ['b'])
})

test('mentions: picker chips add ids the text lacks, but only known ones', () => {
  assert.deepEqual(mentionedIds('over to you', known, [{ type: 'mention', id: 'a', name: 'Ann' }, { type: 'mention', id: 'zz', name: 'Zed' }]).ids, ['a'])
  assert.deepEqual(mentionedIds('@Ben then', known, [{ type: 'mention', id: 'a', name: 'Ann' }, { type: 'mention', id: 'b', name: 'Ben' }]).ids, ['b', 'a'])
})
