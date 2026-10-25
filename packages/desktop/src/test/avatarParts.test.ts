import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { AVATAR_ACCENTS, AVATAR_ACCESSORIES, AVATAR_EYEWEAR, AVATAR_GLYPHS, AVATAR_HATS, type AvatarSpec } from '@boathouse/protocol'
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
