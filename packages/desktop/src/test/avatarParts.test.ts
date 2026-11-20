import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { AVATAR_ACCENTS, AVATAR_ACCESSORIES, AVATAR_EYEWEAR, AVATAR_GLYPHS, AVATAR_BACKGROUNDS, AVATAR_BADGES, AVATAR_EXPRESSIONS, AVATAR_HATS, AVATAR_OUTFITS, AVATAR_PROPS, AVATAR_SHAPES, type AvatarSpec } from '@boathouse/protocol'
import { PebbleShape } from '../renderer/src/components/Pebble'

const none: AvatarSpec = { glyph: 'none', hat: 'none', eyewear: 'none', accessory: 'none', colors: { accent: 'blue' } }
const svg = (avatar?: AvatarSpec, detail = true) => renderToStaticMarkup(h('svg', null, h(PebbleShape, { agent: { id: 'a', avatar }, status: 'idle', detail })))

test('every part id renders something, and none changes nothing', () => {
  const base = svg()
  assert.equal(svg(none), base)
  for (const [k, ids] of [['glyph', AVATAR_GLYPHS], ['hat', AVATAR_HATS], ['eyewear', AVATAR_EYEWEAR], ['accessory', AVATAR_ACCESSORIES]] as const) {
    for (const id of ids.filter((i) => i !== 'none')) assert.notEqual(svg({ ...none, [k]: id }), base, `${k}:${id}`)
  }
  for (const c of Object.keys(AVATAR_ACCENTS)) assert.ok(svg({ ...none, hat: 'crown', colors: { accent: c as AvatarSpec['colors']['accent'] } }).includes(AVATAR_ACCENTS[c as keyof typeof AVATAR_ACCENTS]))
})

test('small sizes drop glyph and accessory but keep hat and eyewear', () => {
  const a: AvatarSpec = { ...none, glyph: 'star', accessory: 'tie', hat: 'crown', eyewear: 'round' }
  assert.equal(svg(a, false), svg({ ...none, hat: 'crown', eyewear: 'round' }, false))
  assert.ok(svg(a).includes('av-glyph'))
  assert.ok(!svg(a, false).includes('av-glyph'))
})

test('new parts render, and prop/badge/mouth/blush drop at small sizes', () => {
  const base = svg(none)
  for (const [k, ids] of [['shape', AVATAR_SHAPES], ['expression', AVATAR_EXPRESSIONS], ['outfit', AVATAR_OUTFITS], ['prop', AVATAR_PROPS], ['badge', AVATAR_BADGES], ['background', AVATAR_BACKGROUNDS]] as const) {
    for (const id of ids.filter((i) => i !== 'none' && i !== 'auto' && i !== 'pebble')) assert.notEqual(svg({ ...none, [k]: id }), base, `${k}:${id}`)
  }
  assert.notEqual(svg({ ...none, blush: false }), base)
  const full: AvatarSpec = { ...none, prop: 'laptop', badge: 'star', outfit: 'hoodie' }
  assert.ok(svg(full).includes('av-prop') && svg(full).includes('av-blush'))
  assert.ok(!svg(full, false).includes('av-prop') && !svg(full, false).includes('av-badge') && !svg(full, false).includes('av-blush'))
})

test('photo replaces the drawn character; an unsafe photo is ignored', () => {
  const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
  const ph = svg({ ...none, hat: 'crown', photo: PNG })
  assert.ok(ph.includes('<image') && !ph.includes('av-hat') && !ph.includes('class="eyes"'))
  assert.ok(!svg({ ...none, photo: 'https://evil.example/a.png' }).includes('<image'))
})
