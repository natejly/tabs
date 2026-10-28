import assert from 'node:assert/strict'
import { test } from 'node:test'
import { BLADE_COLORS, contrast, inkPair } from './botid.js'
import { ACCENTS, THEMES, THEME_IDS, THEME_TOKENS, themeById } from './themes.js'

const HEX = /^#[0-9a-f]{6}$/i
const atLeast = (what: string, a: string, b: string, min: number): void => assert.ok(contrast(a, b) >= min, `${what}: ${a} on ${b} = ${contrast(a, b).toFixed(2)} < ${min}`)

test('every theme has every token as a hex and a unique id', () => {
  assert.equal(new Set(THEME_IDS).size, THEMES.length)
  for (const id of ['dark', 'light', 'cream', 'midnight', 'solarized-light', 'solarized-dark', 'nord', 'rose-pine', 'catppuccin-mocha', 'catppuccin-latte', 'high-contrast']) assert.ok(THEME_IDS.includes(id), id)
  for (const th of THEMES) for (const k of THEME_TOKENS) assert.match(th.t[k], HEX, `${th.id}.${k}`)
  assert.equal(themeById('nope').id, 'dark')
})

test('themes meet WCAG AA', () => {
  for (const { id, t } of THEMES) {
    for (const k of ['text', 'text2', 'text3'] as const) for (const b of ['bg', 'surface', 'surface2'] as const) atLeast(`${id} ${k}/${b}`, t[k], t[b], 4.5)
    atLeast(`${id} accent`, t.accent, t.bg, 3)
    atLeast(`${id} accentFg`, t.accentFg, t.accent, 4.5)
    for (const k of ['ok', 'warn', 'bad', 'info'] as const) atLeast(`${id} ${k}`, t[k], t.bg, 4.5)
    for (const k of ['synKeyword', 'synString', 'synComment', 'synNumber'] as const) atLeast(`${id} ${k}`, t[k], t.codeBg, 4.5)
  }
})

test('every accent swatch works on every theme of its base', () => {
  for (const { id, base, t } of THEMES) for (const [n, a] of Object.entries(ACCENTS)) {
    const c = a[base === 'dark' ? 'd' : 'l'][0]
    atLeast(`${id} ${n}`, c, t.bg, 3)
    assert.ok(Math.max(contrast('#ffffff', c), contrast('#0b0d18', c)) >= 4.5, `${id} ${n} has no readable fg`)
  }
})

test('Bot ink stays readable on every theme surface', () => {
  for (const hex of Object.values(BLADE_COLORS)) {
    const [l, d] = inkPair(hex)
    for (const { id, base, t } of THEMES) for (const k of ['bg', 'surface', 'surface2', 'surfaceHover'] as const) atLeast(`${id} ink ${hex}`, base === 'light' ? l : d, t[k], 4.5)
  }
})
