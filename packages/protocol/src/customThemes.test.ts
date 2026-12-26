import test from 'node:test'
import assert from 'node:assert/strict'
import { customThemeProblem, exportTheme, freeThemeId, parseThemeImport, quickTokens, setCustomThemes, themeCssBlocked, themeFromCustom, toHex, type CustomTheme } from './customThemes.js'
import { contrast } from './botid.js'
import { resolveTheme, themeById } from './themes.js'

test('toHex reads hex, rgb, hsl, oklch and composites alpha', () => {
  assert.equal(toHex('#fff'), '#ffffff')
  assert.equal(toHex('rgb(255 0 0)'), '#ff0000')
  assert.equal(toHex('hsl(120 100% 50%)'), '#00ff00')
  assert.equal(toHex('oklch(1 0 0)'), '#ffffff')
  assert.equal(toHex('#00000080', '#ffffff'), '#7f7f7f')
  assert.equal(toHex('red'), null)
  assert.equal(toHex('var(--x)'), null)
})

test('quick mode keeps text readable on the chosen background', () => {
  for (const [base, bg] of [['dark', '#102030'], ['light', '#fff8ee']] as const) {
    const t = quickTokens(base, bg, '#3366ff')
    assert.ok(contrast(t.text!, t.bg!) >= 7)
    assert.ok(contrast(t.accentFg!, t.accent!) >= 4.5)
  }
})

test('custom theme overrides its start theme and registers for lookup', () => {
  const c: CustomTheme = { id: 'custom-mine', label: 'Mine', base: 'dark', t: { bg: '#010203' }, from: 'nord' }
  assert.equal(themeFromCustom(c).t.bg, '#010203')
  assert.equal(themeFromCustom(c).t.text, themeById('nord').t.text)
  setCustomThemes([c])
  assert.equal(resolveTheme({ theme: 'system', themeDark: 'custom-mine' }, true), 'custom-mine')
  assert.equal(resolveTheme({ theme: 'system', themeLight: 'custom-mine' }, false), 'light', 'wrong base falls back')
  setCustomThemes([])
  assert.equal(themeById('custom-mine').id, 'dark')
  assert.equal(customThemeProblem([{ ...c, t: { bg: 'red' } }]) !== null, true)
})

test('theme css blocks every way to load a file', () => {
  for (const bad of ['@import "a.css";', 'a{background:image-set("a.png" 1x)}', 'a{background:url(https://x/y.png)}', 'a{background:url("//x/y")}', 'a{background:u\\72l(x)}', '@IMPORT url(x);'])
    assert.notEqual(themeCssBlocked(bad), null, bad)
  for (const ok of ['a{color:red}', 'a{background:url(data:image/png;base64,AAA)}', 'a{fill:url(#g)}', '/* url(http://x) */ a{content:"url(http://x)"}'])
    assert.equal(themeCssBlocked(ok), null, ok)
})

test('imports a theme file with a variant, a VS Code file, and round-trips an export', () => {
  const own = parseThemeImport(JSON.stringify({ version: 1, name: 'Sea', appearance: 'dark', canvas: '#102030', accent: '#3399ff', colors: { text: 'oklch(0.95 0 0)' }, variants: { light: { canvas: '#ffffff' } }, css: '.dark{color:red}' }))
  assert.ok('themes' in own && own.themes.length === 2 && own.themes[1].base === 'light')
  const vs = parseThemeImport('{ // c\n "name": "Vs", "type": "dark", "colors": {"editor.background": "#1e1e1e", "editor.foreground": "#d4d4d4",}, "tokenColors": [{"scope": "keyword.control", "settings": {"foreground": "#c586c0"}}, {"scope": ["string"], "settings": {"foreground": "#ce9178"}}] }')
  assert.ok('themes' in vs)
  if ('themes' in vs) { assert.equal(vs.themes[0].t.synKeyword, '#c586c0'); assert.equal(vs.themes[0].t.synString, '#ce9178'); assert.equal(vs.themes[0].base, 'dark') }
  assert.ok('error' in parseThemeImport('{"colors":{"editor.foreground":"#fff"},"tokenColors":[]}'))
  assert.ok('error' in parseThemeImport(JSON.stringify({ version: 1, name: 'X', appearance: 'dark', colors: { bg: '#000000' }, css: '@import "x";' })))
  const again = parseThemeImport(exportTheme({ id: 'custom-sea', label: 'Sea', base: 'dark', t: { bg: '#102030' } }))
  assert.ok('themes' in again && again.themes[0].t.bg === '#102030')
  assert.equal(freeThemeId('Sea', ['custom-sea']), 'custom-sea-2')
})

test('rescue leaves custom themes for the stock pair', async () => {
  const { rescuePatch } = await import('./customThemes.js')
  setCustomThemes([{ id: 'custom-a', label: 'A', base: 'light', t: {} }])
  assert.deepEqual(rescuePatch({ theme: 'custom-a', themeLight: 'custom-a', themeDark: 'nord' }), { theme: 'light', themeLight: 'light', themeDark: 'nord' })
  setCustomThemes([])
})
