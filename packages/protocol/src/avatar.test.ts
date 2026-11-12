import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AVATAR_BACKGROUNDS, AVATAR_BADGES, AVATAR_EXPRESSIONS, AVATAR_LABELS, AVATAR_OUTFITS, AVATAR_PROPS, AVATAR_SCHEMA, AVATAR_SHAPES, AVATAR_HATS, MATE_COLORS, MATE_SHAPES, cleanAvatar, mateFor } from './index.js'

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='

test('old stored specs get the new defaults', () => {
  const s = cleanAvatar({ glyph: 'star', hat: 'crown', eyewear: 'none', accessory: 'tie', colors: { accent: 'gold' } })!
  assert.deepEqual(s, { glyph: 'star', hat: 'crown', eyewear: 'none', accessory: 'tie', colors: { accent: 'gold' }, shape: 'pebble', expression: 'auto', blush: true, outfit: 'none', prop: 'none', badge: 'none', background: 'none' })
})

test('unknown new values fall back to defaults; known ones survive', () => {
  const s = cleanAvatar({ shape: 'cube', expression: 'angry', blush: 'yes', outfit: 'tux', prop: 'gun', badge: 'skull', background: 'fire', archetype: 'Bad Id!' })!
  assert.deepEqual([s.shape, s.expression, s.blush, s.outfit, s.prop, s.badge, s.background, s.archetype], ['pebble', 'auto', true, 'none', 'none', 'none', 'none', undefined])
  const k = cleanAvatar({ shape: 'bean', expression: 'wink', blush: false, outfit: 'hoodie', prop: 'laptop', badge: 'star', background: 'halo', archetype: 'coder', hat: 'headset' })!
  assert.deepEqual([k.shape, k.expression, k.blush, k.outfit, k.prop, k.badge, k.background, k.archetype, k.hat], ['bean', 'wink', false, 'hoodie', 'laptop', 'star', 'halo', 'coder', 'headset'])
})

test('photo: only small png/jpeg/webp data URLs survive', () => {
  assert.equal(cleanAvatar({ photo: PNG })!.photo, PNG)
  assert.equal(cleanAvatar({ photo: PNG.replace('png', 'jpeg') })!.photo, PNG.replace('png', 'jpeg'))
  for (const bad of ['https://evil.example/a.png', 'data:image/svg+xml;base64,PHN2Zy8+', 'data:text/html;base64,PGI+', 'data:image/png;base64,<script>', `data:image/png;base64,${'A'.repeat(300_001)}`, 5, null]) assert.equal(cleanAvatar({ photo: bad })!.photo, undefined, String(bad).slice(0, 30))
})

test('every new id has a label and the schema lists the new hats', () => {
  for (const id of [...AVATAR_EXPRESSIONS, ...AVATAR_OUTFITS, ...AVATAR_PROPS, ...AVATAR_BADGES, ...AVATAR_BACKGROUNDS, ...AVATAR_SHAPES, ...AVATAR_HATS]) assert.ok(AVATAR_LABELS[id], id)
  assert.deepEqual(AVATAR_SCHEMA.properties.hat.enum, [...AVATAR_HATS])
})

test('mate: validated, unknown parts default, absent stays absent', () => {
  const base = { glyph: 'none', hat: 'none', eyewear: 'none', accessory: 'none', colors: { accent: 'ink' } }
  assert.equal(cleanAvatar(base)!.mate, undefined)
  assert.deepEqual(cleanAvatar({ ...base, mate: { shape: 'hex', color: 'mint' } })!.mate, { shape: 'hex', color: 'mint' })
  assert.deepEqual(cleanAvatar({ ...base, mate: { shape: 'cube', color: '#ff0000' } })!.mate, { shape: 'squircle', color: 'lavender' })
  assert.deepEqual(cleanAvatar({ ...base, mate: { shape: 'drop' } })!.mate, { shape: 'drop', color: 'lavender' })
  for (const bad of ['x', 5, [], null]) assert.equal(cleanAvatar({ ...base, mate: bad })!.mate, undefined)
})

test('mateFor: stored wins, main is lavender squircle, derivation is stable and varied', () => {
  assert.deepEqual(mateFor('a', { mate: { shape: 'blob', color: 'sky' } }), { shape: 'blob', color: 'sky' })
  assert.deepEqual(mateFor('anything', undefined, true), { shape: 'squircle', color: 'lavender' })
  assert.deepEqual(mateFor('bot-1'), mateFor('bot-1'))
  const seen = new Set<string>()
  for (let i = 0; i < 200; i++) { const c = mateFor(`bot-${i}`); assert.ok(MATE_SHAPES.includes(c.shape) && c.color in MATE_COLORS); seen.add(c.shape + c.color) }
  assert.ok(seen.size > 30, `only ${seen.size} distinct looks`)
})
