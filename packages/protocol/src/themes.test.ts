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


const hue = (h: string): number => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255)
  const mx = Math.max(r, g, b), d = mx - Math.min(r, g, b)
  if (!d) return 0
  const x = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4
  return (x * 60 + 360) % 360
}
const apart = (a: string, b: string): number => { const d = Math.abs(hue(a) - hue(b)); return Math.min(d, 360 - d) }

test('every preset is coherent: layered surfaces, quiet-but-visible borders, distinguishable status hues', () => {
  for (const { id, t } of THEMES) {
    // ground -> raised -> overlay read as layers (WCAG ratio steps; ~3-6% luminance)
    atLeast(`${id} bg/surface step`, t.surface, t.bg, 1.05)
    atLeast(`${id} surface/surface2 step`, t.surface2, t.surface, 1.02)
    // hairlines show on the panel and on cards; strong borders clearly
    atLeast(`${id} border/bg`, t.border, t.bg, 1.15)
    atLeast(`${id} border/surface`, t.border, t.surface, 1.08)
    atLeast(`${id} borderStrong/bg`, t.borderStrong, t.bg, 1.5)
    // text and muted text on the panel and on raised cards
    for (const b of ['bg', 'surface'] as const) for (const k of ['text', 'text2', 'text3'] as const) atLeast(`${id} ${k}/${b}`, t[k], t[b], 4.5)
    // ok / warn / bad differ in hue, not only lightness
    for (const [x, y] of [['ok', 'warn'], ['ok', 'bad'], ['warn', 'bad']] as const) assert.ok(apart(t[x], t[y]) >= 25, `${id} ${x}/${y} hue ${apart(t[x], t[y]).toFixed(0)}deg`)
  }
})

test('the default presets are the redesign mockup palette', () => {
  const d = themeById('dark').t, l = themeById('light').t
  assert.deepEqual([d.bg, d.surface, d.border, d.text, d.text3], ['#111117', '#17171f', '#24242f', '#ededf3', '#9b9bb0'])
  assert.deepEqual([l.bg, l.surface, l.border, l.text, l.text3], ['#ffffff', '#f0eee9', '#e4e2dc', '#1a1a22', '#5c5c6e'])
})
