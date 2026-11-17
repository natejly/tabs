import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ACCENTS, THEMES, themeById } from '@boathouse/protocol'
import { appearanceVars, themeAttrs, themeVars } from '../renderer/src/lib/appearance'

const dark = themeById('dark'), light = themeById('light')

test('defaults emit the theme tokens and nothing else', () => {
  const v = appearanceVars({ fontFamily: 'system', density: 'default', accent: 'default', radius: 'default', chatWidth: 'default' }, dark)
  assert.equal(v['--bg'], dark.t.bg)
  assert.equal(v['--surface-2'], dark.t.surface2)
  assert.equal(v['--code-bg'], dark.t.codeBg)
  assert.equal(v['--syn-keyword'], dark.t.synKeyword)
  assert.equal(v['--accent'], dark.t.accent, 'default accent is the theme own')
  assert.ok(!('--font' in v) && !('zoom' in v) && !('--fs-1' in v) && !('--col-w' in v) && !('--radius-sm' in v))
})

test('look settings map to css vars', () => {
  const v = appearanceVars({ density: 'compact', accent: 'blue', radius: 'sharp', chatWidth: 'wide', fontFamily: 'serif' }, light)
  assert.equal(v.zoom, '0.93', 'text size is a zoom, not fractional px')
  assert.ok(!('--fs-2' in v))
  assert.equal(v['--radius-md'], '4px')
  assert.equal(v['--col-w'], '960px')
  assert.match(v['--font'], /New York/)
})

test('a chosen accent uses the variant for the theme base, with a readable fg', () => {
  assert.equal(themeVars(light, 'blue')['--accent'], ACCENTS.blue.l[0])
  assert.equal(themeVars(dark, 'blue')['--accent'], ACCENTS.blue.d[0])
  assert.equal(themeVars(dark, 'pink')['--accent'], ACCENTS.pink.d[0])
  assert.equal(themeVars(light, 'pink')['--accent'], ACCENTS.pink.l[0])
  assert.equal(themeVars(dark, 'blue')['--accent-fg'], '#0b0d18')
  assert.equal(themeVars(light, 'blue')['--accent-fg'], '#ffffff')
  assert.match(themeVars(dark, 'blue')['--accent-soft'], new RegExp(`${ACCENTS.blue.d[0]} 9%`))
  assert.equal(themeVars(light, 'default')['--accent'], light.t.accent)
})

test('every theme emits every token var', () => {
  for (const t of THEMES) {
    const v = themeVars(t)
    for (const k of ['--bg', '--surface', '--surface-2', '--surface-hover', '--border', '--border-strong', '--text', '--text-2', '--text-3', '--accent', '--accent-hover', '--accent-fg', '--ok', '--warn', '--bad', '--info', '--code-bg', '--syn-keyword', '--syn-string', '--syn-comment', '--syn-number', '--accent-soft', '--ok-soft']) assert.ok(v[k], `${t.id} ${k}`)
  }
})

test('html gets the base as data-theme and the exact id; only light and dark exist', () => {
  assert.deepEqual(themeAttrs('dark'), { theme: 'dark', id: 'dark' })
  assert.deepEqual(themeAttrs('light'), { theme: 'light', id: 'light' })
  assert.deepEqual(themeAttrs('nord' as never), { theme: 'dark', id: 'dark' }) // a stale value paints dark
})

test('frame and selected-row tints: neutral graphite dark, unchanged light', () => {
  assert.equal(themeVars(dark)['--glass-rail-bg'], '#101010')
  assert.equal(themeVars(light)['--glass-rail-bg'], '#f6f5f2')
  assert.equal(themeVars(dark)['--accent-soft'], 'rgba(255, 255, 255, 0.07)')
  assert.equal(themeVars(light)['--accent-soft'], 'rgba(0, 0, 0, 0.07)')
})
