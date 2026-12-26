import assert from 'node:assert/strict'
import { test } from 'node:test'
import { contrast } from './botid.js'
import { ACCENTS, BAD_FG, FRAME, THEMES, controlBorder, migrateTheme, modePatch, nextMode, pickThemePatch, resolveTheme, THEME_FAMILIES, themeMode, THEME_IDS, THEME_TOKENS, themeById, RENAMED_THEMES, scopedThemeId, isThemePair, currentThemeId } from './themes.js'
import { themeFromCustom } from './customThemes.js'

const HEX = /^#[0-9a-f]{6}$/i
const atLeast = (what: string, a: string, b: string, min: number): void => assert.ok(contrast(a, b) >= min, `${what}: ${a} on ${b} = ${contrast(a, b).toFixed(2)} < ${min}`)

test('every theme has every token as a hex and a unique id', () => {
  assert.equal(new Set(THEME_IDS).size, THEMES.length)
  assert.deepEqual(THEME_IDS.slice(0, 3), ['dark', 'light', 'midnight'])
  for (const id of ['cream', 'solarized-dark', 'nord', 'catppuccin-latte', 'high-contrast', 'onyx', 'onyx-dark', 'orchid', 'orchid-dark', 'grove', 'ocean-dark', 'ember', 'iris-dark']) assert.ok(THEME_IDS.includes(id), `${id} is a theme`)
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

test('the default presets are the macOS look: neutral greys, windowBackground #1e1e1e and #ffffff (NM-003)', () => {
  const d = themeById('dark').t, l = themeById('light').t
  assert.deepEqual([d.bg, d.surface, d.border, d.text, d.text3], ['#1e1e1e', '#262626', '#353535', '#ececec', '#acacac'])
  assert.deepEqual([l.bg, l.surface, l.border, l.text, l.text3], ['#ffffff', '#f5f5f5', '#e0e0e0', '#262626', '#606060'])
})

test('Dark and Light neutrals have a channel spread of at most 2: no beige, no blue tint (NM-003)', () => {
  const spread = (h: string): number => { const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)); return Math.max(...c) - Math.min(...c) }
  for (const id of ['dark', 'light']) {
    const t = themeById(id).t
    for (const k of ['bg', 'surface', 'surface2', 'surfaceHover', 'border', 'borderStrong', 'text', 'text2', 'text3', 'accent', 'accentHover', 'codeBg', 'synComment'] as const) assert.ok(spread(t[k]) <= 2, `${id}.${k} ${t[k]}`)
  }
  assert.ok(spread(FRAME.light!) <= 2 && spread(FRAME.dark!) <= 2)
})

test('migrateTheme: a known id stays, system -> the OS, unknown -> dark', () => {
  for (const id of ['dark', 'cream', 'nord', 'catppuccin-latte', 'midnight', 'grove-dark']) assert.equal(migrateTheme(id, true), id, id)
  assert.equal(migrateTheme('system', true), 'dark')
  assert.equal(migrateTheme('system', false), 'light')
  for (const v of [undefined, null, 'neon', 7]) assert.equal(migrateTheme(v, false), 'dark')
})

test('every family names real themes of the right base, and every theme is in one family', () => {
  const seen = new Set<string>()
  for (const f of THEME_FAMILIES) {
    if (f.light) { assert.equal(themeById(f.light).id, f.light); assert.equal(themeById(f.light).base, 'light'); seen.add(f.light) }
    if (f.dark) { assert.equal(themeById(f.dark).id, f.dark); assert.equal(themeById(f.dark).base, 'dark'); seen.add(f.dark) }
  }
  assert.deepEqual([...seen].sort(), [...THEME_IDS].sort())
})

