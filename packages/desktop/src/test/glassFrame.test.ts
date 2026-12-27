import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { backdropFor, vibrancyMaterial } from '../main/frame'

const css = (f: string) => readFileSync(new URL(`../renderer/src/${f}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const [glass, styles, structure] = [css('glass.css'), css('styles.css'), css('structure.css')]

test('under html.vibrant the frame (.app) is a tint over the vibrancy, not a solid fill, in both themes', () => {
  assert.match(glass, /html\.vibrant \.app\s*\{\s*background:\s*color-mix\(in oklab,\s*var\(--glass-rail-bg\)\s*var\(--frame-tint\),\s*transparent\)/)
  const tints = [...styles.matchAll(/--frame-tint:\s*(\d+)%/g)].map((m) => Number(m[1]))
  assert.equal(tints.length, 2, 'one tint for dark, one for light')
  // 52% is the 4.5:1 rail-label floor (styles.css derivation); 100% would be opaque
  for (const t of tints) assert.ok(t >= 52 && t <= 70, `--frame-tint ${t}% stays translucent and above the contrast floor`)
  // nothing between the frame and the vibrancy paints a solid fill: rail, window row and body stay clear
  for (const sel of ['\\.rail', '\\.window-row', '\\.app-body', '#top-rail-slot']) {
    for (const m of (glass + structure).matchAll(new RegExp(`(^|[},\\s])${sel}\\s*\\{([^}]*)\\}`, 'g'))) assert.doesNotMatch(m[2]!, /background:\s*var\(--(bg|surface|glass-rail-bg)/, `${sel} must not cover the vibrancy`)
  }
})

test('the native material is lighter-touch in light mode than the sidebar wash', () => {
  assert.equal(vibrancyMaterial(true), 'sidebar')
  assert.notEqual(vibrancyMaterial(false), 'sidebar')
})

test('main reads Reduce Transparency from nativeTheme and re-syncs vibrancy live', () => {
  const w = readFileSync(new URL('../main/window.ts', import.meta.url), 'utf8')
  assert.doesNotMatch(w, /accessibilityDisplayShouldReduceTransparency/)
  assert.match(w, /nativeTheme\.prefersReducedTransparency/)
  assert.match(w, /setVibrancy\(vibrant \?/)
})

test('every platform gets a see-through frame it can draw; Reduce Transparency and the escape hatch make it solid', () => {
  assert.equal(backdropFor('darwin', '25.0.0'), 'vibrancy')
  assert.equal(backdropFor('linux', '7.0.0-56-generic'), 'clear')
  assert.equal(backdropFor('win32', '10.0.22631'), 'acrylic')
  assert.equal(backdropFor('win32', '10.0.22000'), null, 'Windows 11 21H2 has no backgroundMaterial')
  assert.equal(backdropFor('win32', '10.0.19045'), null)
  for (const p of ['darwin', 'linux', 'win32']) assert.equal(backdropFor(p, '10.0.22631', { reduced: true }), null)
  assert.equal(backdropFor('linux', '7.0.0', { opaque: true }), null)
  assert.equal(backdropFor('darwin', '25.0.0', { opaque: true }), 'vibrancy')
})

test('Linux has no blur, so its tint stays at or over the 52% label floor at every Glass opacity', () => {
  const m = /html\.backdrop-clear\s*\{\s*--frame-tint:\s*calc\((\d+)% \+ (\.\d+)% \* var\(--glass-p, 80\)\)/.exec(glass)
  assert.ok(m)
  const at = (p: number) => Number(m[1]) + Number(m[2]) * p
  assert.ok(at(40) >= 52)
  assert.equal(at(100), 100)
})
