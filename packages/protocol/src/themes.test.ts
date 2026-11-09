import assert from 'node:assert/strict'
import { test } from 'node:test'
import { contrast } from './botid.js'
import { ACCENTS, BAD_FG, THEMES, controlBorder, THEME_IDS, THEME_TOKENS, themeById } from './themes.js'

const HEX = /^#[0-9a-f]{6}$/i
const atLeast = (what: string, a: string, b: string, min: number): void => assert.ok(contrast(a, b) >= min, `${what}: ${a} on ${b} = ${contrast(a, b).toFixed(2)} < ${min}`)

test('every theme has every token as a hex and a unique id', () => {
  assert.equal(new Set(THEME_IDS).size, THEMES.length)
  for (const id of ['dark', 'light', 'cream', 'midnight', 'solarized-light', 'solarized-dark', 'nord', 'rose-pine', 'catppuccin-mocha', 'catppuccin-latte', 'high-contrast']) assert.ok(THEME_IDS.includes(id), id)
  for (const th of THEMES) for (const k of THEME_TOKENS) assert.match(th.t[k], HEX, `${th.id}.${k}`)
  assert.equal(themeById('nope').id, 'dark')
})

/** Alpha-composite fg over an opaque hex bg (what color-mix(..., transparent) / SwiftUI .opacity render). */
const over = (fg: string, bg: string, a: number): string => '#' + [1, 3, 5].map((i) => Math.round(parseInt(fg.slice(i, i + 2), 16) * a + parseInt(bg.slice(i, i + 2), 16) * (1 - a)).toString(16).padStart(2, '0')).join('')
/** Desktop *-soft mix (appearance.ts themeVars): 9% for status and accent-soft. iOS banners: IOS_TINT in Theme.swift (RootView, ComposerView, EntryRow). */
const SOFT = { dark: 0.09, light: 0.09 }, ACCENT_SOFT = { dark: 0.09, light: 0.09 }, IOS_TINT = 0.08
const SURFACES = ['bg', 'surface', 'surface2', 'surfaceHover'] as const
const STATUS = ['ok', 'warn', 'bad', 'info'] as const

test('themes meet WCAG AA', () => {
  for (const { id, base, t } of THEMES) {
    for (const k of ['text', 'text2', 'text3', 'accent', ...STATUS] as const) for (const b of SURFACES) atLeast(`${id} ${k}/${b}`, t[k], t[b], 4.5)
    atLeast(`${id} accentFg`, t.accentFg, t.accent, 4.5)
    atLeast(`${id} accentFg/hover`, t.accentFg, t.accentHover, 4.5)
    // Status text on its own tint: desktop badges (over bg and surface) and the iOS banners.
    for (const k of STATUS) for (const b of SURFACES) {
      atLeast(`${id} ${k} badge/${b}`, t[k], over(t[k], t[b], SOFT[base]), 4.5)
      atLeast(`${id} ${k} ios tint/${b}`, t[k], over(t[k], t[b], IOS_TINT), 4.5)
    }
    for (const b of SURFACES) {
      atLeast(`${id} accent badge/${b}`, t.accent, over(t.accent, t[b], ACCENT_SOFT[base]), 4.5)
      // Selected rows (.doc-list li.on, .ftree-row.on, .chip.active) paint accent-soft under normal text.
      for (const k of ['text', 'text2', 'text3'] as const) atLeast(`${id} ${k} on accent-soft/${b}`, t[k], over(t.accent, t[b], ACCENT_SOFT[base]), 4.5)
    }
    atLeast(`${id} bad-fg on bad`, BAD_FG[id] ?? '', t.bad, 4.5)
    // Form controls (inputs, checkboxes, switches, chips, composer): WCAG 1.4.11 non-text 3:1 against what they sit on.
    for (const b of SURFACES) atLeast(`${id} controlBorder/${b}`, controlBorder(t), t[b], 3)
    // Inline code sits on codeBg (falls back to surface2); fenced code on codeBg.
    for (const k of ['synKeyword', 'synString', 'synComment', 'synNumber'] as const) for (const b of ['codeBg', 'surface', 'surface2', 'surfaceHover'] as const) atLeast(`${id} ${k}/${b}`, t[k], t[b], 4.5)
  }
})

test('every accent swatch works on every theme of its base', () => {
  for (const { id, base, t } of THEMES) for (const [n, a] of Object.entries(ACCENTS)) {
    const c = a[base === 'dark' ? 'd' : 'l'][0]
    // Swatches render as text/links (accent badge, link color), so full AA, not the 3:1 non-text bar. A picked swatch becomes --accent, which renders on hovered/selected rows too.
    for (const b of SURFACES) atLeast(`${id} ${n}/${b}`, c, t[b], 4.5)
    assert.ok(Math.max(contrast('#ffffff', c), contrast('#0b0d18', c)) >= 4.5, `${id} ${n} has no readable fg`)
  }
})

