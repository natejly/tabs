import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AVATAR_ACCENTS, AVATAR_ACCESSORIES, AVATAR_EYEWEAR, AVATAR_GLYPHS, AVATAR_HATS, AVATAR_SCHEMA, cleanAvatar, fallbackAvatar } from '@boathouse/protocol'

test('cleanAvatar: garbage -> null, unknown/partial parts -> none, never throws', () => {
  for (const x of [null, undefined, 5, 'x', [], true]) assert.equal(cleanAvatar(x), null)
  const NEW = { shape: 'pebble', expression: 'auto', blush: true, outfit: 'none', prop: 'none', badge: 'none', background: 'none' }
  assert.deepEqual(cleanAvatar({}), { glyph: 'none', hat: 'none', eyewear: 'none', accessory: 'none', colors: { accent: 'ink' }, ...NEW })
  assert.deepEqual(cleanAvatar({ glyph: 'star', hat: 'sombrero', eyewear: 7, accessory: null, colors: { accent: 'pink' } }), { glyph: 'star', hat: 'none', eyewear: 'none', accessory: 'none', colors: { accent: 'ink' }, ...NEW })
  assert.equal(cleanAvatar({ glyph: 'book', colors: 'red' })!.colors.accent, 'ink')
  assert.equal(cleanAvatar({ colors: { accent: 'gold' } })!.colors.accent, 'gold')
})

test('fallbackAvatar: deterministic, valid, keyword rules', () => {
  const a = fallbackAvatar({ id: 'x1', name: 'Zed' })
  assert.deepEqual(a, fallbackAvatar({ id: 'x1', name: 'Zed' }))
  assert.deepEqual(cleanAvatar(a), a)
  assert.equal(fallbackAvatar({ name: 'Recruiting' }).glyph, 'briefcase')
  assert.equal(fallbackAvatar({ name: 'Inbox Keeper' }).glyph, 'envelope')
  assert.equal(fallbackAvatar({ name: 'Claude Code' }).archetype, 'coder')
  assert.equal(fallbackAvatar({ name: 'Cursor' }).glyph, 'code')
  assert.equal(fallbackAvatar({ name: 'Zed', plugins: ['google'] }).glyph, 'envelope')
  assert.equal(fallbackAvatar({ name: 'Zed', instructions: 'Track my budget' }).glyph, 'chart')
  assert.equal(fallbackAvatar({ name: 'Zed' }).glyph, 'none')
})

test('fallbackAvatar: hash-picked parts are mostly none', () => {
  const hats = Array.from({ length: 300 }, (_, i) => fallbackAvatar({ id: `b${i}`, name: 'Zed' }).hat)
  const some = hats.filter((h) => h !== 'none').length
  assert.ok(some > 40 && some < 160, String(some))
})

test('AVATAR_SCHEMA enums match the arrays', () => {
  const p = AVATAR_SCHEMA.properties
  assert.deepEqual(p.glyph.enum, [...AVATAR_GLYPHS]); assert.deepEqual(p.hat.enum, [...AVATAR_HATS])
  assert.deepEqual(p.eyewear.enum, [...AVATAR_EYEWEAR]); assert.deepEqual(p.accessory.enum, [...AVATAR_ACCESSORIES])
  assert.deepEqual(p.colors.properties.accent.enum, Object.keys(AVATAR_ACCENTS))
  assert.equal(AVATAR_SCHEMA.required.length, 5)
})