test('mode and pair patches: System picks the half for the OS, a pick changes the painted theme only when its half shows', () => {
  const s = { theme: 'system', themeLight: 'cream', themeDark: 'nord' }
  assert.equal(resolveTheme(s, false), 'cream')
  assert.equal(resolveTheme(s, true), 'nord')
  assert.equal(resolveTheme({ ...s, themeDark: 'cream' }, true), 'dark', 'a theme of the wrong base falls back')
  assert.equal(resolveTheme({ ...s, theme: 'ember' }, true), 'ember')
  assert.deepEqual(modePatch(s, 'dark'), { theme: 'nord' })
  assert.deepEqual(modePatch(s, 'system'), { theme: 'system' })
  assert.equal(themeMode('nord'), 'dark')
  assert.equal(themeMode('system'), 'system')
  assert.deepEqual(pickThemePatch(s, 'grove'), { themeLight: 'grove' }, 'System: only the pair changes')
  assert.deepEqual(pickThemePatch({ ...s, theme: 'nord' }, 'grove'), { themeLight: 'grove' }, 'Dark mode showing: a light pick waits')
  assert.deepEqual(pickThemePatch({ ...s, theme: 'nord' }, 'ocean-dark'), { themeDark: 'ocean-dark', theme: 'ocean-dark' })
  assert.deepEqual([nextMode('system'), nextMode('light'), nextMode('dark')], ['light', 'dark', 'system'])
})

test('dark surfaces are neutral graphite: no channel spread above 2', () => {
  const d = themeById('dark').t
  for (const k of ['bg', 'surface', 'surface2', 'surfaceHover', 'border', 'borderStrong', 'text', 'text2', 'text3'] as const) {
    const ch = [1, 3, 5].map((i) => parseInt(d[k].slice(i, i + 2), 16))
    assert.ok(Math.max(...ch) - Math.min(...ch) <= 2, `${k} ${d[k]} is tinted`)
  }
})

test('midnight: dark base, near-black neutral surfaces, body text >= 7:1 and muted >= 4.5:1', () => {
  const m = themeById('midnight')
  assert.equal(m.base, 'dark')
  for (const k of ['bg', 'surface', 'surface2', 'surfaceHover', 'border', 'borderStrong', 'text', 'text2', 'text3'] as const) {
    const ch = [1, 3, 5].map((i) => parseInt(m.t[k].slice(i, i + 2), 16))
    assert.ok(Math.max(...ch) - Math.min(...ch) <= 2, `${k} ${m.t[k]} is tinted`)
  }
  for (const b of SURFACES) { atLeast(`text/${b}`, m.t.text, m.t[b], 7); atLeast(`text3/${b}`, m.t.text3, m.t[b], 4.5) }
})

test('renamed theme ids still resolve: mode, pair halves, code theme and a custom theme\'s starting theme', () => {
  for (const [old, now] of Object.entries(RENAMED_THEMES)) {
    assert.ok(THEME_IDS.includes(now) && !THEME_IDS.includes(old))
    assert.equal(themeById(old).id, now)
    assert.equal(migrateTheme(old, false), now)
    assert.equal(themeMode(old), themeById(now).base)
    assert.equal(scopedThemeId(old, 'light'), now)
  }
  assert.equal(resolveTheme({ theme: 'system', themeLight: 't3-code', themeDark: 't3-chat-dark' }, false), 'onyx')
  assert.equal(resolveTheme({ theme: 'system', themeLight: 't3-code', themeDark: 't3-chat-dark' }, true), 'orchid-dark')
  assert.ok(isThemePair('pair:t3-code'))
  assert.equal(scopedThemeId('pair:t3-code', 'dark'), 'onyx-dark')
  assert.equal(scopedThemeId('pair:t3-chat', 'light'), 'orchid')
  assert.deepEqual(themeFromCustom({ id: 'custom-mine', label: 'Mine', base: 'dark', from: 't3-chat-dark', t: {} }).t, themeById('orchid-dark').t)
  for (const v of ['nord', 'pair:grove', '', 'constructor', 'custom-t3']) assert.equal(currentThemeId(v), v)
})
