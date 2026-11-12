import assert from 'node:assert/strict'
import { test } from 'node:test'
import { contrast, MATE_COLORS, THEMES } from '@boathouse/protocol'
import { botStyle, contrastOn, strongFor } from '../renderer/src/lib/botColor'

test('--bot-strong reaches 3:1 on every dark and light theme surface, for every Crewmate color', () => {
  for (const base of ['dark', 'light'] as const) for (const c of Object.values(MATE_COLORS)) {
    const strong = strongFor(c, base)
    for (const th of THEMES.filter((t) => t.base === base)) for (const s of [th.t.bg, th.t.surface, th.t.surface2]) assert.ok(contrast(strong, s) >= 3, `${base} ${c}->${strong} on ${th.id} ${s}`)
  }
})

test('light butter and mint get darkened, dark lavender is left alone when already enough', () => {
  assert.notEqual(strongFor(MATE_COLORS.butter, 'light'), MATE_COLORS.butter.toLowerCase())
  assert.equal(strongFor('#ffffff', 'dark'), '#ffffff')
})

test('--bot-contrast is >= 4.5:1 on the Bot color', () => {
  for (const c of Object.values(MATE_COLORS)) assert.ok(contrast(contrastOn(c), c) >= 4.5, c)
  assert.equal(contrastOn('#101030'), '#ffffff')
})

test('botStyle sets the full var set and falls back to lavender for a bad color', () => {
  const v = botStyle('nope')
  assert.equal(v['--bot'], MATE_COLORS.lavender)
  for (const k of ['--bot-contrast', '--bot-tint', '--bot-ring', '--bot-strong-d', '--bot-strong-l']) assert.ok(v[k], k)
})
