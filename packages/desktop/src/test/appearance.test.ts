import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ACCENTS, THEMES, contrast, themeById } from '@boathouse/protocol'
import { appearanceVars, blend, contrastVars, glassVars, themeAttrs, themeVars } from '../renderer/src/lib/appearance'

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
  assert.equal(v['--col-w'], '1200px') // Wide: T3's wider preset (the stylesheet's own 960 is Comfortable)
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

test('html gets the base as data-theme and the exact id; Midnight is a dark base', () => {
  assert.deepEqual(themeAttrs('dark'), { theme: 'dark', id: 'dark' })
  assert.deepEqual(themeAttrs('light'), { theme: 'light', id: 'light' })
  assert.deepEqual(themeAttrs('midnight'), { theme: 'dark', id: 'midnight' }) // data-theme stays dark so every dark rule applies
  assert.deepEqual(themeAttrs('nord'), { theme: 'dark', id: 'nord' })
  assert.deepEqual(themeAttrs('neon'), { theme: 'dark', id: 'dark' }) // a stale value paints dark
  assert.deepEqual(themeAttrs('system', true, { themeLight: 'cream', themeDark: 'ocean-dark' }), { theme: 'dark', id: 'ocean-dark' }) // System follows the OS into the dark pick
  assert.deepEqual(themeAttrs('system', false, { themeLight: 'cream', themeDark: 'ocean-dark' }), { theme: 'light', id: 'cream' })
})

test('frame and selected-row tints: neutral graphite dark, unchanged light', () => {
  assert.equal(themeVars(dark)['--glass-rail-bg'], '#101010')
  assert.equal(themeVars(light)['--glass-rail-bg'], '#f6f5f2')
  assert.equal(themeVars(dark)['--accent-soft'], 'rgba(255, 255, 255, 0.07)')
  assert.equal(themeVars(light)['--accent-soft'], 'rgba(0, 0, 0, 0.07)')
})

test('Midnight: dark base, its own frame and Stage steps, tokens painted over the static dark ones', () => {
  const m = themeById('midnight')
  assert.equal(m.base, 'dark')
  const v = themeVars(m)
  assert.equal(v['--bg'], m.t.bg)
  assert.equal(v['--glass-rail-bg'], '#000000')
  assert.equal(v['--bg-sunk'], '#000000')
  assert.equal(v['--stage-bg'], '#0f0f0f')
  assert.equal(v['--frame-tint'], '100%', 'the frame is opaque over vibrancy')
  assert.equal(v['--rail-glass-bg'], '#000000')
  assert.ok(!('--frame-tint' in themeVars(dark)), 'Dark keeps its translucent frame')
  assert.equal(v['--stage-surface'], '#181818')
  assert.ok(!('--bg-sunk' in themeVars(light)) && !('--stage-bg' in themeVars(light)), 'light keeps the stylesheet values')
  assert.equal(themeVars(dark)['--stage-bg'], '#202020', 'default dark keeps its Stage greys')
})

test('glassVars: on by default at 80, clamped, off emits nothing, and appearanceVars never carries it', () => {
  assert.deepEqual(glassVars({}), { on: true, vars: { '--glass-p': '80' } })
  assert.equal(glassVars({ liquidGlass: true, glassOpacity: 10 }).vars['--glass-p'], '40')
  assert.equal(glassVars({ glassOpacity: 999 }).vars['--glass-p'], '100')
  assert.deepEqual(glassVars({ liquidGlass: false, glassOpacity: 60 }), { on: false, vars: {} })
  assert.equal(glassVars({ accent: 'green' }).vars['--glass-accent'], ACCENTS.green.l[0])
  assert.ok(!Object.keys(appearanceVars({}, dark)).some((k) => k.startsWith('--glass-p')))
})

test('panel animation: the default emits nothing, others set --panel-ms clamped', async () => {
  const { appearanceVars } = await import('../renderer/src/lib/appearance')
  const { themeById } = await import('@boathouse/protocol')
  const def = themeById('dark')
  assert.equal(appearanceVars({ panelAnimation: 200 }, def)['--panel-ms'], undefined)
  assert.equal(appearanceVars({ panelAnimation: 0 }, def)['--panel-ms'], '0ms')
  assert.equal(appearanceVars({ panelAnimation: 900 }, def)['--panel-ms'], '400ms')
})

test('contrast: 100 changes nothing, above moves text and borders toward the text colour, below toward the background, glass on or off alike', () => {
  const def = themeById('dark')
  assert.deepEqual(contrastVars(def, {}, 100), {})
  assert.deepEqual(contrastVars(def, {}, undefined), {})
  const hi = contrastVars(def, { '--control-border': '#777777' }, 200)
  assert.equal(hi['--text-2'], def.t.text) // 200: secondary text reaches the full text colour
  assert.notEqual(hi['--border'], def.t.border)
  const lo = contrastVars(def, {}, 50)
  assert.ok(contrast(lo['--text-3']!, def.t.bg) < contrast(def.t.text3, def.t.bg)) // below: closer to the background, so lower contrast
  assert.ok(contrast(lo['--text-3']!, def.t.bg) >= 3) // clamped at 40%: still readable
  assert.deepEqual(contrastVars(def, {}, 500), contrastVars(def, {}, 200)) // clamped
  assert.equal(appearanceVars({ contrast: 150, liquidGlass: false }, def)['--text-2'], appearanceVars({ contrast: 150, liquidGlass: true }, def)['--text-2'])
  assert.equal(blend('#000000', '#ffffff', 0.5), '#808080')
  assert.equal(blend('nope', '#ffffff', 0.5), 'nope')
})
